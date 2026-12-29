"""Restaurant table service: floors, tables, orders, KOTs, and billing an order into an Invoice.

Everything here maintains one invariant: the order is the single record of what a table has
consumed. KOTs are subsets of it sent to the kitchen, and billing turns it into exactly one
Invoice via the existing sales path — never a parallel sale that reporting would have to
reconcile against the order.
"""
from __future__ import annotations

import re
from math import ceil
from hashlib import sha256
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models.catalog import Product
from app.models.held_bill import HeldBill
from app.models.restaurant import (
    Kot,
    KotItem,
    RestaurantFloor,
    RestaurantOrder,
    RestaurantOrderItem,
    RestaurantTable,
)
from app.core.gst import compute_bill
from app.models.sales import Invoice
from app.models.settings import Settings
from app.models.user import User
from app.modules.sales import service as sales_service
from app.modules.restaurant import modifiers, quick_instructions
from app.schemas.restaurant_modifiers import ItemNotesUpdate, OrderItemOptions
from app.schemas.restaurant import (
    TableQuickBillRequest,
    SentItemCancellation,
    KOT_TRANSITIONS,
    FloorCreate,
    FloorUpdate,
    KotCreate,
    OrderBillRequest,
    OrderCreate,
    OrderItemCreate,
    OrderItemUpdate,
    OrderUpdate,
    SplitItemSelection,
    TableCreate,
    TableUpdate,
)
from app.modules.sales.service import SalesError
from app.schemas.sales import InvoiceCreate, InvoiceLineCreate


class RestaurantError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message
        super().__init__(message)


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---- Naming ----------------------------------------------------------------------------------

def table_label(name: str | None) -> str:
    """How a table is named in a sentence.

    Restaurants name their tables both ways — "4" and "Table 4" are both common — so a message
    built as f"Table {table.name}" reads "Table Table 4" for half of them. Mirrors
    `billing-app/src/features/restaurant/lib/tableLabel.ts` so the API and the UI say the same
    thing about the same table.
    """
    trimmed = (name or "").strip()
    if not trimmed:
        return "Table"
    return trimmed if re.match(r"^table\b", trimmed, re.IGNORECASE) else f"Table {trimmed}"


def natural_key(name: str | None) -> list:
    """Sort key that reads the numbers in a name as numbers.

    Tables are named "Table 1" … "Table 10", and a plain text sort puts Table 10 between Table 1
    and Table 2 — which is how the board, the setup list and every table dropdown ended up out of
    order. Splitting on digit runs and comparing those as integers gives 1, 2, … 9, 10.

    The leading "" keeps the pairs type-consistent (str, int, str, int …) whether or not the name
    starts with a digit, so "10A" and "Patio" never compare str against int.
    """
    parts = re.split(r"(\d+)", (name or "").strip().casefold())
    return [int(part) if part.isdigit() else part for part in parts]


# ---- Kitchen ---------------------------------------------------------------------------------

# A ticket is only *with the kitchen* while the food is still theirs to cook. Served tickets have
# been delivered and cancelled ones were pulled; neither appears on the kitchen board, so treating
# them as live is what made a finished table impossible to release while the kitchen screen sat
# empty. Defined once so the board, the order and the table can never disagree about what "live"
# means.
KOT_WITH_KITCHEN: tuple[str, ...] = ("pending", "preparing", "ready")


def kots_with_kitchen(order: RestaurantOrder) -> list[Kot]:
    return [kot for kot in order.kots if not kot.parent_kot_id and kot.status in KOT_WITH_KITCHEN]


# ---- Numbering -------------------------------------------------------------------------------

def _next_sequence(db: Session, model, tenant_id: str, column, prefix: str) -> str:
    """Per-tenant sequential number like ORD-000012 / KOT-000045.

    Derived from the highest existing number rather than a stored counter so it stays correct
    even if rows are deleted, and scoped per tenant so one restaurant's numbering never depends
    on another's volume.
    """
    latest = db.execute(
        select(func.max(column)).where(model.tenant_id == tenant_id, column.like(f"{prefix}-%"))
    ).scalar_one_or_none()
    seq = 0
    if latest:
        tail = str(latest).rsplit("-", 1)[-1]
        if tail.isdigit():
            seq = int(tail)
    return f"{prefix}-{seq + 1:06d}"


# ---- Floors ----------------------------------------------------------------------------------

def list_floors(db: Session, tenant_id: str, *, include_inactive: bool = False) -> list[RestaurantFloor]:
    stmt = select(RestaurantFloor).where(RestaurantFloor.tenant_id == tenant_id)
    if not include_inactive:
        stmt = stmt.where(RestaurantFloor.is_active.is_(True))
    rows = list(db.execute(stmt.order_by(RestaurantFloor.sort_order)).scalars())
    # Same numbers-as-numbers rule as tables, so "Floor 2" never sorts after "Floor 10".
    rows.sort(key=lambda floor: (floor.sort_order, natural_key(floor.name)))
    return rows


def create_floor(db: Session, tenant_id: str, payload: FloorCreate) -> RestaurantFloor:
    if _floor_name_taken(db, tenant_id, payload.name):
        raise RestaurantError(400, f'A floor named "{payload.name}" already exists.')
    floor = RestaurantFloor(tenant_id=tenant_id, name=payload.name.strip(), sort_order=payload.sort_order)
    db.add(floor)
    db.commit()
    db.refresh(floor)
    return floor


def _floor_name_taken(db: Session, tenant_id: str, name: str, exclude_id: str | None = None) -> bool:
    stmt = select(RestaurantFloor.id).where(
        RestaurantFloor.tenant_id == tenant_id, func.lower(RestaurantFloor.name) == name.strip().lower()
    )
    if exclude_id:
        stmt = stmt.where(RestaurantFloor.id != exclude_id)
    return db.execute(stmt).first() is not None


def update_floor(db: Session, tenant_id: str, floor_id: str, payload: FloorUpdate) -> RestaurantFloor:
    floor = _get_floor(db, tenant_id, floor_id)
    changes = payload.model_dump(exclude_unset=True)
    if "name" in changes and changes["name"] and _floor_name_taken(db, tenant_id, changes["name"], floor_id):
        raise RestaurantError(400, f'A floor named "{changes["name"]}" already exists.')
    for field, value in changes.items():
        setattr(floor, field, value)
    db.add(floor)
    db.commit()
    db.refresh(floor)
    return floor


def delete_floor(db: Session, tenant_id: str, floor_id: str) -> None:
    floor = _get_floor(db, tenant_id, floor_id)
    tables = db.execute(
        select(func.count()).select_from(RestaurantTable).where(
            RestaurantTable.tenant_id == tenant_id, RestaurantTable.floor_id == floor_id
        )
    ).scalar_one()
    if tables:
        # Deactivate instead of orphaning tables — a floor with tables on it is almost always a
        # rename/reorganize, not a mistake to erase.
        raise RestaurantError(400, "This floor still has tables. Move or delete them first.")
    db.delete(floor)
    db.commit()


def _get_floor(db: Session, tenant_id: str, floor_id: str) -> RestaurantFloor:
    floor = db.execute(
        select(RestaurantFloor).where(RestaurantFloor.tenant_id == tenant_id, RestaurantFloor.id == floor_id)
    ).scalar_one_or_none()
    if not floor:
        raise RestaurantError(404, "Floor not found.")
    return floor


# ---- Tables ----------------------------------------------------------------------------------

def _table_name_taken(db: Session, tenant_id: str, name: str, exclude_id: str | None = None) -> bool:
    stmt = select(RestaurantTable.id).where(
        RestaurantTable.tenant_id == tenant_id, func.lower(RestaurantTable.name) == name.strip().lower()
    )
    if exclude_id:
        stmt = stmt.where(RestaurantTable.id != exclude_id)
    return db.execute(stmt).first() is not None


def list_tables(db: Session, tenant_id: str, *, floor_id: str | None = None, include_inactive: bool = False) -> list[RestaurantTable]:
    stmt = select(RestaurantTable).where(RestaurantTable.tenant_id == tenant_id)
    if floor_id:
        stmt = stmt.where(RestaurantTable.floor_id == floor_id)
    if not include_inactive:
        stmt = stmt.where(RestaurantTable.is_active.is_(True))
    rows = list(db.execute(stmt).scalars())
    # Sorted here rather than in SQL: neither SQLite nor Postgres orders "Table 10" after
    # "Table 9" without a collation trick, and every screen reads tables through this one call,
    # so doing it here is what makes the order the same on the board, in Table Setup and in every
    # table picker.
    rows.sort(key=lambda table: natural_key(table.name))
    return rows


def create_table(db: Session, tenant_id: str, payload: TableCreate) -> RestaurantTable:
    if _table_name_taken(db, tenant_id, payload.name):
        raise RestaurantError(400, f'A table named "{payload.name}" already exists.')
    if payload.floor_id:
        _get_floor(db, tenant_id, payload.floor_id)
    table = RestaurantTable(
        tenant_id=tenant_id,
        name=payload.name.strip(),
        floor_id=payload.floor_id,
        seats=payload.seats,
        sort_order=payload.sort_order,
    )
    db.add(table)
    db.commit()
    db.refresh(table)
    return table


def update_table(db: Session, tenant_id: str, table_id: str, payload: TableUpdate) -> RestaurantTable:
    table = get_table(db, tenant_id, table_id)
    changes = payload.model_dump(exclude_unset=True)
    if "name" in changes and changes["name"] and _table_name_taken(db, tenant_id, changes["name"], table_id):
        raise RestaurantError(400, f'A table named "{changes["name"]}" already exists.')
    if changes.get("floor_id"):
        _get_floor(db, tenant_id, changes["floor_id"])
    for field, value in changes.items():
        setattr(table, field, value)
    db.add(table)
    db.commit()
    db.refresh(table)
    return table


def set_table_status(db: Session, tenant_id: str, table_id: str, status: str) -> RestaurantTable:
    table = get_table(db, tenant_id, table_id)
    active = _active_order_for_table(db, tenant_id, table_id)
    if active:
        # Reserving or clearing a table that is actively being served would desync the board from
        # the order behind it. The order has to be billed or cancelled first.
        raise RestaurantError(400, f"{table_label(table.name)} has an open order. Bill or cancel it first.")
    table.status = status
    db.add(table)
    db.commit()
    db.refresh(table)
    return table


def delete_table(db: Session, tenant_id: str, table_id: str) -> None:
    table = get_table(db, tenant_id, table_id)
    if _active_order_for_table(db, tenant_id, table_id):
        raise RestaurantError(400, f"{table_label(table.name)} has an open order. Bill or cancel it first.")
    db.delete(table)
    db.commit()


def get_table(db: Session, tenant_id: str, table_id: str) -> RestaurantTable:
    table = db.execute(
        select(RestaurantTable).where(RestaurantTable.tenant_id == tenant_id, RestaurantTable.id == table_id)
    ).scalar_one_or_none()
    if not table:
        raise RestaurantError(404, "Table not found.")
    return table


def sync_table_status(db: Session, table: RestaurantTable | None) -> None:
    """Keeps a table's status in step with the order on it.

    `occupied`/`billing` are consequences of order state, so they are never set by hand; a table
    with no live order falls back to `available` unless staff deliberately marked it `reserved`
    or `cleaning`, which have no order behind them and must survive.
    """
    if table is None:
        return
    active = _active_order_for_table(db, table.tenant_id, table.id)
    if active:
        table.status = "occupied"
    elif table.status in ("occupied", "billing"):
        table.status = "available"
    db.add(table)


def kitchen_state(order: RestaurantOrder | None) -> str | None:
    """How far the kitchen has got with this table's food.

    The table's own status stays the simple Available/Occupied/Billing that staff read at a
    glance; this is the detail behind it, so a server crossing the floor can see which table's
    food is ready without opening the order. Derived from the KOTs rather than stored, so it can
    never disagree with them.
    """
    if not order:
        return None
    live = [kot for kot in order.kots if kot.status != "cancelled" and not kot.parent_kot_id]
    if not live:
        return None
    # Reported in the order a cook works through them: anything still waiting outranks anything
    # already plated, because that is what the floor needs to know.
    if any(kot.status == "pending" for kot in live):
        return "sent"
    if any(kot.status == "preparing" for kot in live):
        return "preparing"
    if any(kot.status == "ready" for kot in live):
        return "ready"
    return "served"


def _active_order_for_table(db: Session, tenant_id: str, table_id: str) -> RestaurantOrder | None:
    return db.execute(
        select(RestaurantOrder).where(
            RestaurantOrder.tenant_id == tenant_id,
            RestaurantOrder.table_id == table_id,
            RestaurantOrder.status == "open",
        )
    ).scalars().first()


def floor_layout(db: Session, tenant_id: str) -> list[tuple[RestaurantFloor | None, list[tuple[RestaurantTable, RestaurantOrder | None]]]]:
    """The whole board in one pass: every floor with its tables and each table's open order.

    Deliberately not N+1 — the layout screen refreshes constantly, so orders are fetched once and
    matched in memory rather than queried per table.
    """
    floors = list_floors(db, tenant_id)
    tables = list_tables(db, tenant_id)
    open_orders = list(
        db.execute(
            select(RestaurantOrder)
            .where(RestaurantOrder.tenant_id == tenant_id, RestaurantOrder.status == "open")
            .options(selectinload(RestaurantOrder.items))
        ).scalars()
    )
    by_table: dict[str, RestaurantOrder] = {o.table_id: o for o in open_orders if o.table_id}

    grouped: list[tuple[RestaurantFloor | None, list[tuple[RestaurantTable, RestaurantOrder | None]]]] = []
    for floor in floors:
        rows = [(t, by_table.get(t.id)) for t in tables if t.floor_id == floor.id]
        grouped.append((floor, rows))
    unassigned = [(t, by_table.get(t.id)) for t in tables if not t.floor_id]
    if unassigned:
        grouped.append((None, unassigned))
    return grouped


# ---- Orders ----------------------------------------------------------------------------------

def _get_product(db: Session, tenant_id: str, product_id: str) -> Product:
    product = db.execute(
        select(Product).where(Product.tenant_id == tenant_id, Product.id == product_id, Product.deleted_at.is_(None))
    ).scalar_one_or_none()
    if not product:
        raise RestaurantError(404, "Product not found.")
    return product


def get_order(db: Session, tenant_id: str, order_id: str, *, lock: bool = False) -> RestaurantOrder:
    statement = (
        select(RestaurantOrder)
        .where(RestaurantOrder.tenant_id == tenant_id, RestaurantOrder.id == order_id)
        .options(selectinload(RestaurantOrder.items), selectinload(RestaurantOrder.kots).selectinload(Kot.items))
    )
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    order = db.execute(statement).scalar_one_or_none()
    if not order:
        raise RestaurantError(404, "Order not found.")
    return order


def _require_open(order: RestaurantOrder) -> None:
    if order.status != "open":
        raise RestaurantError(400, f"This order is {order.status} and can no longer be changed.")


def create_order(db: Session, tenant_id: str, current_user: User, payload: OrderCreate, *, commit: bool = True) -> RestaurantOrder:
    table: RestaurantTable | None = None
    if payload.order_type == "dine_in":
        if not payload.table_id:
            raise RestaurantError(400, "A dine-in order needs a table.")
        table = db.execute(select(RestaurantTable).where(
            RestaurantTable.id == payload.table_id, RestaurantTable.tenant_id == tenant_id,
        ).with_for_update()).scalar_one_or_none()
        if not table or not table.is_active:
            raise RestaurantError(404, "Table not found.")
        if current_user.role == "waiter" and table.status != "available":
            raise RestaurantError(409, "That table is unavailable.")
        existing = _active_order_for_table(db, tenant_id, table.id)
        if existing:
            # Selecting an occupied table opens its existing order rather than starting a second
            # one on the same table — two live orders on one table is the bug this prevents.
            raise RestaurantError(409, f"{table_label(table.name)} already has an open order.")

    order = RestaurantOrder(
        tenant_id=tenant_id,
        table_id=table.id if table else None,
        order_number=_next_sequence(db, RestaurantOrder, tenant_id, RestaurantOrder.order_number, "ORD"),
        order_type=payload.order_type,
        customer_id=payload.customer_id,
        customer_name=payload.customer_name,
        customer_phone=payload.customer_phone,
        guest_count=payload.guest_count,
        notes=payload.notes,
        created_by=current_user.id,
        waiter_id=current_user.id if current_user.role == "waiter" else None,
    )
    db.add(order)
    db.flush()

    for line in payload.items:
        _append_item(db, tenant_id, order, line)

    sync_table_status(db, table)
    if commit:
        db.commit()
    else:
        db.flush()
    return get_order(db, tenant_id, order.id)


def _append_item(db: Session, tenant_id: str, order: RestaurantOrder, line: OrderItemCreate) -> RestaurantOrderItem:
    product = _get_product(db, tenant_id, line.product_id)
    try:
        snapshot = modifiers.resolve_selections(db, tenant_id, product, line.modifier_options)
    except modifiers.ModifierError as err:
        raise RestaurantError(err.status_code, err.message) from err
    item = RestaurantOrderItem(
        order_id=order.id,
        product_id=product.id,
        product_name=product.name,
        identifier_value=getattr(product, "identifier_value", None),
        quantity=line.quantity,
        unit_price=line.unit_price if line.unit_price is not None else float(product.selling_price or 0),
        tax_rate_percent=float(getattr(product, "tax_rate_percent", 0) or 0),
        notes=line.notes,
        modifier_snapshot=snapshot,
    )
    db.add(item)
    return item


def add_items(db: Session, tenant_id: str, order_id: str, items: list[OrderItemCreate], *, commit: bool = True) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    _require_open(order)
    for line in items:
        _append_item(db, tenant_id, order, line)
    order.updated_at = _now()
    if commit:
        db.commit()
    else:
        db.flush()
        db.expire(order, ["items"])
    return get_order(db, tenant_id, order_id)


def update_order(db: Session, tenant_id: str, order_id: str, payload: OrderUpdate) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    _require_open(order)
    if "checkout_draft" in payload.model_fields_set and order.order_type != "takeaway":
        raise RestaurantError(400, "Checkout drafts are only available on takeaway orders.")
    if "parcel_count" in payload.model_fields_set:
        try:
            order.parcel_rate, order.parcel_charge = sales_service.price_parcels(
                db, tenant_id, pricing_settings(db, tenant_id), payload.parcel_count
            )
        except SalesError as err:
            raise RestaurantError(err.status_code, err.message) from err
        order.parcel_count_overridden = True
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(order, field, value)
    db.add(order)
    db.commit()
    return get_order(db, tenant_id, order_id)


def _get_item(db: Session, order: RestaurantOrder, item_id: str) -> RestaurantOrderItem:
    for item in order.items:
        if item.id == item_id:
            return item
    raise RestaurantError(404, "Order item not found.")


def item_fulfillment(order: RestaurantOrder, item: RestaurantOrderItem) -> str:
    return item.fulfillment_mode or ("parcel" if order.order_type == "takeaway" else "dine_in")


def _refresh_tagged_parcels(db: Session, order: RestaurantOrder) -> None:
    units = sum(line.quantity for line in order.items if not line.is_cancelled and line.fulfillment_mode == "parcel")
    if order.parcel_count_overridden and units:
        return
    count = min(99, ceil(units))
    try:
        rate, total = sales_service.price_parcels(db, order.tenant_id, pricing_settings(db, order.tenant_id), count)
    except SalesError:
        count = 0
        rate = total = 0.0
    order.parcel_count, order.parcel_rate, order.parcel_charge = count, rate, total
    if not units:
        order.parcel_count_overridden = False


def update_item_options(db: Session, tenant_id: str, order_id: str, item_id: str, payload: OrderItemOptions) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    _require_open(order)
    item = _get_item(db, order, item_id)
    quantity = payload.quantity if payload.quantity is not None else item.quantity
    if item.is_cancelled or quantity > item.quantity - item.sent_quantity:
        raise RestaurantError(409, "Edit only unsent quantities. Cancel sent portions and add a replacement for kitchen changes.")
    product = _get_product(db, tenant_id, item.product_id)
    eligible = modifiers.list_modifiers(db, tenant_id, product) if payload.addons is not None or payload.instructions is not None else []
    snapshot = modifiers.snapshot_options(payload, eligible, item.modifier_snapshot)
    if payload.quick_instruction_ids is not None:
        snapshot["quick_instructions"] = quick_instructions.snapshot_choices(
            quick_instructions.get_config(db, tenant_id), payload.quick_instruction_ids, item.modifier_snapshot,
        )
        if not snapshot["quick_instructions"]:
            del snapshot["quick_instructions"]
    mode = item.fulfillment_mode
    if "fulfillment_mode" in payload.model_fields_set:
        mode = payload.fulfillment_mode
    notes = payload.notes if "notes" in payload.model_fields_set else item.notes
    recalculate = "fulfillment_mode" in payload.model_fields_set and (mode == "parcel" or item.fulfillment_mode == "parcel")
    _apply_item_options(order, item, quantity, snapshot or None, mode, notes)
    if recalculate:
        _refresh_tagged_parcels(db, order)
    order.updated_at = _now()
    db.commit()
    return get_order(db, tenant_id, order_id)


def _apply_item_options(
    order: RestaurantOrder, item: RestaurantOrderItem, quantity: float,
    snapshot: dict | None, mode: str | None, notes: str | None,
) -> None:
    if quantity == item.quantity:
        item.modifier_snapshot, item.fulfillment_mode, item.notes = snapshot, mode, notes
        return
    item.quantity -= quantity
    order.items.append(RestaurantOrderItem(
        product_id=item.product_id, product_name=item.product_name, identifier_value=item.identifier_value,
        quantity=quantity, unit_price=item.unit_price, tax_rate_percent=item.tax_rate_percent,
        modifier_snapshot=snapshot, fulfillment_mode=mode, notes=notes,
    ))


def update_item_notes(db: Session, tenant_id: str, order_id: str, payload: ItemNotesUpdate) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    _require_open(order)
    config = quick_instructions.get_config(db, tenant_id) if payload.quick_instruction_ids is not None else None
    for item_id in dict.fromkeys(payload.item_ids):
        item = _get_item(db, order, item_id)
        remaining = item.quantity - item.sent_quantity
        if item.is_cancelled or remaining <= 0:
            raise RestaurantError(409, "Edit only unsent items. Cancel a sent portion before changing its kitchen notes.")
        snapshot = dict(item.modifier_snapshot or {})
        if config is not None and payload.quick_instruction_ids is not None:
            selected = quick_instructions.snapshot_choices(config, payload.quick_instruction_ids, snapshot)
            if selected:
                snapshot["quick_instructions"] = selected
            else:
                snapshot.pop("quick_instructions", None)
        _apply_item_options(order, item, remaining, snapshot or None, item.fulfillment_mode, payload.notes)
    order.updated_at = _now()
    db.commit()
    return get_order(db, tenant_id, order_id)


def _check_preparation_options(db: Session, order: RestaurantOrder, chosen: list[RestaurantOrderItem]) -> None:
    from app.modules.admin_features.service import get_effective_flags_for_tenant

    if not get_effective_flags_for_tenant(db, order.tenant_id).get("restaurant_instructions"):
        return
    for item in chosen:
        if item.quantity <= item.sent_quantity:
            continue
        available = modifiers.list_modifiers(db, order.tenant_id, _get_product(db, order.tenant_id, item.product_id))
        selected_ids = {group["id"] for group in (item.modifier_snapshot or {}).get("instructions", [])}
        for option in available:
            if option.kind == "instruction" and option.required and option.id not in selected_ids:
                raise RestaurantError(400, f"Choose {option.name} for {item.product_name}.")


def update_item(db: Session, tenant_id: str, order_id: str, item_id: str, payload: OrderItemUpdate) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    _require_open(order)
    item = _get_item(db, order, item_id)
    changes = payload.model_dump(exclude_unset=True)
    if item.is_cancelled:
        raise RestaurantError(409, "This item was cancelled. Add a new line to order it again.")
    if "quantity" in changes and changes["quantity"] is not None:
        if changes["quantity"] < item.sent_quantity:
            # Reducing below what the kitchen is already cooking has to go through KOT
            # cancellation, otherwise the bill and the pass would silently disagree.
            raise RestaurantError(
                400,
                f"{item.product_name}: {item.sent_quantity:g} already sent to the kitchen. Cancel the KOT to reduce below that.",
            )
        item.quantity = changes["quantity"]
    if "notes" in changes:
        if item.sent_quantity and changes["notes"] != item.notes:
            raise RestaurantError(409, "Cancel the sent portion and add a replacement to change kitchen notes.")
        item.notes = changes["notes"]
    if item.fulfillment_mode == "parcel" and "quantity" in changes:
        _refresh_tagged_parcels(db, order)
    order.updated_at = _now()
    db.add(item)
    db.commit()
    return get_order(db, tenant_id, order_id)


def remove_item(db: Session, tenant_id: str, order_id: str, item_id: str) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    _require_open(order)
    item = _get_item(db, order, item_id)
    if item.sent_quantity > 0:
        raise RestaurantError(
            400, f"{item.product_name} has already gone to the kitchen. Cancel its KOT instead of removing the line."
        )
    if not any(other.id != item.id and not other.is_cancelled for other in order.items):
        order.parcel_count = 0
        order.parcel_rate = order.parcel_charge = 0.0
    if any(row.order_item_id == item.id for kot in order.kots for row in kot.items):
        item.is_cancelled = True
    else:
        order.items.remove(item)
        db.delete(item)
    if item.fulfillment_mode == "parcel":
        _refresh_tagged_parcels(db, order)
    order.updated_at = _now()
    db.commit()
    return get_order(db, tenant_id, order_id)


def cancel_order(
    db: Session, tenant_id: str, order_id: str, *, takeaway_draft: bool = False,
    current_user: User | None = None, reason: str | None = None,
) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    if takeaway_draft and order.order_type != "takeaway":
        raise RestaurantError(404, "Takeaway bill not found.")
    if order.status == "cancelled":
        return order
    _require_open(order)
    if order.invoice_id:
        raise RestaurantError(409, "Use the returns workflow for an invoiced order.")
    live_kots = kots_with_kitchen(order)
    if live_kots or any(item.sent_quantity > 0 for item in order.items):
        if current_user is None or current_user.role not in ("owner", "manager"):
            raise RestaurantError(403, "An owner or manager must cancel an order sent to the kitchen.")
        if not reason or not reason.strip():
            raise RestaurantError(409, "Enter a cancellation reason for this kitchen order.")
        for kot in live_kots:
            _pull_kot(db, tenant_id, kot, current_user, reason.strip())
    order.status = "cancelled"
    order.held_at = None
    order.checkout_draft = None
    order.closed_at = _now()
    db.add(order)
    if order.table_id:
        db.flush()
        sync_table_status(db, get_table(db, tenant_id, order.table_id))
    db.commit()
    return get_order(db, tenant_id, order_id)


def set_takeaway_hold(db: Session, tenant_id: str, order_id: str, held: bool, checkout_draft: dict | None = None) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id, lock=True)
    if order.order_type != "takeaway":
        raise RestaurantError(404, "Takeaway bill not found.")
    _require_open(order)
    if held and not any(not item.is_cancelled for item in order.items):
        raise RestaurantError(400, "Add an item before holding this bill.")
    if held != (order.held_at is not None):
        order.held_at = _now() if held else None
    if held and checkout_draft is not None:
        order.checkout_draft = checkout_draft
    db.commit()
    return order


def _open_takeaway_orders(tenant_id: str):
    return select(RestaurantOrder).where(
        RestaurantOrder.tenant_id == tenant_id,
        RestaurantOrder.status == "open",
        RestaurantOrder.order_type == "takeaway",
        RestaurantOrder.items.any(RestaurantOrderItem.is_cancelled.is_(False)),
    )


def count_takeaway_bills(db: Session, tenant_id: str) -> int:
    return db.scalar(select(func.count()).select_from(_open_takeaway_orders(tenant_id).subquery())) or 0


def list_takeaway_bills(db: Session, tenant_id: str, *, search: str, offset: int, limit: int):
    open_count = count_takeaway_bills(db, tenant_id)
    stmt = _open_takeaway_orders(tenant_id)
    if term := search.strip():
        stmt = stmt.where(or_(
            RestaurantOrder.order_number.icontains(term, autoescape=True),
            RestaurantOrder.customer_name.icontains(term, autoescape=True),
        ))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) if search.strip() else open_count
    stmt = stmt.order_by(RestaurantOrder.updated_at.desc(), RestaurantOrder.id).offset(offset).limit(limit)
    return list(db.scalars(stmt.options(selectinload(RestaurantOrder.items)))), open_count, total or 0


def takeaway_totals(order: RestaurantOrder, settings: Settings | None) -> dict[str, float | int]:
    totals = order_totals(order, settings)
    draft = order.checkout_draft or {}
    if draft.get("discount_type") and re.fullmatch(r"\d{1,12}(\.\d{0,2})?", draft.get("discount_value", "")):
        bill = compute_bill(
            [(item.effective_unit_price, item.quantity, item.tax_rate_percent or 0) for item in order.items if not item.is_cancelled],
            discount_type=draft["discount_type"], discount_value=float(draft["discount_value"]),
            prices_include_tax=bool(settings and settings.billing_layout == "multi_gst" and settings.prices_include_tax),
            supply_type="intra",
        )
        return {**totals, "total": bill.total}
    return totals


def list_orders(
    db: Session, tenant_id: str, *, status: str | None = None, table_id: str | None = None, limit: int = 50
) -> list[RestaurantOrder]:
    stmt = select(RestaurantOrder).where(RestaurantOrder.tenant_id == tenant_id)
    if status:
        stmt = stmt.where(RestaurantOrder.status == status)
    if table_id:
        stmt = stmt.where(RestaurantOrder.table_id == table_id)
    stmt = stmt.order_by(RestaurantOrder.created_at.desc()).limit(limit).options(
        selectinload(RestaurantOrder.items), selectinload(RestaurantOrder.kots).selectinload(Kot.items)
    )
    return list(db.execute(stmt).scalars())


def pricing_settings(db: Session, tenant_id: str) -> Settings | None:
    """The shop settings order_totals prices with — load once per request, not per order."""
    return db.query(Settings).filter(Settings.tenant_id == tenant_id).first()


def order_totals(order: RestaurantOrder, settings: Settings | None = None) -> dict[str, float | int]:
    """What the open order will bill at, before any discount or parcels. A Multiple GST shop's
    order is priced by the same GST engine as its bill (prices may already include GST), so the
    table board and the bill agree; walk-in guests at a table are billed CGST + SGST."""
    if settings is not None and settings.billing_layout == "multi_gst":
        live = [item for item in order.items if not item.is_cancelled]
        bill = compute_bill(
            [(item.effective_unit_price, item.quantity, item.tax_rate_percent or 0.0) for item in live],
            discount_type=None,
            discount_value=0.0,
            prices_include_tax=bool(settings.prices_include_tax),
            supply_type="intra",
        )
        # Before GST, so the three figures add up on screen whether or not prices include GST.
        return {"subtotal": bill.taxable, "tax_amount": bill.tax, "total": bill.total, "item_count": len(live)}

    subtotal = 0.0
    tax_amount = 0.0
    count = 0
    for item in order.items:
        if item.is_cancelled:
            continue
        line = item.quantity * item.effective_unit_price
        subtotal += line
        tax_amount += line * (item.tax_rate_percent or 0) / 100
        count += 1
    return {
        "subtotal": round(subtotal, 2),
        "tax_amount": round(tax_amount, 2),
        "total": round(subtotal + tax_amount, 2),
        "item_count": count,
    }


# ---- Table operations ------------------------------------------------------------------------

def transfer_order(db: Session, tenant_id: str, order_id: str, to_table_id: str) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id)
    _require_open(order)
    target = get_table(db, tenant_id, to_table_id)
    if order.table_id == target.id:
        raise RestaurantError(400, "That order is already on this table.")
    if _active_order_for_table(db, tenant_id, target.id):
        raise RestaurantError(409, f"{table_label(target.name)} already has an open order.")

    source = get_table(db, tenant_id, order.table_id) if order.table_id else None
    order.table_id = target.id
    # A transferred takeaway becomes a dine-in order — it now has a table behind it.
    order.order_type = "dine_in"
    db.add(order)
    db.flush()
    sync_table_status(db, source)
    sync_table_status(db, target)
    db.commit()
    return get_order(db, tenant_id, order_id)


def merge_orders(db: Session, tenant_id: str, target_order_id: str, source_order_ids: list[str]) -> RestaurantOrder:
    target = get_order(db, tenant_id, target_order_id)
    _require_open(target)

    for source_id in source_order_ids:
        if source_id == target_order_id:
            raise RestaurantError(400, "An order cannot be merged into itself.")
        source = get_order(db, tenant_id, source_id, lock=True)
        _require_open(source)
        if source.waiter_id != target.waiter_id:
            raise RestaurantError(409, "Assign these orders to the same waiter before merging.")

        for item in list(source.items):
            # Re-point rather than copy, so KotItem rows still resolve to a live order item and
            # the kitchen history of the merged table survives the merge.
            item.order_id = target.id
            db.add(item)
        for kot in list(source.kots):
            kot.order_id = target.id
            db.add(kot)

        source.status = "merged"
        source.merged_into_order_id = target.id
        source.closed_at = _now()
        db.add(source)
        if source.table_id:
            db.flush()
            sync_table_status(db, get_table(db, tenant_id, source.table_id))

    db.commit()
    return get_order(db, tenant_id, target_order_id)


def split_order(
    db: Session, tenant_id: str, order_id: str, current_user: User, selections: list[SplitItemSelection], to_table_id: str | None
) -> RestaurantOrder:
    order = get_order(db, tenant_id, order_id)
    _require_open(order)

    target_table: RestaurantTable | None = None
    if to_table_id:
        target_table = get_table(db, tenant_id, to_table_id)
        if _active_order_for_table(db, tenant_id, target_table.id):
            raise RestaurantError(409, f"{table_label(target_table.name)} already has an open order.")

    new_order = RestaurantOrder(
        tenant_id=tenant_id,
        table_id=target_table.id if target_table else None,
        order_number=_next_sequence(db, RestaurantOrder, tenant_id, RestaurantOrder.order_number, "ORD"),
        order_type="dine_in" if target_table else "takeaway",
        customer_name=order.customer_name,
        customer_phone=order.customer_phone,
        created_by=current_user.id,
        waiter_id=order.waiter_id,
    )
    db.add(new_order)
    db.flush()

    for selection in selections:
        item = _get_item(db, order, selection.order_item_id)
        if selection.quantity > item.quantity:
            raise RestaurantError(400, f"{item.product_name}: only {item.quantity:g} on the order.")
        # Split quantities are billed separately but were cooked once — the moved portion carries
        # its share of what the kitchen already made, so neither bill re-sends it.
        moved_sent = min(item.sent_quantity, selection.quantity)
        db.add(
            RestaurantOrderItem(
                order_id=new_order.id,
                product_id=item.product_id,
                product_name=item.product_name,
                identifier_value=item.identifier_value,
                quantity=selection.quantity,
                unit_price=item.unit_price,
                tax_rate_percent=item.tax_rate_percent,
                notes=item.notes,
                fulfillment_mode=item.fulfillment_mode,
                modifier_snapshot=item.modifier_snapshot,
                sent_quantity=moved_sent,
            )
        )
        item.quantity -= selection.quantity
        item.sent_quantity -= moved_sent
        if item.quantity <= 0:
            db.delete(item)
        else:
            db.add(item)

    sync_table_status(db, target_table)
    db.commit()
    return get_order(db, tenant_id, new_order.id)


# ---- KOT -------------------------------------------------------------------------------------

def create_kot(db: Session, tenant_id: str, order_id: str, current_user: User, payload: KotCreate) -> Kot:
    order = get_order(db, tenant_id, order_id, lock=True)
    if payload.request_key:
        for ticket in order.kots:
            if not ticket.parent_kot_id and ticket.request_key == payload.request_key:
                return ticket
    _require_open(order)

    if payload.items is None:
        # Default: everything not yet sent. This is the common "fire the order" action and the
        # one that cannot get quantities wrong.
        selections = [
            (item, item.quantity - item.sent_quantity)
            for item in order.items
            if not item.is_cancelled and item.quantity - item.sent_quantity > 0
        ]
    else:
        selections = []
        seen: set[str] = set()
        for chosen in payload.items:
            item = _get_item(db, order, chosen.order_item_id)
            if item.id in seen or item.is_cancelled:
                raise RestaurantError(400, "Select each available order item once.")
            seen.add(item.id)
            remaining = item.quantity - item.sent_quantity
            if chosen.quantity > remaining:
                raise RestaurantError(
                    400, f"{item.product_name}: only {remaining:g} left to send to the kitchen."
                )
            selections.append((item, chosen.quantity))

    selections = [(item, qty) for item, qty in selections if qty > 0]
    if not selections:
        raise RestaurantError(400, "Everything on this order has already been sent to the kitchen.")
    _check_preparation_options(db, order, [item for item, _ in selections])

    kot = Kot(
        tenant_id=tenant_id,
        order_id=order.id,
        kot_number=_next_sequence(db, Kot, tenant_id, Kot.kot_number, "KOT"),
        notes=payload.notes,
        request_key=payload.request_key,
        created_by=current_user.id,
    )
    db.add(kot)
    db.flush()

    for item, qty in selections:
        db.add(
            KotItem(
                kot_id=kot.id,
                order_item_id=item.id,
                product_name=item.product_name,
                quantity=qty,
                notes=modifiers.kitchen_item_notes(item_fulfillment(order, item), item.modifier_snapshot, item.notes),
            )
        )
        item.sent_quantity += qty
        db.add(item)

    db.commit()
    return get_kot(db, tenant_id, kot.id)


def _previous_kitchen_cancellation(order: RestaurantOrder, parent: Kot, item_id: str) -> float:
    return sum(
        row.quantity for ticket in order.kots if ticket.parent_kot_id == parent.id
        for row in ticket.items if row.order_item_id == item_id
    )


def cancel_sent_item(
    db: Session, tenant_id: str, order_id: str, item_id: str, user: User, payload: SentItemCancellation,
) -> tuple[list[Kot], bool]:
    order = get_order(db, tenant_id, order_id, lock=True)
    reason = payload.reason.strip()
    if not reason:
        raise RestaurantError(400, "Enter a cancellation reason.")
    prior = [ticket for ticket in order.kots if ticket.parent_kot_id and ticket.request_key == payload.request_key]
    if prior:
        prior_items = [row for ticket in prior for row in ticket.items]
        if (any(row.order_item_id != item_id for row in prior_items)
                or abs(sum(row.quantity for row in prior_items) - payload.quantity) > 1e-8
                or any(ticket.cancel_reason != reason for ticket in prior)):
            raise RestaurantError(409, "This request key was already used for another cancellation.")
        return prior, False
    _require_open(order)
    item = _get_item(db, order, item_id)
    if item.is_cancelled or payload.quantity > item.sent_quantity:
        raise RestaurantError(400, "Cancel only the quantity already sent for this item.")

    remaining = payload.quantity
    notices = []
    for original in sorted(order.kots, key=lambda kot: (kot.created_at, kot.id), reverse=True):
        if original.parent_kot_id or original.status == "cancelled":
            continue
        available = sum(row.quantity for row in original.items if row.order_item_id == item_id)
        available -= _previous_kitchen_cancellation(order, original, item_id)
        quantity = min(remaining, available)
        if quantity <= 0:
            continue
        notice = Kot(
            tenant_id=tenant_id, order_id=order_id, parent_kot_id=original.id, request_key=payload.request_key,
            kot_number=_next_sequence(db, Kot, tenant_id, Kot.kot_number, "KOT"),
            notes=f"Cancel from {original.kot_number}: {reason}", cancel_reason=reason,
            created_by=user.id, cancelled_by=user.id, cancelled_at=_now(),
            items=[KotItem(order_item_id=item.id, product_name=item.product_name, quantity=quantity, notes=reason)],
        )
        db.add(notice)
        db.flush()
        notices.append(notice)
        remaining -= quantity
        if remaining <= 1e-8:
            break
    if remaining > 1e-8:
        db.rollback()
        raise RestaurantError(409, "Kitchen quantities changed. Reload this order before cancelling.")
    item.cancelled_quantity += payload.quantity
    item.quantity = max(0.0, item.quantity - payload.quantity)
    item.sent_quantity = max(0.0, item.sent_quantity - payload.quantity)
    item.is_cancelled = item.quantity <= 1e-8
    if all(line.is_cancelled for line in order.items):
        order.parcel_count = 0
        order.parcel_rate = order.parcel_charge = 0.0
    elif item.fulfillment_mode == "parcel":
        _refresh_tagged_parcels(db, order)
    order.updated_at = _now()
    db.commit()
    return notices, True


def get_kot(db: Session, tenant_id: str, kot_id: str) -> Kot:
    kot = db.execute(
        select(Kot).where(Kot.tenant_id == tenant_id, Kot.id == kot_id).options(selectinload(Kot.items))
    ).scalar_one_or_none()
    if not kot:
        raise RestaurantError(404, "KOT not found.")
    return kot


def list_kots(db: Session, tenant_id: str, *, status: str | None = None, limit: int = 100) -> list[Kot]:
    stmt = select(Kot).where(Kot.tenant_id == tenant_id)
    if status:
        stmt = stmt.where(Kot.status == status)
    return list(
        db.execute(stmt.order_by(Kot.created_at.desc()).limit(limit).options(selectinload(Kot.items))).scalars()
    )


def set_kot_status(db: Session, tenant_id: str, kot_id: str, status: str) -> Kot:
    kot = get_kot(db, tenant_id, kot_id)
    allowed = KOT_TRANSITIONS.get(kot.status, ())
    if status == kot.status:
        return kot
    if status not in allowed:
        raise RestaurantError(400, f"A {kot.status} KOT cannot become {status}.")
    if status == "cancelled":
        raise RestaurantError(400, "Use the cancel endpoint so a reason is recorded.")
    kot.status = status
    db.add(kot)
    db.commit()
    return get_kot(db, tenant_id, kot_id)


def _pull_kot(db: Session, tenant_id: str, kot: Kot, current_user: User, reason: str) -> None:
    """Cancel one ticket and put its quantities back. Does not commit — the caller decides how
    much work is one transaction, so releasing a table cannot half-cancel its tickets."""
    kot.status = "cancelled"
    kot.cancel_reason = reason
    kot.cancelled_by = current_user.id
    kot.cancelled_at = _now()
    db.add(kot)

    # Cancelling returns the quantities to "not yet sent" so they can be re-fired or removed —
    # without this the items would stay billable but unreachable by any kitchen ticket.
    order = get_order(db, tenant_id, kot.order_id)
    by_id = {item.id: item for item in order.items}
    for kot_item in kot.items:
        item = by_id.get(kot_item.order_item_id)
        if item:
            available = kot_item.quantity - _previous_kitchen_cancellation(order, kot, item.id)
            item.sent_quantity = max(0.0, item.sent_quantity - max(0.0, available))
            db.add(item)


def cancel_kot(db: Session, tenant_id: str, kot_id: str, current_user: User, reason: str) -> Kot:
    kot = get_kot(db, tenant_id, kot_id)
    order = get_order(db, tenant_id, kot.order_id, lock=True)
    _require_open(order)
    if kot.parent_kot_id:
        raise RestaurantError(400, "A cancellation notice must stay in kitchen history.")
    if kot.status in ("cancelled", "served"):
        raise RestaurantError(400, f"This KOT is already {kot.status}.")

    _pull_kot(db, tenant_id, kot, current_user, reason)
    db.commit()
    return get_kot(db, tenant_id, kot_id)


def mark_kot_printed(db: Session, tenant_id: str, kot_id: str) -> Kot:
    """A reprint is a counter bump on the same KOT, never a new one — a second KOT would tell the
    kitchen to cook the food twice."""
    kot = get_kot(db, tenant_id, kot_id)
    kot.print_count += 1
    kot.print_status = "printed"
    kot.last_print_error = None
    db.add(kot)
    db.commit()
    return get_kot(db, tenant_id, kot_id)


def mark_kot_print_failed(db: Session, tenant_id: str, kot_id: str, error: str | None) -> Kot:
    """Records that a ticket did not reach the printer.

    The KOT itself is never touched: the food was ordered whether or not paper came out, so the
    ticket stays on the kitchen screen, keeps its number, and can be retried. Losing it because a
    printer was offline is the failure this exists to prevent.
    """
    kot = get_kot(db, tenant_id, kot_id)
    kot.print_status = "failed"
    kot.last_print_error = (error or "The printer did not respond.")[:1000]
    db.add(kot)
    db.commit()
    return get_kot(db, tenant_id, kot_id)


# ---- Billing ---------------------------------------------------------------------------------

def active_order_for_table(db: Session, tenant_id: str, table_id: str) -> RestaurantOrder | None:
    """The table's one open order, or None. Never creates — this is the read both screens use to
    decide whether to resume a tab or start a fresh one."""
    get_table(db, tenant_id, table_id)
    return _active_order_for_table(db, tenant_id, table_id)


def release_table(
    db: Session,
    tenant_id: str,
    table_id: str,
    cancel_order: bool = False,
    current_user: User | None = None,
) -> RestaurantTable:
    """Puts an occupied table back to available.

    Never deletes the table itself — this releases the *occupancy*, which is why the UI calls it
    Release rather than Delete.

    Nothing is discarded silently: an order with items, or with tickets still in the kitchen,
    needs `cancel_order` — the API-level counterpart of the confirmation dialog. But once that
    confirmation is given, releasing cancels the whole thing, kitchen tickets included.

    Refusing on live tickets (as this used to) was a dead end. It told staff to cancel the tickets
    first, and the kitchen board had no cancel control at all — so a table whose food had been
    fired could not be cleared from either screen. Cancelling them here records the same reason
    and audit trail as the per-ticket flow, and returns the quantities to "not yet sent".
    """
    table = get_table(db, tenant_id, table_id)
    order = _active_order_for_table(db, tenant_id, table.id)

    if order:
        live_kots = kots_with_kitchen(order)
        has_items = any(not item.is_cancelled for item in order.items)
        if (has_items or live_kots) and not cancel_order:
            raise RestaurantError(
                409, f"{table_label(table.name)} has an order with items. Confirm cancelling it to release the table."
            )
        if live_kots:
            if current_user is None:
                # Every cancellation is attributable, so a caller with no user cannot pull food
                # the kitchen is already cooking.
                raise RestaurantError(
                    409,
                    f"{table_label(table.name)} has {len(live_kots)} kitchen ticket(s) with the kitchen. "
                    "Cancel those first, then release the table.",
                )
            reason = f"{table_label(table.name)} released — order cancelled"
            for kot in live_kots:
                _pull_kot(db, tenant_id, kot, current_user, reason)
        order.status = "cancelled"
        order.closed_at = _now()
        db.add(order)
        db.flush()

    sync_table_status(db, table)
    db.commit()
    return get_table(db, tenant_id, table_id)


def open_table_order(
    db: Session, tenant_id: str, current_user: User, table_id: str, items: list[OrderItemCreate], *, held_bill_id: str | None = None,
) -> RestaurantOrder:
    """Get the table's open order, creating it if there isn't one, and append `items` to it.

    The "fire this to the kitchen now, bill it later" half of counter-side dine-in. Appending to
    the existing tab rather than opening a second order is the whole point: a table sends several
    rounds to the kitchen across one sitting, and they all have to land on one bill.
    """
    table = get_table(db, tenant_id, table_id)
    if held_bill_id is not None:
        if not items:
            raise RestaurantError(400, "Add items before moving a held bill to a table.")
        held_bill = db.scalar(select(HeldBill).where(
            HeldBill.tenant_id == tenant_id, HeldBill.id == held_bill_id,
        ).with_for_update())
        if held_bill is None:
            raise RestaurantError(409, "This held bill has already been checked out, moved or discarded.")
        db.delete(held_bill)
    existing = _active_order_for_table(db, tenant_id, table.id)
    if existing:
        return add_items(db, tenant_id, existing.id, items) if items else existing
    return create_order(
        db,
        tenant_id,
        current_user,
        OrderCreate(order_type="dine_in", table_id=table_id, items=items),
    )


def quick_bill_table(
    db: Session, tenant_id: str, current_user: User, payload: TableQuickBillRequest
) -> Invoice:
    """Create the order for a table and bill it in one step.

    Deliberately built on the ordinary order + bill path rather than a shortcut into the invoice
    tables: a dine-in sale rung up at the counter has to leave exactly the same trail as one
    started from the table board — a real RestaurantOrder, the table's status synced, and one
    Invoice through the normal sales path — or table-wise reporting silently misses every sale
    taken this way.

    A table that already has an open tab gets the items appended to it and that tab billed, rather
    than a second order: create_order refuses an occupied table outright (two live orders on one
    table is the bug it prevents), so the existing one has to be found first.
    """
    table = db.execute(select(RestaurantTable).where(
        RestaurantTable.tenant_id == tenant_id, RestaurantTable.id == payload.table_id,
    ).with_for_update()).scalar_one_or_none()
    if table is None:
        raise RestaurantError(404, "Table not found.")
    reference = None
    if payload.client_reference_id:
        digest = sha256(f"{table.id}:{payload.client_reference_id}".encode()).hexdigest()[:48]
        reference = f"quick-bill:{digest}"
        prior = db.scalar(select(Invoice).where(
            Invoice.tenant_id == tenant_id, Invoice.client_reference_id == reference,
        ))
        if prior is not None:
            return prior
    existing = _active_order_for_table(db, tenant_id, table.id)
    if existing:
        order = add_items(db, tenant_id, existing.id, payload.items, commit=False)
    else:
        order = create_order(
            db,
            tenant_id,
            current_user,
            OrderCreate(
                order_type="dine_in",
                table_id=payload.table_id,
                customer_id=payload.customer_id,
                customer_name=payload.customer_name,
                customer_phone=payload.customer_phone,
                items=payload.items,
            ),
            commit=False,
        )
    return bill_order(db, tenant_id, order.id, current_user, payload, reference=reference)


def bill_order(
    db: Session, tenant_id: str, order_id: str, current_user: User, payload: OrderBillRequest,
    *, reference: str | None = None, expected_total: float | None = None,
) -> Invoice:
    """Turns the order into exactly one Invoice through the normal sales path.

    Reusing `sales_service.create_invoice` rather than writing invoice rows here is what keeps
    dine-in revenue identical to counter revenue everywhere downstream — stock movement, tax,
    outstanding balances, analytics and the invoice PDF all behave the same way.
    """
    order = get_order(db, tenant_id, order_id, lock=True)
    if current_user.role == "waiter" and order.waiter_id != current_user.id:
        raise RestaurantError(404, "Order not found.")
    if order.status == "billed" and order.invoice_id:
        invoice = sales_service.get_invoice(db, tenant_id, order.invoice_id)
        if invoice is not None:
            return invoice
    _require_open(order)

    restaurant_items = [item for item in order.items if not item.is_cancelled and item.quantity > 0]
    _check_preparation_options(db, order, restaurant_items)
    lines = [
        InvoiceLineCreate(product_id=item.product_id, quantity=item.quantity, unit_price=item.unit_price)
        for item in restaurant_items
    ]
    if not lines:
        raise RestaurantError(400, "This order has no items to bill.")

    totals = order_totals(order, pricing_settings(db, tenant_id))
    payment_type = "paid" if payload.mark_paid else "partial" if payload.payment_legs or payload.paid_now else "credit"
    invoice_payload = InvoiceCreate(
        customer_id=order.customer_id,
        customer_name=order.customer_name,
        customer_phone=order.customer_phone,
        lines=lines,
        discount_type=payload.discount_type,
        discount_value=payload.discount_value,
        tax_percentage=payload.tax_percentage,
        supply_type=payload.supply_type,
        payment_method=payload.payment_method,
        payment_legs=payload.payment_legs,
        payment_reference=payload.payment_reference,
        amount_tendered=payload.amount_tendered,
        payment_type=payment_type,
        paid_now=float(totals["total"]) if payload.mark_paid else payload.paid_now or 0.0,
        due_date=payload.due_date,
        idempotency_key=reference or f"restaurant:{order.id}",
        parcel_count=payload.parcel_count if "parcel_count" in payload.model_fields_set else order.parcel_count,
        parcel_rate=payload.parcel_rate,
    )
    reviewed_total = expected_total if expected_total is not None else payload.expected_total

    def finalize(invoice: Invoice) -> None:
        if reviewed_total is not None and abs(invoice.total_amount - reviewed_total) > 0.001:
            raise RestaurantError(409, "The bill total changed. Ask the cashier to review this order.")
        order.parcel_count = invoice.parcel_count
        order.parcel_rate = invoice.parcel_rate
        order.parcel_charge = invoice.parcel_charge
        order.invoice_id = invoice.id
        order.status = "billed"
        order.held_at = None
        order.checkout_draft = None
        order.closed_at = _now()
        if order.table_id:
            db.flush()
            sync_table_status(db, get_table(db, tenant_id, order.table_id))

    try:
        return sales_service.create_invoice(
            db, tenant_id, current_user, invoice_payload, waiter_id=order.waiter_id, finalize=finalize,
            restaurant_items=restaurant_items, restaurant_order_type=order.order_type,
        )
    except SalesError as err:
        raise RestaurantError(err.status_code, err.message) from err
