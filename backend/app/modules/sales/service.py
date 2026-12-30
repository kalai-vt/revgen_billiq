from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, time, timezone
from decimal import Decimal

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core.activity import ACTION_CANCELLED, ACTION_CREATED, MODULE_INVOICE, log_activity
from app.core.gst import GstBill, compute_bill, resolve_supply, shop_state_code, state_code_from_gstin
from app.core.limits import assert_feature, assert_under_limit
from app.core.notifications import TYPE_CREDIT_LIMIT_EXCEEDED, TYPE_INVOICE_CANCELLED, create_notification
from app.core.tenant_time import local_day_bounds_utc, tenant_today, tenant_today_by_id, tenant_zone
from app.models.audit import PriceOverrideAudit
from app.models.catalog import Product
from app.models.customer import Customer
from app.models.held_bill import HeldBill
from app.models.inventory import Inventory
from app.models.restaurant import RestaurantOrderItem
from app.models.returns import Return, ReturnItem
from app.models.sales import Invoice, InvoiceItem, InvoicePaymentLeg
from app.models.settings import Settings
from app.models.tenant import Tenant
from app.models.user import User
from app.modules.restaurant.modifiers import ModifierError, addon_unit_charge, resolve_selections
from app.modules.inventory.service import write_stock_history
from app.modules.payments.service import net_ledger_adjustment_balance, record_initial_payment
from app.schemas.sales import InvoiceCreate, ReturnCreate, ReturnsDashboardOut


class SalesError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message


def _can_override_price(db: Session, user: User) -> bool:
    if user.role == "owner":
        return True
    if user.role == "manager":
        settings = db.query(Settings).filter(Settings.tenant_id == user.tenant_id).first()
        return bool(settings and settings.allow_manager_price_override)
    return False


def _next_invoice_number(db: Session, tenant_id: str) -> str:
    count = db.query(func.count(Invoice.id)).filter(Invoice.tenant_id == tenant_id).scalar() or 0
    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
    prefix = settings.invoice_prefix if settings else "INV"
    # starting_invoice_number is a base offset, not a one-time seed — using base + count (rather
    # than only applying it when count == 0) guarantees consecutive invoices always increment by
    # exactly 1 and never jump backwards to a small count-based number after the first one.
    base = settings.starting_invoice_number if settings else 1
    next_number = base + count
    return f"{prefix}-{next_number:06d}"


def _month_start_utc(tenant: Tenant | None) -> datetime:
    tz = tenant_zone(tenant)
    local_now = datetime.now(tz)
    local_month_start = local_now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return local_month_start.astimezone(timezone.utc)


_SORTABLE_FIELDS = {"created_at": Invoice.created_at, "total_amount": Invoice.total_amount, "invoice_number": Invoice.invoice_number}


def list_invoices(
    db: Session,
    tenant_id: str,
    page: int = 1,
    page_size: int = 20,
    q: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
) -> tuple[list[Invoice], int]:
    query = (
        db.query(Invoice)
        .options(joinedload(Invoice.items))
        .filter(Invoice.tenant_id == tenant_id)
    )

    if q:
        pattern = f"%{q}%"
        item_match = (
            db.query(InvoiceItem.id)
            .filter(
                InvoiceItem.invoice_id == Invoice.id,
                or_(InvoiceItem.product_name.ilike(pattern), InvoiceItem.identifier_value.ilike(pattern)),
            )
            .exists()
        )
        query = query.filter(
            or_(
                Invoice.invoice_number.ilike(pattern),
                Invoice.customer_name.ilike(pattern),
                Invoice.customer_phone.ilike(pattern),
                item_match,
            )
        )

    if date_from:
        query = query.filter(Invoice.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        query = query.filter(Invoice.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    if status:
        query = query.filter(Invoice.status == status)

    total = query.with_entities(func.count(Invoice.id)).scalar() or 0

    sort_column = _SORTABLE_FIELDS.get(sort_by, Invoice.created_at)
    order = sort_column.asc() if sort_dir == "asc" else sort_column.desc()

    items = query.order_by(order).offset((page - 1) * page_size).limit(page_size).all()
    today = tenant_today_by_id(db, tenant_id)
    for item in items:
        item.is_overdue = _is_overdue(item, today)  # type: ignore[attr-defined]
    return items, total


def list_invoices_for_export(
    db: Session,
    tenant_id: str,
    q: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
) -> list[Invoice]:
    query = db.query(Invoice).filter(Invoice.tenant_id == tenant_id)

    if q:
        pattern = f"%{q}%"
        item_match = (
            db.query(InvoiceItem.id)
            .filter(
                InvoiceItem.invoice_id == Invoice.id,
                or_(InvoiceItem.product_name.ilike(pattern), InvoiceItem.identifier_value.ilike(pattern)),
            )
            .exists()
        )
        query = query.filter(
            or_(
                Invoice.invoice_number.ilike(pattern),
                Invoice.customer_name.ilike(pattern),
                Invoice.customer_phone.ilike(pattern),
                item_match,
            )
        )

    if date_from:
        query = query.filter(Invoice.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        query = query.filter(Invoice.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    if status:
        query = query.filter(Invoice.status == status)

    sort_column = _SORTABLE_FIELDS.get(sort_by, Invoice.created_at)
    order = sort_column.asc() if sort_dir == "asc" else sort_column.desc()
    return query.order_by(order).all()


def _is_overdue(invoice: Invoice, today: date) -> bool:
    return invoice.payment_status in ("credit", "partially_paid") and invoice.due_date is not None and invoice.due_date < today


def _derive_payment_status(paid_amount: float, total_amount: float) -> str:
    """Same formula create_invoice uses at creation time — reused wherever paid_amount changes
    after the fact (returns, return-cancellation) so payment_status stays derived consistently
    rather than hand-adjusted per call site."""
    if paid_amount >= total_amount:
        return "paid"
    return "credit" if paid_amount <= 0 else "partially_paid"


def _annotate_invoice(db: Session, invoice: Invoice, today: date) -> Invoice:
    user = db.get(User, invoice.created_by)
    invoice.created_by_name = f"{user.first_name} {user.last_name}" if user else ""  # type: ignore[attr-defined]
    invoice.is_overdue = _is_overdue(invoice, today)  # type: ignore[attr-defined]
    return invoice


def get_invoice(db: Session, tenant_id: str, invoice_id: str) -> Invoice | None:
    invoice = (
        db.query(Invoice)
        .options(joinedload(Invoice.items))
        .filter(Invoice.tenant_id == tenant_id, Invoice.id == invoice_id)
        .first()
    )
    if invoice is not None:
        invoice = _annotate_invoice(db, invoice, tenant_today_by_id(db, tenant_id))
    return invoice


def _customer_total_outstanding(db: Session, tenant_id: str, customer_id: str) -> float:
    invoice_outstanding = (
        db.query(func.coalesce(func.sum(Invoice.outstanding_amount), 0.0))
        .filter(Invoice.tenant_id == tenant_id, Invoice.customer_id == customer_id, Invoice.status != "cancelled")
        .scalar()
        or 0.0
    )
    # Ledger adjustments aren't tied to an invoice (see net_ledger_adjustment_balance's own
    # docstring) but still represent real debt owed — a manager could otherwise bypass
    # credit_limit entirely by recording adjustments instead of a sale.
    return invoice_outstanding + net_ledger_adjustment_balance(db, tenant_id, customer_id)


def _check_credit_limit(db: Session, customer: Customer, additional_amount: float, current_user: User) -> None:
    """Enforces the credit-limit precedence from Customer's optional credit-control settings.
    A limit is never mandatory — the limit-specific checks are a no-op whenever `credit_limit`
    is unset, but `require_manager_approval` applies to every credit sale for this customer
    regardless of amount or whether a limit is even configured."""
    if additional_amount <= 0:
        return

    if customer.require_manager_approval and current_user.role not in ("owner", "manager"):
        raise SalesError(403, f"Credit sales for '{customer.name}' require manager approval.")

    if customer.credit_limit is None:
        return

    projected = _customer_total_outstanding(db, customer.tenant_id, customer.id) + additional_amount
    if projected <= customer.credit_limit:
        return

    if customer.auto_block_credit:
        raise SalesError(400, f"Credit blocked: '{customer.name}' has exceeded their credit limit.")
    if not customer.allow_credit_beyond_limit and current_user.role not in ("owner", "manager"):
        raise SalesError(
            403, f"This sale would exceed '{customer.name}'s credit limit — ask a manager to approve it."
        )

    # Sale is allowed to proceed despite being over the limit (owner/manager override, or
    # allow_credit_beyond_limit) — surface it so staff/owner can follow up.
    create_notification(
        db,
        tenant_id=customer.tenant_id,
        type=TYPE_CREDIT_LIMIT_EXCEEDED,
        title="Credit limit exceeded",
        message=f"'{customer.name}' now owes {projected:.2f}, over their {customer.credit_limit:.2f} credit limit.",
        entity_type="Customer",
        entity_id=customer.id,
    )


def configured_parcel_rate(db: Session, tenant_id: str, settings: Settings | None) -> float:
    if not settings or not settings.parcel_charge_enabled:
        return 0.0
    rate = settings.parcel_charge_amount or 0.0
    if rate <= 0:
        return 0.0

    from app.modules.admin_features.service import get_effective_flags_for_tenant

    return rate if get_effective_flags_for_tenant(db, tenant_id).get("parcel_charges", False) else 0.0


def price_parcels(db: Session, tenant_id: str, settings: Settings | None, count: int) -> tuple[float, float]:
    if not count:
        return 0.0, 0.0
    rate = configured_parcel_rate(db, tenant_id, settings)
    if not rate:
        raise SalesError(400, "Parcel charges are turned off for this shop. Remove the parcels or turn the charge on in settings.")
    return rate, round(count * rate, 2)


def create_invoice(
    db: Session, tenant_id: str, current_user: User, payload: InvoiceCreate,
    *, waiter_id: str | None = None, finalize: Callable[[Invoice], None] | None = None,
    restaurant_items: list[RestaurantOrderItem] | None = None, restaurant_order_type: str | None = None,
) -> Invoice:
    held_bill = None
    if payload.held_bill_id is not None:
        held_bill = db.query(HeldBill).filter(
            HeldBill.tenant_id == tenant_id, HeldBill.id == payload.held_bill_id,
        ).with_for_update().first()
    # Idempotent replay: a retried/duplicated checkout request (double-click past the
    # disabled-button window, a flaky network layer replaying the POST, two tabs on the same
    # login) with the same client-generated key returns the invoice already created for it
    # instead of creating — and double stock-decrementing/double-charging for — a second one.
    if payload.idempotency_key:
        existing = (
            db.query(Invoice)
            .filter(Invoice.tenant_id == tenant_id, Invoice.client_reference_id == payload.idempotency_key)
            .first()
        )
        if existing is not None:
            return existing

    if payload.held_bill_id is not None and held_bill is None:
        raise SalesError(409, "This held bill has already been checked out or discarded.")

    tenant = db.get(Tenant, tenant_id)
    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()

    month_start = _month_start_utc(tenant)
    monthly_invoice_count = (
        db.query(func.count(Invoice.id))
        .filter(Invoice.tenant_id == tenant_id, Invoice.created_at >= month_start)
        .scalar()
        or 0
    )
    assert_under_limit(db, tenant_id, "max_monthly_invoices", monthly_invoice_count)

    resolved: list[tuple[Product, float, float, float]] = []
    base_prices: list[float] = []
    catalog_tax_rates: list[float] = []
    subtotal = 0.0

    modifier_snapshots: list[dict | None] = []
    for index, line in enumerate(payload.lines):
        product = (
            db.query(Product)
            .filter(Product.tenant_id == tenant_id, Product.id == line.product_id, Product.is_active.is_(True))
            .first()
        )
        if not product:
            raise SalesError(404, f"Product {line.product_id} not found")

        unit_price = product.selling_price
        if line.unit_price is not None and line.unit_price != unit_price:
            if not _can_override_price(db, current_user):
                if current_user.role == "waiter":
                    raise SalesError(409, "The menu price changed. Ask the cashier to review this order.")
                raise SalesError(403, "You don't have permission to override prices")
            unit_price = line.unit_price
        base_prices.append(unit_price)
        snapshot = None
        if restaurant_items is not None:
            ordered = restaurant_items[index]
            unit_price = ordered.effective_unit_price
            catalog_tax_rates.append(ordered.tax_rate_percent or 0.0)
        else:
            try:
                snapshot = resolve_selections(db, tenant_id, product, line.modifier_options)
            except ModifierError as err:
                raise SalesError(err.status_code, err.message) from err
            unit_price += addon_unit_charge(snapshot)
            catalog_tax_rates.append(product.tax_rate_percent or 0.0)
        modifier_snapshots.append(snapshot)

        if settings and not settings.allow_negative_stock:
            inv = db.query(Inventory).filter(Inventory.tenant_id == tenant_id, Inventory.product_id == product.id).first()
            if inv is not None and inv.quantity - line.quantity < 0:
                raise SalesError(400, f"Insufficient stock for '{product.name}' (only {inv.quantity:g} available)")

        line_subtotal = unit_price * line.quantity
        resolved.append((product, line.quantity, unit_price, line_subtotal))
        subtotal += line_subtotal

    # The shop's billing layout (set by RevGenAI in the admin portal) decides how tax is worked
    # out. Multiple GST: every line at its own product's GST rate, split into CGST + SGST or
    # IGST, prices with or without GST (app/core/gst.py). Simple: the calculation below it,
    # unchanged, including the cashier's optional Tax % for the whole bill.
    gst_bill: GstBill | None = None
    supply_type: str | None = None
    place_of_supply: str | None = None
    if settings is not None and settings.billing_layout == "multi_gst":
        if payload.tax_percentage is not None:
            raise SalesError(
                400, "This shop bills GST at each product's own rate, so one tax % can't be applied to the whole bill."
            )
        buyer = (
            db.query(Customer).filter(Customer.tenant_id == tenant_id, Customer.id == payload.customer_id).first()
            if payload.customer_id
            else None
        )
        buyer_state = (buyer.state_code or state_code_from_gstin(buyer.gstin)) if buyer else None
        supply_type, place_of_supply = resolve_supply(
            shop_state_code(settings.gst_number, settings.state), buyer_state, payload.supply_type
        )
        gst_bill = compute_bill(
            [(unit_price, quantity, rate) for (_, quantity, unit_price, _), rate in zip(resolved, catalog_tax_rates)],
            discount_type=payload.discount_type,
            discount_value=payload.discount_value,
            prices_include_tax=bool(settings.prices_include_tax),
            supply_type=supply_type,  # type: ignore[arg-type]
        )
        subtotal = gst_bill.subtotal
        discount_amount = gst_bill.discount
        taxable_amount = gst_bill.taxable
        line_tax_rates = [line.rate for line in gst_bill.lines]
        line_taxes = [line.tax for line in gst_bill.lines]
        tax_amount = gst_bill.tax
    else:
        subtotal = round(subtotal, 2)

        if payload.discount_type == "flat":
            discount_amount = min(payload.discount_value, subtotal)
        elif payload.discount_type == "percent":
            discount_amount = subtotal * (min(payload.discount_value, 100) / 100)
        else:
            discount_amount = 0.0
        discount_amount = round(discount_amount, 2)

        taxable_amount = round(subtotal - discount_amount, 2)

        # None means "tax each line at its own product's rate" (a mixed-tax-rate cart is taxed
        # correctly per line), a number means the cashier manually overrode tax uniformly for the
        # whole cart — see InvoiceCreate.tax_percentage's own comment. line_tax_rates/line_taxes
        # are index-aligned with `resolved` and reused below when building each InvoiceItem, so
        # the aggregate tax_amount and the per-line figures can never drift apart.
        line_tax_rates = [
            payload.tax_percentage if payload.tax_percentage is not None else rate
            for rate in catalog_tax_rates
        ]
        line_taxes = []
        for (_, _, _, line_subtotal), rate in zip(resolved, line_tax_rates):
            proportional_discount = (line_subtotal / subtotal * discount_amount) if subtotal > 0 else 0.0
            line_taxable = line_subtotal - proportional_discount
            line_taxes.append(round(line_taxable * (rate / 100), 2))
        tax_amount = round(sum(line_taxes), 2)

    # The submitted rate is only a stale-price check. Never charge a client-supplied price.
    per_parcel, parcel_charge = price_parcels(db, tenant_id, settings, payload.parcel_count)
    if payload.parcel_count and payload.parcel_rate is not None and payload.parcel_rate != per_parcel:
        raise SalesError(409, "The parcel rate changed. Review the updated total before checking out.")
    total_amount = round(taxable_amount + tax_amount + parcel_charge, 2)

    # Informational aggregate for the invoice header — the authoritative per-line rates live
    # on each InvoiceItem.tax_rate_percent. Matches the frontend's own effectiveTaxPercentage
    # definition so the displayed "Tax (X%)" figure agrees with what was actually charged.
    effective_tax_percentage = (
        payload.tax_percentage
        if payload.tax_percentage is not None
        else (round(tax_amount / taxable_amount * 100, 2) if taxable_amount else 0.0)
    )

    customer_name = payload.customer_name
    customer_phone = payload.customer_phone
    customer: Customer | None = None
    if payload.customer_id:
        customer = db.query(Customer).filter(Customer.tenant_id == tenant_id, Customer.id == payload.customer_id).first()
        if not customer:
            raise SalesError(404, "Customer not found")
        customer_name = customer_name or customer.name
        customer_phone = customer_phone or customer.mobile

    paid_now = payload.paid_now
    legs = payload.payment_legs
    if legs:
        from app.modules.settings.service import get_checkout_config

        assert_feature(db, tenant_id, "split_payments")
        accepted_methods = get_checkout_config(settings) if settings else {}
        if any(not accepted_methods.get(leg.payment_method, True) for leg in legs):
            raise SalesError(400, "A split payment method is disabled for this checkout.")
        if payload.amount_tendered is not None or payload.payment_reference:
            raise SalesError(400, "Record the net amount and reference on each payment entry.")
        received = sum((leg.amount for leg in legs), Decimal(0))
        due = Decimal(str(total_amount)).quantize(Decimal("0.01"))
        if received > due or (payload.payment_type == "paid" and received != due):
            raise SalesError(400, "Split payment amounts must match the amount due for a fully paid bill and cannot exceed it.")
        if payload.payment_type != "paid":
            assert_feature(db, tenant_id, "payments_credit")
            if payload.payment_type != "partial" or received >= due:
                raise SalesError(400, "Leave a positive outstanding balance for partial settlement.")
        paid_now = float(received)

    if payload.payment_type != "paid":
        if customer is None:
            raise SalesError(400, "A customer must be selected for a partial or credit sale")
        # is_credit_enabled is deliberately not checked here. Requiring it flipped on before *any*
        # partial/credit sale made the feature's other guardrails effectively unreachable in
        # practice — a shop owner picks a customer, chooses "pay later", and hits a hard block
        # with no indication a separate per-customer toggle (buried in Customer > Credit &
        # Outstanding) needs to be found and flipped first. The optional guardrails this gate was
        # meant to lead into — credit_limit, auto_block_credit, require_manager_approval — are
        # still fully enforced below via _check_credit_limit; only the mandatory on/off prerequisite
        # is removed.
        if payload.due_date is None:
            raise SalesError(400, "A due date is required for a partial or credit sale")
        if paid_now > total_amount:
            raise SalesError(400, "Amount paid now cannot exceed the invoice total")
        _check_credit_limit(db, customer, total_amount - paid_now, current_user)

    if payload.payment_type == "paid":
        payment_status = "paid"
        paid_amount = total_amount
        due_date = None
        payment_terms = None
    else:
        paid_amount = round(paid_now, 2)
        payment_status = _derive_payment_status(paid_amount, total_amount)
        due_date = payload.due_date
        payment_terms = f"Net {customer.credit_days}" if customer and customer.credit_days else "Custom"
    outstanding_amount = round(total_amount - paid_amount, 2)

    invoice = Invoice(
        tenant_id=tenant_id,
        waiter_id=waiter_id,
        created_by=current_user.id,
        invoice_number=_next_invoice_number(db, tenant_id),
        client_reference_id=payload.idempotency_key,
        customer_id=payload.customer_id,
        customer_name=customer_name,
        customer_phone=customer_phone,
        gst_number=settings.gst_number if settings else None,
        status="paid",
        subtotal=subtotal,
        discount_type=payload.discount_type,
        discount_value=payload.discount_value,
        discount_amount=discount_amount,
        taxable_amount=taxable_amount,
        tax_percentage=effective_tax_percentage,
        tax_amount=tax_amount,
        total_amount=total_amount,
        parcel_count=payload.parcel_count if parcel_charge else 0,
        parcel_rate=per_parcel,
        parcel_charge=parcel_charge,
        payment_method="split" if legs else payload.payment_method,
        # Stripped, and blank stored as NULL: a reference is matched character-for-character
        # against a bank statement later, so a stray space from a barcode scanner or a paste is a
        # failed match, and "" would read as "recorded, but blank".
        payment_reference=((payload.payment_reference or "").strip() or None),
        amount_tendered=payload.amount_tendered,
        payment_status=payment_status,
        due_date=due_date,
        paid_amount=paid_amount,
        outstanding_amount=outstanding_amount,
        payment_terms=payment_terms,
        supply_type=supply_type,
        place_of_supply=place_of_supply,
        customer_gstin=customer.gstin if (customer is not None and gst_bill is not None) else None,
        prices_include_tax=gst_bill.prices_include_tax if gst_bill else False,
        cgst_amount=gst_bill.cgst if gst_bill else 0.0,
        sgst_amount=gst_bill.sgst if gst_bill else 0.0,
        igst_amount=gst_bill.igst if gst_bill else 0.0,
    )
    db.add(invoice)
    db.flush()

    if legs:
        for position, leg in enumerate(legs):
            reference = (leg.payment_reference or "").strip() or None
            invoice.payment_legs.append(InvoicePaymentLeg(
                position=position, payment_method=leg.payment_method, amount=float(leg.amount), payment_reference=reference,
            ))
            record_initial_payment(db, tenant_id, invoice, current_user, float(leg.amount), method=leg.payment_method, reference=reference)
    else:
        record_initial_payment(db, tenant_id, invoice, current_user, paid_amount)

    for index, ((product, quantity, unit_price, line_subtotal), rate, line_tax) in enumerate(
        zip(resolved, line_tax_rates, line_taxes)
    ):
        gst_line = gst_bill.lines[index] if gst_bill else None
        if gst_line is not None:
            # Snapshot of exactly what this line was charged, so a later change to the product's
            # rate or price never changes a past bill.
            line_subtotal = gst_line.amount
            line_total = gst_line.total
            split = {
                "taxable_amount": gst_line.taxable,
                "cgst_amount": gst_line.cgst,
                "sgst_amount": gst_line.sgst,
                "igst_amount": gst_line.igst,
            }
        else:
            proportional_discount = (line_subtotal / subtotal * discount_amount) if subtotal > 0 else 0.0
            line_taxable = line_subtotal - proportional_discount
            line_total = round(line_taxable + line_tax, 2)
            split = {}

        order_snapshot = modifier_snapshots[index]
        if restaurant_items is not None:
            ordered = restaurant_items[index]
            order_snapshot = dict(ordered.modifier_snapshot or {}) | {
                "fulfillment_mode": ordered.fulfillment_mode or ("parcel" if restaurant_order_type == "takeaway" else "dine_in"),
                "base_unit_price": ordered.unit_price,
            }
        db.add(
            InvoiceItem(
                invoice_id=invoice.id,
                product_id=product.id,
                product_name=product.name,
                restaurant_snapshot=order_snapshot,
                identifier_type=product.identifier_type,
                identifier_value=product.identifier_value,
                quantity=quantity,
                unit=product.unit or "pcs",
                unit_price=unit_price,
                tax_rate_percent=rate,
                tax_amount=line_tax,
                line_subtotal=line_subtotal,
                line_total=line_total,
                **split,
            )
        )

        if base_prices[index] != product.selling_price:
            db.add(
                PriceOverrideAudit(
                    tenant_id=tenant_id,
                    invoice_id=invoice.id,
                    product_id=product.id,
                    original_price=product.selling_price,
                    new_price=base_prices[index],
                    user_id=current_user.id,
                )
            )

        inv = db.query(Inventory).filter(Inventory.tenant_id == tenant_id, Inventory.product_id == product.id).first()
        if inv is not None:
            previous_stock = inv.quantity
            inv.quantity = previous_stock - quantity
            db.add(inv)
            write_stock_history(
                db,
                tenant_id=tenant_id,
                product_id=product.id,
                previous_stock=previous_stock,
                added=0.0,
                removed=quantity,
                current_stock=inv.quantity,
                reason="sale",
                source="system",
                created_by=current_user.id,
                reference_id=invoice.id,
            )

    # Amount tendered is an optional cashier convenience (change-due calculation) only, never a
    # requirement to complete the sale — the till doesn't refuse cash it can't make change for.
    if payload.payment_type == "paid" and payload.payment_method == "cash" and payload.amount_tendered is not None:
        invoice.change_due = round(payload.amount_tendered - invoice.total_amount, 2)

    db.add(invoice)

    log_activity(
        db,
        tenant_id=tenant_id,
        user_id=current_user.id,
        module=MODULE_INVOICE,
        action=ACTION_CREATED,
        description=f"Created invoice {invoice.invoice_number} ({total_amount:.2f})",
        entity_type="Invoice",
        entity_id=invoice.id,
    )

    if finalize is not None:
        db.flush()
        finalize(invoice)

    if held_bill is not None:
        db.delete(held_bill)

    if payload.idempotency_key:
        # Two near-simultaneous requests with the same key can both pass the lookup at the top
        # of this function before either commits — the unique constraint on
        # (tenant_id, client_reference_id) is what actually prevents a duplicate invoice in
        # that race; this just turns the resulting IntegrityError into "return the invoice the
        # other request created" instead of a raw 500.
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            existing = (
                db.query(Invoice)
                .filter(Invoice.tenant_id == tenant_id, Invoice.client_reference_id == payload.idempotency_key)
                .first()
            )
            if existing is not None:
                return existing
            raise
    else:
        db.commit()
    return get_invoice(db, tenant_id, invoice.id)  # type: ignore[return-value]


def void_invoice(db: Session, invoice: Invoice, current_user: User) -> Invoice:
    if invoice.status == "cancelled":
        raise SalesError(400, "Invoice is already cancelled")
    if invoice.status in ("partial", "refunded"):
        raise SalesError(400, "Cannot cancel an invoice that already has returns against it")
    if invoice.paid_amount > 0 and invoice.payment_status != "paid":
        raise SalesError(400, "Cannot cancel an invoice that already has payments recorded against it")
    invoice.status = "cancelled"
    invoice.payment_status = "cancelled"
    invoice.outstanding_amount = 0.0
    db.add(invoice)

    for item in invoice.items:
        inv = (
            db.query(Inventory)
            .filter(Inventory.tenant_id == invoice.tenant_id, Inventory.product_id == item.product_id)
            .first()
        )
        if inv is not None:
            previous_stock = inv.quantity
            inv.quantity = previous_stock + item.quantity
            db.add(inv)
            write_stock_history(
                db,
                tenant_id=invoice.tenant_id,
                product_id=item.product_id,
                previous_stock=previous_stock,
                added=item.quantity,
                removed=0.0,
                current_stock=inv.quantity,
                reason="sale_void",
                source="system",
                created_by=current_user.id,
                reference_id=invoice.id,
            )

    log_activity(
        db,
        tenant_id=invoice.tenant_id,
        user_id=current_user.id,
        module=MODULE_INVOICE,
        action=ACTION_CANCELLED,
        description=f"Cancelled invoice {invoice.invoice_number}",
        entity_type="Invoice",
        entity_id=invoice.id,
    )
    create_notification(
        db,
        tenant_id=invoice.tenant_id,
        type=TYPE_INVOICE_CANCELLED,
        title="Invoice cancelled",
        message=f"Invoice {invoice.invoice_number} was cancelled.",
        entity_type="Invoice",
        entity_id=invoice.id,
    )

    db.commit()
    return get_invoice(db, invoice.tenant_id, invoice.id)  # type: ignore[return-value]


def _next_return_number(db: Session, tenant_id: str) -> str:
    count = db.query(func.count(Return.id)).filter(Return.tenant_id == tenant_id).scalar() or 0
    year = datetime.now(timezone.utc).year
    return f"RET-{year}-{count + 1:06d}"


def _user_name(db: Session, user_id: str | None) -> str:
    if not user_id:
        return ""
    user = db.get(User, user_id)
    return f"{user.first_name} {user.last_name}" if user else ""


def _to_return_out(db: Session, ret: Return) -> Return:
    invoice = db.get(Invoice, ret.invoice_id)
    ret.invoice_number = invoice.invoice_number if invoice else ""  # type: ignore[attr-defined]
    ret.customer_name = invoice.customer_name if invoice else None  # type: ignore[attr-defined]
    ret.customer_phone = invoice.customer_phone if invoice else None  # type: ignore[attr-defined]
    ret.payment_method = invoice.payment_method if invoice else ""  # type: ignore[attr-defined]
    ret.supply_type = invoice.supply_type if invoice else None  # type: ignore[attr-defined]
    ret.cashier_name = _user_name(db, invoice.created_by) if invoice else ""  # type: ignore[attr-defined]
    ret.created_by_name = _user_name(db, ret.created_by)  # type: ignore[attr-defined]
    ret.cancelled_by_name = _user_name(db, ret.cancelled_by) if ret.cancelled_by else None  # type: ignore[attr-defined]
    return ret


def create_return(db: Session, invoice: Invoice, current_user: User, payload: ReturnCreate) -> Return:
    if invoice.status == "cancelled":
        raise SalesError(400, "Cannot return items on a cancelled invoice")
    if invoice.payment_method == "split" and not payload.refund_method:
        raise SalesError(400, "Choose how the refund was issued for this split payment bill.")

    items_by_id = {item.id: item for item in invoice.items}

    return_record = Return(
        tenant_id=invoice.tenant_id,
        invoice_id=invoice.id,
        return_number=_next_return_number(db, invoice.tenant_id),
        refund_amount=0.0,
        refund_method=payload.refund_method or invoice.payment_method,
        created_by=current_user.id,
    )
    db.add(return_record)
    db.flush()

    total_refund = 0.0
    total_subtotal = 0.0
    total_discount_adj = 0.0
    total_tax_adj = 0.0
    for line in payload.lines:
        item = items_by_id.get(line.invoice_item_id)
        if item is None:
            raise SalesError(404, f"Invoice item {line.invoice_item_id} not found on this invoice")

        remaining = round(item.quantity - item.returned_quantity, 6)
        if line.quantity > remaining:
            raise SalesError(
                400,
                f"Cannot return more than the remaining {remaining:g} unit(s) of '{item.product_name}'",
            )

        # Break the per-line refund into components proportional to the returned share of the
        # original line, mirroring how create_invoice distributes discount/tax across lines.
        share = line.quantity / item.quantity
        if invoice.prices_include_tax and item.taxable_amount is not None:
            # A GST-inclusive line: its amount already holds the tax, so the parts are the amount
            # less tax, the discount taken off the inclusive amount, and the tax; they still add
            # up to the line total.
            base_subtotal = item.line_subtotal - item.tax_amount
            base_discount = item.line_subtotal - item.line_total
        else:
            base_subtotal = item.line_subtotal
            base_discount = item.line_subtotal - (item.line_total - item.tax_amount)
        line_subtotal_refund = round(base_subtotal * share, 2)
        line_discount_refund = round(base_discount * share, 2)
        line_tax_refund = round(item.tax_amount * share, 2)
        line_refund_amount = round((item.line_total / item.quantity) * line.quantity, 2)

        total_subtotal += line_subtotal_refund
        total_discount_adj += line_discount_refund
        total_tax_adj += line_tax_refund
        total_refund += line_refund_amount

        restocked = line.inventory_action == "return_to_stock"

        db.add(
            ReturnItem(
                return_id=return_record.id,
                invoice_item_id=item.id,
                product_id=item.product_id,
                product_name=item.product_name,
                identifier_value=item.identifier_value,
                quantity_returned=line.quantity,
                unit_price=item.unit_price,
                line_refund_amount=line_refund_amount,
                reason=line.reason,
                condition=line.condition,
                inventory_action=line.inventory_action,
                restocked=restocked,
            )
        )

        item.returned_quantity += line.quantity
        db.add(item)

        inv = (
            db.query(Inventory)
            .filter(Inventory.tenant_id == invoice.tenant_id, Inventory.product_id == item.product_id)
            .first()
        )
        if inv is not None:
            if restocked:
                previous_stock = inv.quantity
                inv.quantity = previous_stock + line.quantity
                db.add(inv)
                write_stock_history(
                    db,
                    tenant_id=invoice.tenant_id,
                    product_id=item.product_id,
                    previous_stock=previous_stock,
                    added=line.quantity,
                    removed=0.0,
                    current_stock=inv.quantity,
                    reason="return",
                    source="system",
                    created_by=current_user.id,
                    reference_id=return_record.id,
                )
            else:
                # Not restocked (damaged/discarded) — still an audited stock event, just with
                # no quantity change, so the disposition shows up in stock history.
                write_stock_history(
                    db,
                    tenant_id=invoice.tenant_id,
                    product_id=item.product_id,
                    previous_stock=inv.quantity,
                    added=0.0,
                    removed=0.0,
                    current_stock=inv.quantity,
                    reason="return_damaged" if line.inventory_action == "mark_damaged" else "return_discarded",
                    source="system",
                    created_by=current_user.id,
                    reference_id=return_record.id,
                )

    return_record.subtotal_amount = round(total_subtotal, 2)
    return_record.discount_adjustment = round(total_discount_adj, 2)
    return_record.tax_adjustment = round(total_tax_adj, 2)
    return_record.refund_amount = round(total_refund, 2)
    return_record.round_off = round(
        return_record.refund_amount
        - (return_record.subtotal_amount - return_record.discount_adjustment + return_record.tax_adjustment),
        2,
    )

    # Mirrors procurement/returns_service.py's applied_credit pattern: a return only ever
    # credits back what's actually still owed on this invoice. A return against an
    # already-fully-paid invoice records the refund amount (for the audit trail/refund_method)
    # but applies zero credit here — there's no outstanding balance to reduce, and converting
    # that into a tracked cash-refund/credit-note is a deliberately separate, not-yet-built
    # feature (same documented Phase-1 limitation procurement's return flow already has).
    applied_credit = min(return_record.refund_amount, invoice.outstanding_amount)
    if applied_credit > 0:
        # A walk-in "paid" sale always has outstanding_amount == 0, so applied_credit is
        # naturally 0 here and payment_status is never touched for it — this block only ever
        # fires for a credit/partially_paid invoice.
        invoice.outstanding_amount = round(invoice.outstanding_amount - applied_credit, 2)
        invoice.paid_amount = round(invoice.total_amount - invoice.outstanding_amount, 2)
        invoice.payment_status = _derive_payment_status(invoice.paid_amount, invoice.total_amount)

    fully_returned = all(item.returned_quantity >= item.quantity for item in invoice.items)
    invoice.status = "refunded" if fully_returned else "partial"
    db.add(invoice)
    return_record.status = "fully_refunded" if fully_returned else "partially_refunded"
    db.add(return_record)

    db.commit()
    db.refresh(return_record)
    return _to_return_out(db, return_record)


def cancel_return(db: Session, ret: Return, current_user: User, reason: str) -> Return:
    if ret.status == "cancelled":
        raise SalesError(400, "Return is already cancelled")

    invoice = db.get(Invoice, ret.invoice_id)
    if invoice is None:
        raise SalesError(404, "Invoice for this return no longer exists")

    items_by_id = {item.id: item for item in invoice.items}

    for line in ret.items:
        item = items_by_id.get(line.invoice_item_id)
        if item is not None:
            item.returned_quantity = max(0.0, round(item.returned_quantity - line.quantity_returned, 6))
            db.add(item)

        if line.restocked:
            inv = (
                db.query(Inventory)
                .filter(Inventory.tenant_id == invoice.tenant_id, Inventory.product_id == line.product_id)
                .first()
            )
            if inv is not None:
                previous_stock = inv.quantity
                inv.quantity = previous_stock - line.quantity_returned
                db.add(inv)
                write_stock_history(
                    db,
                    tenant_id=invoice.tenant_id,
                    product_id=line.product_id,
                    previous_stock=previous_stock,
                    added=0.0,
                    removed=line.quantity_returned,
                    current_stock=inv.quantity,
                    reason="return_cancelled",
                    source="system",
                    created_by=current_user.id,
                    reference_id=ret.id,
                )

    # Symmetric reversal of create_return's applied_credit, capped the same way
    # procurement/returns_service.py's cancel-return path caps it: can't restore more credit
    # than was ever actually applied (total_amount - outstanding_amount is how much is
    # currently "paid off", by cash or by return credit combined).
    applied_credit = min(ret.refund_amount, invoice.total_amount - invoice.outstanding_amount)
    applied_credit = max(0.0, applied_credit)
    if applied_credit > 0:
        invoice.outstanding_amount = round(invoice.outstanding_amount + applied_credit, 2)
        invoice.paid_amount = round(invoice.total_amount - invoice.outstanding_amount, 2)
        invoice.payment_status = _derive_payment_status(invoice.paid_amount, invoice.total_amount)

    any_returned = any(item.returned_quantity > 0 for item in invoice.items)
    all_returned = invoice.items and all(item.returned_quantity >= item.quantity for item in invoice.items)
    invoice.status = "refunded" if all_returned else ("partial" if any_returned else "paid")
    db.add(invoice)

    ret.status = "cancelled"
    ret.cancelled_by = current_user.id
    ret.cancelled_at = datetime.now(timezone.utc)
    ret.cancel_reason = reason
    db.add(ret)

    db.commit()
    db.refresh(ret)
    return _to_return_out(db, ret)


def get_return(db: Session, tenant_id: str, return_id: str) -> Return | None:
    ret = (
        db.query(Return)
        .options(joinedload(Return.items))
        .filter(Return.tenant_id == tenant_id, Return.id == return_id)
        .first()
    )
    return _to_return_out(db, ret) if ret else None


def list_returns_for_invoice(db: Session, tenant_id: str, invoice_id: str) -> list[Return]:
    returns = (
        db.query(Return)
        .options(joinedload(Return.items))
        .filter(Return.tenant_id == tenant_id, Return.invoice_id == invoice_id)
        .order_by(Return.created_at.desc())
        .all()
    )
    return [_to_return_out(db, r) for r in returns]


_RETURN_SORTABLE_FIELDS = {
    "created_at": Return.created_at,
    "refund_amount": Return.refund_amount,
    "return_number": Return.return_number,
}


def _filter_returns(
    query,
    q: str | None,
    date_from: date | None,
    date_to: date | None,
    status: str | None,
    refund_method: str | None,
    created_by: str | None,
):
    if q:
        pattern = f"%{q}%"
        query = query.join(Invoice, Invoice.id == Return.invoice_id).filter(
            or_(
                Return.return_number.ilike(pattern),
                Invoice.invoice_number.ilike(pattern),
                Invoice.customer_name.ilike(pattern),
                Invoice.customer_phone.ilike(pattern),
            )
        )
    if date_from:
        query = query.filter(Return.created_at >= datetime.combine(date_from, time.min, tzinfo=timezone.utc))
    if date_to:
        query = query.filter(Return.created_at <= datetime.combine(date_to, time.max, tzinfo=timezone.utc))
    if status:
        query = query.filter(Return.status == status)
    if refund_method:
        query = query.filter(Return.refund_method == refund_method)
    if created_by:
        query = query.filter(Return.created_by == created_by)
    return query


def list_returns(
    db: Session,
    tenant_id: str,
    page: int = 1,
    page_size: int = 20,
    q: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    refund_method: str | None = None,
    created_by: str | None = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
) -> tuple[list[Return], int]:
    query = db.query(Return).options(joinedload(Return.items)).filter(Return.tenant_id == tenant_id)
    query = _filter_returns(query, q, date_from, date_to, status, refund_method, created_by)

    total = query.with_entities(func.count(Return.id)).scalar() or 0

    sort_column = _RETURN_SORTABLE_FIELDS.get(sort_by, Return.created_at)
    order = sort_column.asc() if sort_dir == "asc" else sort_column.desc()

    items = query.order_by(order).offset((page - 1) * page_size).limit(page_size).all()
    return [_to_return_out(db, r) for r in items], total


def list_returns_for_export(
    db: Session,
    tenant_id: str,
    q: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    refund_method: str | None = None,
    created_by: str | None = None,
    sort_by: str = "created_at",
    sort_dir: str = "desc",
) -> list[Return]:
    query = db.query(Return).options(joinedload(Return.items)).filter(Return.tenant_id == tenant_id)
    query = _filter_returns(query, q, date_from, date_to, status, refund_method, created_by)

    sort_column = _RETURN_SORTABLE_FIELDS.get(sort_by, Return.created_at)
    order = sort_column.asc() if sort_dir == "asc" else sort_column.desc()

    items = query.order_by(order).all()
    return [_to_return_out(db, r) for r in items]


def get_returns_dashboard(db: Session, tenant_id: str) -> ReturnsDashboardOut:
    tenant = db.get(Tenant, tenant_id)
    today_start = local_day_bounds_utc(tenant, tenant_today(tenant))
    month_start = _month_start_utc(tenant)

    today_query = db.query(Return).filter(
        Return.tenant_id == tenant_id, Return.status != "cancelled", Return.created_at >= today_start
    )
    today_return_count = today_query.with_entities(func.count(Return.id)).scalar() or 0
    today_refund_amount = today_query.with_entities(func.coalesce(func.sum(Return.refund_amount), 0.0)).scalar() or 0.0

    month_return_count = (
        db.query(func.count(Return.id))
        .filter(Return.tenant_id == tenant_id, Return.status != "cancelled", Return.created_at >= month_start)
        .scalar()
        or 0
    )

    today_returned_product_qty = (
        db.query(func.coalesce(func.sum(ReturnItem.quantity_returned), 0.0))
        .join(Return, Return.id == ReturnItem.return_id)
        .filter(Return.tenant_id == tenant_id, Return.status != "cancelled", Return.created_at >= today_start)
        .scalar()
        or 0.0
    )

    return ReturnsDashboardOut(
        today_return_count=today_return_count,
        today_refund_amount=float(today_refund_amount),
        month_return_count=month_return_count,
        today_returned_product_qty=float(today_returned_product_qty),
    )
