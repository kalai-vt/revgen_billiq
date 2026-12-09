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


def test_an_old_bill_keeps_the_amount_it_was_charged(client: TestClient, db_session: Session):
    _, headers = _setup(client, db_session)
    product = _taxed_product(client, headers)
    _enable_parcels(client, headers, 10.0)
    invoice_id = _checkout(client, headers, product["id"], parcels=2).json()["data"]["id"]

    _enable_parcels(client, headers, 25.0)
    invoice = client.get(f"/api/invoices/{invoice_id}", headers=headers).json()["data"]
    assert (invoice["parcel_count"], invoice["parcel_charge"]) == (2, 20.0)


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
