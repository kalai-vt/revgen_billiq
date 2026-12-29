from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.catalog import Product
from app.models.held_bill import HeldBill
from app.models.settings import Settings
from app.models.user import User
from app.modules.restaurant.modifiers import ModifierError, resolve_selections
from app.modules.sales.service import SalesError, price_parcels
from app.schemas.catalog import ProductOut
from app.schemas.pos import HeldBillCreate, HeldBillLineOut, HeldBillOut


class HeldBillError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message


def _to_held_bill_out(db: Session, held_bill: HeldBill) -> HeldBillOut:
    user = db.get(User, held_bill.created_by)
    lines: list[HeldBillLineOut] = []
    for raw_line in held_bill.lines:
        product = db.get(Product, raw_line["product_id"])
        if product is None:
            continue
        lines.append(
            HeldBillLineOut(
                product=ProductOut.model_validate(product),
                quantity=raw_line["quantity"],
                unit_price=raw_line.get("unit_price"),
                modifier_snapshot=raw_line.get("modifier_snapshot"),
            )
        )
    return HeldBillOut(
        id=held_bill.id,
        tenant_id=held_bill.tenant_id,
        customer_name=held_bill.customer_name,
        customer_phone=held_bill.customer_phone,
        discount_type=held_bill.discount_type,
        discount_value=held_bill.discount_value,
        tax_percentage=held_bill.tax_percentage,
        parcel_count=held_bill.parcel_count,
        payment_method=held_bill.payment_method,
        notes=held_bill.notes,
        lines=lines,
        created_by=held_bill.created_by,
        created_by_name=f"{user.first_name} {user.last_name}" if user else "",
        created_at=held_bill.created_at,
    )


def save_held_bill(
    db: Session, tenant_id: str, current_user: User, payload: HeldBillCreate, *, held_bill_id: str | None = None,
) -> HeldBillOut:
    if held_bill_id is None:
        held_bill = HeldBill(tenant_id=tenant_id, created_by=current_user.id)
    else:
        held_bill = db.scalar(select(HeldBill).where(
            HeldBill.tenant_id == tenant_id, HeldBill.id == held_bill_id,
        ).with_for_update())
        if held_bill is None:
            raise HeldBillError(404, "This held bill has already been checked out or discarded.")

    stored_lines = []
    for line in payload.lines:
        product = (
            db.query(Product)
            .filter(Product.tenant_id == tenant_id, Product.id == line.product_id, Product.deleted_at.is_(None))
            .first()
        )
        if not product:
            raise HeldBillError(404, f"Product {line.product_id} not found")
        try:
            snapshot = resolve_selections(db, tenant_id, product, line.modifier_options)
        except ModifierError as err:
            raise HeldBillError(err.status_code, err.message) from err
        stored_lines.append(line.model_dump(exclude={"modifier_options"}) | {"modifier_snapshot": snapshot})

    if payload.parcel_count:
        settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
        try:
            price_parcels(db, tenant_id, settings, payload.parcel_count)
        except SalesError as err:
            raise HeldBillError(err.status_code, err.message) from err

    for key, value in payload.model_dump(exclude_unset=held_bill_id is not None).items():
        setattr(held_bill, key, value)
    held_bill.lines = stored_lines
    db.add(held_bill)
    db.commit()
    db.refresh(held_bill)
    return _to_held_bill_out(db, held_bill)


def count_held_bills(db: Session, tenant_id: str) -> int:
    return db.scalar(select(func.count()).select_from(HeldBill).where(HeldBill.tenant_id == tenant_id)) or 0


def list_held_bills(db: Session, tenant_id: str) -> list[HeldBillOut]:
    held_bills = (
        db.query(HeldBill).filter(HeldBill.tenant_id == tenant_id).order_by(HeldBill.created_at.desc()).all()
    )
    return [_to_held_bill_out(db, hb) for hb in held_bills]


def get_held_bill(db: Session, tenant_id: str, held_bill_id: str) -> HeldBillOut | None:
    held_bill = (
        db.query(HeldBill).filter(HeldBill.tenant_id == tenant_id, HeldBill.id == held_bill_id).first()
    )
    if not held_bill:
        return None
    return _to_held_bill_out(db, held_bill)


def delete_held_bill(db: Session, tenant_id: str, held_bill_id: str) -> bool:
    held_bill = (
        db.query(HeldBill).filter(HeldBill.tenant_id == tenant_id, HeldBill.id == held_bill_id).with_for_update().first()
    )
    if not held_bill:
        return False
    db.delete(held_bill)
    db.commit()
    return True
