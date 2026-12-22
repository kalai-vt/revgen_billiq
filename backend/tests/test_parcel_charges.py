"""Parcel (takeaway packing) charges: a shop-wide setting, charged per parcel after tax, untaxed."""
from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.conftest import set_tenant_plan
from app.models.feature_flag import TenantFeatureFlag
from tests.test_restaurant import _headers, _setup as _restaurant_setup, _table


def _setup(client: TestClient, db_session: Session, email: str = "owner@dine.test") -> tuple[dict, dict]:
    """A restaurant that RevGenAI has offered parcel charges to (the parcel_charges module); the
    owner still has to turn them on with an amount."""
    auth, headers = _restaurant_setup(client, db_session, email)
    db_session.add(TenantFeatureFlag(tenant_id=auth["tenant"]["id"], module_key="parcel_charges", status="enabled"))
    db_session.commit()
    return auth, headers


def _taxed_product(client: TestClient, headers: dict, price: float = 100.0, tax: float = 5.0) -> dict:
    response = client.post(
        "/api/products",
        json={"name": "Veg Biryani", "identifier_value": f"SKU-{uuid.uuid4().hex[:8]}", "selling_price": price, "tax_rate_percent": tax},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _enable_parcels(client: TestClient, headers: dict, amount: float = 10.0) -> None:
    response = client.put("/api/settings", json={"parcel_charge_enabled": True, "parcel_charge_amount": amount}, headers=headers)
    assert response.status_code == 200, response.text


def _checkout(client: TestClient, headers: dict, product_id: str, parcels: int, quantity: float = 2):
    return client.post(
        "/api/invoices",
        json={"lines": [{"product_id": product_id, "quantity": quantity}], "payment_method": "cash", "parcel_count": parcels},
        headers=headers,
    )


def test_off_by_default_and_readable_by_every_role(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    prefs = client.get("/api/settings/business-preferences", headers=headers).json()["data"]
    assert prefs["parcel_charge_enabled"] is False
    assert prefs["parcel_charge_amount"] == 0.0

    _enable_parcels(client, headers, 12.5)
    prefs = client.get("/api/settings/business-preferences", headers=headers).json()["data"]
    assert (prefs["parcel_charge_enabled"], prefs["parcel_charge_amount"]) == (True, 12.5)


def test_counter_bill_adds_parcels_after_tax_untaxed(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers, price=100.0, tax=5.0)
    _enable_parcels(client, headers, 10.0)

    response = _checkout(client, headers, product["id"], parcels=3)
    assert response.status_code == 200, response.text
    invoice = response.json()["data"]
    # 2 × 100 = 200, 5% tax = 10, + 3 parcels × 10 = 30 (no tax on the parcels) → 240.
    assert invoice["subtotal"] == 200.0
    assert invoice["tax_amount"] == 10.0
    assert invoice["parcel_rate"] == 10
    assert invoice["parcel_count"] == 3
    assert invoice["parcel_charge"] == 30.0
    assert invoice["total_amount"] == 240.0
    assert invoice["paid_amount"] == 240.0
    assert invoice["outstanding_amount"] == 0.0


def test_zero_parcels_leaves_the_bill_unchanged(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)
    _enable_parcels(client, headers)

    invoice = _checkout(client, headers, product["id"], parcels=0).json()["data"]
    assert (invoice["parcel_count"], invoice["parcel_charge"], invoice["total_amount"]) == (0, 0.0, 210.0)


def test_parcels_are_refused_while_the_charge_is_off(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)

    response = _checkout(client, headers, product["id"], parcels=1)
    assert response.status_code == 400
    assert "turned off" in response.json()["detail"]
    held = client.post("/api/pos/held-bills", headers=headers,
                       json={"lines": [{"product_id": product["id"], "quantity": 1}], "parcel_count": 1})
    assert held.status_code == 400


def test_an_old_bill_keeps_the_amount_it_was_charged(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)
    _enable_parcels(client, headers, 10.0)
    invoice_id = _checkout(client, headers, product["id"], parcels=2).json()["data"]["id"]

    _enable_parcels(client, headers, 25.0)
    invoice = client.get(f"/api/invoices/{invoice_id}", headers=headers).json()["data"]
    assert (invoice["parcel_count"], invoice["parcel_rate"], invoice["parcel_charge"]) == (2, 10, 20.0)


def test_table_bill_adds_parcels(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    table = _table(client, headers, "Table P1")
    product = _taxed_product(client, headers, price=50.0, tax=0.0)
    _enable_parcels(client, headers, 15.0)
    order = client.post(
        f"/api/restaurant/tables/{table['id']}/order", json=[{"product_id": product["id"], "quantity": 2}], headers=headers
    ).json()["data"]

    billed = client.post(
        f"/api/restaurant/orders/{order['id']}/bill", json={"payment_method": "cash", "parcel_count": 2}, headers=headers
    )
    assert billed.status_code == 200, billed.text
    invoice = client.get(f"/api/invoices/{billed.json()['data']['invoice_id']}", headers=headers).json()["data"]
    assert (invoice["parcel_charge"], invoice["total_amount"]) == (30.0, 130.0)


def test_quick_table_bill_adds_parcels(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    table = _table(client, headers, "Table P2")
    product = _taxed_product(client, headers, price=80.0, tax=0.0)
    _enable_parcels(client, headers, 5.0)

    response = client.post(
        "/api/restaurant/tables/quick-bill",
        json={"table_id": table["id"], "items": [{"product_id": product["id"], "quantity": 1}], "payment_method": "upi", "parcel_count": 1},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    invoice = client.get(f"/api/invoices/{response.json()['data']['invoice_id']}", headers=headers).json()["data"]
    assert (invoice["parcel_charge"], invoice["total_amount"]) == (5.0, 85.0)


def test_only_the_owner_changes_the_setting(client: TestClient, db_session: Session, admin_db_session: Session):
    auth, headers = _setup(client, db_session)
    set_tenant_plan(client, admin_db_session, auth["tenant"]["id"], "advance")
    created = client.post(
        "/api/auth/team",
        json={"first_name": "Mo", "last_name": "Manager", "email": "manager@dine.test", "password": "ManagerPass!123", "role": "manager"},
        headers=headers,
    )
    assert created.status_code == 200, created.text
    login = client.post("/api/auth/login", json={"email": "manager@dine.test", "password": "ManagerPass!123"}).json()["data"]

    response = client.put("/api/settings", json={"parcel_charge_enabled": True, "parcel_charge_amount": 10}, headers=_headers(login["access_token"]))
    assert response.status_code == 403


def test_pdf_and_csv_show_the_parcel_charge(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)
    _enable_parcels(client, headers, 10.0)
    invoice_id = _checkout(client, headers, product["id"], parcels=1).json()["data"]["id"]

    pdf = client.get(f"/api/invoices/{invoice_id}/pdf", headers=headers)
    assert pdf.status_code == 200
    assert pdf.content.startswith(b"%PDF")

    csv_response = client.get("/api/invoices/export?format=csv", headers=headers)
    assert csv_response.status_code == 200, csv_response.text
    header, row = csv_response.text.splitlines()[:2]
    assert "Parcel Charges" in header
    columns = header.split(",")
    values = row.split(",")
    assert values[columns.index("Parcel Charges")] == "10.00"
    assert values[columns.index("Total")] == "220.00"


def test_counter_hold_resume_and_new_sale(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers, price=250, tax=0)
    _enable_parcels(client, headers, 10)
    payload = {"lines": [{"product_id": product["id"], "quantity": 1}], "payment_method": "cash"}
    for count in [3, 0]:
        hold = client.post("/api/pos/held-bills", json={**payload, "parcel_count": count}, headers=headers)
        assert hold.status_code == 200, hold.text
        held_id = hold.json()["data"]["id"]
        resumed = client.get(f"/api/pos/held-bills/{held_id}", headers=headers).json()["data"]
        assert resumed["parcel_count"] == count
        assert any(b["id"] == held_id and b["parcel_count"] == count
                   for b in client.get("/api/pos/held-bills", headers=headers).json()["data"]["items"])
        sale = client.post("/api/invoices", json={**payload, "parcel_count": resumed["parcel_count"]}, headers=headers)
        invoice = sale.json()["data"]
        assert invoice["total_amount"] == 250 + count * 10
        assert invoice["parcel_rate"] == (10 if count else 0)
    assert client.post("/api/pos/held-bills", json={**payload, "parcel_count": 100}, headers=headers).status_code == 422
    assert client.post("/api/invoices", json=payload, headers=headers).json()["data"]["total_amount"] == 250
    assert _checkout(client, headers, product["id"], 1, 1).json()["data"]["total_amount"] == 260
    stale = client.post("/api/invoices", json={**payload, "parcel_count": 1, "parcel_rate": 9}, headers=headers)
    assert stale.status_code == 409


def test_order_parcels_sync_and_snapshot_at_checkout(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers, price=250, tax=0)
    table = _table(client, headers, "Shared")
    _enable_parcels(client, headers, 10)
    order = client.post(f"/api/restaurant/tables/{table['id']}/order",
                        json=[{"product_id": product["id"], "quantity": 1}], headers=headers).json()["data"]
    assert order["parcel_count"] == 0
    path = f"/api/restaurant/orders/{order['id']}"
    for count in (1, 3, 0, 3):
        saved = client.put(path, json={"parcel_count": count}, headers=headers)
        assert saved.status_code == 200, saved.text
        other = client.get(f"/api/restaurant/tables/{table['id']}/active-order", headers=headers).json()["data"]
        assert (other["parcel_count"], other["parcel_rate"], other["parcel_charge"]) == (count, 10 if count else 0, count * 10)
    result = client.post(path + "/bill", json={"payment_method": "cash", "parcel_count": 3, "parcel_rate": 10}, headers=headers)
    assert result.status_code == 200, result.text
    _enable_parcels(client, headers, 25)
    invoice = client.get(f"/api/invoices/{result.json()['data']['invoice_id']}", headers=headers).json()["data"]
    billed = client.get(path, headers=headers).json()["data"]
    for record in (billed, invoice):
        assert (record["parcel_count"], record["parcel_rate"], record["parcel_charge"]) == (3, 10, 30)
    assert invoice["total_amount"] == 280


def test_pdf_prints_only_applied_parcels(client: TestClient, db_session: Session, monkeypatch):
    from reportlab import rl_config

    # Leave ReportLab text streams readable so the check covers the actual rendered document.
    monkeypatch.setattr(rl_config, "pageCompression", 0)
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)
    _enable_parcels(client, headers)
    for count in (0, 3):
        invoice = _checkout(client, headers, product["id"], count).json()["data"]
        pdf = client.get(f"/api/invoices/{invoice['id']}/pdf", headers=headers)
        assert pdf.status_code == 200
        assert (b"Parcel Charges" in pdf.content) == bool(count)


def test_clearing_table_resets_parcels(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)
    table = _table(client, headers, "To clear")
    _enable_parcels(client, headers)
    order = client.post(f"/api/restaurant/tables/{table['id']}/order",
                        json=[{"product_id": product["id"], "quantity": 1}], headers=headers).json()["data"]
    path = f"/api/restaurant/orders/{order['id']}"
    assert client.put(path, json={"parcel_count": 2}, headers=headers).status_code == 200
    empty = client.delete(f"{path}/items/{order['items'][0]['id']}", headers=headers).json()["data"]
    assert (empty["parcel_count"], empty["parcel_rate"], empty["parcel_charge"]) == (0, 0, 0)
