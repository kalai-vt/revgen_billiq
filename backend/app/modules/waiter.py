"""Waiter operations and reports scoped to the signed-in cafe and employee."""
from datetime import datetime, time, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.activity import ACTION_UPDATED, log_activity
from app.core.db import get_db
from app.core.deps import require_role
from app.core.responses import make_response
from app.core.timeutils import as_aware_utc
from app.core.waiter_access import waiter_flags
from app.models.catalog import Product
from app.models.restaurant import RestaurantOrder
from app.models.returns import Return
from app.models.sales import Invoice
from app.models.tenant import Tenant
from app.models.token import RefreshToken
from app.models.user import User
from app.modules.admin_features.service import get_effective_flags_for_tenant
from app.modules.catalog.search import product_name_shortcut, product_search_pattern
from app.modules.restaurant import service as orders
from app.modules.restaurant.router import _order_out
from app.schemas.restaurant import KotCreate, KotOut, OrderBillRequest, OrderCreate, OrderItemCreate, OrderItemUpdate

router = APIRouter(prefix="/api/waiter", tags=["waiter"])
waiter = require_role("waiter")
owner = require_role("owner")
management = require_role("owner", "manager")
Period = Literal["today", "last7", "last30"]
Platform = Literal["web", "android"]


class OrderStart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    table_id: str | None = None


class MenuLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: str
    quantity: FiniteFloat = Field(default=1, gt=0, le=9999)
    notes: str | None = Field(default=None, max_length=500)


class WaiterBill(BaseModel):
    model_config = ConfigDict(extra="forbid")
    payment_method: Literal["cash", "card", "upi"]
    expected_total: FiniteFloat = Field(ge=0)


class Assignment(BaseModel):
    waiter_id: str | None


class TeamAccess(BaseModel):
    active: bool | None = None
    can_view_waiter_reports: bool | None = None


class CheckoutAccess(BaseModel):
    enabled: bool


def order_action(action):
    try:
        return action()
    except orders.RestaurantError as error:
        raise HTTPException(error.status_code, error.message) from error


def own_order(db: Session, user: User, order_id: str):
    def get():
        order = orders.get_order(db, user.tenant_id, order_id, lock=True)
        if order.waiter_id != user.id:
            raise orders.RestaurantError(404, "Order not found.")
        return order
    return order_action(get)


def require_waiter_module(db: Session, user: User, platform: Platform = "web"):
    if not waiter_flags(db, user.tenant_id).get(platform):
        raise HTTPException(403, "Waiter access is disabled on this platform.")


@router.get("/workspace")
def workspace(user: User = Depends(waiter), db: Session = Depends(get_db)):
    tenant_id = user.tenant_id
    grouped = orders.floor_layout(db, tenant_id)
    prefs = orders.pricing_settings(db, tenant_id)
    tables = []
    for floor, rows in grouped:
        for table, order in rows:
            tables.append({
                "id": table.id, "name": table.name, "floor": floor.name if floor else None,
                "status": table.status,
                "order_id": order.id if order is not None and order.waiter_id == user.id else None,
            })
    own = db.scalars(select(RestaurantOrder).where(
        RestaurantOrder.tenant_id == tenant_id, RestaurantOrder.waiter_id == user.id,
        RestaurantOrder.status == "open",
    ).options(selectinload(RestaurantOrder.items)).order_by(RestaurantOrder.created_at.desc())).all()
    return make_response(True, "Workspace loaded", {
        "tables": tables,
        "orders": [
            {"id": row.id, "order_number": row.order_number, "table_id": row.table_id,
             "total": orders.order_totals(row, prefs)["total"]}
            for row in own
        ],
        "checkout_enabled": bool(prefs and prefs.waiter_checkout_enabled),
        "kitchen_enabled": bool(get_effective_flags_for_tenant(db, tenant_id).get("kot")),
        "currency": prefs.currency if prefs else "INR",
    })


@router.get("/menu")
def menu(q: str = Query("", max_length=100), page: int = Query(1, ge=1, le=1000),
         user: User = Depends(waiter), db: Session = Depends(get_db)):
    stmt = select(Product.id, Product.name, Product.selling_price, Product.unit, Product.image_url).where(
        Product.tenant_id == user.tenant_id, Product.is_active.is_(True), Product.deleted_at.is_(None),
    )
    term = q.strip()
    if term:
        direct = Product.name.ilike(product_search_pattern(term), escape="\\")
        shortcut = product_name_shortcut(Product.name, term)
        if shortcut is None:
            stmt = stmt.where(direct)
        else:
            stmt = stmt.where(or_(direct, shortcut)).order_by(case((direct, 0), else_=1))
    rows = db.execute(stmt.order_by(Product.name, Product.id).offset((page - 1) * 24).limit(25)).mappings().all()
    return make_response(True, "Menu loaded", {"items": [dict(row) for row in rows[:24]], "has_more": len(rows) > 24})


@router.post("/orders")
def start_order(body: OrderStart, user: User = Depends(waiter), db: Session = Depends(get_db)):
    order = order_action(lambda: orders.create_order(db, user.tenant_id, user, OrderCreate(
        order_type="dine_in" if body.table_id else "takeaway", table_id=body.table_id,
    )))
    return make_response(True, "Order opened", _order_out(db, order))


@router.get("/orders/{order_id}")
def get_order(order_id: str, user: User = Depends(waiter), db: Session = Depends(get_db)):
    return make_response(True, "Order loaded", _order_out(db, own_order(db, user, order_id)))


@router.post("/orders/{order_id}/items")
def add_item(order_id: str, body: MenuLine, user: User = Depends(waiter), db: Session = Depends(get_db)):
    own_order(db, user, order_id)
    order = order_action(lambda: orders.add_items(
        db, user.tenant_id, order_id, [OrderItemCreate(**body.model_dump())],
    ))
    return make_response(True, "Item added", _order_out(db, order))


@router.put("/orders/{order_id}/items/{item_id}")
def change_item(
    order_id: str, item_id: str, quantity: FiniteFloat = Query(ge=0, le=9999),
    user: User = Depends(waiter), db: Session = Depends(get_db),
):
    own_order(db, user, order_id)
    if quantity == 0:
        order = order_action(lambda: orders.remove_item(db, user.tenant_id, order_id, item_id))
    else:
        order = order_action(lambda: orders.update_item(db, user.tenant_id, order_id, item_id, OrderItemUpdate(quantity=quantity)))
    return make_response(True, "Item updated", _order_out(db, order))


@router.post("/orders/{order_id}/kot")
def send_to_kitchen(order_id: str, user: User = Depends(waiter), db: Session = Depends(get_db)):
    own_order(db, user, order_id)
    if not get_effective_flags_for_tenant(db, user.tenant_id).get("kot"):
        raise HTTPException(403, "Kitchen tickets are disabled.")
    kot = order_action(lambda: orders.create_kot(db, user.tenant_id, order_id, user, KotCreate()))
    return make_response(True, "Sent to kitchen", KotOut.model_validate(kot).model_dump(mode="json"))


@router.post("/orders/{order_id}/bill")
def checkout(order_id: str, body: WaiterBill, user: User = Depends(waiter), db: Session = Depends(get_db)):
    order = own_order(db, user, order_id)
    prefs = orders.pricing_settings(db, user.tenant_id)
    if not prefs or not prefs.waiter_checkout_enabled:
        raise HTTPException(403, "Ask your cashier to close this bill.")
    if order.status == "open":
        total = round(orders.order_totals(order, prefs)["total"] + order.parcel_charge, 2)
        if abs(total - body.expected_total) > 0.001:
            raise HTTPException(409, "The bill total changed. Review the order and try again.")
    invoice = order_action(lambda: orders.bill_order(db, user.tenant_id, order_id, user, OrderBillRequest(
        payment_method=body.payment_method, parcel_count=order.parcel_count, parcel_rate=order.parcel_rate,
    ), expected_total=body.expected_total))
    return make_response(True, "Order billed", {"id": invoice.id, "number": invoice.invoice_number})


def report_data(db: Session, user: User, period: Period, selected: str | None = None):
    tenant_id = user.tenant_id
    tenant = db.get(Tenant, tenant_id)
    try:
        zone = ZoneInfo(tenant.timezone if tenant else "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        zone = timezone.utc
    today = datetime.now(zone).date()
    first = today - timedelta(days={"today": 0, "last7": 6, "last30": 29}[period])
    start = datetime.combine(first, time.min, zone).astimezone(timezone.utc)
    end = datetime.combine(today + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
    users = select(User).where(User.tenant_id == tenant_id, User.role == "waiter").order_by(User.first_name, User.id)
    if selected:
        users = users.where(User.id == selected)
    people = db.scalars(users).all()
    if selected and not people:
        raise HTTPException(404, "Waiter not found.")
    refunds = select(Return.invoice_id, func.sum(Return.refund_amount).label("amount")).where(
        Return.tenant_id == tenant_id, Return.status != "cancelled",
    ).group_by(Return.invoice_id).subquery()
    filters = (Invoice.tenant_id == tenant_id, Invoice.status != "cancelled",
               Invoice.created_at >= start, Invoice.created_at < end)
    ids = [person.id for person in people]
    served = dict((row[0], (row[1], row[2])) for row in db.execute(
        select(Invoice.waiter_id, func.count(Invoice.id),
               func.sum(Invoice.total_amount - func.coalesce(refunds.c.amount, 0)))
        .outerjoin(refunds, refunds.c.invoice_id == Invoice.id)
        .where(*filters, Invoice.waiter_id.in_(ids)).group_by(Invoice.waiter_id)
    ))
    processed = dict(db.execute(select(Invoice.created_by, func.count(Invoice.id))
                                .where(*filters, Invoice.created_by.in_(ids))
                                .group_by(Invoice.created_by)).tuples().all())
    opened = dict(db.execute(select(RestaurantOrder.created_by, func.count(RestaurantOrder.id)).where(
        RestaurantOrder.tenant_id == tenant_id, RestaurantOrder.created_by.in_(ids),
        RestaurantOrder.created_at >= start, RestaurantOrder.created_at < end,
    ).group_by(RestaurantOrder.created_by)).tuples().all())
    entries = []
    for person in people:
        count, amount = served.get(person.id, (0, 0))
        entries.append({
            "id": person.id, "name": f"{person.first_name} {person.last_name}".strip(),
            "active": person.status == "active", "bills_served": count, "net_billed": round(float(amount), 2),
            "bills_processed": processed.get(person.id, 0), "orders_opened": opened.get(person.id, 0),
        })
    bills = []
    if selected:
        rows = db.execute(select(Invoice.id, Invoice.invoice_number, Invoice.created_at, Invoice.total_amount,
                                 Invoice.payment_status, Invoice.status, Invoice.created_by,
                                 User.first_name.label("cashier_first_name"), User.last_name.label("cashier_last_name"),
                                 func.coalesce(refunds.c.amount, 0).label("refunded"))
                          .outerjoin(User, (User.id == Invoice.created_by) & (User.tenant_id == tenant_id))
                          .outerjoin(refunds, refunds.c.invoice_id == Invoice.id)
                          .where(*filters, Invoice.waiter_id == selected)
                          .order_by(Invoice.created_at.desc(), Invoice.id.desc()).limit(30)).mappings().all()
        bills = [{
            "id": row["id"], "invoice_number": row["invoice_number"],
            "created_at": as_aware_utc(row["created_at"]).isoformat(),
            "status": row["status"], "payment_status": row["payment_status"], "total_amount": row["total_amount"],
            "net_billed": round(float(row["total_amount"] - row["refunded"]), 2),
            "billed_by": None if user.role == "waiter" else
            f"{row['cashier_first_name'] or ''} {row['cashier_last_name'] or ''}".strip() or None,
        } for row in rows]
    prefs = orders.pricing_settings(db, tenant_id)
    return {"waiters": entries, "bills": bills, "date_from": first.isoformat(), "date_to": today.isoformat(),
            "timezone": str(zone), "currency": prefs.currency if prefs else "INR"}


@router.get("/me/overview")
def my_overview(period: Period = "today", user: User = Depends(waiter), db: Session = Depends(get_db)):
    return make_response(True, "Overview loaded", report_data(db, user, period, user.id))


@router.get("/performance")
def team_performance(
    period: Period = "today", platform: Platform = "web", waiter_id: str | None = None,
    user: User = Depends(management), db: Session = Depends(get_db),
):
    require_waiter_module(db, user, platform)
    if user.role != "owner" and not user.can_view_waiter_reports:
        raise HTTPException(403, "The cafe owner has not granted team reporting access.")
    return make_response(True, "Team performance loaded", report_data(db, user, period, waiter_id))


@router.get("/management")
def get_management(user: User = Depends(management), db: Session = Depends(get_db)):
    prefs = orders.pricing_settings(db, user.tenant_id)
    return make_response(True, "Waiter settings loaded", {
        "platforms": waiter_flags(db, user.tenant_id),
        "can_view_reports": user.role == "owner" or user.can_view_waiter_reports,
        "checkout_enabled": bool(prefs and prefs.waiter_checkout_enabled),
    })


@router.get("/management/open-orders")
def get_open_waiter_orders(user: User = Depends(management), db: Session = Depends(get_db)):
    if not any(waiter_flags(db, user.tenant_id).values()):
        raise HTTPException(403, "Waiter access is disabled for this cafe.")
    rows = db.execute(select(RestaurantOrder.id, RestaurantOrder.order_number, RestaurantOrder.order_type,
                             User.first_name, User.last_name)
                      .join(User, (User.id == RestaurantOrder.waiter_id) & (User.tenant_id == user.tenant_id))
                      .where(RestaurantOrder.tenant_id == user.tenant_id, RestaurantOrder.status == "open")
                      .order_by(RestaurantOrder.created_at.desc(), RestaurantOrder.id)).mappings().all()
    return make_response(True, "Open waiter orders loaded", [{
        "id": row["id"], "order_number": row["order_number"], "order_type": row["order_type"],
        "waiter_name": f"{row['first_name']} {row['last_name']}".strip(),
    } for row in rows])


@router.put("/management/checkout")
def set_checkout(body: CheckoutAccess, user: User = Depends(owner), db: Session = Depends(get_db)):
    prefs = orders.pricing_settings(db, user.tenant_id)
    if prefs is None:
        raise HTTPException(404, "Cafe settings not found.")
    prefs.waiter_checkout_enabled = body.enabled
    db.commit()
    return make_response(True, "Waiter checkout updated", {"enabled": body.enabled})


@router.patch("/management/team/{member_id}")
def set_member_access(
    member_id: str, body: TeamAccess, user: User = Depends(owner), db: Session = Depends(get_db),
):
    member = db.scalar(select(User).where(User.id == member_id, User.tenant_id == user.tenant_id))
    if member is None or member.role not in ("waiter", "manager"):
        raise HTTPException(404, "Team member not found.")
    if body.active is not None:
        if member.role != "waiter":
            raise HTTPException(400, "This action only applies to waiter accounts.")
        member.status = "active" if body.active else "inactive"
        if not body.active:
            now = datetime.now(timezone.utc)
            member.waiter_session_version += 1
            db.query(RefreshToken).filter(RefreshToken.user_id == member.id, RefreshToken.revoked.is_(False)).update(
                {"revoked": True, "revoked_at": now},
            )
    if body.can_view_waiter_reports is not None:
        if member.role != "manager":
            raise HTTPException(400, "Only managers can receive team reporting access.")
        member.can_view_waiter_reports = body.can_view_waiter_reports
    db.commit()
    return make_response(True, "Team access updated", {})


@router.put("/management/orders/{order_id}/assignment")
def assign_order(
    order_id: str, body: Assignment, user: User = Depends(management), db: Session = Depends(get_db),
):
    if not any(waiter_flags(db, user.tenant_id).values()):
        raise HTTPException(403, "Waiter access is disabled for this cafe.")
    order = order_action(lambda: orders.get_order(db, user.tenant_id, order_id, lock=True))
    if order.status != "open":
        raise HTTPException(409, "Only an open order can be reassigned.")
    previous = order.waiter_id
    if body.waiter_id is not None:
        target = db.scalar(select(User).where(
            User.id == body.waiter_id, User.tenant_id == user.tenant_id,
            User.role == "waiter", User.status == "active",
        ))
        if target is None:
            raise HTTPException(404, "Active waiter not found.")
    order.waiter_id = body.waiter_id
    if previous != order.waiter_id:
        log_activity(
            db, tenant_id=user.tenant_id, user_id=user.id, module="restaurant", action=ACTION_UPDATED,
            description=f"Waiter reassigned from {previous or 'unassigned'} to {order.waiter_id or 'unassigned'}",
            entity_type="RestaurantOrder", entity_id=order.id,
        )
    db.commit()
    return make_response(True, "Waiter assignment saved", {"waiter_id": order.waiter_id})
