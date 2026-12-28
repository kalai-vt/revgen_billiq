from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime

from sqlalchemy.orm import Session

from app.core.formatting import format_amount
from app.core.units import unit_label_for_documents
from app.models.customer import Customer
from app.models.returns import Return, ReturnItem
from app.models.sales import Invoice, InvoiceItem
from app.models.user import User
from app.modules.invoice_designer.amount_words import amount_in_words_inr
from app.schemas.sales import gst_breakdown

# Fields the current data model doesn't track yet (HSN/SAC, batch, expiry, serial, MRP,
# per-line discount, loyalty number, membership, company name, counter, order number). Enabling
# these columns/fields in the designer is honored visually, but they render as an em dash until
# product/customer records actually capture that data — this is a known Phase 1 gap, not a bug.
_NOT_TRACKED = "—"

# "row_number" is deliberately absent — it's positional (1, 2, 3, ...) and filled in by the
# renderer from each item's index, not stored per line.
ITEM_COLUMN_KEYS = (
    "product", "sku", "barcode", "hsn_sac", "batch", "expiry", "serial",
    "description", "qty", "unit", "mrp", "selling_price", "discount", "tax", "amount",
)


@dataclass
class DocumentLineItem:
    values: dict[str, str]
    details: list[str] = field(default_factory=list)


@dataclass
class DocumentData:
    document_type: str
    label: str
    number: str
    created_at: datetime
    due_date: date | None = None
    cashier: str | None = None
    counter: str | None = None
    order_number: str | None = None
    customer_id: str | None = None
    payment_method: str | None = None
    payment_legs: list[tuple[str, float]] = field(default_factory=list)
    payment_status: str | None = None
    invoice_status: str | None = None
    customer_name: str | None = None
    customer_mobile: str | None = None
    customer_email: str | None = None
    customer_address: str | None = None
    customer_gstin: str | None = None
    customer_loyalty_number: str | None = None
    customer_membership: str | None = None
    customer_company_name: str | None = None
    items: list[DocumentLineItem] = field(default_factory=list)
    totals: dict[str, float] = field(default_factory=dict)
    amount_in_words: str = ""
    # Multiple GST bills: "intra" (CGST + SGST) or "inter" (IGST), and one row per GST rate
    # (rate, taxable, cgst, sgst, igst, tax). None / empty for Simple-layout bills.
    supply_type: str | None = None
    prices_include_tax: bool = False
    gst_breakdown: list[dict[str, float]] = field(default_factory=list)


def _cashier_name(db: Session, user_id: str) -> str | None:
    user = db.get(User, user_id)
    if not user:
        return None
    return f"{user.first_name} {user.last_name}".strip()


def _invoice_item_value(item: InvoiceItem, key: str, decimal_precision: int) -> str:
    if key in ("sku", "barcode"):
        return item.identifier_value
    if key in ("product", "description"):
        return item.product_name
    if key == "qty":
        return f"{item.quantity:g}"
    if key == "unit":
        return unit_label_for_documents(item.unit)
    if key == "selling_price":
        return format_amount(item.unit_price, decimal_precision)
    if key == "tax":
        if item.taxable_amount is not None:
            # A Multiple GST line carries its own rate: show it next to the tax.
            return f"{format_amount(item.tax_amount, decimal_precision)} ({item.tax_rate_percent:g}%)"
        return format_amount(item.tax_amount, decimal_precision)
    if key == "amount":
        return format_amount(item.line_total, decimal_precision)
    return _NOT_TRACKED


def _restaurant_item_details(item: InvoiceItem, decimal_precision: int) -> list[str]:
    snapshot = item.restaurant_snapshot or {}
    details = ["Parcel"] if snapshot.get("fulfillment_mode") == "parcel" else []
    for extra in snapshot.get("addons", []):
        quantity = extra["quantity"]
        rate = extra["rate"]
        cost = f" (+{format_amount(quantity * rate, decimal_precision)} per item)" if rate else ""
        details.append(f"{extra['name']} × {quantity}{cost}")
    return details


def _split_tax(tax: float, supply_type: str | None) -> tuple[float, float, float]:
    """(CGST, SGST, IGST) for a single tax figure: all IGST for another state, else halves that
    add back up exactly."""
    if supply_type == "inter":
        return 0.0, 0.0, tax
    cgst = round(tax / 2, 2)
    return cgst, round(tax - cgst, 2), 0.0


def build_invoice_data(invoice: Invoice, db: Session, decimal_precision: int = 2) -> DocumentData:
    customer = db.get(Customer, invoice.customer_id) if invoice.customer_id else None

    return DocumentData(
        document_type="tax_invoice",
        label="Tax Invoice",
        number=invoice.invoice_number,
        created_at=invoice.created_at,
        due_date=invoice.due_date,
        cashier=_cashier_name(db, invoice.created_by),
        payment_method=invoice.payment_method.upper(),
        payment_legs=[(leg.payment_method, leg.amount) for leg in invoice.payment_legs],
        payment_status=invoice.payment_status.replace("_", " ").title(),
        invoice_status=invoice.status.replace("_", " ").title(),
        customer_id=invoice.customer_id,
        customer_name=invoice.customer_name,
        customer_mobile=invoice.customer_phone,
        customer_email=customer.email if customer else None,
        customer_address=customer.address if customer else None,
        # The buyer's GSTIN (invoice.gst_number is the shop's own).
        customer_gstin=invoice.customer_gstin or (customer.gstin if customer else None),
        items=[
            DocumentLineItem(
                values={key: _invoice_item_value(item, key, decimal_precision) for key in ITEM_COLUMN_KEYS},
                details=_restaurant_item_details(item, decimal_precision),
            )
            for item in invoice.items
        ],
        supply_type=invoice.supply_type,
        prices_include_tax=bool(invoice.prices_include_tax),
        gst_breakdown=[row.model_dump() for row in gst_breakdown(invoice.items)] if invoice.supply_type else [],
        totals={
            # A Multiple GST bill has its CGST/SGST/IGST split stored, line by line. An older or
            # Simple-layout bill only has one tax_amount: CGST/SGST assume the common
            # intra-state 50/50 split and IGST shows the full amount; these are independent
            # derivations of the same tax_amount; enabling more than one group is a tenant
            # configuration choice, not a double-charge (grand_total is always
            # invoice.total_amount regardless of which breakdown rows are shown).
            "subtotal": invoice.subtotal,
            "discount": invoice.discount_amount,
            "taxable": invoice.taxable_amount if invoice.supply_type else 0.0,
            "cgst": invoice.cgst_amount if invoice.supply_type else invoice.tax_amount / 2,
            "sgst": invoice.sgst_amount if invoice.supply_type else invoice.tax_amount / 2,
            "igst": invoice.igst_amount if invoice.supply_type else invoice.tax_amount,
            "cess": 0.0,
            "round_off": 0.0,
            "shipping": 0.0,
            "packing": invoice.parcel_charge or 0.0,
            "grand_total": invoice.total_amount,
            "paid": invoice.paid_amount,
            "outstanding": invoice.outstanding_amount,
            "balance": invoice.outstanding_amount,
        },
        amount_in_words=amount_in_words_inr(invoice.total_amount),
    )


def _return_item_value(item: ReturnItem, key: str, decimal_precision: int, unit: str | None = None) -> str:
    if key in ("sku", "barcode"):
        return item.identifier_value
    if key in ("product", "description"):
        return item.product_name
    if key == "qty":
        return f"{item.quantity_returned:g}"
    if key == "unit":
        return unit_label_for_documents(unit)
    if key == "selling_price":
        return format_amount(item.unit_price, decimal_precision)
    if key == "discount":
        return item.reason.replace("_", " ").title()
    if key == "amount":
        return format_amount(item.line_refund_amount, decimal_precision)
    return _NOT_TRACKED


_RETURN_STATUS_LABELS = {"fully_refunded": "Fully Refunded", "partially_refunded": "Partially Refunded", "cancelled": "Cancelled"}


def build_return_data(ret: Return, invoice: Invoice, db: Session, decimal_precision: int = 2) -> DocumentData:
    customer = db.get(Customer, invoice.customer_id) if invoice.customer_id else None

    return DocumentData(
        document_type="credit_note",
        label=f"Return Receipt (Against Invoice {invoice.invoice_number})",
        number=ret.return_number,
        created_at=ret.created_at,
        cashier=_cashier_name(db, ret.created_by),
        payment_method=ret.refund_method.upper(),
        invoice_status=_RETURN_STATUS_LABELS.get(ret.status, ret.status),
        customer_id=invoice.customer_id,
        customer_name=invoice.customer_name,
        customer_mobile=invoice.customer_phone,
        customer_email=customer.email if customer else None,
        customer_address=customer.address if customer else None,
        customer_gstin=invoice.customer_gstin or (customer.gstin if customer else None),
        supply_type=invoice.supply_type,
        items=[
            DocumentLineItem(
                values={
                    key: _return_item_value(item, key, decimal_precision, item.unit)
                    for key in ITEM_COLUMN_KEYS
                }
            )
            for item in ret.items
        ],
        totals={
            "subtotal": ret.subtotal_amount,
            "discount": ret.discount_adjustment,
            "taxable": round(ret.subtotal_amount - ret.discount_adjustment, 2) if invoice.supply_type else 0.0,
            # Against a Multiple GST bill the tax going back splits the way the bill did.
            "cgst": _split_tax(ret.tax_adjustment, invoice.supply_type)[0] if invoice.supply_type else ret.tax_adjustment / 2,
            "sgst": _split_tax(ret.tax_adjustment, invoice.supply_type)[1] if invoice.supply_type else ret.tax_adjustment / 2,
            "igst": _split_tax(ret.tax_adjustment, invoice.supply_type)[2] if invoice.supply_type else ret.tax_adjustment,
            "cess": 0.0,
            "round_off": ret.round_off,
            "shipping": 0.0,
            "packing": 0.0,
            "grand_total": ret.refund_amount,
            "paid": ret.refund_amount,
            "outstanding": 0.0,
            "balance": 0.0,
        },
        amount_in_words=amount_in_words_inr(ret.refund_amount),
    )
