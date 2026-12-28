from __future__ import annotations

from datetime import date, datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, CheckConstraint, Date, DateTime, Float, ForeignKey, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base


def _money(**kwargs):  # noqa: ANN202 - a mapped_column
    """An exact decimal amount (NUMERIC(14,2)) read back as a float, so it adds up with the
    older float columns in existing code without any Decimal/float mixing."""
    return mapped_column(Numeric(14, 2, asdecimal=False), **kwargs)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (UniqueConstraint("tenant_id", "client_reference_id", name="uq_invoices_tenant_client_reference"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), index=True)
    # An opaque client-generated id (one per checkout attempt, e.g. crypto.randomUUID()) that
    # makes create_invoice idempotent: a retried/duplicated POST with the same key returns the
    # already-created invoice instead of creating a second one. Nullable — a null value never
    # collides with another null under a standard unique index (every DB treats NULL <> NULL),
    # so invoices created before this existed, or via any path that doesn't set it, are unaffected.
    client_reference_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"))
    waiter_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True, index=True)
    invoice_number: Mapped[str] = mapped_column(String(30), index=True)
    customer_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("customers.id"), nullable=True)
    customer_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    customer_phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    gst_number: Mapped[str | None] = mapped_column(String(30), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="paid")
    subtotal: Mapped[float] = mapped_column(Float, default=0.0)
    discount_type: Mapped[str | None] = mapped_column(String(10), nullable=True)
    discount_value: Mapped[float] = mapped_column(Float, default=0.0)
    discount_amount: Mapped[float] = mapped_column(Float, default=0.0)
    taxable_amount: Mapped[float] = mapped_column(Float, default=0.0)
    tax_percentage: Mapped[float] = mapped_column(Float, default=0.0)
    tax_amount: Mapped[float] = mapped_column(Float, default=0.0)
    total_amount: Mapped[float] = mapped_column(Float, default=0.0, index=True)
    # Parcel charges: parcel_count × the shop's per-parcel amount at billing time (Settings
    # .parcel_charge_amount, frozen here). Added after tax, never taxed, included in total_amount.
    parcel_count: Mapped[int] = mapped_column(Integer, default=0)
    parcel_rate: Mapped[float] = mapped_column(Float, default=0.0)
    parcel_charge: Mapped[float] = mapped_column(Float, default=0.0)
    # GST split, set on bills from the Multiple GST layout (app/core/gst.py). supply_type is
    # "intra" (CGST + SGST) or "inter" (IGST); NULL marks a bill from the Simple layout, or from
    # before the split existed, which shows its single tax figure as it always did.
    supply_type: Mapped[str | None] = mapped_column(String(10), nullable=True)
    place_of_supply: Mapped[str | None] = mapped_column(String(2), nullable=True)
    customer_gstin: Mapped[str | None] = mapped_column(String(15), nullable=True)
    prices_include_tax: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    cgst_amount: Mapped[float] = _money(default=0.0, server_default="0")
    sgst_amount: Mapped[float] = _money(default=0.0, server_default="0")
    igst_amount: Mapped[float] = _money(default=0.0, server_default="0")
    payment_method: Mapped[str] = mapped_column(String(10), default="cash")
    # The UPI/card transaction id, as read off the customer's payment app or the card terminal.
    # This is what lets a bill be matched back to a bank statement line; cash has none, so it is
    # nullable. Recording it is NOT proof of payment — it is a reconciliation aid, and nothing in
    # the app verifies it against a provider.
    payment_reference: Mapped[str | None] = mapped_column(String(80), nullable=True)
    amount_tendered: Mapped[float | None] = mapped_column(Float, nullable=True)
    change_due: Mapped[float | None] = mapped_column(Float, nullable=True)
    payment_status: Mapped[str] = mapped_column(String(20), default="paid", index=True)
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    paid_amount: Mapped[float] = mapped_column(Float, default=0.0)
    outstanding_amount: Mapped[float] = mapped_column(Float, default=0.0)
    payment_terms: Mapped[str | None] = mapped_column(String(50), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    items: Mapped[list["InvoiceItem"]] = relationship(cascade="all, delete-orphan")
    payment_legs: Mapped[list["InvoicePaymentLeg"]] = relationship(
        cascade="all, delete-orphan", order_by="InvoicePaymentLeg.position", lazy="selectin",
    )


class InvoicePaymentLeg(Base):
    __tablename__ = "invoice_payment_legs"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_invoice_payment_leg_positive"),
        UniqueConstraint("invoice_id", "position", name="uq_invoice_payment_leg_position"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    invoice_id: Mapped[str] = mapped_column(String(36), ForeignKey("invoices.id"))
    position: Mapped[int] = mapped_column(Integer)
    payment_method: Mapped[str] = mapped_column(String(20))
    amount: Mapped[float] = _money()
    payment_reference: Mapped[str | None] = mapped_column(String(80), nullable=True)


class InvoiceItem(Base):
    __tablename__ = "invoice_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    invoice_id: Mapped[str] = mapped_column(String(36), ForeignKey("invoices.id"), index=True)
    product_id: Mapped[str] = mapped_column(String(36), ForeignKey("products.id"))
    product_name: Mapped[str] = mapped_column(String(200))
    restaurant_snapshot: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    identifier_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    identifier_value: Mapped[str] = mapped_column(String(80))
    quantity: Mapped[float] = mapped_column(Float)
    unit_price: Mapped[float] = mapped_column(Float)
    tax_rate_percent: Mapped[float] = mapped_column(Float, default=0.0)
    tax_amount: Mapped[float] = mapped_column(Float, default=0.0)
    line_subtotal: Mapped[float] = mapped_column(Float)
    line_total: Mapped[float] = mapped_column(Float)
    # Multiple GST bills: the line's taxable value after its share of the bill discount, and its
    # tax split. NULL taxable_amount = a Simple-layout (or older) line.
    taxable_amount: Mapped[float | None] = _money(nullable=True)
    cgst_amount: Mapped[float] = _money(default=0.0, server_default="0")
    sgst_amount: Mapped[float] = _money(default=0.0, server_default="0")
    igst_amount: Mapped[float] = _money(default=0.0, server_default="0")
    returned_quantity: Mapped[float] = mapped_column(Float, default=0.0)
    # The product's unit at billing time (app/core/units.py), so "2.5 kg" stays right on reprints
    # if the product's unit changes later. NULL on bills from before units existed means "pcs".
    unit: Mapped[str | None] = mapped_column(String(20), nullable=True)
