from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import require_role
from app.core.limits import require_feature
from app.core.responses import make_response
from app.models.catalog import Product
from app.models.restaurant import RestaurantOrder
from app.models.settings import Settings
from app.models.user import User
from app.modules.restaurant import modifiers, quick_instructions, service
from app.modules.restaurant.service import RestaurantError
from app.modules.sales.service import configured_parcel_rate
from app.schemas.restaurant_modifiers import ItemNotesUpdate, ModifierInput, ModifierOut, OrderItemOptions, QuickInstructionInput
from app.schemas.restaurant import (
    TableQuickBillRequest,
    TableReleaseRequest,
    FloorCreate,
    FloorLayoutOut,
    FloorOut,
    FloorUpdate,
    KotCancelRequest,
    KotPrintFailure,
    KotCreate,
    KotOut,
    KotStatusUpdate,
    OrderBillRequest,
    OrderCreate,
    OrderItemCreate,
    OrderItemUpdate,
    OrderOut,
    OrderTotals,
    OrderUpdate,
    SentItemCancellation,
    TableCreate,
    TableMergeRequest,
    TableOut,
    TableSplitRequest,
    TableStatusUpdate,
    TableTransferRequest,
    TableUpdate,
    TableWithOrderOut,
    TakeawayHoldRequest,
)

router = APIRouter(prefix="/api/restaurant", tags=["restaurant"], dependencies=[Depends(require_feature("restaurant"))])


def _handle(err: RestaurantError | modifiers.ModifierError) -> HTTPException:
    return HTTPException(status_code=err.status_code, detail=err.message)


def _order_out(db: Session, order: RestaurantOrder, pricing: Settings | None = None) -> dict[str, Any]:
    totals = service.order_totals(order, pricing or service.pricing_settings(db, order.tenant_id))
    table_name = None
    if order.table_id:
        try:
            table_name = service.get_table(db, order.tenant_id, order.table_id).name
        except RestaurantError:
            table_name = None
    out = OrderOut.model_validate(order)
    out.table_name = table_name
    out.totals = OrderTotals(**totals)  # type: ignore[arg-type]
    for item, model in zip(out.items, order.items):
        item.fulfillment_mode = service.item_fulfillment(order, model)
        item.line_total = round(model.quantity * model.effective_unit_price, 2)
    return out.model_dump(mode="json")


# ---- Floors ----

@router.get("/floors")
def get_floors(
    include_inactive: bool = False,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    floors = service.list_floors(db, current_user.tenant_id, include_inactive=include_inactive)
    return make_response(True, "Floors loaded", [FloorOut.model_validate(f).model_dump(mode="json") for f in floors])


@router.post("/floors", dependencies=[Depends(require_feature("floor_management"))])
def post_floor(
    payload: FloorCreate,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        floor = service.create_floor(db, current_user.tenant_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Floor created", FloorOut.model_validate(floor).model_dump(mode="json"))


@router.put("/floors/{floor_id}", dependencies=[Depends(require_feature("floor_management"))])
def put_floor(
    floor_id: str,
    payload: FloorUpdate,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        floor = service.update_floor(db, current_user.tenant_id, floor_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Floor updated", FloorOut.model_validate(floor).model_dump(mode="json"))


@router.delete("/floors/{floor_id}", dependencies=[Depends(require_feature("floor_management"))])
def delete_floor(
    floor_id: str,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        service.delete_floor(db, current_user.tenant_id, floor_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Floor deleted", None)


# ---- Tables ----

@router.get("/tables")
def get_tables(
    floor_id: str | None = None,
    include_inactive: bool = False,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    tables = service.list_tables(db, current_user.tenant_id, floor_id=floor_id, include_inactive=include_inactive)
    return make_response(True, "Tables loaded", [TableOut.model_validate(t).model_dump(mode="json") for t in tables])


@router.get("/layout")
def get_layout(
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """The floor board: every floor, its tables, and the open order on each — one request, so the
    layout screen never fans out per table."""
    grouped = service.floor_layout(db, current_user.tenant_id)
    pricing = service.pricing_settings(db, current_user.tenant_id)
    parcel_rate = configured_parcel_rate(db, current_user.tenant_id, pricing)
    payload = []
    for floor, rows in grouped:
        tables = []
        for table, order in rows:
            out = TableWithOrderOut.model_validate(table)
            if order:
                totals = service.order_totals(order, pricing)
                out.active_order_id = order.id
                out.active_order_number = order.order_number
                # Checkout prices the saved quantity at the shop's current rate.
                parcel_charge = round(order.parcel_count * parcel_rate, 2)
                out.active_order_total = round(totals["total"] + parcel_charge, 2)
                out.active_order_item_count = int(totals["item_count"])
                out.active_order_opened_at = order.created_at
                out.kitchen_state = service.kitchen_state(order)
            tables.append(out)
        payload.append(
            FloorLayoutOut(
                floor=FloorOut.model_validate(floor) if floor else None, tables=tables
            ).model_dump(mode="json")
        )
    return make_response(True, "Layout loaded", payload)


@router.post("/tables", dependencies=[Depends(require_feature("table_management"))])
def post_table(
    payload: TableCreate,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        table = service.create_table(db, current_user.tenant_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Table created", TableOut.model_validate(table).model_dump(mode="json"))


@router.put("/tables/{table_id}", dependencies=[Depends(require_feature("table_management"))])
def put_table(
    table_id: str,
    payload: TableUpdate,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        table = service.update_table(db, current_user.tenant_id, table_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Table updated", TableOut.model_validate(table).model_dump(mode="json"))


@router.put("/tables/{table_id}/status")
def put_table_status(
    table_id: str,
    payload: TableStatusUpdate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        table = service.set_table_status(db, current_user.tenant_id, table_id, payload.status)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Table updated", TableOut.model_validate(table).model_dump(mode="json"))


@router.delete("/tables/{table_id}", dependencies=[Depends(require_feature("table_management"))])
def delete_table(
    table_id: str,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        service.delete_table(db, current_user.tenant_id, table_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Table deleted", None)


# ---- Orders ----

@router.get("/kot-quick-instructions")
def get_kot_quick_instructions(
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    config = quick_instructions.get_config(db, current_user.tenant_id, include_inactive=current_user.role == "owner")
    return make_response(True, "KOT notes configuration loaded", config)


@router.post("/kot-quick-instructions", dependencies=[Depends(require_feature("kot_quick_instructions"))])
@router.put("/kot-quick-instructions/{instruction_id}", dependencies=[Depends(require_feature("kot_quick_instructions"))])
def put_kot_quick_instruction(
    payload: QuickInstructionInput,
    instruction_id: str | None = None,
    current_user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        config = quick_instructions.save_config(db, current_user.tenant_id, instruction_id, payload)
    except modifiers.ModifierError as err:
        raise _handle(err) from err
    return make_response(True, "Quick instruction saved", config)


@router.delete("/kot-quick-instructions/{instruction_id}", dependencies=[Depends(require_feature("kot_quick_instructions"))])
def delete_kot_quick_instruction(
    instruction_id: str,
    current_user: User = Depends(require_role("owner")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        config = quick_instructions.save_config(db, current_user.tenant_id, instruction_id, None)
    except modifiers.ModifierError as err:
        raise _handle(err) from err
    return make_response(True, "Quick instruction deleted", config)


@router.put("/orders/{order_id}/item-notes")
def put_order_item_notes(
    order_id: str,
    payload: ItemNotesUpdate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.update_item_notes(db, current_user.tenant_id, order_id, payload)
    except (RestaurantError, modifiers.ModifierError) as err:
        raise _handle(err) from err
    return make_response(True, "Kitchen notes saved", _order_out(db, order))


@router.get("/modifiers")
def get_modifiers(
    product_id: str | None = None,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    product = None
    if product_id:
        product = db.query(Product).filter_by(id=product_id, tenant_id=current_user.tenant_id, deleted_at=None).first()
        if not product:
            raise HTTPException(status_code=404, detail="Product not found.")
    rows = modifiers.list_modifiers(db, current_user.tenant_id, product)
    return make_response(True, "Restaurant options loaded", [ModifierOut.model_validate(row).model_dump(mode="json") for row in rows])


@router.post("/modifiers")
@router.put("/modifiers/{modifier_id}")
def put_modifier(
    payload: ModifierInput,
    modifier_id: str | None = None,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        row = modifiers.save_modifier(db, current_user.tenant_id, payload, modifier_id)
    except modifiers.ModifierError as err:
        raise HTTPException(status_code=err.status_code, detail=err.message) from err
    return make_response(True, "Restaurant option saved", ModifierOut.model_validate(row).model_dump(mode="json"))


@router.put("/orders/{order_id}/items/{item_id}/options")
def put_item_options(
    order_id: str, item_id: str, payload: OrderItemOptions,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.update_item_options(db, current_user.tenant_id, order_id, item_id, payload)
    except (RestaurantError, modifiers.ModifierError) as err:
        raise HTTPException(status_code=err.status_code, detail=err.message) from err
    return make_response(True, "Order options saved", _order_out(db, order))


@router.get("/takeaway")
def get_takeaway_bills(
    q: str = Query(default="", max_length=150),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=30, ge=1, le=100),
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    orders, open_count, total = service.list_takeaway_bills(
        db, current_user.tenant_id, search=q, offset=offset, limit=limit,
    )
    pricing = service.pricing_settings(db, current_user.tenant_id)
    items = []
    for order in orders:
        totals = service.takeaway_totals(order, pricing)
        items.append({
            "id": order.id, "order_number": order.order_number, "customer_name": order.customer_name,
            "updated_at": order.updated_at.isoformat(), "held": order.held_at is not None,
            "item_count": totals["item_count"], "total": round(totals["total"] + order.parcel_charge, 2),
        })
    return make_response(True, "Takeaway bills loaded", {"items": items, "open_count": open_count, "total": total})


@router.get("/takeaway/count")
def get_takeaway_bill_count(
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return make_response(True, "Open takeaway count loaded", {"open_count": service.count_takeaway_bills(db, current_user.tenant_id)})


@router.put("/orders/{order_id}/takeaway-hold")
def put_takeaway_hold(
    order_id: str,
    payload: TakeawayHoldRequest,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        draft = payload.checkout_draft.model_dump() if payload.checkout_draft is not None else None
        order = service.set_takeaway_hold(db, current_user.tenant_id, order_id, payload.held, draft)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Takeaway updated", _order_out(db, order))


@router.post("/orders/{order_id}/takeaway-cancel")
def post_takeaway_cancel(
    order_id: str,
    payload: KotCancelRequest | None = None,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.cancel_order(
            db, current_user.tenant_id, order_id, takeaway_draft=True,
            current_user=current_user, reason=payload.reason if payload else None,
        )
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Takeaway bill cancelled", _order_out(db, order))


@router.get("/orders")
def get_orders(
    status: Literal["open", "billed", "cancelled", "merged"] | None = None,
    table_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    orders = service.list_orders(db, current_user.tenant_id, status=status, table_id=table_id, limit=limit)
    pricing = service.pricing_settings(db, current_user.tenant_id)
    return make_response(True, "Orders loaded", [_order_out(db, o, pricing) for o in orders])


@router.post("/orders")
def post_order(
    payload: OrderCreate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.create_order(db, current_user.tenant_id, current_user, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order created", _order_out(db, order))


@router.get("/orders/{order_id}")
def get_order(
    order_id: str,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.get_order(db, current_user.tenant_id, order_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order loaded", _order_out(db, order))


@router.put("/orders/{order_id}")
def put_order(
    order_id: str,
    payload: OrderUpdate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.update_order(db, current_user.tenant_id, order_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order updated", _order_out(db, order))


@router.post("/orders/{order_id}/items")
def post_order_items(
    order_id: str,
    payload: list[OrderItemCreate],
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.add_items(db, current_user.tenant_id, order_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Items added", _order_out(db, order))


@router.put("/orders/{order_id}/items/{item_id}")
def put_order_item(
    order_id: str,
    item_id: str,
    payload: OrderItemUpdate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.update_item(db, current_user.tenant_id, order_id, item_id, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Item updated", _order_out(db, order))


@router.delete("/orders/{order_id}/items/{item_id}")
def delete_order_item(
    order_id: str,
    item_id: str,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.remove_item(db, current_user.tenant_id, order_id, item_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Item removed", _order_out(db, order))


@router.post("/orders/{order_id}/cancel")
def post_cancel_order(
    order_id: str,
    payload: KotCancelRequest | None = None,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.cancel_order(
            db, current_user.tenant_id, order_id,
            current_user=current_user, reason=payload.reason if payload else None,
        )
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order cancelled", _order_out(db, order))


@router.post("/orders/{order_id}/transfer", dependencies=[Depends(require_feature("table_transfer"))])
def post_transfer(
    order_id: str,
    payload: TableTransferRequest,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.transfer_order(db, current_user.tenant_id, order_id, payload.to_table_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order transferred", _order_out(db, order))


@router.post("/orders/{order_id}/merge", dependencies=[Depends(require_feature("table_merge"))])
def post_merge(
    order_id: str,
    payload: TableMergeRequest,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.merge_orders(db, current_user.tenant_id, order_id, payload.source_order_ids)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Orders merged", _order_out(db, order))


@router.post("/orders/{order_id}/split", dependencies=[Depends(require_feature("table_split"))])
def post_split(
    order_id: str,
    payload: TableSplitRequest,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        order = service.split_order(
            db, current_user.tenant_id, order_id, current_user, payload.items, payload.to_table_id
        )
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order split", _order_out(db, order))


@router.post("/orders/{order_id}/bill")
def post_bill(
    order_id: str,
    payload: OrderBillRequest,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        invoice = service.bill_order(db, current_user.tenant_id, order_id, current_user, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order billed", {"invoice_id": invoice.id, "invoice_number": invoice.invoice_number})


@router.get("/tables/{table_id}/active-order")
def get_table_active_order(
    table_id: str,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """The table's open order, or null. Both the Billing screen and the table board read this to
    resume an existing tab instead of starting a second one."""
    try:
        order = service.active_order_for_table(db, current_user.tenant_id, table_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Active order loaded", _order_out(db, order) if order else None)


@router.post("/tables/{table_id}/release", dependencies=[Depends(require_feature("table_management"))])
def post_release_table(
    table_id: str,
    payload: TableReleaseRequest,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Frees an occupied table. Releases the occupancy, never the table configuration."""
    try:
        table = service.release_table(db, current_user.tenant_id, table_id, payload.cancel_order, current_user)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Table released", TableOut.model_validate(table).model_dump(mode="json"))


@router.post("/tables/{table_id}/order", dependencies=[Depends(require_feature("table_management"))])
def post_open_table_order(
    table_id: str,
    items: list[OrderItemCreate],
    held_bill_id: str | None = Query(default=None, max_length=36),
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Open (or reuse) the table's running order and append these items to it."""
    try:
        order = service.open_table_order(db, current_user.tenant_id, current_user, table_id, items, held_bill_id=held_bill_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Order opened", _order_out(db, order))


@router.post("/tables/quick-bill", dependencies=[Depends(require_feature("table_management"))])
def post_table_quick_bill(
    payload: TableQuickBillRequest,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Bill a cart directly to a table from the POS screen, without walking the table board."""
    try:
        invoice = service.quick_bill_table(db, current_user.tenant_id, current_user, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Table billed", {"invoice_id": invoice.id, "invoice_number": invoice.invoice_number})


# ---- KOT ----

@router.post("/orders/{order_id}/items/{item_id}/cancel-sent", dependencies=[Depends(require_feature("kot"))])
def post_cancel_sent_item(
    order_id: str, item_id: str, payload: SentItemCancellation,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        tickets, created = service.cancel_sent_item(db, current_user.tenant_id, order_id, item_id, current_user, payload)
        order = service.get_order(db, current_user.tenant_id, order_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Kitchen cancellation saved", {
        "order": _order_out(db, order),
        "created": created,
        "tickets": [KotOut.model_validate(ticket).model_dump(mode="json") for ticket in tickets],
    })


@router.get("/kots", dependencies=[Depends(require_feature("kot"))])
def get_kots(
    status: Literal["pending", "preparing", "ready", "served", "cancelled"] | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    kots = service.list_kots(db, current_user.tenant_id, status=status, limit=limit)
    return make_response(True, "KOTs loaded", [KotOut.model_validate(k).model_dump(mode="json") for k in kots])


@router.post("/orders/{order_id}/kot", dependencies=[Depends(require_feature("kot"))])
def post_kot(
    order_id: str,
    payload: KotCreate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        kot = service.create_kot(db, current_user.tenant_id, order_id, current_user, payload)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Sent to kitchen", KotOut.model_validate(kot).model_dump(mode="json"))


@router.put("/kots/{kot_id}/status", dependencies=[Depends(require_feature("kot"))])
def put_kot_status(
    kot_id: str,
    payload: KotStatusUpdate,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        kot = service.set_kot_status(db, current_user.tenant_id, kot_id, payload.status)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "KOT updated", KotOut.model_validate(kot).model_dump(mode="json"))


@router.post("/kots/{kot_id}/cancel", dependencies=[Depends(require_feature("kot"))])
def post_cancel_kot(
    kot_id: str,
    payload: KotCancelRequest,
    current_user: User = Depends(require_role("owner", "manager")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        kot = service.cancel_kot(db, current_user.tenant_id, kot_id, current_user, payload.reason)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "KOT cancelled", KotOut.model_validate(kot).model_dump(mode="json"))


@router.post("/kots/{kot_id}/printed", dependencies=[Depends(require_feature("kot"))])
def post_kot_printed(
    kot_id: str,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        kot = service.mark_kot_printed(db, current_user.tenant_id, kot_id)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "KOT reprinted", KotOut.model_validate(kot).model_dump(mode="json"))


@router.post("/kots/{kot_id}/print-failed", dependencies=[Depends(require_feature("kot"))])
def post_kot_print_failed(
    kot_id: str,
    payload: KotPrintFailure,
    current_user: User = Depends(require_role("owner", "manager", "staff")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Records that a ticket could not be printed, so it stays visible and retryable."""
    try:
        kot = service.mark_kot_print_failed(db, current_user.tenant_id, kot_id, payload.error)
    except RestaurantError as err:
        raise _handle(err) from err
    return make_response(True, "Print failure recorded", KotOut.model_validate(kot).model_dump(mode="json"))
