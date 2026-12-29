from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from app.schemas.restaurant_modifiers import ModifierSelections

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, computed_field
from pydantic.alias_generators import to_camel

PaymentType = Literal["paid", "partial", "credit"]
SupplyType = Literal["intra", "inter"]


class OrderBillLine(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, str_max_length=512)

    product_name: str
    details: list[str] = Field(default_factory=list, max_length=256)
    identifier_value: str | None = None
    quantity: FiniteFloat
    unit: str = "pcs"
    unit_price: FiniteFloat
    line_total: FiniteFloat
    gst_rate: FiniteFloat | None = None
    gst_amount: FiniteFloat | None = None


class OrderBillTaxRow(BaseModel):
    rate: FiniteFloat
    taxable: FiniteFloat
    cgst: FiniteFloat
    sgst: FiniteFloat
    igst: FiniteFloat
    tax: FiniteFloat


class OrderBillTax(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel)

    supply_type: SupplyType
    prices_include_tax: bool
    taxable: FiniteFloat
    cgst: FiniteFloat
    sgst: FiniteFloat
    igst: FiniteFloat
    breakdown: list[OrderBillTaxRow] = Field(max_length=100)


class OrderBill(BaseModel):
    """Unsaved cart for printing. Never accepted as a sale or payment."""
    model_config = ConfigDict(alias_generator=to_camel, str_max_length=256)

    reference: str = Field(pattern=r"^ORD-[A-Z0-9]{1,32}$")
    created_at_iso: datetime
    lines: list[OrderBillLine] = Field(min_length=1, max_length=1000)
    customer_name: str | None = None
    customer_phone: str | None = None
    subtotal: FiniteFloat
    discount_amount: FiniteFloat
    tax_amount: FiniteFloat
    parcel_charge: FiniteFloat = 0
    total: FiniteFloat = Field(ge=0, lt=1e10)
    gst: OrderBillTax | None = None


class InvoiceLineCreate(BaseModel):
    modifier_options: ModifierSelections | None = None
    product_id: str
    quantity: float = Field(gt=0)
    unit_price: float | None = Field(default=None, ge=0)


class PaymentLegInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    payment_method: Literal["cash", "card", "upi"]
    amount: Decimal = Field(gt=0, max_digits=14, decimal_places=2, allow_inf_nan=False)
    payment_reference: str | None = Field(default=None, max_length=80)


class PaymentLegOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    payment_method: str
    amount: float
    payment_reference: str | None = None


class InvoiceCreate(BaseModel):
    held_bill_id: str | None = Field(default=None, max_length=36)
    customer_id: str | None = None
    customer_name: str | None = None
    customer_phone: str | None = None
    lines: list[InvoiceLineCreate] = Field(min_length=1)
    discount_type: Literal["flat", "percent"] | None = None
    discount_value: float = Field(default=0.0, ge=0)
    # None (the default) means "tax each line at its own product's rate" — the correct
    # behavior for a mixed-tax-rate cart, computed server-side from each line's product. A
    # number means the cashier manually overrode tax for the whole cart, applied uniformly to
    # every line as before (see create_invoice) — that path is unchanged and still tested by
    # test_manual_tax.py.
    tax_percentage: float | None = Field(default=None, ge=0, le=100)
    payment_method: Literal["cash", "card", "upi"]
    payment_legs: list[PaymentLegInput] | None = Field(default=None, min_length=2, max_length=10)
    # Number of parcels (takeaway packs). The server charges each at the shop's current
    # Settings.parcel_charge_amount — never at a client-sent price — after tax, untaxed.
    parcel_count: int = Field(default=0, ge=0, le=99)
    parcel_rate: FiniteFloat | None = Field(default=None, ge=0, le=10000)
    # UPI/card transaction id for reconciliation against a bank statement. Never verified against
    # a provider — see the `payment_verification` feature key for that.
    payment_reference: str | None = Field(default=None, max_length=80)
    amount_tendered: float | None = Field(default=None, ge=0)
    payment_type: PaymentType = "paid"
    paid_now: float = Field(default=0.0, ge=0)
    due_date: date | None = None
    # One opaque id per checkout attempt (e.g. crypto.randomUUID() on the frontend, reused
    # across retries of the SAME attempt). A repeated request with the same key returns the
    # already-created invoice instead of creating a second one — see create_invoice. Optional
    # so any other caller of this API that doesn't send one just gets today's behavior.
    idempotency_key: str | None = Field(default=None, max_length=64)
    # Multiple GST billing only: the cashier's choice of CGST + SGST ("intra") or IGST ("inter")
    # for this bill. None = decide from the shop's and the customer's states.
    supply_type: SupplyType | None = None


class InvoiceItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    product_id: str
    product_name: str
    restaurant_snapshot: dict | None = None
    identifier_type: str | None = None
    identifier_value: str
    quantity: float
    # The product's unit at billing (app/core/units.py); None on bills from before units existed.
    unit: str | None = None
    unit_price: float
    tax_rate_percent: float
    tax_amount: float
    line_subtotal: float
    line_total: float
    returned_quantity: float = 0.0
    # Multiple GST bills only (None / 0 on Simple-layout lines).
    taxable_amount: float | None = None
    cgst_amount: float = 0.0
    sgst_amount: float = 0.0
    igst_amount: float = 0.0


class GstRateRowOut(BaseModel):
    """One GST rate on a Multiple GST bill: the taxable value at that rate and its tax."""

    rate: float
    taxable_amount: float
    cgst_amount: float
    sgst_amount: float
    igst_amount: float
    tax_amount: float


def gst_breakdown(items: list) -> list[GstRateRowOut]:  # noqa: ANN001 - InvoiceItemOut or InvoiceItem rows
    """Per-rate totals of a Multiple GST bill's lines, lowest rate first. Summed in paise so the
    rows add up exactly to the bill's own totals."""
    rows: dict[float, list[int]] = {}
    for item in items:
        if item.taxable_amount is None:
            continue
        row = rows.setdefault(float(item.tax_rate_percent), [0, 0, 0, 0])
        for index, value in enumerate((item.taxable_amount, item.cgst_amount, item.sgst_amount, item.igst_amount)):
            row[index] += round((value or 0.0) * 100)
    return [
        GstRateRowOut(
            rate=rate, taxable_amount=t / 100, cgst_amount=c / 100, sgst_amount=s / 100, igst_amount=i / 100,
            tax_amount=(c + s + i) / 100,
        )
        for rate, (t, c, s, i) in sorted(rows.items())
    ]


class InvoiceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    tenant_id: str
    invoice_number: str
    created_by: str
    created_by_name: str = ""
    customer_id: str | None = None
    customer_name: str | None = None
    customer_phone: str | None = None
    gst_number: str | None = None
    status: str
    subtotal: float
    discount_type: str | None = None
    discount_value: float
    discount_amount: float
    taxable_amount: float
    tax_percentage: float
    tax_amount: float
    total_amount: float
    waiter_id: str | None = None
    parcel_count: int = 0
    parcel_rate: float = 0.0
    parcel_charge: float = 0.0
    payment_method: str
    payment_reference: str | None = None
    payment_legs: list[PaymentLegOut] = Field(default_factory=list)
    amount_tendered: float | None = None
    change_due: float | None = None
    payment_status: str = "paid"
    due_date: date | None = None
    paid_amount: float = 0.0
    outstanding_amount: float = 0.0
    payment_terms: str | None = None
    is_overdue: bool = False
    created_at: datetime
    items: list[InvoiceItemOut] = []
    # GST split (Multiple GST bills). supply_type None = a Simple-layout bill: show tax_amount as
    # one figure. gst_number above is the shop's GSTIN; customer_gstin the buyer's.
    supply_type: SupplyType | None = None
    place_of_supply: str | None = None
    customer_gstin: str | None = None
    prices_include_tax: bool = False
    cgst_amount: float = 0.0
    sgst_amount: float = 0.0
    igst_amount: float = 0.0

    @computed_field  # type: ignore[prop-decorator]
    @property
    def gst_breakdown(self) -> list[GstRateRowOut]:
        return gst_breakdown(self.items) if self.supply_type else []


ReturnReason = Literal["damaged", "wrong_item", "expired", "changed_mind", "duplicate_purchase", "other"]
ReturnCondition = Literal["sellable", "damaged", "expired", "opened"]
InventoryAction = Literal["return_to_stock", "mark_damaged", "discard"]
RefundMethod = Literal["cash", "card", "upi", "bank_transfer"]
ReturnStatus = Literal["fully_refunded", "partially_refunded", "cancelled"]


class ReturnLineCreate(BaseModel):
    invoice_item_id: str
    quantity: float = Field(gt=0)
    reason: ReturnReason = "other"
    condition: ReturnCondition = "sellable"
    inventory_action: InventoryAction = "return_to_stock"


class ReturnCreate(BaseModel):
    lines: list[ReturnLineCreate] = Field(min_length=1)
    refund_method: RefundMethod | None = None


class ReturnCancelRequest(BaseModel):
    reason: str = Field(min_length=1)


class ReturnItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    invoice_item_id: str
    product_id: str
    product_name: str
    identifier_value: str = ""
    quantity_returned: float
    unit: str = "pcs"
    unit_price: float
    line_refund_amount: float
    reason: ReturnReason = "other"
    condition: ReturnCondition = "sellable"
    inventory_action: InventoryAction = "return_to_stock"
    restocked: bool = True


class ReturnOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    tenant_id: str
    invoice_id: str
    invoice_number: str = ""
    return_number: str
    status: ReturnStatus = "fully_refunded"
    subtotal_amount: float = 0.0
    discount_adjustment: float = 0.0
    tax_adjustment: float = 0.0
    round_off: float = 0.0
    refund_amount: float
    refund_method: RefundMethod = "cash"
    created_by: str
    created_by_name: str = ""
    created_at: datetime
    cancelled_by: str | None = None
    cancelled_by_name: str | None = None
    cancelled_at: datetime | None = None
    cancel_reason: str | None = None
    customer_name: str | None = None
    customer_phone: str | None = None
    cashier_name: str = ""
    payment_method: str = ""
    # The original bill's GST supply (Multiple GST bills only), so the refunded tax is shown as
    # CGST + SGST or as IGST, the same way the bill showed it.
    supply_type: SupplyType | None = None
    items: list[ReturnItemOut] = []


class ReturnsDashboardOut(BaseModel):
    today_return_count: int
    today_refund_amount: float
    month_return_count: int
    today_returned_product_qty: float
