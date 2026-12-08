"""Deleting a product that's already been sold.

Production (Postgres) refuses to erase a product that invoice lines, returns, table orders,
purchases or stock history point at — that foreign-key violation used to surface as a 500 on
DELETE /api/products/{id}. Such a product is now archived instead. These tests switch SQLite's
foreign-key enforcement on (it's off by default), so they fail the same way production did if the
archive path is ever lost.
"""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.main import app
from app.models.catalog import Product
from tests.conftest import register_and_activate_standalone


def _enable_foreign_keys(dbapi_connection, _record) -> None:
    dbapi_connection.execute("PRAGMA foreign_keys=ON")


@pytest.fixture()
def client(db_session: Session) -> TestClient:
    """Like conftest's client, but with foreign keys enforced the way Postgres does."""
    engine = db_session.get_bind()
    event.listen(engine, "connect", _enable_foreign_keys)
    engine.dispose()  # pooled connections were opened without the pragma
    return TestClient(app)


def _owner(client: TestClient) -> dict:
    owner = register_and_activate_standalone(
        client,
        {
            "company_name": "Spice Garden", "legal_name": "Spice Garden Pvt Ltd", "email": "owner@spice.test",
            "phone": "9000000001", "password": "StrongPass!123", "first_name": "Ada", "last_name": "Lovelace",
            "country": "IN", "currency": "INR", "timezone": "Asia/Kolkata",
        },
    )
    return {"Authorization": f"Bearer {owner['access_token']}"}


def _product(client: TestClient, headers: dict, **overrides) -> dict:
    payload = {"name": "Paneer Tikka", "identifier_value": "PT-1", "cost_price": 100, "selling_price": 240, "tax_rate_percent": 5}
    payload.update(overrides)
    response = client.post("/api/products", json=payload, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _sell(client: TestClient, headers: dict, product: dict) -> dict:
    response = client.post(
        "/api/invoices", json={"lines": [{"product_id": product["id"], "quantity": 1}], "payment_method": "upi"}, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _listed_ids(client: TestClient, headers: dict) -> set[str]:
    response = client.get("/api/products", params={"page_size": 100}, headers=headers)
    assert response.status_code == 200, response.text
    return {p["id"] for p in response.json()["data"]["items"]}


def test_a_never_sold_product_is_erased(client: TestClient, db_session: Session) -> None:
    headers = _owner(client)
    product = _product(client, headers)

    response = client.delete(f"/api/products/{product['id']}", headers=headers)

    assert response.status_code == 200, response.text
    assert response.json()["data"] == {"archived": False}
    assert db_session.get(Product, product["id"]) is None


def test_a_sold_product_is_archived_and_its_bill_is_untouched(client: TestClient, db_session: Session) -> None:
    headers = _owner(client)
    product = _product(client, headers)
    invoice = _sell(client, headers, product)

    response = client.delete(f"/api/products/{product['id']}", headers=headers)

    assert response.status_code == 200, response.text  # was a 500 (foreign-key violation)
    assert response.json()["data"] == {"archived": True}
    stored = db_session.get(Product, product["id"])
    assert stored is not None and stored.deleted_at is not None and stored.is_active is False

    # Gone from everywhere a person picks products...
    assert product["id"] not in _listed_ids(client, headers)
    assert client.get("/api/search", params={"q": "Paneer"}, headers=headers).json()["data"]["products"] == []
    assert client.put(f"/api/products/{product['id']}", json={"selling_price": 1}, headers=headers).status_code == 404
    assert client.delete(f"/api/products/{product['id']}", headers=headers).status_code == 404

    # ...while the bill it was sold on still reads exactly as before.
    bill = client.get(f"/api/invoices/{invoice['id']}", headers=headers)
    assert bill.status_code == 200, bill.text
    assert [item["product_id"] for item in bill.json()["data"]["items"]] == [product["id"]]


def test_an_archived_products_name_and_code_can_be_reused(client: TestClient) -> None:
    headers = _owner(client)
    product = _product(client, headers)
    _sell(client, headers, product)
    assert client.delete(f"/api/products/{product['id']}", headers=headers).status_code == 200

    replacement = _product(client, headers)  # same name, same PT-1 code

    assert replacement["id"] != product["id"]
    assert _listed_ids(client, headers) == {replacement["id"]}


def test_a_category_holding_only_archived_products_can_be_deleted(client: TestClient) -> None:
    headers = _owner(client)
    category = client.post("/api/categories", json={"name": "Starters"}, headers=headers).json()["data"]
    product = _product(client, headers, category_id=category["id"])
    _sell(client, headers, product)
    assert client.delete(f"/api/products/{product['id']}", headers=headers).status_code == 200

    response = client.delete(f"/api/categories/{category['id']}", headers=headers)

    assert response.status_code == 200, response.text


def test_a_category_with_a_live_product_still_cannot_be_deleted(client: TestClient) -> None:
    headers = _owner(client)
    category = client.post("/api/categories", json={"name": "Starters"}, headers=headers).json()["data"]
    _product(client, headers, category_id=category["id"])

    response = client.delete(f"/api/categories/{category['id']}", headers=headers)

    assert response.status_code == 400
