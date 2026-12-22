from __future__ import annotations

from sqlalchemy.orm import Session

from app.core.formatting import format_amount
from app.core.units import unit_label_for_documents
from app.models.returns import Return
from app.models.sales import Invoice
from app.models.settings import Settings
from app.models.tenant import Tenant
from app.modules.invoice_designer import document_data, service as invoice_designer_service
from app.modules.invoice_designer.amount_words import amount_in_words_inr
from app.modules.invoice_designer.pdf_renderer import render_document_pdf
from app.modules.promotion import service as promotion_service
from app.schemas.invoice_template import InvoiceTemplateConfig
from app.schemas.sales import OrderBill


def _qr_payments_enabled(db: Session, tenant_id: str) -> bool:
    """Whether this tenant may show a payment QR at all.

    The Payment QR is granted on every plan (it is ordinary billing, not a premium add-on), but
    it stays individually toggleable per tenant like any other module — so an admin turning
    "QR Payments" off in Feature Management has to actually remove the QR from the printed and
    downloaded invoice, not just hide a settings screen.
    """
    from app.modules.admin_features.service import get_effective_flags_for_tenant

    return get_effective_flags_for_tenant(db, tenant_id).get("qr_payments", True)


def _promotion_args(db: Session, tenant: Tenant, config: InvoiceTemplateConfig):
    """Only touches the promotion table / lazily assigns a tracking id when the tenant's
    template actually has BillIQ Promotion enabled — an invoice PDF for a tenant who's turned
    it off shouldn't mint a tracking id they'll never use."""
    promo = config.billiq_promotion
    if not promo.enabled:
        return None, None
    promotion_content = promotion_service.get_promotion_config(db)
    qr_url = None
    if promo.qr_enabled:
        tracking_id = promotion_service.get_or_create_tracking_id(db, tenant)
        qr_url = promotion_service.build_qr_redirect_url(tracking_id)
    return promotion_content, qr_url


def render_order_bill_pdf(bill: OrderBill, tenant: Tenant, settings: Settings, db: Session) -> bytes:
    """Render an unsaved order for the desktop printer without creating an invoice."""
    precision = settings.decimal_precision
    gst = bill.gst
    data = document_data.DocumentData(
        document_type="provisional_bill",
        label="Provisional bill - not a final invoice",
        number=bill.reference,
        created_at=bill.created_at_iso,
        customer_name=bill.customer_name,
        customer_mobile=bill.customer_phone,
        payment_method=bill.payment_method.upper(),
        payment_status="Pending",
        supply_type=gst.supply_type if gst else None,
        prices_include_tax=bool(gst and gst.prices_include_tax),
        gst_breakdown=[
            {"rate": row.rate, "taxable_amount": row.taxable, "cgst_amount": row.cgst,
             "sgst_amount": row.sgst, "igst_amount": row.igst, "tax_amount": row.tax}
            for row in gst.breakdown
        ] if gst else [],
        totals={
            "subtotal": bill.subtotal, "discount": bill.discount_amount,
            "taxable": gst.taxable if gst else 0, "packing": bill.parcel_charge,
            "cgst": gst.cgst if gst else bill.tax_amount / 2,
            "sgst": gst.sgst if gst else bill.tax_amount / 2,
            "igst": gst.igst if gst else bill.tax_amount,
            "grand_total": bill.total, "paid": 0, "outstanding": bill.total, "balance": bill.total,
        },
        amount_in_words=amount_in_words_inr(bill.total),
    )
    for line in bill.lines:
        tax = ""
        if line.gst_amount is not None and line.gst_rate is not None:
            tax = f"{format_amount(line.gst_amount, precision)} ({line.gst_rate:g}%)"
        data.items.append(document_data.DocumentLineItem(values={
            "product": line.product_name, "description": line.product_name,
            "sku": line.identifier_value or "", "barcode": line.identifier_value or "",
            "qty": f"{line.quantity:g}", "unit": unit_label_for_documents(line.unit),
            "selling_price": format_amount(line.unit_price, precision), "tax": tax,
            "amount": format_amount(line.line_total, precision),
        }))
    template = invoice_designer_service.get_or_create_default(db, tenant.id, "tax_invoice")
    config = invoice_designer_service.resolve_config(template).model_copy(deep=True)
    config.qr_barcode.invoice_qr = False
    config.paper.size = settings.auto_print_paper_size
    promotion, qr_url = _promotion_args(db, tenant, config)
    return render_document_pdf(
        data, tenant, settings, config, promotion, qr_url, qr_payments_enabled=_qr_payments_enabled(db, tenant.id)
    )


def render_invoice_pdf(invoice: Invoice, tenant: Tenant, settings: Settings | None, db: Session) -> bytes:
    decimal_precision = settings.decimal_precision if settings else 2
    data = document_data.build_invoice_data(invoice, db, decimal_precision)
    template = invoice_designer_service.get_or_create_default(db, tenant.id, "tax_invoice")
    config = invoice_designer_service.resolve_config(template)
    promotion, qr_url = _promotion_args(db, tenant, config)
    return render_document_pdf(
        data, tenant, settings, config, promotion, qr_url, qr_payments_enabled=_qr_payments_enabled(db, tenant.id)
    )


def render_return_pdf(ret: Return, invoice: Invoice, tenant: Tenant, settings: Settings | None, db: Session) -> bytes:
    decimal_precision = settings.decimal_precision if settings else 2
    data = document_data.build_return_data(ret, invoice, db, decimal_precision)
    template = invoice_designer_service.get_or_create_default(db, tenant.id, "credit_note")
    config = invoice_designer_service.resolve_config(template)
    promotion, qr_url = _promotion_args(db, tenant, config)
    return render_document_pdf(
        data, tenant, settings, config, promotion, qr_url, qr_payments_enabled=_qr_payments_enabled(db, tenant.id)
    )
