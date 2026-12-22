"""Units & Loose Items and Batch & Expiry — products sold by kg with packs, stock kept per expiry
date, sold earliest-expiry first, put back where it came from, and alerted before it expires."""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import get_args

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.units import UNITS, Unit, parse_expiry_date, parse_unit, parse_yes_no, unit_label_for_documents
from app.models.feature_flag import TenantFeatureFlag
from app.models.sales import InvoiceItem
from app.modules.invoice_designer.document_data import _invoice_item_value
from tests.conftest import set_tenant_plan
from tests.test_inventory import _headers, _register
from tests.test_inventory_import import _csv_bytes, _upload_csv

TODAY = datetime.now(timezone.utc).date()


def _day(offset: int) -> str:
    return (TODAY + timedelta(days=offset)).isoformat()


def _shop(
    client: TestClient,
    admin_db_session: Session,
    db_session: Session,
    *,
    modules: tuple[str, ...] = ("units_of_measure", "batch_expiry"),
    email: str = "owner@fert.test",
) -> dict:
    """A shop on the plan with inventory and purchases, offered the given modules."""
    owner = _register(client, email)
    set_tenant_plan(client, admin_db_session, owner["tenant"]["id"], "advance")
    for key in modules:
        db_session.add(TenantFeatureFlag(tenant_id=owner["tenant"]["id"], module_key=key, status="enabled"))
    db_session.commit()
    return _headers(owner["access_token"])


def _product(client: TestClient, headers: dict, **overrides) -> dict:
    payload = {"name": "Urea", "identifier_value": "UREA", "cost_price": 24.0, "selling_price": 30.0}
    payload.update(overrides)
    response = client.post("/api/products", json=payload, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _add(client: TestClient, headers: dict, product_id: str, quantity: float, expiry: str | None = None):
    body = {"movement_type": "add", "quantity": quantity, "reason": "purchase"}
    if expiry:
        body["expiry_date"] = expiry
    return client.post(f"/api/inventory/{product_id}/adjust", json=body, headers=headers)


def _sell(client: TestClient, headers: dict, product_id: str, quantity: float) -> dict:
    response = client.post(
        "/api/invoices",
        json={"lines": [{"product_id": product_id, "quantity": quantity}], "payment_method": "cash"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _batches(client: TestClient, headers: dict, product_id: str) -> dict[str | None, float]:
    response = client.get(f"/api/inventory/{product_id}/batches", headers=headers)
    assert response.status_code == 200, response.text
    return {b["expiry_date"]: b["quantity"] for b in response.json()["data"]}


def _stock(client: TestClient, headers: dict, product_id: str) -> dict:
    items = client.get("/api/inventory", params={"page_size": 100}, headers=headers).json()["data"]["items"]
    return next(i for i in items if i["product_id"] == product_id)


# ---------- Units & Loose Items ----------


def test_product_unit_and_pack(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session)
    plain = _product(client, headers, name="Sprayer", identifier_value="SPR")
    assert (plain["unit"], plain["pack_label"], plain["pack_size"], plain["track_expiry"]) == ("pcs", None, None, False)

    urea = _product(client, headers, unit="kg", pack_label=" Bag ", pack_size=45)
    assert (urea["unit"], urea["pack_label"], urea["pack_size"]) == ("kg", "Bag", 45)

    # Editing other fields (the Android form doesn't send these) leaves unit and pack alone.
    updated = client.put(f"/api/products/{urea['id']}", json={"selling_price": 31.0}, headers=headers).json()["data"]
    assert (updated["unit"], updated["pack_label"], updated["pack_size"]) == ("kg", "Bag", 45)

    # Clearing the pack's name clears the pack.
    cleared = client.put(f"/api/products/{urea['id']}", json={"pack_label": ""}, headers=headers).json()["data"]
    assert (cleared["pack_label"], cleared["pack_size"]) == (None, None)

    half_pack = client.post(
        "/api/products", json={"name": "DAP", "identifier_value": "DAP", "unit": "kg", "pack_label": "Bag"}, headers=headers
    )
    assert half_pack.status_code == 422
    bad_unit = client.post("/api/products", json={"name": "DAP", "identifier_value": "DAP", "unit": "furlong"}, headers=headers)
    assert bad_unit.status_code == 422


def test_every_unit_can_be_picked_for_a_product_and_billed(
    client: TestClient, admin_db_session: Session, db_session: Session
) -> None:
    headers = _shop(client, admin_db_session, db_session, modules=("units_of_measure",))
    for n, unit in enumerate(UNITS):
        product = _product(client, headers, name=f"Item {unit}", identifier_value=f"U{n}", unit=unit)
        assert product["unit"] == unit

    tiles = _product(client, headers, name="Floor tiles", identifier_value="TILE", unit="sqft", selling_price=60.0)
    assert _add(client, headers, tiles["id"], 500).status_code == 200
    item = _sell(client, headers, tiles["id"], 12.5)["items"][0]
    assert (item["quantity"], item["unit"], item["line_total"]) == (12.5, "sqft", 750.0)
    assert _stock(client, headers, tiles["id"])["quantity"] == 487.5


def test_web_and_server_offer_the_same_units() -> None:
    """billing-app/src/lib/units.ts must list exactly these units, with the same decimal rule."""
    source = (Path(__file__).resolve().parents[2] / "billing-app" / "src" / "lib" / "units.ts").read_text(encoding="utf-8")
    web = {
        m.group(1): m.group(2) == "true"
        for m in re.finditer(r"\{ value: '([a-z]+)',[^}]*decimals: (true|false) \}", source)
    }
    assert web == {key: info["decimals"] for key, info in UNITS.items()}
    assert list(get_args(Unit)) == list(UNITS)


def test_loose_sale_in_kg_is_billed_and_recorded_in_kg(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session, modules=("units_of_measure",))
    urea = _product(client, headers, unit="kg", pack_label="Bag", pack_size=45)
    assert _add(client, headers, urea["id"], 90).status_code == 200

    invoice = _sell(client, headers, urea["id"], 2.5)
    item = invoice["items"][0]
    assert (item["quantity"], item["unit"], item["line_total"]) == (2.5, "kg", 75.0)

    _sell(client, headers, urea["id"], 45)  # one bag
    assert _stock(client, headers, urea["id"])["quantity"] == 42.5
    assert _stock(client, headers, urea["id"])["unit"] == "kg"


def test_invoice_pdf_prints_the_billed_unit() -> None:
    kg = InvoiceItem(product_name="Urea", identifier_value="UREA", quantity=2.5, unit="kg", unit_price=30, line_total=75)
    old = InvoiceItem(product_name="Tea", identifier_value="TEA", quantity=2, unit=None, unit_price=10, line_total=20)
    assert _invoice_item_value(kg, "unit", 2) == "kg"
    assert _invoice_item_value(kg, "qty", 2) == "2.5"
    assert _invoice_item_value(old, "unit", 2) == "pc"
    assert unit_label_for_documents("pcs") == "pc"


def test_spreadsheet_values_are_understood() -> None:
    assert [parse_unit(v) for v in ("Kgs", " nos ", "Litre", "pkt", "furlong")] == ["kg", "pcs", "l", "pack", None]
    assert [parse_unit(v) for v in ("Dozen", "MT", "Quintal", "Sq.  Ft", "square meters", "Tablets", "Hrs", "tin")] == [
        "doz", "tonne", "qtl", "sqft", "sqm", "tab", "hr", "can",
    ]
    # Every unit's own code reads back as itself.
    assert all(parse_unit(code) == code for code in UNITS)
    assert [parse_yes_no(v) for v in ("Yes", "n", "TRUE", "maybe")] == [True, False, True, None]
    assert parse_expiry_date("31/03/2027") == date(2027, 3, 31)
    assert parse_expiry_date("2027-03-31 00:00:00") == date(2027, 3, 31)
    assert parse_expiry_date("02/2028") == date(2028, 2, 29)  # month on the pack → its last day
    assert parse_expiry_date("Mar 2027") == date(2027, 3, 31)
    assert parse_expiry_date("next year") is None


# ---------- Batch & Expiry ----------


def test_stock_in_needs_an_expiry_date_for_tracked_products(
    client: TestClient, admin_db_session: Session, db_session: Session
) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    sprayer = _product(client, headers, name="Sprayer", identifier_value="SPR")

    missing = _add(client, headers, urea["id"], 100)
    assert missing.status_code == 400
    assert "expiry date" in missing.json()["detail"]
    assert _stock(client, headers, urea["id"])["quantity"] == 0

    assert _add(client, headers, urea["id"], 100, _day(90)).status_code == 200
    assert _batches(client, headers, urea["id"]) == {_day(90): 100}

    # Products that don't track expiry are added as before, and have no batches.
    assert _add(client, headers, sprayer["id"], 5).status_code == 200
    assert _batches(client, headers, sprayer["id"]) == {}


def test_sales_take_the_earliest_expiry_first_and_a_void_puts_it_back(
    client: TestClient, admin_db_session: Session, db_session: Session
) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    _add(client, headers, urea["id"], 50, _day(100))  # the January delivery...
    _add(client, headers, urea["id"], 30, _day(40))  # ...arrives after older stock is entered
    _add(client, headers, urea["id"], 5, _day(40))  # same date: same batch
    assert _batches(client, headers, urea["id"]) == {_day(40): 35, _day(100): 50}

    invoice = _sell(client, headers, urea["id"], 40)
    assert _batches(client, headers, urea["id"]) == {_day(100): 45}

    history = client.get("/api/inventory/stock-history", params={"product_id": urea["id"]}, headers=headers).json()["data"]
    sale = next(h for h in history["items"] if h["reason"] == "sale")
    assert sale["batches"] == [{"expiry_date": _day(40), "quantity": 35}, {"expiry_date": _day(100), "quantity": 5}]

    assert client.post(f"/api/invoices/{invoice['id']}/void", json={"reason": "Mistake"}, headers=headers).status_code == 200
    assert _batches(client, headers, urea["id"]) == {_day(40): 35, _day(100): 50}


def test_customer_returns_go_back_to_the_batches_the_sale_used(
    client: TestClient, admin_db_session: Session, db_session: Session
) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    _add(client, headers, urea["id"], 30, _day(40))
    _add(client, headers, urea["id"], 50, _day(100))
    invoice = _sell(client, headers, urea["id"], 40)  # 30 from the early batch, 10 from the late one
    item_id = invoice["items"][0]["id"]

    def _return(quantity: float) -> dict:
        response = client.post(
            f"/api/invoices/{invoice['id']}/returns",
            json={"lines": [{"invoice_item_id": item_id, "quantity": quantity}]},
            headers=headers,
        )
        assert response.status_code == 200, response.text
        return response.json()["data"]

    first = _return(5)  # latest batch first
    assert first["items"][0]["unit"] == "kg"  # the return receipt shows the unit it was sold in
    assert _batches(client, headers, urea["id"]) == {_day(100): 45}
    _return(10)  # 5 more fill what the sale took from the late batch, the rest goes to the early one
    assert _batches(client, headers, urea["id"]) == {_day(40): 5, _day(100): 50}

    # Cancelling a return takes the stock back out of the batches that return went into.
    ret = _return(3)
    assert _batches(client, headers, urea["id"]) == {_day(40): 8, _day(100): 50}
    cancel = client.post(f"/api/returns/{ret['id']}/cancel", json={"reason": "entered twice"}, headers=headers)
    assert cancel.status_code == 200, cancel.text
    assert _batches(client, headers, urea["id"]) == {_day(40): 5, _day(100): 50}


def test_purchases_carry_expiry_and_a_cancelled_purchase_leaves_its_own_batch(
    client: TestClient, admin_db_session: Session, db_session: Session
) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    vendor = client.post("/api/procurement/vendors", json={"name": "IFFCO Depot"}, headers=headers).json()["data"]

    def _purchase(expiry: str | None, status: str = "received"):
        line = {"product_id": urea["id"], "quantity": 20, "unit_cost_price": 24.0}
        if expiry:
            line["expiry_date"] = expiry
        return client.post(
            "/api/procurement/purchases",
            json={"vendor_id": vendor["id"], "purchase_date": TODAY.isoformat(), "items": [line], "status": status},
            headers=headers,
        )

    missing = _purchase(None)
    assert missing.status_code == 400
    assert "expiry date" in missing.json()["detail"]
    assert _stock(client, headers, urea["id"])["quantity"] == 0

    # A draft can be saved without it, but not received.
    draft = _purchase(None, status="draft").json()["data"]
    assert client.post(f"/api/procurement/purchases/{draft['id']}/confirm", headers=headers).status_code == 400

    _add(client, headers, urea["id"], 10, _day(30))
    purchase = _purchase(_day(120)).json()["data"]
    assert purchase["items"][0]["expiry_date"] == _day(120)
    assert _batches(client, headers, urea["id"]) == {_day(30): 10, _day(120): 20}

    # The cancelled delivery leaves from its own batch, not the earliest one.
    cancel = client.post(f"/api/procurement/purchases/{purchase['id']}/cancel", json={}, headers=headers)
    assert cancel.status_code == 200, cancel.text
    assert _batches(client, headers, urea["id"]) == {_day(30): 10}


def test_expired_stock_still_sells(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    _add(client, headers, urea["id"], 10, _day(-5))
    _add(client, headers, urea["id"], 10, _day(60))

    _sell(client, headers, urea["id"], 4)
    assert _batches(client, headers, urea["id"]) == {_day(-5): 6, _day(60): 10}


def test_stock_from_before_tracking_becomes_an_undated_batch_sold_first(
    client: TestClient, admin_db_session: Session, db_session: Session
) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg")
    _add(client, headers, urea["id"], 10)
    client.put(f"/api/products/{urea['id']}", json={"track_expiry": True}, headers=headers)

    _add(client, headers, urea["id"], 5, _day(30))
    batches = client.get(f"/api/inventory/{urea['id']}/batches", headers=headers).json()["data"]
    assert [(b["expiry_date"], b["quantity"], b["status"]) for b in batches] == [
        (_day(30), 5, "ok"),
        (None, 10, "no_expiry"),
    ]

    _sell(client, headers, urea["id"], 12)
    assert _batches(client, headers, urea["id"]) == {_day(30): 3}


def test_inventory_shows_expiring_and_expired_stock(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session)
    soon = _product(client, headers, name="Urea", identifier_value="UREA", unit="kg", track_expiry=True)
    gone = _product(client, headers, name="Neem Oil", identifier_value="NEEM", unit="l", track_expiry=True)
    fine = _product(client, headers, name="DAP", identifier_value="DAP", unit="kg", track_expiry=True)
    _add(client, headers, soon["id"], 40, _day(10))
    _add(client, headers, soon["id"], 60, _day(200))
    _add(client, headers, gone["id"], 3, _day(-1))
    _add(client, headers, fine["id"], 50, _day(200))

    row = _stock(client, headers, soon["id"])
    assert (row["is_expiring_soon"], row["expiring_quantity"], row["next_expiry_date"]) == (True, 40, _day(10))
    assert (_stock(client, headers, gone["id"])["is_expired"], _stock(client, headers, gone["id"])["expired_quantity"]) == (True, 3)
    assert _stock(client, headers, fine["id"])["is_expiring_soon"] is False

    def _filtered(status: str) -> list[str]:
        data = client.get("/api/inventory", params={"stock_status": status}, headers=headers).json()["data"]
        return [i["product_name"] for i in data["items"]]

    assert _filtered("expiring") == ["Urea"]
    assert _filtered("expired") == ["Neem Oil"]

    dashboard = client.get("/api/inventory/dashboard", headers=headers).json()["data"]
    assert (dashboard["expiring_soon_count"], dashboard["expired_count"], dashboard["expiry_alert_days"]) == (1, 1, 15)

    # A shorter alert window: 10 days out is no longer "soon".
    assert client.put("/api/settings", json={"expiry_alert_days": 5}, headers=headers).status_code == 200
    assert _filtered("expiring") == []


def test_expiry_alert_goes_out_once_per_batch(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    _add(client, headers, urea["id"], 40, _day(10))
    _add(client, headers, urea["id"], 60, _day(60))

    def _alerts() -> list[dict]:
        items = client.get("/api/notifications", headers=headers).json()["data"]["items"]
        return [n for n in items if n["type"] == "expiry_soon"]

    first = _alerts()
    assert len(first) == 1
    assert first[0]["message"] == f"'Urea': 40 kg expires on {(TODAY + timedelta(days=10)):%d %b %Y} (in 10 days)."
    assert first[0]["entity_id"] == urea["id"]
    assert len(_alerts()) == 1  # not repeated on the next look

    # Widening the window brings the later batch in, once.
    client.put("/api/settings", json={"expiry_alert_days": 90}, headers=headers)
    assert len(_alerts()) == 2
    assert len(_alerts()) == 2


def test_without_the_module_nothing_changes(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session, modules=())
    urea = _product(client, headers, unit="kg", track_expiry=True)

    assert _add(client, headers, urea["id"], 40).status_code == 200  # no expiry asked for
    _sell(client, headers, urea["id"], 5)
    assert client.get(f"/api/inventory/{urea['id']}/batches", headers=headers).status_code in (402, 403)
    items = client.get("/api/notifications", headers=headers).json()["data"]["items"]
    assert not [n for n in items if n["type"] == "expiry_soon"]
    row = _stock(client, headers, urea["id"])
    assert (row["is_expiring_soon"], row["is_expired"]) == (False, False)
    assert client.get("/api/inventory/dashboard", headers=headers).json()["data"]["expiry_alert_days"] is None


def test_inventory_import_carries_expiry_dates(client: TestClient, admin_db_session: Session, db_session: Session) -> None:
    headers = _shop(client, admin_db_session, db_session)
    urea = _product(client, headers, unit="kg", track_expiry=True)
    _product(client, headers, name="Sprayer", identifier_value="SPR")

    content = _csv_bytes(
        ["Product ID (PID)", "Quantity", "Expiry Date"],
        [["UREA", "100", "31/03/2027"], ["SPR", "4", ""]],
    )
    upload = _upload_csv(client, headers, "stock.csv", content)
    assert upload.status_code == 200, upload.text
    import_id = upload.json()["data"]["import_id"]
    rows = client.get(f"/api/inventory/imports/{import_id}/rows", headers=headers).json()["data"]["items"]
    assert [(r["expiry_date"], r["status"] != "error") for r in rows] == [("2027-03-31", True), (None, True)]
    assert client.post(f"/api/inventory/imports/{import_id}/confirm", headers=headers).status_code == 200
    assert _batches(client, headers, urea["id"]) == {"2027-03-31": 100}

    # Raising a tracked product's stock without a date is an error row.
    content = _csv_bytes(["Product ID (PID)", "Quantity", "Expiry Date"], [["UREA", "150", ""]])
    import_id = _upload_csv(client, headers, "more.csv", content).json()["data"]["import_id"]
    row = client.get(f"/api/inventory/imports/{import_id}/rows", headers=headers).json()["data"]["items"][0]
    assert row["status"] == "error"
    assert any("Expiry date is required" in m for m in row["error_messages"])
