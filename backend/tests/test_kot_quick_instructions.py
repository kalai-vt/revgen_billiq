from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.user import User
from tests.test_admin_features import _admin_headers
from tests.test_restaurant import _product, _setup


CONFIG = "/api/restaurant/kot-quick-instructions"


def _set_module(client: TestClient, tenant_id: str, admin: dict, enabled: bool):
    return client.put(
        f"/api/admin/customers/{tenant_id}/features/kot_quick_instructions",
        headers=admin,
        json={"status": "enabled" if enabled else "disabled"},
    ).raise_for_status().json()["data"]


def test_owner_manages_presets_and_admin_toggle_keeps_tenants_isolated(
    client: TestClient, db_session: Session, admin_db_session: Session,
):
    auth, owner = _setup(client, db_session)
    other_auth, other = _setup(client, db_session, "other@notes.test")
    admin = _admin_headers(client, admin_db_session)
    tenant_id = auth["tenant"]["id"]

    assert client.get(CONFIG, headers=owner).json()["data"] == {"enabled": False, "items": []}
    assert client.post(CONFIG, headers=owner, json={"label": "No mayo"}).status_code == 402
    _set_module(client, tenant_id, admin, True)
    _set_module(client, other_auth["tenant"]["id"], admin, True)
    presets = client.get(CONFIG, headers=owner).raise_for_status().json()["data"]["items"]
    assert [row["label"] for row in presets] == ["No Sugar", "Low Sugar", "Without Ice", "Extra Spicy", "Less Salt"]

    config = client.post(CONFIG, headers=owner, json={"label": "No mayo"}).raise_for_status().json()["data"]
    extra = config["items"][-1]
    path = f"{CONFIG}/{extra['id']}"
    assert client.put(path, headers=other, json={"label": "Other shop"}).status_code == 404
    assert client.delete(path, headers=other).status_code == 404
    assert client.post(CONFIG, headers=owner, json={"label": " no MAYO "}).status_code == 409
    assert client.post(CONFIG, headers=owner, json={"label": "   "}).status_code == 422
    modified = client.put(path, headers=owner, json={"label": "Skip mayo", "enabled": False}).raise_for_status().json()["data"]
    assert modified["items"][-1] == {"id": extra["id"], "label": "Skip mayo", "enabled": False}
    db_session.add(User(
        tenant_id=tenant_id, first_name="Kitchen", last_name="Staff", email="staff@notes.test",
        role="staff", password_hash=hash_password("StrongPass!123"), is_email_verified=True,
    ))
    db_session.commit()
    staff_auth = client.post("/api/auth/login", json={
        "email": "staff@notes.test", "password": "StrongPass!123",
    }).raise_for_status().json()["data"]
    staff = {"Authorization": f"Bearer {staff_auth['access_token']}"}
    assert client.get(CONFIG, headers=staff).raise_for_status().json()["data"]["items"] == presets
    assert client.post(CONFIG, headers=staff, json={"label": "Staff preset"}).status_code == 403
    assert client.delete(path, headers=staff).status_code == 403

    _set_module(client, tenant_id, admin, False)
    assert client.get(CONFIG, headers=owner).json()["data"]["enabled"] is False
    assert client.get(CONFIG, headers=other).json()["data"]["items"] == presets
    _set_module(client, tenant_id, admin, True)
    assert client.get(CONFIG, headers=owner).json()["data"]["items"] == modified["items"]
    deleted = client.delete(path, headers=owner).raise_for_status().json()["data"]
    assert deleted["items"] == presets


def test_kot_notes_snapshot_per_item_with_manual_fallback_and_sent_quantity_guard(
    client: TestClient, db_session: Session, admin_db_session: Session,
):
    auth, owner = _setup(client, db_session)
    _, other = _setup(client, db_session, "other@notes.test")
    admin = _admin_headers(client, admin_db_session)
    tenant_id = auth["tenant"]["id"]
    drink = _product(client, owner, "Iced Tea", 100)
    meal = _product(client, owner, "Rice", 150)
    order = client.post("/api/restaurant/orders", headers=owner, json={
        "order_type": "takeaway", "items": [
            {"product_id": drink["id"], "quantity": 1},
            {"product_id": meal["id"], "quantity": 1},
        ],
    }).raise_for_status().json()["data"]
    path = f"/api/restaurant/orders/{order['id']}"
    items = {row["product_id"]: row["id"] for row in order["items"]}
    drink_id, meal_id = items[drink["id"]], items[meal["id"]]
    notes = path + "/item-notes"
    payload = {"item_ids": [drink_id], "notes": "Serve in a tall glass"}
    client.put(notes, headers=owner, json=payload).raise_for_status()
    assert client.put(notes, headers=owner, json={**payload, "quick_instruction_ids": ["no-sugar"]}).status_code == 402
    assert client.put(notes, headers=other, json=payload).status_code == 404

    _set_module(client, tenant_id, admin, True)
    client.put(f"{CONFIG}/extra-spicy", headers=owner, json={"label": "Extra Spicy", "enabled": False}).raise_for_status()
    assert client.put(notes, headers=owner, json={**payload, "quick_instruction_ids": ["extra-spicy"]}).status_code == 400
    assert client.put(notes, headers=owner, json={**payload, "quick_instruction_ids": ["no-sugar", "no-sugar"]}).status_code == 400
    updated = client.put(notes, headers=owner, json={
        **payload, "quick_instruction_ids": ["no-sugar", "without-ice"],
    }).raise_for_status().json()["data"]
    drink_line = next(item for item in updated["items"] if item["id"] == drink_id)
    assert drink_line["modifier_snapshot"]["quick_instructions"] == [
        {"id": "no-sugar", "label": "No Sugar"}, {"id": "without-ice", "label": "Without Ice"},
    ]
    assert updated["totals"]["total"] == 250

    client.put(f"{CONFIG}/no-sugar", headers=owner, json={"label": "Sugar free"}).raise_for_status()
    client.delete(f"{CONFIG}/without-ice", headers=owner).raise_for_status()
    _set_module(client, tenant_id, admin, False)
    client.put(notes, headers=owner, json={"item_ids": [meal_id], "notes": "Serve hot"}).raise_for_status()
    kot = client.post(path + "/kot", headers=owner, json={}).raise_for_status().json()["data"]
    by_item = {item["order_item_id"]: item["notes"] for item in kot["items"]}
    assert by_item == {drink_id: "PARCEL\nNo Sugar\nWithout Ice\nServe in a tall glass", meal_id: "PARCEL\nServe hot"}
    assert client.put(notes, headers=owner, json=payload).status_code == 409

    # Increasing a sent line leaves its old KOT as-is. Editing notes then splits the unsent amount.
    client.put(f"{path}/items/{drink_id}", headers=owner, json={"quantity": 2}).raise_for_status()
    client.put(notes, headers=owner, json={**payload, "notes": "Tall glass for the new item"}).raise_for_status()
    next_kot = client.post(path + "/kot", headers=owner, json={}).raise_for_status().json()["data"]
    assert len(next_kot["items"]) == 1
    assert next_kot["items"][0]["quantity"] == 1
    assert "No Sugar\nWithout Ice\nTall glass for the new item" in next_kot["items"][0]["notes"]
    readback = client.get(path, headers=owner).raise_for_status().json()["data"]
    original = next(ticket for ticket in readback["kots"] if ticket["id"] == kot["id"])
    assert {item["order_item_id"]: item["notes"] for item in original["items"]} == by_item
