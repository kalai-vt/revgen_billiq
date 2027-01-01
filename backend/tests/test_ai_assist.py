from __future__ import annotations

import pytest
from datetime import timedelta
from io import BytesIO
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.activity_log import ActivityLog
from app.models.ai_assist import AiAssistTurn
from app.models.catalog import Product, ProductIdentifier
from app.models.feature_flag import TenantFeatureFlag
from app.core.timeutils import utc_now
from app.modules.ai_assist import provider, schedule, service
from tests.conftest import set_tenant_plan
from tests.test_admin_features import _admin_headers, _register_tenant
from tests.test_tenancy import _register
from tests.test_purchases import _create_vendor, _inventory_row


def _headers(owner: dict) -> dict:
    return {"Authorization": f"Bearer {owner['access_token']}"}


def _module(client, admin, owner, key, status="enabled", **changes):
    response = client.put(
        f"/api/admin/customers/{owner['tenant']['id']}/features/{key}",
        headers=admin,
        json={"status": status, "cascade": True, **changes},
    )
    assert response.status_code == 200, response.text


def _ask(client, headers, message):
    return client.post("/api/ai-assist/turns", json={"message": message}, headers=headers)


def _product(client, headers, name="Coffee", price=100):
    response = client.post("/api/products", json={
        "name": name, "identifier_value": "MENU-1", "selling_price": price,
    }, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _approval(client, headers, turn):
    return client.post(f"/api/ai-assist/turns/{turn['id']}/confirm", json={"confirm": True}, headers=headers)


def test_admin_opt_in_and_tenant_quota(client: TestClient, admin_db_session: Session, monkeypatch):
    monkeypatch.setattr(settings, "ai_openai_api_key", "")
    owner = _register_tenant(client)
    headers = _headers(owner)
    set_tenant_plan(client, admin_db_session, owner["tenant"]["id"], "advance")
    assert client.get("/api/ai-assist/config", headers=headers).status_code == 403
    admin = _admin_headers(client, admin_db_session)
    _module(client, admin, owner, "ai_assistance", config={"monthly_request_limit": 2})
    assert _ask(client, headers, "Find Coffee").status_code == 403
    assert _ask(client, headers, "Tell me a story").json()["data"]["message"].startswith("I’m BillIQ AI Assist")
    assert _ask(client, headers, "Help").status_code == 429


def test_price_review_is_scoped_and_confirmed_once(client: TestClient, db_session: Session, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    owner_a = _register(client, "shop-a@example.test", "Shop A")
    owner_b = _register(client, "shop-b@example.test", "Shop B")
    headers_a, headers_b = _headers(owner_a), _headers(owner_b)
    for owner in (owner_a, owner_b):
        for key in ("ai_assistance", "ai_assist_price", "ai_assist_search"):
            _module(client, admin, owner, key)
    first = _product(client, headers_a)
    second = _product(client, headers_b, price=90)
    assert _ask(client, headers_b, "Find Coffee").json()["data"]["items"] == [
        {"name": "Coffee", "code": "MENU-1", "price": 90},
    ]
    proposed = _ask(client, headers_a, "Price Coffee to 120").json()["data"]
    assert proposed["status"] == "pending"
    assert proposed["review"]["before"] == 100
    assert proposed["review"]["after"] == 120
    assert db_session.get(Product, first["id"]).selling_price == 100
    assert _approval(client, headers_b, proposed).status_code == 404
    assert client.post(f"/api/ai-assist/turns/{proposed['id']}/confirm", json={}, headers=headers_a).status_code == 422
    assert _approval(client, headers_a, proposed).json()["data"]["status"] == "applied"
    assert _approval(client, headers_a, proposed).json()["data"]["status"] == "applied"
    db_session.expire_all()
    assert db_session.get(Product, first["id"]).selling_price == 120
    assert db_session.get(Product, second["id"]).selling_price == 90
    assert db_session.query(ActivityLog).filter_by(entity_id=first["id"], action="updated").count() == 1


def test_cancel_record_drift_and_feature_revocation(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client)
    headers = _headers(owner)
    for key in ("ai_assistance", "ai_assist_price"):
        _module(client, admin, owner, key)
    item = _product(client, headers)
    cancelled = _ask(client, headers, "Price Coffee to 130").json()["data"]
    assert client.post(f"/api/ai-assist/turns/{cancelled['id']}/cancel", headers=headers).status_code == 200
    assert _approval(client, headers, cancelled).status_code == 409
    stale = _ask(client, headers, "Price Coffee to 120").json()["data"]
    assert client.put(f"/api/products/{item['id']}", headers=headers, json={"selling_price": 110}).status_code == 200
    assert _approval(client, headers, stale).status_code == 409
    revoked = _ask(client, headers, "Price Coffee to 125").json()["data"]
    _module(client, admin, owner, "ai_assist_price", "disabled")
    assert _approval(client, headers, revoked).status_code == 403
    _module(client, admin, owner, "ai_assist_price")
    assert _approval(client, headers, revoked).status_code == 409
    assert client.get("/api/products", headers=headers).json()["data"]["items"][0]["selling_price"] == 110


def test_account_setting_only_changes_after_review(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client, business_type="restaurant")
    headers = _headers(owner)
    for key in ("ai_assistance", "parcel_charges", "ai_assist_parcel"):
        _module(client, admin, owner, key)
    before = client.get("/api/settings", headers=headers).json()["data"]
    proposed = _ask(client, headers, "Parcel charge to 10").json()["data"]
    assert proposed["review"]["field"] == "Charge per parcel"
    assert client.get("/api/settings", headers=headers).json()["data"]["parcel_charge_amount"] == before["parcel_charge_amount"]
    assert _approval(client, headers, proposed).json()["data"]["status"] == "applied"
    after = client.get("/api/settings", headers=headers).json()["data"]
    assert after["parcel_charge_amount"] == 10
    assert after["parcel_charge_enabled"] == before["parcel_charge_enabled"]

    command = "Disable parcel charges" if after["parcel_charge_enabled"] else "Enable parcel charges"
    toggle = _ask(client, headers, command).json()["data"]
    assert toggle["setting"]["field"] == "Parcel Charges"
    assert toggle["setting"]["before"] != toggle["setting"]["after"]
    assert _ask(client, headers, "Yes, confirm").json()["data"]["status"] == "answered"
    assert client.get("/api/settings", headers=headers).json()["data"]["parcel_charge_enabled"] == before["parcel_charge_enabled"]
    assert _approval(client, headers, toggle).json()["data"]["status"] == "applied"
    final = client.get("/api/settings", headers=headers).json()["data"]
    assert final["parcel_charge_enabled"] != before["parcel_charge_enabled"]
    assert final["parcel_charge_amount"] == 10


def test_voice_returns_editable_text_without_creating_a_proposal(client: TestClient, admin_db_session: Session, monkeypatch):
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client)
    headers = _headers(owner)
    for key in ("ai_assistance", "ai_assist_voice"):
        _module(client, admin, owner, key)
    monkeypatch.setattr(provider, "voice_available", lambda: True)
    monkeypatch.setattr(provider, "transcribe", lambda *_: "Price Coffee to 120")
    response = client.post("/api/ai-assist/transcribe", headers=headers, files={"file": ("request.m4a", b"\x00\x00\x00\x18ftypM4A " + bytes(12), "audio/mp4")})
    assert response.status_code == 200, response.text
    assert response.json()["data"] == {"text": "Price Coffee to 120"}
    assert client.get("/api/ai-assist/turns", headers=headers).json()["data"] == []


def test_sales_summary_matches_native_analytics(client: TestClient, admin_db_session: Session, monkeypatch):
    monkeypatch.setattr(provider, "text_available", lambda: False)
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client)
    headers = _headers(owner)
    for key in ("ai_assistance", "ai_assist_sales"):
        _module(client, admin, owner, key)
    product = _product(client, headers)
    invoice = client.post("/api/invoices", headers=headers, json={
        "lines": [{"product_id": product["id"], "quantity": 1}],
        "payment_method": "cash", "amount_tendered": 100,
    })
    assert invoice.status_code == 200, invoice.text
    for question in ("what is the today sales?", "Show me today’s sales", "How much did we sell today?"):
        result = _ask(client, headers, question)
        assert result.status_code == 200, result.text
        sales = result.json()["data"]["sales"]
        report = client.get("/api/analytics/dashboard", headers=headers,
                            params={"date_from": sales["from"], "date_to": sales["to"]}).json()["data"]["kpis"]
        assert sales["net_sales"] == report["net_sales"] == 100
        assert sales["orders"] == report["total_orders"] == 1
    for question in ("sales by branch today", "today and yesterday sales", "my sales"):
        result = _ask(client, headers, question).json()["data"]
        assert "sales" not in result
        assert result["message"].startswith("Could you clarify")
        assert "Last month's sales" in result["suggestions"]
        assert "Price Coffee to 120" not in result["suggestions"]
    assert _ask(client, headers, "What's the weather today?").json()["data"]["message"] == service.REFUSAL


def test_report_followups_reconcile_split_collections_and_returns(client, admin_db_session, db_session, monkeypatch):
    from app.core.tenant_time import tenant_today_by_id

    monkeypatch.setattr(provider, "text_available", lambda: False)
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client, business_type="restaurant")
    headers = _headers(owner)
    for key in ("ai_assistance", "ai_assist_report", "restaurant", "split_payments"):
        _module(client, admin, owner, key)
    product = _product(client, headers)
    invoice = client.post("/api/invoices", headers=headers, json={
        "lines": [{"product_id": product["id"], "quantity": 2}],
        "payment_method": "cash",
        "payment_legs": [{"payment_method": "cash", "amount": 60}, {"payment_method": "upi", "amount": 140}],
    })
    assert invoice.status_code == 200, invoice.text
    billed = invoice.json()["data"]
    returned = client.post(f"/api/invoices/{billed['id']}/returns", headers=headers, json={
        "lines": [{"invoice_item_id": billed["items"][0]["id"], "quantity": 1}], "reason": "other",
        "refund_method": "cash",
    })
    assert returned.status_code == 200, returned.text
    today = tenant_today_by_id(db_session, owner["tenant"]["id"]).isoformat()
    native = client.get("/api/analytics/dashboard", headers=headers,
                        params={"date_from": today, "date_to": today}).json()["data"]
    result = _ask(client, headers, f"Report by payment from {today} to {today} only UPI").json()["data"]
    native_upi = next(item["amount"] for item in native["cash_flow_summary"]["by_method"] if item["method"] == "upi")
    assert result["table"]["rows"] == [["upi", native_upi]]
    assert native_upi == 140
    assert "_report_scope" not in result

    def follow(message):
        response = client.post("/api/ai-assist/turns", headers=headers, json={
            "conversation_id": result["conversation_id"], "message": message,
        })
        assert response.status_code == 200, response.text
        return response.json()["data"]

    comparison = follow("Compare with previous period")
    assert comparison["table"]["rows"] == [["upi", 0, 140, 140]]
    overview = follow("Same report by overview")
    metrics = dict(overview["table"]["rows"])
    for title, field in (("Gross sales", "total_sales"), ("Net sales", "net_sales"), ("Returns", "returned_amount")):
        assert next(value for name, value in metrics.items() if name.startswith(title)) == native["kpis"][field]
    assert native["kpis"]["net_sales"] == 100
    assert "table" not in _ask(client, headers, "Same report by overview").json()["data"]
    invalid = _ask(client, headers, "Report by overview from 2020-02-30 to 2020-03-01")
    assert invalid.json()["data"]["message"] == "Choose a valid date range of up to 366 days."


def test_provider_token_usage_and_cost_estimate_are_tenant_scoped(client, admin_db_session, monkeypatch):
    from types import SimpleNamespace

    admin = _admin_headers(client, admin_db_session)
    owner = _register(client, "metered-shop@example.test", "Metered Shop")
    other = _register(client, "unmetered-shop@example.test", "Unmetered Shop")
    _module(client, admin, owner, "ai_assistance")
    monkeypatch.setattr(settings, "ai_openai_api_key", "test-provider-key")
    monkeypatch.setattr(settings, "ai_openai_model", "qa-model")
    monkeypatch.setattr(settings, "ai_model_token_rates_usd", {"qa-model": (1, 2)})
    monkeypatch.setattr(provider.httpx, "post", lambda *_args, **_kwargs: SimpleNamespace(
        raise_for_status=lambda: None,
        json=lambda: {"status": "completed", "model": "qa-model", "usage": {"input_tokens": 120, "output_tokens": 20},
                      "output": [{"type": "message", "content": [
                          {"type": "output_text", "text": provider.Intent(kind="help").model_dump_json()},
                      ]}]},
    ))
    answer = _ask(client, _headers(owner), "What can you help me with?")
    assert answer.status_code == 200, answer.text
    assert "provider_usage" not in answer.json()["data"]
    read = lambda account: client.get(f"/api/admin/customers/{account['tenant']['id']}/ai-assist/usage", headers=admin).json()["data"]
    assert read(owner)["provider_usage"] == {
        "models": {"qa-model": {"calls": 1, "input_tokens": 120, "output_tokens": 20}},
        "estimated_cost_usd": 0.00016, "priced_calls": 1,
    }
    assert read(other)["provider_usage"]["models"] == {}


def test_data_quality_identifies_shared_codes_and_filters_findings(client, admin_db_session, db_session):
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client)
    headers = _headers(owner)
    for key in ("ai_assistance", "ai_assist_quality"):
        _module(client, admin, owner, key)
    _product(client, headers)
    second = client.post("/api/products", headers=headers, json={
        "name": "Tea", "identifier_value": "MENU-2", "selling_price": 50,
    }).json()["data"]
    db_session.add(ProductIdentifier(tenant_id=owner["tenant"]["id"], product_id=second["id"],
                                    identifier_type="sku", identifier_value="menu-1"))
    db_session.commit()
    warnings = _ask(client, headers, "Check data quality warnings").json()["data"]
    assert warnings["workflow"] == "products"
    assert [row[:4] for row in warnings["table"]["rows"]] == [["menu-1", "Shared identifier", "Warning", "2 active products"]]
    critical = _ask(client, headers, "Check data quality critical").json()["data"]
    assert critical["table"]["rows"] == []


def test_branch_flag_blocks_existing_ai_proposals_without_blocking_billing(client, db_session, admin_db_session):
    admin = _admin_headers(client, admin_db_session)
    owner = _register_tenant(client)
    headers = _headers(owner)
    for key in ("ai_assistance", "ai_assist_price"):
        _module(client, admin, owner, key)
    _product(client, headers)
    pending = _ask(client, headers, "Price Coffee to 120").json()["data"]
    db_session.add(TenantFeatureFlag(tenant_id=owner["tenant"]["id"], module_key="multi_branch", status="enabled"))
    db_session.commit()
    assert client.get("/api/ai-assist/config", headers=headers).status_code == 403
    assert client.get("/api/ai-assist/turns", headers=headers).status_code == 403
    assert _approval(client, headers, pending).status_code == 403
    assert client.get("/api/products", headers=headers).json()["data"]["items"][0]["selling_price"] == 100


def test_chat_history_groups_messages_and_rejects_another_tenants_chat(client, admin_db_session, monkeypatch):
    monkeypatch.setattr(provider, "text_available", lambda: False)
    admin = _admin_headers(client, admin_db_session)
    owner = _register(client, "chat-owner@example.test", "Chat Shop")
    other = _register(client, "chat-other@example.test", "Other Shop")
    for account in (owner, other):
        _module(client, admin, account, "ai_assistance")
    headers = _headers(owner)
    first = _ask(client, headers, "Help").json()["data"]
    second = _ask(client, headers, "Show me what I can do").json()["data"]
    assert first["conversation_id"] != second["conversation_id"]
    assert first["question"] == "Help"
    assert first["question_at"] <= first["answered_at"]
    payload = {"message": "Help", "conversation_id": first["conversation_id"]}
    assert client.post("/api/ai-assist/turns", headers=_headers(other), json=payload).status_code == 404
    continued = client.post("/api/ai-assist/turns", headers=headers, json=payload).json()["data"]
    assert continued["conversation_id"] == first["conversation_id"]
    history = client.get("/api/ai-assist/turns", headers=headers)
    assert history.headers["cache-control"] == "no-store"
    assert [entry["id"] for entry in history.json()["data"]] == [continued["id"], second["id"], first["id"]]
    assert client.get("/api/ai-assist/turns", headers=_headers(other)).json()["data"] == []
    refusal = _ask(client, headers, "Tell me a joke").json()["data"]
    assert refusal["question"] is None


@pytest.mark.parametrize("chart", ["bar", "line", "pie", "donut"])
def test_report_charts_persist_typed_points(chart):
    from app.modules.ai_assist.insights import table

    intent = provider.interpret(f"Report by category last month as a {chart} chart")
    assert intent.kind == "report"
    assert intent.chart == chart
    rendered = table(["Category", "Sales"], [["Coffee", 100], ["Tea", 20]], chart_column=1, chart_type=intent.chart)["chart"]
    assert rendered["type"] == chart
    assert rendered["points"] == [{"label": "Coffee", "value": 100}, {"label": "Tea", "value": 20}]


@pytest.mark.parametrize(("module", "content", "expected"), [
    ("customers", b"Customer Name,Phone\nAna,001234567\n", ("Ana", "001234567")),
    ("inventory", b"Item Code,Stock\nMENU-1,12\n", ("MENU-1", None, None, None, "12")),
])
def test_template_export_is_scoped_and_review_only(client, db_session, admin_db_session, module, content, expected):
    from app.modules.ai_assist import template_import

    admin = _admin_headers(client, admin_db_session)
    owner = _register(client, "template-owner@example.test", "Template Shop")
    other = _register(client, "template-other@example.test", "Other Shop")
    headers = _headers(owner)
    for account in (owner, other):
        _module(client, admin, account, "ai_assistance")
        _module(client, admin, account, module)
        _module(client, admin, account, f"ai_assist_import_{module}")
    _product(client, headers)
    upload = client.post(f"/api/ai-assist/import-previews/{module}", headers=headers,
                         files={"file": ("import.csv", content, "text/csv")})
    assert upload.status_code == 200, upload.text
    turn = upload.json()["data"]
    assert turn["template_preview"] == module
    assert turn["status"] == "answered"
    assert _approval(client, headers, turn).status_code == 409
    endpoint = f"/api/ai-assist/turns/{turn['id']}/export"
    assert client.get(endpoint, params={"format": "xlsx"}, headers=_headers(other)).status_code == 404
    assert client.get(endpoint, params={"format": "pdf"}, headers=headers).status_code == 422
    xlsx = client.get(endpoint, params={"format": "xlsx"}, headers=headers)
    assert xlsx.status_code == 200, xlsx.text
    rows = list(load_workbook(BytesIO(xlsx.content)).active.values)
    columns = template_import.CUSTOMER_COLUMNS if module == "customers" else template_import.INVENTORY_COLUMNS
    assert rows[0] == tuple(columns)
    assert rows[1][:len(expected)] == expected
    saved = db_session.get(AiAssistTurn, turn["id"])
    saved.created_at = utc_now() - schedule.TEMPLATE_RETENTION - timedelta(minutes=1)
    db_session.commit()
    assert client.get(endpoint, params={"format": "xlsx"}, headers=headers).status_code == 404
    assert client.get("/api/ai-assist/turns", headers=headers).json()["data"] == []
    assert schedule.expire_review_content(db_session) == 1


@pytest.mark.parametrize(("suggested_amount", "expected"), [("120", "price"), ("200", "blocked")])
def test_multilingual_price_intent_requires_amount_in_request(monkeypatch, suggested_amount, expected):
    monkeypatch.setattr(provider, "text_available", lambda: True)
    candidate = provider.Intent(kind="price", product="Coffee", amount=suggested_amount, locale="ta")
    monkeypatch.setattr(provider, "_post", lambda *args, **kwargs: {
        "status": "completed", "output": [{"type": "message", "content": [
            {"type": "output_text", "text": candidate.model_dump_json()},
        ]}],
    })
    intent = provider.interpret("Coffee விலையை 120 ஆக மாற்று.")
    assert intent.kind == expected
    assert intent.locale == "ta"


@pytest.mark.parametrize(("extension", "attachment_type"), [(".pdf", "input_file"), (".png", "input_image")])
def test_pdf_and_image_exports_to_menu_review_with_stub_provider(monkeypatch, extension, attachment_type):
    from PIL import Image
    from pypdf import PdfWriter

    from app.modules.ai_assist import documents, menu_import

    content = BytesIO()
    if extension == ".pdf":
        writer = PdfWriter()
        writer.add_blank_page(width=50, height=50)
        writer.write(content)
    else:
        Image.new("RGB", (20, 20), "white").save(content, format="PNG")

    def extract(model, name, payload, prompt, **options):
        assert payload[0]["content"][0]["type"] == attachment_type
        return model(rows=[{"source": "Page 1", "name": "Coffee", "selling_price": "45"}])

    monkeypatch.setattr(documents, "text_available", lambda: True)
    monkeypatch.setattr(documents, "_structured_response", extract)
    rows = menu_import.read(extension, content.getvalue())
    assert rows[0]["source"] == "Page 1"
    assert rows[0]["values"]["selling_price"] == "45"
    assert rows[0]["values"]["identifier_value"] == ""


def _confirm_revision(client, headers, turn, key):
    return client.post(f"/api/ai-assist/turns/{turn['id']}/confirm", headers=headers,
                       json={"confirm": True, "revision": turn[key]["revision"]})


def test_menu_upload_requires_valid_review_and_keeps_existing_products_by_default(client, admin_db_session):
    owner = _register_tenant(client)
    headers = _headers(owner)
    admin = _admin_headers(client, admin_db_session)
    for key in ("ai_assistance", "ai_assist_import_products"):
        _module(client, admin, owner, key)
    _product(client, headers)
    csv = b"Product Name,Identifier (PID/SKU),Selling Price,Tax %\nCoffee,MENU-1,200,0\nTea,TEA-1,,0\n"
    uploaded = client.post("/api/ai-assist/imports/menu", headers=headers, files={"file": ("menu.csv", csv, "text/csv")})
    assert uploaded.status_code == 200, uploaded.text
    turn = uploaded.json()["data"]
    assert turn["import"]["rows"][0]["include"] is False
    assert turn["import"]["blocked"] == 1
    assert _confirm_revision(client, headers, turn, "import").status_code == 409
    row = turn["import"]["rows"][1]
    assert row["missing_fields"] == ["selling_price"]
    changed = client.put(f"/api/ai-assist/imports/menu/{turn['id']}", headers=headers, json={
        "revision": turn["import"]["revision"], "rows": [{"row": row["row"], "include": True,
                                                           "values": {**row["values"], "selling_price": "50"}}],
    })
    assert changed.status_code == 200, changed.text
    revised = changed.json()["data"]
    template = client.get(f"/api/ai-assist/imports/menu/{turn['id']}/template", headers=headers)
    assert list(load_workbook(BytesIO(template.content)).active.values)[0][:3] == ("Product Name", "Identifier (PID/SKU)", "Category")
    assert _confirm_revision(client, headers, turn, "import").status_code == 409
    accepted = _confirm_revision(client, headers, revised, "import")
    assert accepted.status_code == 200, accepted.text
    outcome = accepted.json()["data"]["import_result"]
    assert (outcome["created"], outcome["updated"]) == (1, 0)
    assert outcome["rows"] == [{"row": row["row"], "code": row["values"]["identifier_value"], "outcome": "created"}]
    assert _confirm_revision(client, headers, revised, "import").status_code == 200
    current = client.get("/api/products", headers=headers).json()["data"]["items"]
    assert {item["name"]: item["selling_price"] for item in current} == {"Coffee": 100, "Tea": 50}


def test_receipt_reconciles_and_receives_stock_once(client, admin_db_session):
    owner = _register_tenant(client)
    headers = _headers(owner)
    set_tenant_plan(client, admin_db_session, owner["tenant"]["id"], "advance")
    admin = _admin_headers(client, admin_db_session)
    for key in ("ai_assistance", "ai_assist_procurement"):
        _module(client, admin, owner, key)
    _create_vendor(client, headers)
    item = _product(client, headers)
    bill = (b"Supplier,Invoice Number,Invoice Date,Invoice Total,Product Code,Quantity,Unit Cost,Tax %,Discount,Unit\n"
            b"Global Supplies Co,INV-1042,2026-12-30,3500,MENU-1,100,35,0,0,pcs\n")
    uploaded = client.post("/api/ai-assist/imports/purchase", headers=headers, files={"file": ("purchase.csv", bill, "text/csv")})
    assert uploaded.status_code == 200, uploaded.text
    turn = uploaded.json()["data"]
    assert turn["purchase"]["ready"] is True
    assert _inventory_row(client, headers, item["id"])["quantity"] == 0
    received = _confirm_revision(client, headers, turn, "purchase")
    assert received.status_code == 200, received.text
    assert received.json()["data"]["purchase_result"]["total"] == 3500
    assert _confirm_revision(client, headers, turn, "purchase").status_code == 200
    assert _inventory_row(client, headers, item["id"])["quantity"] == 100


def test_report_export_is_scoped_and_uses_snapshot(client, admin_db_session):
    owner = _register(client, "reports-a@example.test")
    other = _register(client, "reports-b@example.test")
    admin = _admin_headers(client, admin_db_session)
    for tenant in (owner, other):
        _module(client, admin, tenant, "ai_assistance")
        _module(client, admin, tenant, "ai_assist_report")
    headers = _headers(owner)
    answer = _ask(client, headers, "Report by day today")
    assert answer.status_code == 200, answer.text
    report = answer.json()["data"]
    path = f"/api/ai-assist/turns/{report['id']}/export"
    assert client.get(path, params={"format": "xlsx"}, headers=_headers(other)).status_code == 404
    output = client.get(path, params={"format": "xlsx"}, headers=headers)
    assert output.status_code == 200
    assert tuple(report["table"]["headers"]) in list(load_workbook(BytesIO(output.content)).active.values)
    assert client.get(path, params={"format": "pdf"}, headers=headers).content.startswith(b"%PDF-")
    usage = client.get(f"/api/admin/customers/{owner['tenant']['id']}/ai-assist/usage", headers=admin)
    assert usage.json()["data"]["capabilities"] == {"report": 1}


def test_summary_schedule_needs_confirmation_and_is_single_delivery(client, db_session, admin_db_session, monkeypatch):
    owner = _register_tenant(client)
    headers = _headers(owner)
    admin = _admin_headers(client, admin_db_session)
    _module(client, admin, owner, "ai_assistance")
    _module(client, admin, owner, "ai_assist_daily")
    answer = _ask(client, headers, "Daily summary at 20:00")
    assert answer.status_code == 200, answer.text
    turn = answer.json()["data"]
    future = utc_now() + timedelta(days=1)
    assert schedule.run_due(db_session, service.allow_scheduled_summary, future)["delivered"] == 0
    result = _approval(client, headers, turn)
    assert result.status_code == 200, result.text
    monkeypatch.setattr(schedule, "utc_now", lambda: future)
    monkeypatch.setenv("CRON_SECRET", "test-cron-secret")
    cron_headers = {"Authorization": "Bearer test-cron-secret"}
    path = "/api/internal/cron/subscription-check"
    assert client.get(path, headers=cron_headers).json()["data"]["ai_assist"]["delivered"] == 1
    assert client.get(path, headers=cron_headers).json()["data"]["ai_assist"]["delivered"] == 0
    assert any(item["message"] == "Daily business summary" for item in client.get("/api/ai-assist/turns", headers=headers).json()["data"])


def test_recommendation_uses_recorded_cost_without_writing_price(client, admin_db_session):
    owner = _register_tenant(client)
    headers = _headers(owner)
    admin = _admin_headers(client, admin_db_session)
    for key in ("ai_assistance", "ai_assist_recommend", "ai_assist_price"):
        _module(client, admin, owner, key)
    product = _product(client, headers, price=160)
    assert client.put(f"/api/products/{product['id']}", headers=headers, json={"cost_price": 96}).status_code == 200
    response = _ask(client, headers, "Recommend price for Coffee at 45%")
    assert response.status_code == 200, response.text
    recommendation = response.json()["data"]
    assert recommendation["status"] == "answered"
    assert recommendation["suggestions"] == ["Price MENU-1 to 174.55"]
    assert client.get("/api/products", headers=headers).json()["data"]["items"][0]["selling_price"] == 160


def test_bulk_price_review_applies_only_selected_category_products(client, admin_db_session):
    owner = _register_tenant(client)
    headers = _headers(owner)
    admin = _admin_headers(client, admin_db_session)
    for key in ("ai_assistance", "ai_assist_price"):
        _module(client, admin, owner, key)
    category = client.post("/api/categories", headers=headers, json={"name": "Pizza"})
    assert category.status_code == 200, category.text
    item = _product(client, headers, name="Cheese Pizza", price=200)
    assert client.put(f"/api/products/{item['id']}", headers=headers, json={"category_id": category.json()["data"]["id"]}).status_code == 200
    response = _ask(client, headers, "Increase Pizza prices by 10%")
    assert response.status_code == 200, response.text
    turn = response.json()["data"]
    assert turn["import"]["price_only"]
    assert turn["import"]["rows"][0]["values"]["selling_price"] == "220.00"
    assert client.get("/api/products", headers=headers).json()["data"]["items"][0]["selling_price"] == 200
    result = _confirm_revision(client, headers, turn, "import")
    assert result.status_code == 200, result.text
    assert client.get("/api/products", headers=headers).json()["data"]["items"][0]["selling_price"] == 220
