from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Category(Base):
    __tablename__ = "categories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class Product(Base):
    __tablename__ = "products"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), index=True)
    category_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("categories.id"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(200), index=True)
    identifier_type: Mapped[str] = mapped_column(String(20), default="pid")
    identifier_label: Mapped[str | None] = mapped_column(String(50), nullable=True)
    identifier_value: Mapped[str] = mapped_column(String(80), index=True)
    barcode: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    cost_price: Mapped[float] = mapped_column(Float, default=0.0, index=True)
    selling_price: Mapped[float] = mapped_column(Float, default=0.0, index=True)
    tax_rate_percent: Mapped[float] = mapped_column(Float, default=0.0, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # What price and stock are counted in (app/core/units.py): Urea at ₹30 per "kg" is billed as
    # 2.5 kg. "pcs" is the default and isn't printed on bills.
    unit: Mapped[str] = mapped_column(String(20), default="pcs")
    # An optional pack sold as one tap at the till, e.g. "Bag" of 45 (in `unit`): billing a bag
    # adds 45 kg to the bill, and loose sales of the same product are still typed in kg.
    pack_label: Mapped[str | None] = mapped_column(String(30), nullable=True)
    pack_size: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Batch & Expiry module: every stock-in of this product records an expiry date, sales use the
    # earliest expiry first (app/modules/inventory/batches.py), and the shop is alerted before
    # stock expires. Off for products where expiry doesn't matter (tools, sprayers...).
    track_expiry: Mapped[bool] = mapped_column(Boolean, default=False)
    # Optional product photo (menu tiles on the Android POS, product lists). Stored like the tenant
    # logo — see catalog/service.py::save_product_image — and its size counts toward the plan's
    # storage limit, alongside avatars and the logo.
    image_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    image_size_bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Set when a product that's already on bills (or returns, orders, purchases, stock history...)
    # is deleted: it can't be erased without breaking those records, so it's archived instead —
    # hidden from every list, search and picker, its codes free to reuse, while old bills and
    # reports still find it. Products nothing refers to are erased outright. See delete_product.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class ProductIdentifier(Base):
    __tablename__ = "product_identifiers"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), index=True)
    product_id: Mapped[str] = mapped_column(String(36), ForeignKey("products.id"), index=True)
    identifier_type: Mapped[str] = mapped_column(String(20))
    identifier_label: Mapped[str | None] = mapped_column(String(50), nullable=True)
    identifier_value: Mapped[str] = mapped_column(String(80), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class ProductImportHistory(Base):
    __tablename__ = "product_import_history"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), index=True)
    file_name: Mapped[str] = mapped_column(String(255))
    source_type: Mapped[str] = mapped_column(String(20))
    column_mapping: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="uploaded")
    rows_total: Mapped[int] = mapped_column(Integer, default=0)
    rows_imported: Mapped[int] = mapped_column(Integer, default=0)
    rows_failed: Mapped[int] = mapped_column(Integer, default=0)
    imported_by: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ProductImportRow(Base):
    __tablename__ = "product_import_rows"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(36), ForeignKey("tenants.id"), index=True)
    import_id: Mapped[str] = mapped_column(String(36), ForeignKey("product_import_history.id"), index=True)
    row_number: Mapped[int] = mapped_column(Integer)
    raw_data: Mapped[dict] = mapped_column(JSON)
    matched_product_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("products.id"), nullable=True)
    # Units & Loose Items / Batch & Expiry columns; NULL when the file leaves them blank.
    unit: Mapped[str | None] = mapped_column(String(20), nullable=True)
    track_expiry: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    identifier_value: Mapped[str | None] = mapped_column(String(80), nullable=True)
    category_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("categories.id"), nullable=True)
    cost_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    selling_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    tax_rate_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    barcode: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="ready")
    error_messages: Mapped[list | None] = mapped_column(JSON, nullable=True)
    is_skipped: Mapped[bool] = mapped_column(Boolean, default=False)
