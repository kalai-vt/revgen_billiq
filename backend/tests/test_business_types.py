"""Business types and the Android app's own module switches.

A tenant is a restaurant / café (food) or a retail shop, chosen at signup. The type decides the
apps' wording (Menu vs Products) and whether restaurant-only modules (tables, kitchen, parcel
charges) can be on at all.
Separately, every part of the Android app has its own admin switch that can only narrow what the
web modules allow.
"""
from __future__ import annotations

import importlib.util
import re
import uuid
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.core.business_types import BUSINESS_TYPES
from app.models.feature_flag import TenantFeatureFlag
from tests.conftest import register_and_activate_standalone
from tests.test_admin_features import _admin_headers, _seed_admin

BACKEND = Path(__file__).resolve().parents[1]


def _signup(client: TestClient, business_type: str | None = "retail") -> dict:
    payload = {
        "company_name": "Ravi Tyres",
        "legal_name": "Ravi Tyres Pvt Ltd",
        "email": f"owner-{uuid.uuid4().hex[:8]}@shop.test",
        "phone": f"+1555{uuid.uuid4().int % 10_000_000:07d}",
        "password": "StrongPass!123",
        "first_name": "Ravi",
        "last_name": "Kumar",
        "country": "IN",
        "currency": "INR",
        "timezone": "UTC",
    }
    payload["business_type"] = business_type
    return register_and_activate_standalone(client, payload)


def _raw_signup(client: TestClient, **extra) -> object:
    return client.post(
        "/api/auth/register",
        json={
            "company_name": "Odd Shop",
            "legal_name": "Odd Shop Ltd",
            "email": f"odd-{uuid.uuid4().hex[:8]}@shop.test",
            "phone": "+15550000001",
            "password": "StrongPass!123",
            "first_name": "O",
            "last_name": "D",
            **extra,
        },
    )


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _flags(client: TestClient, token: str) -> dict:
    return client.get("/api/feature-flags", headers=_auth(token)).json()["data"]


def _admin_items(client: TestClient, admin: dict, tenant_id: str) -> dict:
    items = client.get(f"/api/admin/customers/{tenant_id}/features", headers=admin).json()["data"]
    return {i["module_key"]: i for i in items}


def _set(client: TestClient, admin: dict, tenant_id: str, key: str, status: str, force: bool = False):
    return client.put(
        f"/api/admin/customers/{tenant_id}/features/{key}",
        json={"status": status, "reason": "test", "force": force},
        headers=admin,
    )


# ---- signup ----


def test_signup_records_the_business_type_and_the_apps_get_its_kind(client: TestClient):
    auth = _signup(client, "retail")
    assert auth["tenant"]["industry"] == "retail"
    assert auth["tenant"]["business_kind"] == "retail"

    me = client.get("/api/auth/me", headers=_auth(auth["access_token"])).json()["data"]
    assert me["tenant"]["business_kind"] == "retail"

    cafe = _signup(client, "restaurant")
    assert cafe["tenant"]["business_kind"] == "food"


def test_there_are_exactly_two_business_types():
    assert {k: (v["label"], v["kind"]) for k, v in BUSINESS_TYPES.items()} == {
        "restaurant": ("Restaurant / Café", "food"),
        "retail": ("Retail", "retail"),
    }


def test_signup_requires_a_known_business_type(client: TestClient):
    missing = _raw_signup(client)
    assert missing.status_code == 422
    assert "business_type" in missing.text

    for value in ("spaceship", "cafe", "grocery", ""):
        assert _raw_signup(client, business_type=value).status_code == 422, value


def test_the_signup_page_offers_exactly_the_types_the_server_accepts():
    """billing-app/src/lib/businessType.ts is the signup page's copy of this list."""
    source = (BACKEND.parent / "billing-app" / "src" / "lib" / "businessType.ts").read_text(encoding="utf-8")
    offered = re.findall(r"value: '([a-z_]+)'", source)
    assert offered == list(BUSINESS_TYPES)
    for key, entry in BUSINESS_TYPES.items():
        assert re.search(rf"value: '{key}', label: '[^']+', kind: '{entry['kind']}'", source), key


# ---- restaurant-only modules ----


def test_restaurant_modules_cannot_be_switched_on_for_a_shop(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    shop = _signup(client, "retail")
    tid = shop["tenant"]["id"]

    for key in ("restaurant", "parcel_charges"):
        refused = _set(client, admin, tid, key, "enabled")
        assert refused.status_code == 422, key
        assert "restaurants and cafés only" in refused.json()["detail"]
        assert "set up as Retail" in refused.json()["detail"]

    items = _admin_items(client, admin, tid)
    assert items["kot"]["food_only"] is True and items["kot"]["restricted_by_business_type"] is True
    assert items["products"]["food_only"] is False and items["products"]["restricted_by_business_type"] is False


def test_a_restaurant_switch_left_on_from_before_stays_off_for_a_shop(
    client: TestClient, admin_db_session: Session, db_session: Session
):
    """A flag already stored (e.g. the shop was a restaurant before) must not leak through."""
    admin = _admin_headers(client, admin_db_session)
    shop = _signup(client, "retail")
    tid = shop["tenant"]["id"]
    db_session.add(TenantFeatureFlag(tenant_id=tid, module_key="restaurant", status="enabled"))
    db_session.commit()

    assert _flags(client, shop["access_token"])["restaurant"] is False
    response = client.get("/api/restaurant/tables", headers=_auth(shop["access_token"]))
    assert response.status_code == 402
    assert "restaurant feature" in response.json()["message"]
    assert _admin_items(client, admin, tid)["restaurant"]["effective_status"] == "disabled"


def test_changing_the_business_type_turns_restaurant_modules_off_and_back_on(
    client: TestClient, admin_db_session: Session
):
    admin = _admin_headers(client, admin_db_session)
    owner = _signup(client, "restaurant")
    tid = owner["tenant"]["id"]
    assert _set(client, admin, tid, "restaurant", "enabled").status_code == 200
    assert _flags(client, owner["access_token"])["restaurant"] is True

    moved = client.put(f"/api/admin/customers/{tid}/business-type", json={"business_type": "retail"}, headers=admin)
    assert moved.status_code == 200, moved.text
    assert _flags(client, owner["access_token"])["restaurant"] is False
    # Its own switch is untouched: changing back needs no re-setup.
    assert _admin_items(client, admin, tid)["restaurant"]["status"] == "enabled"

    client.put(f"/api/admin/customers/{tid}/business-type", json={"business_type": "restaurant"}, headers=admin)
    assert _flags(client, owner["access_token"])["restaurant"] is True

    customers = client.get("/api/admin/features/customers", headers=admin).json()["data"]
    row = next(c for c in customers if c["tenant_id"] == tid)
    assert (row["industry"], row["industry_label"], row["business_kind"]) == ("restaurant", "Restaurant / Café", "food")


def test_the_admin_customers_list_and_profile_show_the_business_type(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    tid = _signup(client, "restaurant")["tenant"]["id"]

    rows = client.get("/api/admin/customers", headers=admin).json()["data"]
    row = next(r for r in rows if r["tenant_id"] == tid)
    assert (row["industry"], row["industry_label"], row["business_kind"]) == ("restaurant", "Restaurant / Café", "food")

    profile = client.get(f"/api/admin/customers/{tid}", headers=admin).json()["data"]
    assert (profile["industry"], profile["industry_label"], profile["business_kind"]) == (
        "restaurant",
        "Restaurant / Café",
        "food",
    )


def test_business_type_admin_endpoints(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    types = client.get("/api/admin/business-types", headers=admin).json()["data"]
    assert [t["value"] for t in types] == list(BUSINESS_TYPES)
    assert {t["kind"] for t in types} == {"food", "retail"}

    tid = _signup(client, "retail")["tenant"]["id"]
    bad = client.put(f"/api/admin/customers/{tid}/business-type", json={"business_type": "spaceship"}, headers=admin)
    assert bad.status_code == 422

    _seed_admin(admin_db_session, email="support@revgeniq.com", role="support")
    login = client.post("/api/admin/auth/login", json={"email": "support@revgeniq.com", "password": "AdminPass!123"})
    read_only = {"Authorization": f"Bearer {login.json()['data']['access_token']}"}
    denied = client.put(f"/api/admin/customers/{tid}/business-type", json={"business_type": "restaurant"}, headers=read_only)
    assert denied.status_code == 403


# ---- Android switches ----


def test_android_switches_start_on_and_follow_the_web_modules(client: TestClient, admin_db_session: Session):
    shop = _signup(client, "retail")
    flags = _flags(client, shop["access_token"])
    # On by default, so Android shows what the web modules allow...
    assert flags["pos_billing"] is True and flags["android_billing"] is True
    assert flags["products"] is True and flags["android_products"] is True
    # ...and nothing the web modules don't.
    assert flags["kot"] is False and flags["android_kitchen"] is False
    assert flags["android_tables"] is False


def test_switching_an_android_part_off_leaves_the_web_module_on(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    shop = _signup(client, "retail")
    tid = shop["tenant"]["id"]

    assert _set(client, admin, tid, "android_overview", "disabled").status_code == 200
    flags = _flags(client, shop["access_token"])
    assert flags["android_overview"] is False
    assert flags["reports_analytics"] is True


def test_an_android_part_needs_its_web_module(client: TestClient, admin_db_session: Session):
    admin = _admin_headers(client, admin_db_session)
    owner = _signup(client, "restaurant")
    tid = owner["tenant"]["id"]

    # Off by default on the web, so its Android switch is on but blocked.
    kitchen = _admin_items(client, admin, tid)["android_kitchen"]
    assert kitchen["status"] == "enabled" and kitchen["effective_status"] == "disabled"

    for key in ("restaurant", "kot"):
        assert _set(client, admin, tid, key, "enabled").status_code == 200
    assert _flags(client, owner["access_token"])["android_kitchen"] is True

    # Turning the web module off names the Android part it takes with it.
    confirm = _set(client, admin, tid, "kot", "disabled")
    assert confirm.status_code == 409
    assert "Android Kitchen & KOT" in confirm.json()["detail"]


def test_a_template_leaves_android_switches_alone_and_skips_restaurant_parts_for_a_shop(
    client: TestClient, admin_db_session: Session
):
    admin = _admin_headers(client, admin_db_session)
    shop = _signup(client, "retail")
    tid = shop["tenant"]["id"]
    assert _set(client, admin, tid, "android_invoices", "disabled").status_code == 200

    template = client.post(
        "/api/admin/features/templates",
        json={
            "name": "Billing + restaurant",
            "modules": [{"module_key": k} for k in ("pos_billing", "products", "restaurant", "kot")],
        },
        headers=admin,
    ).json()["data"]
    applied = client.post(
        f"/api/admin/features/templates/{template['id']}/assign", json={"tenant_ids": [tid]}, headers=admin
    ).json()["data"]
    assert applied["updated"] == [tid], applied

    items = _admin_items(client, admin, tid)
    assert items["pos_billing"]["status"] == "enabled"
    assert items["restaurant"]["status"] == "disabled"
    assert items["android_billing"]["status"] == "enabled"  # not in the template: untouched
    assert items["android_invoices"]["status"] == "disabled"  # the admin's own choice: untouched


# ---- parcel charges module ----


def test_parcel_charges_need_the_module_as_well_as_the_owner_setting(
    client: TestClient, admin_db_session: Session
):
    admin = _admin_headers(client, admin_db_session)
    owner = _signup(client, "restaurant")
    tid = owner["tenant"]["id"]
    headers = _auth(owner["access_token"])
    client.put("/api/settings", json={"parcel_charge_enabled": True, "parcel_charge_amount": 10}, headers=headers)

    product = client.post(
        "/api/products",
        json={"name": "Cold Coffee", "identifier_value": f"SKU-{uuid.uuid4().hex[:8]}", "selling_price": 100, "tax_rate_percent": 0},
        headers=headers,
    ).json()["data"]
    bill = {"lines": [{"product_id": product["id"], "quantity": 1}], "payment_method": "cash", "parcel_count": 1}

    # Owner turned it on, but RevGenAI hasn't offered the module: tills see it off, the server refuses.
    assert client.get("/api/settings/business-preferences", headers=headers).json()["data"]["parcel_charge_enabled"] is False
    assert client.post("/api/invoices", json=bill, headers=headers).status_code == 400

    assert _set(client, admin, tid, "parcel_charges", "enabled").status_code == 200
    assert client.get("/api/settings/business-preferences", headers=headers).json()["data"]["parcel_charge_enabled"] is True
    created = client.post("/api/invoices", json=bill, headers=headers)
    assert created.status_code == 200, created.text


# ---- migration ----


def test_migration_classifies_existing_tenants_by_what_they_use(tmp_path: Path):
    engine = create_engine(f"sqlite:///{tmp_path / 'm.db'}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE tenants (id TEXT PRIMARY KEY, industry TEXT)"))
        conn.execute(text("CREATE TABLE tenant_feature_flags (tenant_id TEXT, module_key TEXT, status TEXT)"))
        conn.execute(
            text(
                "INSERT INTO tenants VALUES ('dine', NULL), ('shop', NULL), ('paused', NULL), "
                "('typed', 'restaurant'), ('old_type', 'grocery'), ('freetext', 'Fashion Store')"
            )
        )
        conn.execute(
            text(
                "INSERT INTO tenant_feature_flags VALUES ('dine', 'restaurant', 'enabled'), "
                "('paused', 'restaurant', 'suspended'), ('shop', 'kot', 'enabled')"
            )
        )

    path = BACKEND / "alembic" / "versions" / "37f306526fae_set_tenant_business_types.py"
    spec = importlib.util.spec_from_file_location("set_business_types", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            migration.upgrade()

    with engine.connect() as conn:
        result = dict(conn.execute(text("SELECT id, industry FROM tenants")).all())
    assert result == {
        "dine": "restaurant",
        "shop": "retail",
        "paused": "retail",
        "typed": "restaurant",
        "old_type": "retail",
        "freetext": "retail",
    }
