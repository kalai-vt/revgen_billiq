from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.activity import ACTION_STOCK_UPDATED, MODULE_INVENTORY, log_activity
from app.core.notifications import TYPE_LOW_STOCK, create_notification
from app.models.catalog import Category, Product
from app.models.inventory import Inventory, StockBatch, StockHistory
from app.models.user import User
from app.modules.inventory.batches import (
    apply_movement,
    batches_enabled,
    expiry_alert_days,
    product_tracks_expiry,
    today_utc,
)
from app.schemas.inventory import (
    BatchMovementOut,
    InventoryDashboardOut,
    InventoryOut,
    StockAdjustRequest,
    StockBatchOut,
    StockHistoryOut,
)


class InventoryError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message


@dataclass
class _ExpiryWindow:
    """Today and the end of the shop's alert window, when the Batch & Expiry module is on."""

    today: date
    horizon: date


def _expiry_window(db: Session, tenant_id: str) -> _ExpiryWindow | None:
    if not batches_enabled(db, tenant_id):
        return None
    today = today_utc()
    return _ExpiryWindow(today=today, horizon=today + timedelta(days=expiry_alert_days(db, tenant_id)))


def _expiry_summaries(
    db: Session, tenant_id: str, product_ids: list[str], window: _ExpiryWindow | None
) -> dict[str, dict]:
    """Per product: the next expiry date with stock, and how much is expiring soon / expired."""
    if window is None or not product_ids:
        return {}
    rows = (
        db.query(StockBatch)
        .filter(
            StockBatch.tenant_id == tenant_id,
            StockBatch.product_id.in_(product_ids),
            StockBatch.quantity > 0,
            StockBatch.expiry_date.isnot(None),
        )
        .all()
    )
    out: dict[str, dict] = {}
    for batch in rows:
        entry = out.setdefault(batch.product_id, {"next": None, "expiring": 0.0, "expired": 0.0})
        if entry["next"] is None or batch.expiry_date < entry["next"]:
            entry["next"] = batch.expiry_date
        if batch.expiry_date < window.today:
            entry["expired"] += batch.quantity
        elif batch.expiry_date <= window.horizon:
            entry["expiring"] += batch.quantity
    return out


def _to_inventory_out(
    inv: Inventory, product: Product, category_name: str | None, expiry: dict | None = None
) -> InventoryOut:
    expiring = round(expiry["expiring"], 6) if expiry else 0.0
    expired = round(expiry["expired"], 6) if expiry else 0.0
    return InventoryOut(
        product_id=product.id,
        product_name=product.name,
        identifier_type=product.identifier_type,
        identifier_value=product.identifier_value,
        category_name=category_name,
        unit=product.unit or "pcs",
        quantity=inv.quantity,
        reorder_level=inv.reorder_level,
        cost_price=product.cost_price,
        selling_price=product.selling_price,
        tax_rate_percent=product.tax_rate_percent,
        is_low_stock=0 < inv.quantity <= inv.reorder_level,
        is_out_of_stock=inv.quantity <= 0,
        track_expiry=bool(product.track_expiry),
        next_expiry_date=expiry["next"] if expiry else None,
        expiring_quantity=expiring,
        expired_quantity=expired,
        is_expiring_soon=expiring > 0,
        is_expired=expired > 0,
        updated_at=inv.updated_at,
    )


def _to_inventory_outs(db: Session, tenant_id: str, rows) -> list[InventoryOut]:
    window = _expiry_window(db, tenant_id)
    summaries = _expiry_summaries(db, tenant_id, [product.id for _inv, product, _c in rows], window)
    return [
        _to_inventory_out(inv, product, category_name, summaries.get(product.id))
        for inv, product, category_name in rows
    ]


def _batch_movements_out(history: StockHistory) -> list[BatchMovementOut]:
    return [
        BatchMovementOut(expiry_date=m.get("expiry_date"), quantity=m.get("quantity", 0.0))
        for m in (history.batch_movements or [])
    ]


def _to_stock_history_out(db: Session, history: StockHistory) -> StockHistoryOut:
    product = db.get(Product, history.product_id)
    user = db.get(User, history.created_by)
    return StockHistoryOut(
        id=history.id,
        product_id=history.product_id,
        product_name=product.name if product else "",
        previous_stock=history.previous_stock,
        added=history.added,
        removed=history.removed,
        current_stock=history.current_stock,
        reason=history.reason,
        source=history.source,
        notes=history.notes,
        batches=_batch_movements_out(history),
        created_by=history.created_by,
        created_by_name=f"{user.first_name} {user.last_name}" if user else "",
        created_at=history.created_at,
    )


def write_stock_history(
    db: Session,
    tenant_id: str,
    product_id: str,
    previous_stock: float,
    added: float,
    removed: float,
    current_stock: float,
    reason: str,
    source: str,
    created_by: str,
    notes: str | None = None,
    reference_id: str | None = None,
    expiry_date: date | None = None,
) -> StockHistory:
    """Records a stock movement the caller has already applied to Inventory.quantity.

    `expiry_date` is the expiry of stock coming in, for products that track it (Batch & Expiry);
    the product's batches move along with the stock (app/modules/inventory/batches.py).
    """
    batch_movements = apply_movement(
        db,
        tenant_id=tenant_id,
        product_id=product_id,
        previous_stock=previous_stock,
        current_stock=current_stock,
        added=added,
        removed=removed,
        reason=reason,
        reference_id=reference_id,
        expiry_date=expiry_date,
    )
    history = StockHistory(
        tenant_id=tenant_id,
        product_id=product_id,
        previous_stock=previous_stock,
        added=added,
        removed=removed,
        current_stock=current_stock,
        reason=reason,
        source=source,
        reference_id=reference_id,
        notes=notes,
        batch_movements=batch_movements,
        created_by=created_by,
    )
    db.add(history)
    db.flush()

    product = db.get(Product, product_id)
    product_label = product.name if product else product_id
    delta = f"+{added:g}" if added else f"-{removed:g}"
    log_activity(
        db,
        tenant_id=tenant_id,
        user_id=created_by,
        module=MODULE_INVENTORY,
        action=ACTION_STOCK_UPDATED,
        description=f"Stock {delta} for '{product_label}' ({reason})",
        entity_type="Product",
        entity_id=product_id,
    )

    inv = db.query(Inventory).filter(Inventory.tenant_id == tenant_id, Inventory.product_id == product_id).first()
    if inv is not None and previous_stock > inv.reorder_level >= current_stock:
        # Only fire on the downward crossing into low-stock territory, not on every sale
        # while a product is already below threshold — that would spam the panel.
        create_notification(
            db,
            tenant_id=tenant_id,
            type=TYPE_LOW_STOCK,
            title="Low stock",
            message=f"'{product_label}' is now at {current_stock:g} units (reorder level {inv.reorder_level:g}).",
            entity_type="Product",
            entity_id=product_id,
        )

    return history


def _batches_with_stock(tenant_id: str):
    return (
        StockBatch.tenant_id == tenant_id,
        StockBatch.quantity > 0,
        StockBatch.expiry_date.isnot(None),
    )


def _inventory_query(
    db: Session, tenant_id: str, q: str | None, category_id: str | None, stock_status: str | None
):
    query = (
        db.query(Inventory, Product, Category.name)
        .join(Product, Inventory.product_id == Product.id)
        .outerjoin(Category, Product.category_id == Category.id)
        .filter(Inventory.tenant_id == tenant_id)
    )
    if q:
        pattern = f"%{q}%"
        query = query.filter(or_(Product.name.ilike(pattern), Product.identifier_value.ilike(pattern)))
    if category_id:
        query = query.filter(Product.category_id == category_id)
    if stock_status == "low":
        query = query.filter(Inventory.quantity > 0, Inventory.quantity <= Inventory.reorder_level)
    elif stock_status == "out":
        query = query.filter(Inventory.quantity <= 0)
    elif stock_status in ("expiring", "expired"):
        window = _expiry_window(db, tenant_id)
        if window is None:
            return query.filter(Inventory.id.is_(None))
        if stock_status == "expiring":
            due = (StockBatch.expiry_date >= window.today, StockBatch.expiry_date <= window.horizon)
        else:
            due = (StockBatch.expiry_date < window.today,)
        product_ids = db.query(StockBatch.product_id).filter(*_batches_with_stock(tenant_id), *due)
        query = query.filter(Product.track_expiry.is_(True), Product.id.in_(product_ids))
    return query


_SORTABLE_FIELDS = {
    "name": Product.name,
    "quantity": Inventory.quantity,
    "cost_price": Product.cost_price,
    "selling_price": Product.selling_price,
    "updated_at": Inventory.updated_at,
}


def list_inventory(
    db: Session,
    tenant_id: str,
    q: str | None = None,
    category_id: str | None = None,
    stock_status: str | None = None,
    page: int = 1,
    page_size: int = 20,
    sort_by: str = "name",
    sort_dir: str = "asc",
    *,
    active_only: bool = False,
) -> tuple[list[InventoryOut], int]:
    query = _inventory_query(db, tenant_id, q, category_id, stock_status)
    if active_only:
        query = query.filter(Product.tenant_id == tenant_id, Product.is_active.is_(True), Product.deleted_at.is_(None))
    total = query.with_entities(func.count(Inventory.id)).scalar() or 0
    sort_column = _SORTABLE_FIELDS.get(sort_by, Product.name)
    order = sort_column.asc() if sort_dir == "asc" else sort_column.desc()
    rows = query.order_by(order).offset((page - 1) * page_size).limit(page_size).all()
    return _to_inventory_outs(db, tenant_id, rows), total


def list_inventory_for_export(
    db: Session,
    tenant_id: str,
    q: str | None = None,
    category_id: str | None = None,
    stock_status: str | None = None,
) -> list[InventoryOut]:
    rows = _inventory_query(db, tenant_id, q, category_id, stock_status).order_by(Product.name).all()
    return _to_inventory_outs(db, tenant_id, rows)


def get_dashboard(db: Session, tenant_id: str) -> InventoryDashboardOut:
    base = (
        db.query(Inventory)
        .join(Product, Inventory.product_id == Product.id)
        .filter(Inventory.tenant_id == tenant_id, Product.is_active.is_(True))
    )
    total_products = base.count()
    total_stock_quantity = base.with_entities(func.coalesce(func.sum(Inventory.quantity), 0.0)).scalar() or 0.0
    inventory_value = (
        db.query(func.coalesce(func.sum(Inventory.quantity * Product.cost_price), 0.0))
        .join(Product, Inventory.product_id == Product.id)
        .filter(Inventory.tenant_id == tenant_id, Product.is_active.is_(True))
        .scalar()
        or 0.0
    )
    low_stock_count = base.filter(Inventory.quantity > 0, Inventory.quantity <= Inventory.reorder_level).count()
    out_of_stock_count = base.filter(Inventory.quantity <= 0).count()

    expiring_soon_count = 0
    expired_count = 0
    window = _expiry_window(db, tenant_id)
    if window is not None:
        tracked = base.filter(Product.track_expiry.is_(True))
        expiring_ids = db.query(StockBatch.product_id).filter(
            *_batches_with_stock(tenant_id),
            StockBatch.expiry_date >= window.today,
            StockBatch.expiry_date <= window.horizon,
        )
        expired_ids = db.query(StockBatch.product_id).filter(
            *_batches_with_stock(tenant_id), StockBatch.expiry_date < window.today
        )
        expiring_soon_count = tracked.filter(Product.id.in_(expiring_ids)).count()
        expired_count = tracked.filter(Product.id.in_(expired_ids)).count()

    recent_rows = (
        db.query(Inventory, Product, Category.name)
        .join(Product, Inventory.product_id == Product.id)
        .outerjoin(Category, Product.category_id == Category.id)
        .filter(Inventory.tenant_id == tenant_id)
        .order_by(Inventory.updated_at.desc())
        .limit(5)
        .all()
    )
    recently_updated = _to_inventory_outs(db, tenant_id, recent_rows)

    return InventoryDashboardOut(
        total_products=total_products,
        total_stock_quantity=round(total_stock_quantity, 2),
        inventory_value=round(inventory_value, 2),
        low_stock_count=low_stock_count,
        out_of_stock_count=out_of_stock_count,
        expiring_soon_count=expiring_soon_count,
        expired_count=expired_count,
        expiry_alert_days=(window.horizon - window.today).days if window else None,
        recently_updated=recently_updated,
    )


def adjust_stock(
    db: Session, tenant_id: str, product_id: str, current_user: User, payload: StockAdjustRequest
) -> StockHistoryOut:
    inv = db.query(Inventory).filter(Inventory.tenant_id == tenant_id, Inventory.product_id == product_id).first()
    if not inv:
        raise InventoryError(404, "Product not found")

    previous = inv.quantity
    added = 0.0
    removed = 0.0

    if payload.movement_type == "add":
        if payload.quantity <= 0:
            raise InventoryError(400, "Quantity to add must be greater than 0")
        added = payload.quantity
        new_quantity = previous + added
    elif payload.movement_type == "reduce":
        if payload.quantity <= 0:
            raise InventoryError(400, "Quantity to reduce must be greater than 0")
        if payload.quantity > previous:
            raise InventoryError(400, "Cannot reduce more than the current stock")
        removed = payload.quantity
        new_quantity = previous - removed
    else:
        new_quantity = payload.quantity
        if new_quantity >= previous:
            added = new_quantity - previous
        else:
            removed = previous - new_quantity

    if added > 0 and payload.expiry_date is None and product_tracks_expiry(db, db.get(Product, product_id)):
        raise InventoryError(400, "Enter the expiry date of the stock you're adding.")

    inv.quantity = new_quantity
    db.add(inv)

    history = write_stock_history(
        db,
        tenant_id=tenant_id,
        product_id=product_id,
        previous_stock=previous,
        added=added,
        removed=removed,
        current_stock=new_quantity,
        reason=payload.reason,
        source="manual",
        created_by=current_user.id,
        notes=payload.notes,
        expiry_date=payload.expiry_date if added > 0 else None,
    )
    db.commit()
    db.refresh(history)
    return _to_stock_history_out(db, history)


def list_stock_history(
    db: Session, tenant_id: str, product_id: str | None = None, page: int = 1, page_size: int = 20
) -> tuple[list[StockHistoryOut], int]:
    query = (
        db.query(StockHistory, Product.name, User.first_name, User.last_name)
        .join(Product, StockHistory.product_id == Product.id)
        .join(User, StockHistory.created_by == User.id)
        .filter(StockHistory.tenant_id == tenant_id)
    )
    if product_id:
        query = query.filter(StockHistory.product_id == product_id)

    total = query.with_entities(func.count(StockHistory.id)).scalar() or 0
    rows = (
        query.order_by(StockHistory.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    items = [
        StockHistoryOut(
            id=history.id,
            product_id=history.product_id,
            product_name=product_name,
            previous_stock=history.previous_stock,
            added=history.added,
            removed=history.removed,
            current_stock=history.current_stock,
            reason=history.reason,
            source=history.source,
            notes=history.notes,
            batches=_batch_movements_out(history),
            created_by=history.created_by,
            created_by_name=f"{first_name} {last_name}",
            created_at=history.created_at,
        )
        for history, product_name, first_name, last_name in rows
    ]
    return items, total


def list_batches(db: Session, tenant_id: str, product_id: str) -> list[StockBatchOut]:
    """A product's batches that still hold stock, earliest expiry first (undated stock last)."""
    inv = db.query(Inventory).filter(Inventory.tenant_id == tenant_id, Inventory.product_id == product_id).first()
    if not inv:
        raise InventoryError(404, "Product not found")
    window = _expiry_window(db, tenant_id)
    today = window.today if window else today_utc()
    horizon = window.horizon if window else today
    batches = (
        db.query(StockBatch)
        .filter(StockBatch.tenant_id == tenant_id, StockBatch.product_id == product_id, StockBatch.quantity > 0)
        .all()
    )
    batches.sort(key=lambda b: (b.expiry_date is None, b.expiry_date or date.max))
    out: list[StockBatchOut] = []
    for batch in batches:
        if batch.expiry_date is None:
            status, days_left = "no_expiry", None
        else:
            days_left = (batch.expiry_date - today).days
            status = "expired" if days_left < 0 else ("expiring" if batch.expiry_date <= horizon else "ok")
        out.append(
            StockBatchOut(
                id=batch.id,
                expiry_date=batch.expiry_date,
                quantity=batch.quantity,
                received_quantity=batch.received_quantity,
                days_left=days_left,
                status=status,
                created_at=batch.created_at,
            )
        )
    return out
