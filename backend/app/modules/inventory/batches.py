"""Stock batches by expiry date — the Batch & Expiry module.

A product with `track_expiry` keeps its stock in StockBatch rows, one per expiry date. Every stock
movement goes through write_stock_history, which calls apply_movement here:

- Stock in with an expiry date (manual add, purchase received, inventory import) goes into that
  date's batch.
- Stock out (a sale, a purchase return, a manual reduction) comes from the earliest expiry first
  (FEFO). Expired stock is sold too: the shop decides what to do with it, the till doesn't block.
- A movement that undoes an earlier one uses the batches that one recorded, so stock comes back
  where it came from: a voided bill or a customer return goes back into the batches the sale took
  it from; a cancelled purchase leaves from the batch it went into.
- Stock whose date isn't known (what was on the shelf when the product started tracking expiry,
  or a return the records can't place) sits in the product's batch with no expiry date, and is
  sold first.

The batches of a product always add up to its Inventory.quantity when that is above 0 (all empty
when it's 0 or below). apply_movement re-checks that before and after every movement, so a
product that starts tracking expiry, an oversell, or the module being off for a while all settle
by themselves.

check_expiring_stock raises the "expires soon" notification, once per batch.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.notifications import TYPE_EXPIRY_SOON, create_notification
from app.models.catalog import Product
from app.models.inventory import StockBatch, StockHistory
from app.models.returns import Return
from app.models.settings import Settings

_EPS = 1e-9
DEFAULT_ALERT_DAYS = 15

# A movement that undoes an earlier one, mapped to the reason of the movement it undoes. Both are
# written with the same reference_id (the invoice, purchase or return).
_UNDOES = {
    "sale_void": "sale",
    "purchase_return_cancelled": "purchase_return",
    "purchase_cancelled": "purchase",
    "return_cancelled": "return",
}


def batches_enabled(db: Session, tenant_id: str) -> bool:
    from app.modules.admin_features.service import get_effective_flags_for_tenant

    return bool(get_effective_flags_for_tenant(db, tenant_id).get("batch_expiry", False))


def product_tracks_expiry(db: Session, product: Product | None) -> bool:
    """Whether stock movements of this product must carry an expiry date right now."""
    return bool(product is not None and product.track_expiry and batches_enabled(db, product.tenant_id))


def _q(value: float) -> float:
    return round(value, 6)


def _fefo(batches: list[StockBatch]) -> list[StockBatch]:
    # Undated stock first (it was on the shelf before dates were recorded), then by expiry.
    return sorted(batches, key=lambda b: (b.expiry_date is not None, b.expiry_date or date.min))


def _move(batch: StockBatch, quantity: float) -> dict:
    return {
        "batch_id": batch.id,
        "expiry_date": batch.expiry_date.isoformat() if batch.expiry_date else None,
        "quantity": _q(quantity),
    }


class _Batches:
    """The batches of one product, loaded once per movement."""

    def __init__(self, db: Session, tenant_id: str, product_id: str) -> None:
        self.db = db
        self.tenant_id = tenant_id
        self.product_id = product_id
        self.rows: list[StockBatch] = (
            db.query(StockBatch)
            .filter(StockBatch.tenant_id == tenant_id, StockBatch.product_id == product_id)
            .all()
        )

    def by_id(self, batch_id: str) -> StockBatch | None:
        return next((b for b in self.rows if b.id == batch_id), None)

    def for_date(self, expiry: date | None) -> StockBatch:
        batch = next((b for b in self.rows if b.expiry_date == expiry), None)
        if batch is None:
            batch = StockBatch(
                tenant_id=self.tenant_id,
                product_id=self.product_id,
                expiry_date=expiry,
                quantity=0.0,
                received_quantity=0.0,
            )
            self.db.add(batch)
            self.db.flush()
            self.rows.append(batch)
        return batch

    def put(self, batch: StockBatch, quantity: float, moves: list[dict], *, received: bool = False) -> None:
        batch.quantity = _q(batch.quantity + quantity)
        if received:
            batch.received_quantity = _q((batch.received_quantity or 0.0) + quantity)
        moves.append(_move(batch, quantity))

    def take(self, batch: StockBatch, quantity: float, moves: list[dict]) -> float:
        """Takes up to `quantity` from the batch; returns how much it took."""
        taken = min(batch.quantity, quantity)
        if taken <= _EPS:
            return 0.0
        batch.quantity = _q(batch.quantity - taken)
        moves.append(_move(batch, taken))
        return taken

    def take_fefo(self, quantity: float, moves: list[dict]) -> float:
        """Takes `quantity`, earliest expiry first; returns what the batches couldn't cover."""
        remaining = quantity
        for batch in _fefo(self.rows):
            if remaining <= _EPS:
                break
            remaining = _q(remaining - self.take(batch, remaining, moves))
        return max(remaining, 0.0)

    def settle(self, stock: float) -> None:
        """Makes the batches add up to the product's stock (or to 0 when it isn't above 0)."""
        difference = _q(max(stock, 0.0) - sum(b.quantity for b in self.rows))
        if difference > _EPS:
            self.put(self.for_date(None), difference, [])
        elif difference < -_EPS:
            self.take_fefo(-difference, [])


def _recorded(db: Session, tenant_id: str, product_id: str, reason: str, reference_id: str) -> list[tuple[str, float]]:
    """Batches (and quantities) the movements with this reason and reference went through."""
    rows = (
        db.query(StockHistory)
        .filter(
            StockHistory.tenant_id == tenant_id,
            StockHistory.product_id == product_id,
            StockHistory.reason == reason,
            StockHistory.reference_id == reference_id,
        )
        .order_by(StockHistory.created_at)
        .all()
    )
    totals: dict[str, float] = {}
    for row in rows:
        for move in row.batch_movements or []:
            totals[move["batch_id"]] = totals.get(move["batch_id"], 0.0) + float(move["quantity"])
    return list(totals.items())


def _returnable(db: Session, tenant_id: str, product_id: str, return_id: str) -> list[tuple[str, float]]:
    """Where a customer return's stock goes back: the batches its invoice sold from, less what
    earlier returns of that invoice already put back. Latest expiry first."""
    ret = db.get(Return, return_id)
    if ret is None:
        return []
    sold = dict(_recorded(db, tenant_id, product_id, "sale", ret.invoice_id))
    earlier = (
        db.query(StockHistory)
        .join(Return, Return.id == StockHistory.reference_id)
        .filter(
            StockHistory.tenant_id == tenant_id,
            StockHistory.product_id == product_id,
            StockHistory.reason.in_(("return", "return_cancelled")),
            Return.invoice_id == ret.invoice_id,
        )
        .all()
    )
    for row in earlier:
        sign = -1.0 if row.reason == "return" else 1.0
        for move in row.batch_movements or []:
            if move["batch_id"] in sold:
                sold[move["batch_id"]] += sign * float(move["quantity"])
    return list(reversed([(batch_id, qty) for batch_id, qty in sold.items() if qty > _EPS]))


def apply_movement(
    db: Session,
    *,
    tenant_id: str,
    product_id: str,
    previous_stock: float,
    current_stock: float,
    added: float,
    removed: float,
    reason: str,
    reference_id: str | None,
    expiry_date: date | None,
) -> list[dict] | None:
    """Moves a tracked product's batches along with its stock. Returns the batch movements to
    record on the stock history row, or None for a product that doesn't track expiry."""
    product = db.get(Product, product_id)
    if not product_tracks_expiry(db, product):
        return None

    batches = _Batches(db, tenant_id, product_id)
    batches.settle(previous_stock)
    moves: list[dict] = []

    if added > _EPS:
        if expiry_date is not None:
            batches.put(batches.for_date(expiry_date), added, moves, received=True)
        else:
            remaining = added
            if reason == "return" and reference_id:
                sources = _returnable(db, tenant_id, product_id, reference_id)
            elif reason in _UNDOES and reference_id:
                sources = list(reversed(_recorded(db, tenant_id, product_id, _UNDOES[reason], reference_id)))
            else:
                sources = []
            for batch_id, limit in sources:
                batch = batches.by_id(batch_id)
                quantity = min(limit, remaining)
                if batch is None or quantity <= _EPS:
                    continue
                batches.put(batch, quantity, moves)
                remaining = _q(remaining - quantity)
            if remaining > _EPS:
                batches.put(batches.for_date(None), remaining, moves)

    if removed > _EPS:
        remaining = removed
        if reason in _UNDOES and reference_id:
            # Undoing a stock-in: take it back out of the batches it went into.
            for batch_id, limit in _recorded(db, tenant_id, product_id, _UNDOES[reason], reference_id):
                batch = batches.by_id(batch_id)
                if batch is not None and remaining > _EPS:
                    remaining = _q(remaining - batches.take(batch, min(limit, remaining), moves))
        batches.take_fefo(remaining, moves)

    batches.settle(current_stock)
    return moves


def expiry_alert_days(db: Session, tenant_id: str) -> int:
    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
    days = getattr(settings, "expiry_alert_days", None)
    return DEFAULT_ALERT_DAYS if days is None else int(days)


def today_utc() -> date:
    return datetime.now(timezone.utc).date()


def check_expiring_stock(db: Session, tenant_id: str, today: date | None = None) -> int:
    """Raises the "expires soon" notification for every batch with stock that expires within the
    shop's alert window (or already has) and hasn't been alerted yet. The caller commits.

    Runs when the notification list is read (the bell polls it), so an alert shows up on the
    first look of the day it becomes due, without a scheduled job.
    """
    if not batches_enabled(db, tenant_id):
        return 0
    today = today or today_utc()
    horizon = today + timedelta(days=expiry_alert_days(db, tenant_id))
    rows = (
        db.query(StockBatch, Product)
        .join(Product, Product.id == StockBatch.product_id)
        .filter(
            StockBatch.tenant_id == tenant_id,
            StockBatch.quantity > _EPS,
            StockBatch.expiry_date.isnot(None),
            StockBatch.expiry_date <= horizon,
            StockBatch.alerted_at.is_(None),
            Product.track_expiry.is_(True),
            Product.deleted_at.is_(None),
        )
        .order_by(StockBatch.expiry_date)
        .all()
    )
    now = datetime.now(timezone.utc)
    for batch, product in rows:
        days_left = (batch.expiry_date - today).days
        amount = f"{batch.quantity:g} {product.unit or 'pcs'}"
        when = f"{batch.expiry_date:%d %b %Y}"
        if days_left < 0:
            title, message = "Stock expired", f"'{product.name}': {amount} expired on {when}."
        elif days_left == 0:
            title, message = "Stock expires today", f"'{product.name}': {amount} expires today ({when})."
        else:
            plural = "day" if days_left == 1 else "days"
            title, message = "Stock expiring soon", f"'{product.name}': {amount} expires on {when} (in {days_left} {plural})."
        create_notification(
            db,
            tenant_id=tenant_id,
            type=TYPE_EXPIRY_SOON,
            title=title,
            message=message,
            entity_type="Product",
            entity_id=product.id,
        )
        batch.alerted_at = now
    return len(rows)
