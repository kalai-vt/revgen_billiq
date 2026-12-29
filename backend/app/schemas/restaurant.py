from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from app.schemas.restaurant_modifiers import ModifierSelections

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat

from app.schemas.sales import PaymentLegInput

TableStatus = Literal["available", "occupied", "reserved", "billing", "cleaning"]
OrderType = Literal["dine_in", "takeaway"]
OrderStatus = Literal["open", "billed", "cancelled", "merged"]
KotStatus = Literal["pending", "preparing", "ready", "served", "cancelled"]

# The kitchen lifecycle only ever moves forward, plus cancellation from any live state. Encoded
# here rather than in the router so both the API and any future kitchen-display client agree on
# what a legal transition is.
KOT_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "pending": ("preparing", "ready", "served", "cancelled"),
    "preparing": ("ready", "served", "cancelled"),
    "ready": ("served", "cancelled"),
    "served": (),
    "cancelled": (),
}


# ---- Floors ----

class FloorCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = 0


class FloorUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = None
    is_active: bool | None = None


class FloorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    sort_order: int
    is_active: bool


# ---- Tables ----

class TableCreate(BaseModel):
    name: str = Field(min_length=1, max_length=50)
    floor_id: str | None = None
    seats: int = Field(default=4, ge=1, le=100)
    sort_order: int = 0


class TableUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=50)
    floor_id: str | None = None
    seats: int | None = Field(default=None, ge=1, le=100)
    sort_order: int | None = None
    is_active: bool | None = None


class TableStatusUpdate(BaseModel):
    """Only the statuses a human sets directly. `occupied`/`billing` are consequences of the
    order on the table and are managed by the service, so allowing them here would let the board
    drift out of step with the actual orders."""

    status: Literal["available", "reserved", "cleaning"]


class TableOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    floor_id: str | None = None
    seats: int
    status: TableStatus
    sort_order: int
    is_active: bool


class TableWithOrderOut(TableOut):
    """A table as the floor layout needs it: its own state plus a thin summary of whatever order
    is sitting on it, so the board renders in one request instead of N+1 per table."""

    active_order_id: str | None = None
    active_order_number: str | None = None
    active_order_total: float | None = None
    active_order_item_count: int | None = None
    active_order_opened_at: datetime | None = None
    # Kitchen progress behind the simple table status — see service.kitchen_state.
    kitchen_state: Literal["sent", "preparing", "ready", "served"] | None = None


class FloorLayoutOut(BaseModel):
    floor: FloorOut | None = None
    tables: list[TableWithOrderOut]


# ---- Orders ----

class OrderItemCreate(BaseModel):
    modifier_options: ModifierSelections | None = None
    product_id: str
    quantity: float = Field(gt=0)
    # Optional override; when omitted the product's own selling price is used, so a caller can
    # never silently bill a stale price it read earlier.
    unit_price: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=500)


class OrderCreate(BaseModel):
    order_type: OrderType = "dine_in"
    table_id: str | None = None
    customer_id: str | None = None
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=50)
    guest_count: int | None = Field(default=None, ge=1)
    notes: str | None = Field(default=None, max_length=1000)
    items: list[OrderItemCreate] = Field(default_factory=list)


class OrderItemUpdate(BaseModel):
    quantity: float | None = Field(default=None, gt=0)
    notes: str | None = Field(default=None, max_length=500)


class CheckoutDraftLeg(BaseModel):
    method: Literal["cash", "card", "upi"]
    amount: str = Field(max_length=16)
    reference: str = Field(max_length=150)


class TakeawayCheckoutDraft(BaseModel):
    method: Literal["cash", "card", "upi"]
    payment_type: Literal["paid", "partial", "credit"]
    payment_reference: str = Field(default="", max_length=150)
    discount_type: Literal["flat", "percent"] | None = None
    discount_value: str = Field(default="", max_length=16)
    paid_now: float | None = Field(default=None, ge=0, le=1_000_000_000_000)
    amount_tendered: str = Field(default="", max_length=16)
    due_date: str = Field(default="", max_length=10)
    split_active: bool = False
    split_rows: list[CheckoutDraftLeg] = Field(default_factory=list, max_length=12)


class OrderUpdate(BaseModel):
    parcel_count: int = Field(default=0, ge=0, le=99)
    customer_id: str | None = None
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=50)
    guest_count: int | None = Field(default=None, ge=1)
    notes: str | None = Field(default=None, max_length=1000)
    checkout_draft: TakeawayCheckoutDraft | None = None


class TakeawayHoldRequest(BaseModel):
    held: bool
    checkout_draft: TakeawayCheckoutDraft | None = None


class OrderItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    product_id: str
    product_name: str
    identifier_value: str | None = None
    quantity: float
    unit_price: float
    tax_rate_percent: float
    notes: str | None = None
    sent_quantity: float
    cancelled_quantity: float = 0
    fulfillment_mode: Literal["dine_in", "parcel"] | None = None
    modifier_snapshot: dict | None = None
    effective_unit_price: float = 0.0
    is_cancelled: bool
    line_total: float = 0.0


class OrderTotals(BaseModel):
    subtotal: float
    tax_amount: float
    total: float
    item_count: int


class OrderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    order_number: str
    order_type: OrderType
    status: OrderStatus
    table_id: str | None = None
    table_name: str | None = None
    customer_id: str | None = None
    customer_name: str | None = None
    customer_phone: str | None = None
    guest_count: int | None = None
    notes: str | None = None
    waiter_id: str | None = None
    invoice_id: str | None = None
    parcel_count: int = 0
    parcel_rate: float = 0.0
    parcel_charge: float = 0.0
    merged_into_order_id: str | None = None
    created_at: datetime
    closed_at: datetime | None = None
    updated_at: datetime
    held_at: datetime | None = None
    checkout_draft: TakeawayCheckoutDraft | None = None
    items: list[OrderItemOut] = Field(default_factory=list)
    totals: OrderTotals | None = None
    kots: list["KotOut"] = Field(default_factory=list)


# ---- Table operations ----

class TableTransferRequest(BaseModel):
    to_table_id: str


class TableMergeRequest(BaseModel):
    """Merge `source_order_ids` into this order. Items move across; the sources become `merged`
    and their tables are released."""

    source_order_ids: list[str] = Field(min_length=1)


class SplitItemSelection(BaseModel):
    order_item_id: str
    quantity: float = Field(gt=0)


class TableSplitRequest(BaseModel):
    """Move the selected item quantities off this order onto a new one, for separate billing."""

    items: list[SplitItemSelection] = Field(min_length=1)
    to_table_id: str | None = None


# ---- KOT ----

class KotItemSelection(BaseModel):
    order_item_id: str
    quantity: float = Field(gt=0)


class KotCreate(BaseModel):
    """Send items to the kitchen. Omit `items` to send everything not yet sent — the common case,
    and the one that can't get the quantities wrong."""

    items: list[KotItemSelection] | None = None
    notes: str | None = Field(default=None, max_length=500)
    request_key: str | None = Field(default=None, min_length=1, max_length=64)


class SentItemCancellation(BaseModel):
    quantity: FiniteFloat = Field(gt=0)
    reason: str = Field(min_length=1, max_length=300)
    request_key: str = Field(min_length=1, max_length=64)


class KotStatusUpdate(BaseModel):
    status: KotStatus


class KotCancelRequest(BaseModel):
    # Required: a cancelled KOT means food may already be cooking, so the reason is the audit
    # trail for why it was pulled.
    reason: str = Field(min_length=1, max_length=500)


class KotItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    order_item_id: str
    product_name: str
    quantity: float
    notes: str | None = None


class KotOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    parent_kot_id: str | None = None

    id: str
    kot_number: str
    order_id: str
    status: KotStatus
    notes: str | None = None
    cancel_reason: str | None = None
    print_count: int
    # A ticket that failed to print stays visible and retryable rather than disappearing.
    print_status: Literal["pending", "printed", "failed"] = "pending"
    last_print_error: str | None = None
    created_at: datetime
    items: list[KotItemOut] = Field(default_factory=list)


class TableReleaseRequest(BaseModel):
    """`cancel_order` is the API-level counterpart of the confirmation dialog: a tab with items is
    never discarded just because someone clicked the X."""

    cancel_order: bool = False


class KotPrintFailure(BaseModel):
    error: str | None = Field(default=None, max_length=1000)


class OrderBillRequest(BaseModel):
    """Turn the order into a real Invoice. Mirrors the POS checkout payload's money fields so a
    dine-in bill and a counter sale produce the same kind of invoice."""

    payment_method: Literal["cash", "card", "upi"] = "cash"
    expected_total: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    paid_now: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    payment_legs: list[PaymentLegInput] | None = Field(default=None, min_length=2, max_length=10)
    payment_reference: str | None = Field(default=None, max_length=80)
    discount_type: Literal["flat", "percent"] | None = None
    discount_value: float = Field(default=0.0, ge=0)
    tax_percentage: float | None = Field(default=None, ge=0, le=100)
    # Multiple GST billing only: the cashier's CGST+SGST / IGST choice (see InvoiceCreate).
    supply_type: Literal["intra", "inter"] | None = None
    amount_tendered: float | None = Field(default=None, ge=0)
    # Dine-in bills are frequently settled later (a running tab), so the caller can mark the
    # invoice unpaid and let the existing Outstanding flow collect it. An unpaid bill needs a due
    # date and a customer on the order — the sales layer enforces both, and without a way to pass
    # the date here the running-tab case could not be billed at all.
    mark_paid: bool = True
    due_date: date | None = None
    client_reference_id: str | None = Field(default=None, max_length=64)
    parcel_rate: float | None = Field(default=None, ge=0, le=10000)
    # Takeaway packs on this bill (see InvoiceCreate.parcel_count).
    parcel_count: int = Field(default=0, ge=0, le=99)


class TableQuickBillRequest(OrderBillRequest):
    """Bill a cart straight to a table from the POS screen, without walking the table board first.

    The dine-in flow (board -> order -> bill) still exists and is the right one for a running tab.
    This is the counter-style case: the cashier already has the cart in front of them and just
    needs the sale attributed to a table.
    """

    table_id: str
    items: list[OrderItemCreate] = Field(min_length=1)
    customer_id: str | None = None
    customer_name: str | None = Field(default=None, max_length=150)
    customer_phone: str | None = Field(default=None, max_length=50)


OrderOut.model_rebuild()
