from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

StockReason = Literal["purchase", "damage", "return", "adjustment", "opening_stock", "manual_correction"]
MovementType = Literal["add", "reduce", "adjust"]
CanonicalField = Literal[
    "pid", "sku", "product_name", "category", "quantity", "cost_price", "selling_price", "tax_percent",
    "expiry_date", "notes",
]
BatchStatus = Literal["expired", "expiring", "ok", "no_expiry"]
ImportRowStatus = Literal["ready", "warning", "error"]


class InventoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    product_id: str
    product_name: str
    identifier_type: str
    identifier_value: str
    category_name: str | None = None
    unit: str = "pcs"
    quantity: float
    reorder_level: float
    cost_price: float
    selling_price: float
    tax_rate_percent: float
    is_low_stock: bool
    is_out_of_stock: bool
    # Batch & Expiry (all empty/false while the module is off or the product doesn't track it).
    track_expiry: bool = False
    next_expiry_date: date | None = None
    expiring_quantity: float = 0.0
    expired_quantity: float = 0.0
    is_expiring_soon: bool = False
    is_expired: bool = False
    updated_at: datetime


class InventoryDashboardOut(BaseModel):
    total_products: int
    total_stock_quantity: float
    inventory_value: float
    low_stock_count: int
    out_of_stock_count: int
    # Batch & Expiry: products with stock expiring within the alert window / already expired.
    # expiry_alert_days is None while the module is off.
    expiring_soon_count: int = 0
    expired_count: int = 0
    expiry_alert_days: int | None = None
    recently_updated: list[InventoryOut]


class StockAdjustRequest(BaseModel):
    movement_type: MovementType
    quantity: float = Field(ge=0)
    reason: StockReason
    notes: str | None = None
    # Batch & Expiry: required when adding stock of a product that tracks expiry.
    expiry_date: date | None = None


class BatchMovementOut(BaseModel):
    expiry_date: date | None = None
    quantity: float


class StockBatchOut(BaseModel):
    id: str
    expiry_date: date | None = None
    quantity: float
    received_quantity: float
    days_left: int | None = None
    status: BatchStatus
    created_at: datetime


class StockHistoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    product_id: str
    product_name: str
    previous_stock: float
    added: float
    removed: float
    current_stock: float
    reason: str
    source: str
    notes: str | None = None
    # Batch & Expiry: the batches this movement went into or came out of.
    batches: list[BatchMovementOut] = []
    created_by: str
    created_by_name: str
    created_at: datetime


class ImportUploadResponse(BaseModel):
    import_id: str
    file_name: str
    source_type: str
    status: str
    rows_total: int
    detected_headers: list[str]
    auto_mapping: dict[CanonicalField, str | None]
    requires_mapping: bool


class ColumnMappingRequest(BaseModel):
    mapping: dict[CanonicalField, str | None]


class ImportRowOut(BaseModel):
    id: str
    row_number: int
    matched_product_id: str | None = None
    product_name: str | None = None
    current_stock: float | None = None
    quantity: float | None = None
    cost_price: float | None = None
    selling_price: float | None = None
    tax_percent: float | None = None
    expiry_date: date | None = None
    notes: str | None = None
    status: ImportRowStatus
    error_messages: list[str] = []
    is_skipped: bool


class ImportRowListOut(BaseModel):
    import_id: str
    status: str
    items: list[ImportRowOut]
    total: int
    ready_count: int
    warning_count: int
    error_count: int
    skipped_count: int


class ImportRowUpdateRequest(BaseModel):
    quantity: float | None = None
    cost_price: float | None = None
    selling_price: float | None = None
    tax_percent: float | None = None
    expiry_date: date | None = None
    notes: str | None = None
    is_skipped: bool | None = None


class ImportConfirmResponse(BaseModel):
    import_id: str
    status: str
    rows_imported: int
    rows_failed: int
    rows_skipped: int


class ImportHistoryOut(BaseModel):
    id: str
    file_name: str
    source_type: str
    status: str
    rows_total: int
    rows_imported: int
    rows_failed: int
    imported_by: str
    imported_by_name: str
    created_at: datetime
    completed_at: datetime | None = None


class ImportHistoryListOut(BaseModel):
    items: list[ImportHistoryOut]
    total: int
    page: int
    page_size: int
