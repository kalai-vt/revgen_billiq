from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models_admin.admin_user import AdminUser
from tests.conftest import register_and_activate_standalone


def _admin_headers(client: TestClient, admin_db_session: Session) -> dict:
    admin = AdminUser(
        first_name="Riya", last_name="Nair", email="owner@revgeniq.com",
        password_hash=hash_password("AdminPass!123"), role="super_admin", status="active",
    )
    admin_db_session.add(admin)
    admin_db_session.commit()
    login = client.post("/api/admin/auth/login", json={"email": "owner@revgeniq.com", "password": "AdminPass!123"})
    return {"Authorization": f"Bearer {login.json()['data']['access_token']}"}


def _register(client: TestClient, email: str = "owner@acme.test") -> dict:
    payload = {
        "company_name": "Acme Retail",
        "legal_name": "Acme Retail Ltd",
        "email": email,
        "phone": "+15551234567",
        "password": "StrongPass!123",
        "first_name": "Ada",
        "last_name": "Lovelace",
        "country": "US",
        "currency": "USD",
        "timezone": "UTC",
    }
    return register_and_activate_standalone(client, payload)


def _headers(access_token: str) -> dict:
    return {"Authorization": f"Bearer {access_token}"}


def test_settings_created_on_registration_with_defaults(client: TestClient) -> None:
    owner = _register(client)
    headers = _headers(owner["access_token"])

    response = client.get("/api/settings", headers=headers)
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["invoice_prefix"] == "INV"
    assert data["currency"] == "USD"
    assert data["theme"] == "light"
    assert data["gst_number"] is None


def test_settings_update(client: TestClient) -> None:
    owner = _register(client)
    headers = _headers(owner["access_token"])

    response = client.put(
        "/api/settings",
        json={"gst_number": "29ABCDE1234F1Z5", "invoice_prefix": "ACME", "theme": "dark"},
        headers=headers,
    )
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["gst_number"] == "29ABCDE1234F1Z5"
    assert data["invoice_prefix"] == "ACME"
    assert data["theme"] == "dark"


def test_settings_owner_only(client: TestClient, admin_db_session: Session) -> None:
    owner = _register(client)
    owner_headers = _headers(owner["access_token"])
    admin_headers = _admin_headers(client, admin_db_session)
    client.put(f"/api/admin/customers/{owner['tenant']['id']}/subscription", json={"plan": "advance"}, headers=admin_headers)

    client.post(
        "/api/auth/team",
        json={
            "first_name": "Sam",
            "last_name": "Staff",
            "email": "staff@acme.test",
            "password": "StaffPass!123",
            "role": "manager",
        },
        headers=owner_headers,
    )
    manager_login = client.post("/api/auth/login", json={"email": "staff@acme.test", "password": "StaffPass!123"})
    manager_headers = _headers(manager_login.json()["data"]["access_token"])

    assert client.get("/api/settings", headers=manager_headers).status_code == 403
    prefs = client.get("/api/settings/business-preferences", headers=manager_headers).json()["data"]
    assert prefs["currency"] == "USD"
    assert prefs["receipt_footer"] is None
    assert prefs["gst_number"] is None
    assert client.put("/api/settings", json={"theme": "dark"}, headers=manager_headers).status_code == 403


def test_order_bill_pdf_does_not_record_a_sale(client: TestClient) -> None:
    headers = _headers(_register(client)["access_token"])
    client.put("/api/settings", json={"auto_print_paper_size": "A4"}, headers=headers)
    bill = {
        "reference": "ORD-123", "createdAtIso": "2026-12-22T10:00:00Z",
        "lines": [{"productName": "Coffee", "quantity": 1, "unitPrice": 100, "lineTotal": 100}],
        "paymentMethod": "cash", "subtotal": 100, "discountAmount": 0, "taxAmount": 0, "total": 100,
    }
    response = client.post("/api/pos/order-bill/pdf", headers=headers, json=bill)
    assert response.status_code == 200
    assert response.content.startswith(b"%PDF")
    assert client.get("/api/invoices", headers=headers).json()["data"]["total"] == 0
    bill["reference"] = "INV-123"
    assert client.post("/api/pos/order-bill/pdf", headers=headers, json=bill).status_code == 422


def test_invoice_number_uses_custom_prefix(client: TestClient) -> None:
    owner = _register(client)
    headers = _headers(owner["access_token"])
    client.put("/api/settings", json={"invoice_prefix": "ACME"}, headers=headers)

    product = client.post(
        "/api/products", json={"name": "Widget", "identifier_value": "WID-1", "selling_price": 10.0}, headers=headers
    ).json()["data"]
    invoice = client.post(
        "/api/invoices",
        json={"lines": [{"product_id": product["id"], "quantity": 1}], "payment_method": "card"},
        headers=headers,
    ).json()["data"]
    assert invoice["invoice_number"] == "ACME-000001"
