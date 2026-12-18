"""Billing layouts and Multiple GST billing: the GST arithmetic (shared with the web till's
preview), signup's default layout, the admin portal's switch, and what a Multiple GST bill
stores, prints, exports and refunds. Simple-layout bills must come out exactly as before."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.gst import compute_bill, resolve_supply, shop_state_code
from app.core.security import hash_password
from app.models.sales import Invoice
from app.models_admin.admin_user import AdminUser
from app.models_admin.audit_log import AdminAuditLog
from app.modules.invoice_designer.document_data import build_invoice_data
from tests.conftest import register_and_activate_standalone

CASES_FILE = Path(__file__).resolve().parents[2] / "billing-app" / "src" / "features" / "pos" / "lib" / "gstCases.json"
SHOP_GSTIN = "33AAAAA0000A1Z5"  # Tamil Nadu


# ---- the arithmetic ----

@pytest.mark.parametrize("case", json.loads(CASES_FILE.read_text(encoding="utf-8")), ids=lambda c: c["name"])
def test_gst_bill_matches_shared_cases(case: dict) -> None:
    """The same cases the web till's gstCalc.ts is tested against, so both give the same paise."""
    given = case["input"]
    bill = compute_bill(
        [(line["unit_price"], line["quantity"], line["rate"]) for line in given["lines"]],
        discount_type=given["discount_type"],
        discount_value=given["discount_value"],
        prices_include_tax=given["prices_include_tax"],
        supply_type=given["supply_type"],
    )
    from dataclasses import asdict

    assert asdict(bill) == case["expected"]


def test_mixed_rates_same_state_worked_example() -> None:
    bill = compute_bill([(100, 1, 5), (500, 1, 18), (200, 1, 12)], discount_type=None, discount_value=0,
                        prices_include_tax=False, supply_type="intra")
    assert (bill.taxable, bill.cgst, bill.sgst, bill.igst, bill.total) == (800.0, 59.5, 59.5, 0.0, 919.0)
    assert [(row.rate, row.taxable, row.tax) for row in bill.breakdown] == [(5, 100, 5), (12, 200, 24), (18, 500, 90)]


def test_inclusive_price_keeps_the_total_and_splits_equally() -> None:
    bill = compute_bill([(266.5, 1, 5)], discount_type=None, discount_value=0, prices_include_tax=True, supply_type="intra")
    assert (bill.taxable, bill.cgst, bill.sgst, bill.total) == (253.8, 6.35, 6.35, 266.5)


def test_discount_shares_always_add_up() -> None:
    bill = compute_bill([(33.33, 1, 5), (33.33, 1, 12), (33.34, 1, 18)], discount_type="flat", discount_value=10,
                        prices_include_tax=False, supply_type="intra")
    assert round(sum(line.discount for line in bill.lines), 2) == 10.0
    assert round(sum(line.taxable for line in bill.lines), 2) == bill.taxable == 90.0


def test_supply_type_from_states() -> None:
    assert shop_state_code(SHOP_GSTIN, None) == "33"
    assert shop_state_code(None, "Tamil Nadu") == "33"
    assert resolve_supply("33", "33") == ("intra", "33")
    assert resolve_supply("33", "29") == ("inter", "29")
    assert resolve_supply("33", None) == ("intra", "33")
    assert resolve_supply(None, "29") == ("intra", "29")  # shop's state unknown: never guess IGST
    assert resolve_supply("33", "33", "inter") == ("inter", "33")


# ---- helpers ----

def _register(client: TestClient, email: str = "owner@agro.test", business_type: str = "retail", billing_layout: str | None = "multi_gst") -> dict:
    return register_and_activate_standalone(client, {
        "company_name": "Agro Centre",
        "legal_name": "Agro Centre",
        "email": email,
        "phone": "+919000000901",
        "password": "StrongPass!123",
        "first_name": "Ada",
        "last_name": "Lovelace",
        "country": "IN",
        "currency": "INR",
        "timezone": "Asia/Kolkata",
        "business_type": business_type,
        "billing_layout": billing_layout,
    })


def _headers(owner: dict) -> dict:
    return {"Authorization": f"Bearer {owner['access_token']}"}


def _shop(client: TestClient, **settings) -> tuple[dict, dict]:
    owner = _register(client)
    headers = _headers(owner)
    response = client.put("/api/settings", json={"gst_number": SHOP_GSTIN, **settings}, headers=headers)
    assert response.status_code == 200, response.text
    return owner, headers


def _product(client: TestClient, headers: dict, code: str, price: float, rate: float) -> str:
    response = client.post("/api/products", json={
        "name": f"Item {code}", "identifier_value": code, "selling_price": price, "tax_rate_percent": rate,
    }, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["data"]["id"]


def _bill(client: TestClient, headers: dict, lines: list[tuple[str, float]], **extra) -> tuple[int, dict]:
    response = client.post("/api/invoices", json={
        "lines": [{"product_id": pid, "quantity": qty} for pid, qty in lines],
        "payment_method": "cash",
        **extra,
    }, headers=headers)
    return response.status_code, response.json()


def _three_rate_cart(client: TestClient, headers: dict) -> list[tuple[str, float]]:
    return [
        (_product(client, headers, "NPK", 100, 5), 1),
        (_product(client, headers, "SPRAY", 500, 18), 1),
        (_product(client, headers, "DRIP", 200, 12), 1),
    ]


def _admin_headers(client: TestClient, admin_db_session: Session, role: str = "super_admin") -> dict:
    admin = AdminUser(first_name="Riya", last_name="Nair", email=f"{role}@revgeniq.com",
                      password_hash=hash_password("AdminPass!123"), role=role, status="active")
    admin_db_session.add(admin)
    admin_db_session.commit()
    login = client.post("/api/admin/auth/login", json={"email": admin.email, "password": "AdminPass!123"})
    return {"Authorization": f"Bearer {login.json()['data']['access_token']}"}


# ---- signup default and who can change the layout ----

def test_signup_picks_the_layout_from_the_business_type(client: TestClient) -> None:
    retail = _register(client, "retail@shop.test", "retail", billing_layout=None)
    food = register_and_activate_standalone(client, {
        "company_name": "Cafe", "legal_name": "Cafe", "email": "cafe@shop.test", "phone": "+919000000902",
        "password": "StrongPass!123", "first_name": "A", "last_name": "B", "country": "IN", "currency": "INR",
        "timezone": "Asia/Kolkata", "business_type": "restaurant", "billing_layout": None,
    })
    for owner, expected in ((retail, "multi_gst"), (food, "simple")):
        prefs = client.get("/api/settings/business-preferences", headers=_headers(owner)).json()["data"]
        assert prefs["billing_layout"] == expected


def test_shop_cannot_change_its_own_layout(client: TestClient) -> None:
    owner, headers = _shop(client)
    response = client.put("/api/settings", json={"billing_layout": "simple", "prices_include_tax": True}, headers=headers)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["billing_layout"] == "multi_gst"  # ignored: only the admin portal sets it
    assert data["prices_include_tax"] is True  # the owner's own setting


def test_admin_switches_layout_with_audit_and_notification(client: TestClient, admin_db_session: Session) -> None:
    owner, headers = _shop(client)
    tenant_id = owner["tenant"]["id"]
    admin = _admin_headers(client, admin_db_session)

    response = client.put(f"/api/admin/customers/{tenant_id}/billing-layout",
                          json={"billing_layout": "simple", "reason": "Restaurant"}, headers=admin)
    assert response.status_code == 200, response.text
    prefs = client.get("/api/settings/business-preferences", headers=headers).json()["data"]
    assert prefs["billing_layout"] == "simple"
    log = admin_db_session.query(AdminAuditLog).filter(AdminAuditLog.action == "tenant.billing_layout_changed").one()
    assert log.target_id == tenant_id
    titles = [n["title"] for n in client.get("/api/notifications", headers=headers).json()["data"]["items"]]
    assert "Billing screen changed to Simple Billing" in titles

    listed = client.get("/api/admin/features/customers", headers=admin).json()["data"]
    assert next(c for c in listed if c["tenant_id"] == tenant_id)["billing_layout"] == "simple"

    assert client.put(f"/api/admin/customers/{tenant_id}/billing-layout", json={"billing_layout": "fancy"},
                      headers=admin).status_code == 422
    support = _admin_headers(client, admin_db_session, role="support")
    assert client.put(f"/api/admin/customers/{tenant_id}/billing-layout", json={"billing_layout": "multi_gst"},
                      headers=support).status_code == 403


def test_layouts_are_per_shop(client: TestClient, admin_db_session: Session) -> None:
    first = _register(client, "one@shop.test")
    second = register_and_activate_standalone(client, {
        "company_name": "Two", "legal_name": "Two", "email": "two@shop.test", "phone": "+919000000903",
        "password": "StrongPass!123", "first_name": "A", "last_name": "B", "country": "IN", "currency": "INR",
        "timezone": "Asia/Kolkata", "billing_layout": "multi_gst",
    })
    admin = _admin_headers(client, admin_db_session)
    client.put(f"/api/admin/customers/{first['tenant']['id']}/billing-layout", json={"billing_layout": "simple"}, headers=admin)
    layouts = [client.get("/api/settings/business-preferences", headers=_headers(o)).json()["data"]["billing_layout"]
               for o in (first, second)]
    assert layouts == ["simple", "multi_gst"]


# ---- Multiple GST bills ----

def test_mixed_rate_bill_same_state(client: TestClient) -> None:
    owner, headers = _shop(client)
    status, body = _bill(client, headers, _three_rate_cart(client, headers))
    assert status == 200, body
    invoice = body["data"]
    assert invoice["supply_type"] == "intra"
    assert invoice["place_of_supply"] == "33"
    assert (invoice["subtotal"], invoice["taxable_amount"], invoice["tax_amount"], invoice["total_amount"]) == (800, 800, 119, 919)
    assert (invoice["cgst_amount"], invoice["sgst_amount"], invoice["igst_amount"]) == (59.5, 59.5, 0)
    assert [(r["rate"], r["taxable_amount"], r["cgst_amount"], r["sgst_amount"]) for r in invoice["gst_breakdown"]] == [
        (5, 100, 2.5, 2.5), (12, 200, 12, 12), (18, 500, 45, 45),
    ]
    items = {item["unit_price"]: item for item in invoice["items"]}
    assert (items[500]["tax_rate_percent"], items[500]["taxable_amount"], items[500]["cgst_amount"]) == (18, 500, 45)


def test_customer_in_another_state_gets_igst_unless_overridden(client: TestClient) -> None:
    owner, headers = _shop(client)
    cart = _three_rate_cart(client, headers)
    buyer = client.post("/api/customers", json={"name": "Bengaluru Agro", "gstin": "29abcde1234f1z5"}, headers=headers)
    assert buyer.status_code == 200, buyer.text
    assert buyer.json()["data"]["gstin"] == "29ABCDE1234F1Z5"
    buyer_id = buyer.json()["data"]["id"]

    status, body = _bill(client, headers, cart, customer_id=buyer_id)
    assert status == 200, body
    invoice = body["data"]
    assert (invoice["supply_type"], invoice["place_of_supply"], invoice["customer_gstin"]) == ("inter", "29", "29ABCDE1234F1Z5")
    assert (invoice["cgst_amount"], invoice["sgst_amount"], invoice["igst_amount"], invoice["total_amount"]) == (0, 0, 119, 919)

    status, body = _bill(client, headers, cart, customer_id=buyer_id, supply_type="intra")
    assert body["data"]["supply_type"] == "intra" and body["data"]["cgst_amount"] == 59.5


def test_inclusive_prices_take_tax_out(client: TestClient) -> None:
    owner, headers = _shop(client, prices_include_tax=True)
    urea = _product(client, headers, "UREA", 266.5, 5)
    status, body = _bill(client, headers, [(urea, 1)])
    invoice = body["data"]
    assert invoice["prices_include_tax"] is True
    assert (invoice["subtotal"], invoice["taxable_amount"], invoice["tax_amount"], invoice["total_amount"]) == (266.5, 253.8, 12.7, 266.5)
    assert (invoice["cgst_amount"], invoice["sgst_amount"]) == (6.35, 6.35)


def test_discount_and_decimal_quantity(client: TestClient) -> None:
    owner, headers = _shop(client)
    urea = _product(client, headers, "UREA", 5.64, 5)
    chlor = _product(client, headers, "CHLOR", 0.44, 18)
    status, body = _bill(client, headers, [(urea, 12.5), (chlor, 500)], discount_type="percent", discount_value=10)
    invoice = body["data"]
    assert (invoice["subtotal"], invoice["discount_amount"], invoice["taxable_amount"]) == (290.5, 29.05, 261.45)
    assert (invoice["tax_amount"], invoice["total_amount"]) == (38.82, 300.27)


def test_bill_wide_tax_percent_is_refused(client: TestClient) -> None:
    owner, headers = _shop(client)
    status, body = _bill(client, headers, [(_product(client, headers, "A", 100, 5), 1)], tax_percentage=18)
    assert status == 400
    assert "own rate" in body["detail"]


def test_simple_layout_is_unchanged(client: TestClient) -> None:
    owner = _register(client, billing_layout="simple")
    headers = _headers(owner)
    client.put("/api/settings", json={"gst_number": SHOP_GSTIN}, headers=headers)
    product = _product(client, headers, "W", 1000, 5)
    status, body = _bill(client, headers, [(product, 1)], discount_type="flat", discount_value=100, tax_percentage=18)
    invoice = body["data"]
    assert (invoice["taxable_amount"], invoice["tax_amount"], invoice["total_amount"]) == (900, 162, 1062)
    assert invoice["supply_type"] is None and invoice["gst_breakdown"] == []
    assert invoice["items"][0]["taxable_amount"] is None


def test_bad_gstin_is_refused(client: TestClient) -> None:
    owner, headers = _shop(client)
    response = client.post("/api/customers", json={"name": "X", "gstin": "99NOTAGSTIN"}, headers=headers)
    assert response.status_code == 422


# ---- what a Multiple GST bill prints, exports and refunds ----

def test_invoice_document_carries_the_split(client: TestClient, db_session: Session) -> None:
    owner, headers = _shop(client)
    status, body = _bill(client, headers, _three_rate_cart(client, headers))
    invoice = db_session.get(Invoice, body["data"]["id"])
    data = build_invoice_data(invoice, db_session)
    assert data.supply_type == "intra"
    assert (data.totals["taxable"], data.totals["cgst"], data.totals["sgst"], data.totals["igst"]) == (800, 59.5, 59.5, 0)
    assert [row["rate"] for row in data.gst_breakdown] == [5, 12, 18]
    assert data.items[0].values["tax"] == "5.00 (5%)"

    pdf = client.get(f"/api/invoices/{invoice.id}/pdf", headers=headers)
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_export_has_gst_columns(client: TestClient) -> None:
    owner, headers = _shop(client)
    _bill(client, headers, _three_rate_cart(client, headers))
    response = client.get("/api/invoices/export?format=csv", headers=headers)
    assert response.status_code == 200
    header, row = response.text.strip().splitlines()[:2]
    assert header.endswith("Taxable Value,CGST,SGST,IGST,Customer GSTIN")
    assert row.split(",")[-5:-1] == ["800.00", "59.50", "59.50", "0.00"]


def test_return_on_inclusive_bill_adds_up(client: TestClient) -> None:
    owner, headers = _shop(client, prices_include_tax=True)
    urea = _product(client, headers, "UREA", 266.5, 5)
    spray = _product(client, headers, "SPRAY", 1450, 5)
    status, body = _bill(client, headers, [(urea, 2), (spray, 1)], discount_type="flat", discount_value=50)
    invoice = body["data"]
    urea_line = next(i for i in invoice["items"] if i["product_id"] == urea)

    response = client.post(f"/api/invoices/{invoice['id']}/returns", json={
        "lines": [{"invoice_item_id": urea_line["id"], "quantity": 1, "inventory_action": "return_to_stock"}],
        "refund_method": "cash",
    }, headers=headers)
    assert response.status_code == 200, response.text
    ret = response.json()["data"]
    assert ret["refund_amount"] == round(urea_line["line_total"] / 2, 2)
    parts = ret["subtotal_amount"] - ret["discount_adjustment"] + ret["tax_adjustment"]
    assert abs(parts - ret["refund_amount"]) <= 0.01
    assert ret["tax_adjustment"] == round(urea_line["tax_amount"] / 2, 2)


def test_return_carries_the_bills_supply_and_splits_its_tax(client: TestClient, db_session: Session) -> None:
    from app.models.returns import Return
    from app.modules.invoice_designer.document_data import build_return_data

    owner, headers = _shop(client)
    cart = _three_rate_cart(client, headers)
    buyer = client.post("/api/customers", json={"name": "Bengaluru Agro", "state_code": "29"}, headers=headers).json()["data"]
    status, body = _bill(client, headers, cart, customer_id=buyer["id"])
    assert status == 200, body
    invoice = body["data"]
    spray = next(i for i in invoice["items"] if i["tax_rate_percent"] == 18)

    response = client.post(f"/api/invoices/{invoice['id']}/returns", json={
        "lines": [{"invoice_item_id": spray["id"], "quantity": 1, "inventory_action": "return_to_stock"}],
        "refund_method": "cash",
    }, headers=headers)
    assert response.status_code == 200, response.text
    ret = response.json()["data"]
    assert ret["supply_type"] == "inter"
    assert (ret["subtotal_amount"], ret["tax_adjustment"], ret["refund_amount"]) == (500, 90, 590)

    doc = build_return_data(db_session.get(Return, ret["id"]), db_session.get(Invoice, invoice["id"]), db_session)
    assert (doc.totals["taxable"], doc.totals["cgst"], doc.totals["sgst"], doc.totals["igst"]) == (500, 0, 0, 90)


def test_table_bill_takes_the_cashiers_tax_type(client: TestClient, db_session: Session) -> None:
    from app.models.feature_flag import TenantFeatureFlag
    from tests.test_restaurant import RESTAURANT_MODULES

    owner = _register(client, email="owner@dhaba.test", business_type="restaurant")
    for key in RESTAURANT_MODULES:
        db_session.add(TenantFeatureFlag(tenant_id=owner["tenant"]["id"], module_key=key, status="enabled"))
    db_session.commit()
    headers = _headers(owner)
    assert client.put("/api/settings", json={"gst_number": SHOP_GSTIN}, headers=headers).status_code == 200
    meals = _product(client, headers, "MEALS", 200, 5)
    table = client.post("/api/restaurant/tables", json={"name": "T1", "seats": 4}, headers=headers).json()["data"]
    order = client.post("/api/restaurant/orders", json={
        "order_type": "dine_in", "table_id": table["id"], "items": [{"product_id": meals, "quantity": 2}],
    }, headers=headers)
    assert order.status_code == 200, order.text

    billed = client.post(f"/api/restaurant/orders/{order.json()['data']['id']}/bill",
                         json={"payment_method": "cash", "supply_type": "inter"}, headers=headers)
    assert billed.status_code == 200, billed.text
    invoice = client.get(f"/api/invoices/{billed.json()['data']['invoice_id']}", headers=headers).json()["data"]
    assert (invoice["supply_type"], invoice["igst_amount"], invoice["cgst_amount"], invoice["total_amount"]) == ("inter", 20, 0, 420)


def test_open_table_order_shows_what_the_bill_will_be(client: TestClient, db_session: Session) -> None:
    from app.models.feature_flag import TenantFeatureFlag
    from tests.test_restaurant import RESTAURANT_MODULES

    owner = _register(client, email="owner@mess.test", business_type="restaurant")
    for key in RESTAURANT_MODULES:
        db_session.add(TenantFeatureFlag(tenant_id=owner["tenant"]["id"], module_key=key, status="enabled"))
    db_session.commit()
    headers = _headers(owner)
    client.put("/api/settings", json={"gst_number": SHOP_GSTIN, "prices_include_tax": True}, headers=headers)
    thali = _product(client, headers, "THALI", 105, 5)
    table = client.post("/api/restaurant/tables", json={"name": "T2", "seats": 4}, headers=headers).json()["data"]
    order = client.post("/api/restaurant/orders", json={
        "order_type": "dine_in", "table_id": table["id"], "items": [{"product_id": thali, "quantity": 2}],
    }, headers=headers).json()["data"]
    # MRP-style prices: the GST is inside the 210, not added to it.
    assert order["totals"] == {"subtotal": 200, "tax_amount": 10, "total": 210, "item_count": 1}
    board = client.get("/api/restaurant/layout", headers=headers).json()["data"]
    assert board[0]["tables"][0]["active_order_total"] == 210

    billed = client.post(f"/api/restaurant/orders/{order['id']}/bill", json={"payment_method": "cash"}, headers=headers)
    invoice = client.get(f"/api/invoices/{billed.json()['data']['invoice_id']}", headers=headers).json()["data"]
    assert (invoice["total_amount"], invoice["cgst_amount"], invoice["sgst_amount"]) == (210, 5, 5)
