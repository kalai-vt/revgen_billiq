from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, false
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Settings(Base):
    __tablename__ = "settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), unique=True, index=True)
    logo_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    logo_size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    gst_number: Mapped[str | None] = mapped_column(String(30), nullable=True)
    invoice_prefix: Mapped[str] = mapped_column(String(20), default="INV")
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    theme: Mapped[str] = mapped_column(String(16), default="light")
    plan: Mapped[str] = mapped_column(String(20), default="basic")
    subscription_status: Mapped[str] = mapped_column(String(20), default="active")
    trial_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    trial_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    subscription_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    subscription_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    suspended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    suspension_reason: Mapped[str | None] = mapped_column(String(50), nullable=True)
    reactivated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reactivated_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    app_version: Mapped[str] = mapped_column(String(20), default="1.0.0")
    allow_manager_price_override: Mapped[bool] = mapped_column(Boolean, default=False)
    primary_search_field: Mapped[str] = mapped_column(String(20), default="identifier_value")
    default_identifier_type: Mapped[str] = mapped_column(String(20), default="pid")
    enable_multiple_identifiers: Mapped[bool] = mapped_column(Boolean, default=False)
    require_unique_identifier: Mapped[bool] = mapped_column(Boolean, default=True)

    # Invoice settings
    starting_invoice_number: Mapped[int] = mapped_column(Integer, default=1)
    receipt_footer: Mapped[str | None] = mapped_column(Text, nullable=True)
    decimal_precision: Mapped[int] = mapped_column(Integer, default=2)
    date_format: Mapped[str] = mapped_column(String(20), default="DD/MM/YYYY")

    # Business preferences
    default_tax_percent: Mapped[float] = mapped_column(Float, default=0.0)
    allow_discounts: Mapped[bool] = mapped_column(Boolean, default=True)
    simplified_kitchen_workflow: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    kot_quick_instructions: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    # Makes the shop-wide post-tax parcel rate available for opt-in billing.
    waiter_checkout_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    parcel_charge_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    parcel_charge_amount: Mapped[float] = mapped_column(Float, default=0.0)
    ai_daily_summary: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    auto_print_after_checkout: Mapped[bool] = mapped_column(Boolean, default=False)
    auto_print_printer_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    auto_print_paper_size: Mapped[str] = mapped_column(String(10), default="80mm")
    # NULL = never configured. Deliberately nullable rather than defaulted to a transport:
    # guessing one ("qz" on desktop) made an unconfigured till claim a transport it did not
    # have, so printing fell through to the browser dialog with no explanation.
    auto_print_device_mode: Mapped[str | None] = mapped_column(String(20), nullable=True)

    # UPI payment collection. `upi_vpa` is the merchant's own VPA ("business@upi") and is the one
    # field a payable QR cannot be built without: a `upi://pay` link with no `pa=` parameter is
    # not payable by any UPI app, which is exactly why the pre-existing payment QR only looked
    # like it worked. `upi_merchant_name` is the payee name the customer sees in their bank app,
    # falling back to the tenant's company name when unset.
    upi_vpa: Mapped[str | None] = mapped_column(String(255), nullable=True)
    upi_merchant_name: Mapped[str | None] = mapped_column(String(100), nullable=True)

    # Kitchen printer for KOTs — deliberately separate from auto_print_printer_name. In a real
    # kitchen the ticket prints on a machine by the pass while the bill prints at the till, so
    # one printer name cannot serve both. NULL falls back to the billing printer, which keeps a
    # single-printer shop working with no extra setup.
    kot_printer_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    kot_paper_size: Mapped[str] = mapped_column(String(10), default="80mm")
    enable_barcode: Mapped[bool] = mapped_column(Boolean, default=True)
    enable_customer_selection: Mapped[bool] = mapped_column(Boolean, default=False)
    allow_negative_stock: Mapped[bool] = mapped_column(Boolean, default=True)
    default_low_stock_threshold: Mapped[float] = mapped_column(Float, default=5.0)
    # Batch & Expiry: alert this many days before a batch expires.
    expiry_alert_days: Mapped[int] = mapped_column(Integer, default=15)
    # Which billing screen the shop gets, chosen by RevGenAI in the admin portal and never by the
    # shop itself (SettingsUpdate leaves it out): "simple" is one Tax % for the bill, "multi_gst"
    # taxes every line at its own product's GST rate with CGST + SGST or IGST (app/core/gst.py).
    # Signup picks it from the business type; existing shops stay "simple".
    billing_layout: Mapped[str] = mapped_column(String(20), default="simple", server_default="simple")
    # Multiple GST billing only: product prices already include GST (MRP-printed goods), so the
    # tax is taken out of the price rather than added on top. The owner's setting.
    prices_include_tax: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    default_payment_method: Mapped[str] = mapped_column(String(10), default="cash")

    # Settings > Billing Settings > Checkout Elements — per-tenant overrides for which optional
    # checkout elements render. NULL/missing keys fall back to app.core.checkout_elements'
    # registry defaults (see resolve_checkout_config), which all default True — so a tenant who
    # never visits this settings page keeps exactly today's checkout, unchanged.
    checkout_config: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    # Business profile (branding) — Invoice Designer
    tagline: Mapped[str | None] = mapped_column(String(200), nullable=True)
    address_line1: Mapped[str | None] = mapped_column(String(255), nullable=True)
    address_line2: Mapped[str | None] = mapped_column(String(255), nullable=True)
    city: Mapped[str | None] = mapped_column(String(100), nullable=True)
    state: Mapped[str | None] = mapped_column(String(100), nullable=True)
    pincode: Mapped[str | None] = mapped_column(String(20), nullable=True)
    website: Mapped[str | None] = mapped_column(String(255), nullable=True)
    pan_number: Mapped[str | None] = mapped_column(String(20), nullable=True)
    fssai_number: Mapped[str | None] = mapped_column(String(30), nullable=True)
    drug_license_number: Mapped[str | None] = mapped_column(String(30), nullable=True)
    msme_udyam_number: Mapped[str | None] = mapped_column(String(30), nullable=True)
    social_links: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    feedback_url: Mapped[str | None] = mapped_column(String(255), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)
