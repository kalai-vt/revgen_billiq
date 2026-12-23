from __future__ import annotations

from uuid import uuid4

from app.core.security import hash_password
from app.models_admin.admin_user import AdminUser
from tests.conftest import set_tenant_plan
from tests.test_restaurant import _headers, _product, _setup, _table

PASSWORD = "WaiterPass!1234"


def data(response):
    assert response.status_code == 200, response.text
    return response.json()["data"]


def admin_session(client, admin_db_session):
    actor = AdminUser(
        first_name="RevGen", last_name="Admin", email=f"{uuid4().hex}@revgeniq.test",
        role="super_admin", status="active", password_hash=hash_password("AdminPass!123"),
    )
    admin_db_session.add(actor)
    admin_db_session.commit()
    return _headers(data(client.post("/api/admin/auth/login", json={
        "email": actor.email, "password": "AdminPass!123",
    }))["access_token"])


def toggle(client, admin, tenant, platform, enabled=True):
    return data(client.put(f"/api/admin/customers/{tenant}/features/waiter_{platform}", headers=admin, json={
        "status": "enabled" if enabled else "disabled", "reason": "Waiter release QC",
    }))


def member(client, owner, name, role="waiter"):
    return client.post("/api/auth/team", headers=owner, json={
        "first_name": name, "last_name": "Cafe", "email": f"{name.lower()}@waiter.test", "password": PASSWORD, "role": role,
    })


def login(client, name, platform="web"):
    return client.post("/api/auth/login", json={
        "email": f"{name.lower()}@waiter.test", "password": PASSWORD, "platform": platform,
    })


def test_revgen_switches_are_independent_for_login_and_active_sessions(client, db_session, admin_db_session):
    auth, owner = _setup(client, db_session)
    tenant = auth["tenant"]["id"]
    admin = admin_session(client, admin_db_session)
    config = data(client.get("/api/waiter/management", headers=owner))
    assert config["platforms"] == {"web": False, "android": False}
    assert member(client, owner, "Priya").status_code == 403

    toggle(client, admin, tenant, "android")
    priya = data(member(client, owner, "Priya"))
    assert login(client, "Priya", "web").status_code == 403
    mobile = data(login(client, "Priya", "android"))
    assert client.get("/api/waiter/workspace", headers=_headers(mobile["access_token"])).status_code == 200

    toggle(client, admin, tenant, "web")
    web = data(login(client, "Priya"))
    toggle(client, admin, tenant, "web", False)
    assert client.get("/api/waiter/workspace", headers=_headers(web["access_token"])).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": web["refresh_token"]}).status_code == 403
    mobile = data(client.post("/api/auth/refresh", json={"refresh_token": mobile["refresh_token"]}))
    assert client.get("/api/waiter/workspace", headers=_headers(mobile["access_token"])).status_code == 200

    endpoint = f"/api/waiter/management/team/{priya['id']}"
    data(client.patch(endpoint, headers=owner, json={"active": False}))
    assert login(client, "Priya", "android").status_code == 401
    data(client.patch(endpoint, headers=owner, json={"active": True}))
    assert client.get("/api/waiter/workspace", headers=_headers(mobile["access_token"])).status_code == 401
    assert login(client, "Priya", "android").status_code == 200

    toggle(client, admin, tenant, "web")
    web = data(login(client, "Priya", "web"))
    android = data(login(client, "Priya", "android"))
    toggle(client, admin, tenant, "android", False)
    assert client.get("/api/waiter/workspace", headers=_headers(android["access_token"])).status_code == 401
    assert client.get("/api/waiter/workspace", headers=_headers(web["access_token"])).status_code == 200


def test_waiter_and_cashier_flow_is_scoped_and_tracks_refunds(client, db_session, admin_db_session):
    auth, owner = _setup(client, db_session)
    tenant = auth["tenant"]["id"]
    admin = admin_session(client, admin_db_session)
    toggle(client, admin, tenant, "web")
    toggle(client, admin, tenant, "android")
    priya_user = data(member(client, owner, "Priya"))
    data(member(client, owner, "Arun"))
    priya = _headers(data(login(client, "Priya"))["access_token"])
    priya_android = _headers(data(login(client, "Priya", "android"))["access_token"])
    arun = _headers(data(login(client, "Arun"))["access_token"])
    table = _table(client, owner, "Table 4")
    meal = _product(client, owner, name="Paneer wrap", price=125)

    data(client.put("/api/auth/me", headers=priya, json={"first_name": "Priya", "last_name": "S"}))
    catalog = data(client.get("/api/waiter/menu?q=Paneer", headers=priya))
    assert catalog["items"][0]["selling_price"] == 125
    assert "cost_price" not in catalog["items"][0]
    assert data(client.get("/api/waiter/menu?q=pw", headers=priya_android))["items"][0]["id"] == meal["id"]
    order = data(client.post("/api/waiter/orders", headers=priya, json={"table_id": table["id"]}))
    url = f"/api/waiter/orders/{order['id']}"
    assert client.post(url + "/items", headers=priya, json={"product_id": meal["id"], "unit_price": 1}).status_code == 422
    filled = data(client.post(url + "/items", headers=priya, json={"product_id": meal["id"], "quantity": 2}))
    assert filled["totals"]["total"] == 250
    own_layout = data(client.get("/api/waiter/workspace", headers=priya_android))
    arun_layout = data(client.get("/api/waiter/workspace", headers=arun))
    assert own_layout["orders"][0]["id"] == order["id"]
    assert not arun_layout["orders"] and arun_layout["tables"][0]["order_id"] is None
    owner_queue = data(client.get("/api/waiter/management/open-orders", headers=owner))
    assert owner_queue[0]["id"] == order["id"] and owner_queue[0]["waiter_name"] == "Priya S"
    assert client.get("/api/waiter/management/open-orders", headers=arun).status_code == 403
    assert client.get(url, headers=arun).status_code == 404
    assert client.post(url + "/items", headers=arun, json={"product_id": meal["id"]}).status_code == 404
    assert client.post(url + "/bill", headers=priya, json={"payment_method": "cash", "expected_total": 250}).status_code == 403
    assert data(client.post(url + "/kot", headers=priya_android))["items"][0]["quantity"] == 2

    restaurant_url = f"/api/restaurant/orders/{order['id']}/bill"
    billed = data(client.post(restaurant_url, headers=owner, json={"payment_method": "cash"}))
    invoice_url = f"/api/invoices/{billed['invoice_id']}"
    invoice = data(client.get(invoice_url, headers=priya))
    assert invoice["waiter_id"] == priya_user["id"] and invoice["created_by"] == auth["user"]["id"]
    assert client.get(invoice_url, headers=arun).status_code == 404
    assert client.get(invoice_url + "/pdf", headers=arun).status_code == 404
    assert client.get(invoice_url + "/pdf", headers=priya_android).content.startswith(b"%PDF")
    assert data(client.post(restaurant_url, headers=owner, json={"payment_method": "cash"})) == billed
    for path in ("/api/invoices", "/api/invoices/export", "/api/analytics/dashboard",
                 "/api/restaurant/layout", "/api/products", "/api/waiter/performance"):
        assert client.get(path, headers=priya).status_code in (401, 403), path

    report = data(client.get("/api/waiter/me/overview", headers=priya_android))
    assert [(row["bills_served"], row["bills_processed"], row["net_billed"]) for row in report["waiters"]] == [(1, 0, 250)]
    data(client.post(invoice_url + "/returns", headers=owner, json={
        "lines": [{"invoice_item_id": invoice["items"][0]["id"], "quantity": 1}],
    }))
    report = data(client.get(f"/api/waiter/performance?platform=android&waiter_id={priya_user['id']}", headers=owner))
    assert report["waiters"][0]["net_billed"] == 125
    assert report["bills"][0]["net_billed"] == 125
    assert report["bills"][0]["billed_by"] == f"{auth['user']['first_name']} {auth['user']['last_name']}"


def test_waiter_checkout_and_manager_reporting_permissions(client, db_session, admin_db_session):
    auth, owner = _setup(client, db_session)
    tenant = auth["tenant"]["id"]
    admin = admin_session(client, admin_db_session)
    set_tenant_plan(client, admin_db_session, tenant, "advance")
    data(client.put(f"/api/admin/customers/{tenant}/features/restaurant", headers=admin, json={
        "status": "enabled", "reason": "Waiter release QC",
    }))
    toggle(client, admin, tenant, "web")
    waiter = data(member(client, owner, "Nila"))
    manager = data(member(client, owner, "Mani", "manager"))
    waiter_headers = _headers(data(login(client, "Nila"))["access_token"])
    manager_headers = _headers(data(login(client, "Mani"))["access_token"])
    # Cross-cafe access must fail even for an authenticated owner.
    _, other = _setup(client, db_session, "other@dine.test")
    assert client.patch(f"/api/waiter/management/team/{waiter['id']}", headers=other, json={"active": False}).status_code == 404
    assert client.get("/api/waiter/performance", headers=manager_headers).status_code == 403
    data(client.patch(f"/api/waiter/management/team/{manager['id']}", headers=owner, json={"can_view_waiter_reports": True}))
    assert client.get("/api/waiter/performance", headers=manager_headers).status_code == 200
    assert client.get("/api/waiter/performance?platform=android", headers=manager_headers).status_code == 403

    product = _product(client, owner, price=100)
    order = data(client.post("/api/waiter/orders", headers=waiter_headers, json={}))
    endpoint = f"/api/waiter/orders/{order['id']}"
    data(client.post(endpoint + "/items", headers=waiter_headers, json={"product_id": product["id"]}))
    data(client.put("/api/waiter/management/checkout", headers=owner, json={"enabled": True}))
    assert client.post(endpoint + "/bill", headers=waiter_headers, json={
        "payment_method": "upi", "expected_total": 99,
    }).status_code == 409
    assert client.post(endpoint + "/bill", headers=waiter_headers, json={
        "payment_method": "upi", "expected_total": 100, "discount_value": 1,
    }).status_code == 422
    payload = {"payment_method": "upi", "expected_total": 100}
    bill = data(client.post(endpoint + "/bill", headers=waiter_headers, json=payload))
    assert data(client.post(endpoint + "/bill", headers=waiter_headers, json=payload)) == bill
    row = data(client.get("/api/waiter/me/overview", headers=waiter_headers))["waiters"][0]
    assert (row["bills_served"], row["bills_processed"], row["net_billed"]) == (1, 1, 100)

    handoff = data(client.post("/api/waiter/orders", headers=waiter_headers, json={}))
    path = f"/api/waiter/management/orders/{handoff['id']}/assignment"
    assert client.put(path, headers=waiter_headers, json={"waiter_id": None}).status_code == 403
    assert client.put(path, headers=owner, json={"waiter_id": manager["id"]}).status_code == 404
    data(client.put(path, headers=manager_headers, json={"waiter_id": None}))
    assert client.get(f"/api/waiter/orders/{handoff['id']}", headers=waiter_headers).status_code == 404


def test_quick_bill_retry_preserves_single_order_and_invoice(client, db_session):
    _, owner = _setup(client, db_session)
    product = _product(client, owner, price=180)
    table = _table(client, owner, "Quick Bill QC")
    body = {
        "table_id": table["id"], "items": [{"product_id": product["id"], "quantity": 1}],
        "payment_method": "cash", "client_reference_id": "repeat-this-checkout-once",
    }
    endpoint = "/api/restaurant/tables/quick-bill"
    sale = data(client.post(endpoint, headers=owner, json=body))
    assert data(client.post(endpoint, headers=owner, json=body)) == sale
    orders = data(client.get(f"/api/restaurant/orders?table_id={table['id']}", headers=owner))
    assert [order["invoice_id"] for order in orders] == [sale["invoice_id"]]
    assert data(client.get("/api/invoices", headers=owner))["total"] == 1
