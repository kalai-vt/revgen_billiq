from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.core.tenant_time import local_day_bounds_utc, tenant_today, tenant_zone
from app.models.catalog import Category, Product
from app.models.customer import Customer
from app.models.payment import Payment
from app.models.returns import Return, ReturnItem
from app.models.sales import Invoice, InvoiceItem, InvoicePaymentLeg
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.analytics import (
    CashFlowPoint,
    CashFlowSummary,
    ComparisonMetric,
    ComparisonUnit,
    CustomerRetention,
    DashboardKpis,
    DashboardOut,
    DateRangeMeta,
    DiscountAnalysis,
    EmployeeSales,
    Granularity,
    HourlyPoint,
    PaymentMethodBreakdown,
    RecentInvoice,
    TaxBreakdownRow,
    TopCategory,
    TopProduct,
    TrendComparisonOut,
    TrendPoint,
)

# Invoices in these statuses count as real sales for GROSS revenue-flow KPIs (net-of-returns
# figures are then derived separately, see _returns_filter/net_sales below). Only `cancelled` is
# excluded — a voided invoice was never a real transaction. `refunded` must NOT be excluded here
# despite the name: Invoice.status is set to "refunded"/"partial" by create_return() when all/some
# of an invoice's items are returned (app/modules/sales/service.py) — it does not mean "payment
# not collected" (that's the separate `payment_status` field). Excluding it would make a fully
# returned invoice's original sale amount disappear from gross entirely, which then double-counts
# against it when the return amount is ALSO subtracted for net — a ₹1000 sale fully returned would
# incorrectly show total_sales=0 and net_sales=-1000 instead of total_sales=1000, net_sales=0.
_SALE_STATUSES = ("paid", "partial", "refunded")


class AnalyticsError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message
        super().__init__(message)


@dataclass
class AnalyticsWindow:
    tenant_id: str
    date_from: date
    date_to: date
    start_utc: datetime  # inclusive
    end_utc: datetime  # exclusive
    days: int
    granularity: Granularity
    preset: str | None


def resolve_window(tenant: Tenant, date_from: date, date_to: date, preset: str | None = None) -> AnalyticsWindow:
    if date_to < date_from:
        raise AnalyticsError(422, "date_to must be on or after date_from")
    days = (date_to - date_from).days + 1
    if days > 366:
        raise AnalyticsError(422, "Date range cannot exceed 366 days")
    start_utc = local_day_bounds_utc(tenant, date_from)
    end_utc = local_day_bounds_utc(tenant, date_to + timedelta(days=1))
    granularity: Granularity = "day" if days <= 62 else ("week" if days <= 366 else "month")
    return AnalyticsWindow(
        tenant_id=tenant.id, date_from=date_from, date_to=date_to,
        start_utc=start_utc, end_utc=end_utc, days=days, granularity=granularity, preset=preset,
    )


def _window_filter(window: AnalyticsWindow):
    return (
        Invoice.tenant_id == window.tenant_id,
        Invoice.status.in_(_SALE_STATUSES),
        Invoice.created_at >= window.start_utc,
        Invoice.created_at < window.end_utc,
    )


def _returns_filter(window: AnalyticsWindow):
    # Same period-based convention as get_kpis' net_sales: a return is attributed to the window
    # it was PROCESSED in, not the window its original sale fell into — a refund issued this
    # week reduces this week's net figures even if the sale itself was last month. This can make
    # a single window's net go negative for a product/employee/etc. that had heavy returns and
    # few new sales in that window; that's consistent with how the existing total_sales/net_sales
    # KPI pair already behaves, not a new inconsistency introduced here.
    return (
        Return.tenant_id == window.tenant_id,
        Return.status != "cancelled",
        Return.created_at >= window.start_utc,
        Return.created_at < window.end_utc,
    )


def get_kpis(db: Session, window: AnalyticsWindow) -> DashboardKpis:
    tenant_id = window.tenant_id

    totals = (
        db.query(
            func.coalesce(func.sum(Invoice.total_amount), 0.0).label("total_sales"),
            func.count(Invoice.id).label("total_orders"),
            func.coalesce(func.sum(Invoice.discount_amount), 0.0).label("discount_amount"),
            func.coalesce(func.sum(Invoice.tax_amount), 0.0).label("tax_collected"),
            func.coalesce(
                func.sum(case((Invoice.payment_status == "credit", Invoice.total_amount), else_=0.0)), 0.0
            ).label("credit_sales"),
            func.coalesce(
                func.sum(case((Invoice.payment_method == "cash", Invoice.total_amount), else_=0.0)), 0.0
            ).label("cash_sales"),
            func.coalesce(
                func.sum(case((Invoice.payment_method == "card", Invoice.total_amount), else_=0.0)), 0.0
            ).label("card_payments"),
            func.coalesce(
                func.sum(case((Invoice.payment_method == "upi", Invoice.total_amount), else_=0.0)), 0.0
            ).label("upi_payments"),
        )
        .filter(*_window_filter(window))
        .one()
    )

    total_sales = float(totals.total_sales)
    total_orders = int(totals.total_orders)
    average_order_value = total_sales / total_orders if total_orders else 0.0
    split_amounts = dict(_split_collections(db, window).with_entities(
        InvoicePaymentLeg.payment_method, func.sum(InvoicePaymentLeg.amount),
    ).group_by(InvoicePaymentLeg.payment_method).all())

    total_units_sold = (
        db.query(func.coalesce(func.sum(InvoiceItem.quantity), 0.0))
        .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
        .filter(*_window_filter(window))
        .scalar()
        or 0.0
    )

    returned = (
        db.query(
            func.count(func.distinct(Return.invoice_id)).label("returned_orders"),
            func.coalesce(func.sum(Return.refund_amount), 0.0).label("returned_amount"),
        )
        .filter(
            Return.tenant_id == tenant_id,
            Return.status != "cancelled",
            Return.created_at >= window.start_utc,
            Return.created_at < window.end_utc,
        )
        .one()
    )
    returned_amount = float(returned.returned_amount)

    new_customers = (
        db.query(func.count(Customer.id))
        .filter(
            Customer.tenant_id == tenant_id,
            Customer.created_at >= window.start_utc,
            Customer.created_at < window.end_utc,
        )
        .scalar()
        or 0
    )

    # Running totals "as of now" — deliberately NOT window-scoped, since these represent
    # current state (how many customers/products exist, how much is still owed) rather than
    # a flow of activity within the selected period.
    total_customers = db.query(func.count(Customer.id)).filter(Customer.tenant_id == tenant_id).scalar() or 0
    total_products = (
        db.query(func.count(Product.id))
        .filter(Product.tenant_id == tenant_id, Product.is_active.is_(True))
        .scalar()
        or 0
    )
    outstanding_amount = (
        db.query(func.coalesce(func.sum(Invoice.outstanding_amount), 0.0))
        .filter(Invoice.tenant_id == tenant_id, Invoice.status != "cancelled")
        .scalar()
        or 0.0
    )

    return DashboardKpis(
        total_sales=total_sales,
        # total_amount is already post-discount, so Net Sales subtracts returns only —
        # subtracting discount again would double-count it.
        net_sales=total_sales - returned_amount,
        total_orders=total_orders,
        average_order_value=average_order_value,
        total_units_sold=float(total_units_sold),
        new_customers=int(new_customers),
        credit_sales=float(totals.credit_sales),
        cash_sales=float(totals.cash_sales) + float(split_amounts.get("cash", 0)),
        card_payments=float(totals.card_payments) + float(split_amounts.get("card", 0)),
        upi_payments=float(totals.upi_payments) + float(split_amounts.get("upi", 0)),
        returned_orders=int(returned.returned_orders),
        returned_amount=returned_amount,
        discount_amount=float(totals.discount_amount),
        tax_collected=float(totals.tax_collected),
        total_customers=int(total_customers),
        total_products=int(total_products),
        outstanding_amount=float(outstanding_amount),
    )


def _returns_by_day(db: Session, window: AnalyticsWindow) -> dict[date, float]:
    rows = (
        db.query(
            func.date(Return.created_at).label("day"),
            func.coalesce(func.sum(Return.refund_amount), 0.0).label("returned"),
        )
        .filter(*_returns_filter(window))
        .group_by(func.date(Return.created_at))
        .all()
    )
    result: dict[date, float] = {}
    for row in rows:
        day = row.day if isinstance(row.day, date) else date.fromisoformat(str(row.day))
        result[day] = float(row.returned)
    return result


def _daily_series(db: Session, window: AnalyticsWindow) -> dict[date, tuple[float, int]]:
    rows = (
        db.query(
            func.date(Invoice.created_at).label("day"),
            func.coalesce(func.sum(Invoice.total_amount), 0.0).label("revenue"),
            func.count(Invoice.id).label("order_count"),
        )
        .filter(*_window_filter(window))
        .group_by(func.date(Invoice.created_at))
        .all()
    )
    returned_by_day = _returns_by_day(db, window)
    result: dict[date, tuple[float, int]] = {}
    for row in rows:
        day = row.day if isinstance(row.day, date) else date.fromisoformat(str(row.day))
        result[day] = (float(row.revenue), int(row.order_count))
    # A day with returns but no sales of its own (e.g. all today's activity was refunding an
    # earlier sale) still needs to show up as a negative-adjusted point, not be silently absent.
    for day, returned in returned_by_day.items():
        revenue, order_count = result.get(day, (0.0, 0))
        result[day] = (round(revenue - returned, 2), order_count)
    return result


def get_sales_trend(db: Session, window: AnalyticsWindow) -> list[TrendPoint]:
    daily = _daily_series(db, window)
    points: list[TrendPoint] = []

    if window.granularity == "day":
        for offset in range(window.days):
            day = window.date_from + timedelta(days=offset)
            revenue, order_count = daily.get(day, (0.0, 0))
            points.append(TrendPoint(bucket_start=day, bucket_label=day.strftime("%b %d"), revenue=revenue, order_count=order_count))
        return points

    if window.granularity == "week":
        buckets: dict[date, tuple[float, int]] = {}
        order: list[date] = []
        cursor = window.date_from
        while cursor <= window.date_to:
            week_start = cursor - timedelta(days=cursor.weekday())
            if week_start not in buckets:
                buckets[week_start] = (0.0, 0)
                order.append(week_start)
            cursor += timedelta(days=1)
        for day, (revenue, order_count) in daily.items():
            week_start = day - timedelta(days=day.weekday())
            if week_start in buckets:
                rev, cnt = buckets[week_start]
                buckets[week_start] = (rev + revenue, cnt + order_count)
        for week_start in order:
            revenue, order_count = buckets[week_start]
            points.append(
                TrendPoint(
                    bucket_start=week_start,
                    bucket_label=f"Week of {week_start.strftime('%b %d')}",
                    revenue=revenue,
                    order_count=order_count,
                )
            )
        return points

    # month
    month_buckets: dict[date, tuple[float, int]] = {}
    month_order: list[date] = []
    cursor = date(window.date_from.year, window.date_from.month, 1)
    end_month = date(window.date_to.year, window.date_to.month, 1)
    while cursor <= end_month:
        month_buckets[cursor] = (0.0, 0)
        month_order.append(cursor)
        cursor = date(cursor.year + 1, 1, 1) if cursor.month == 12 else date(cursor.year, cursor.month + 1, 1)
    for day, (revenue, order_count) in daily.items():
        month_start = date(day.year, day.month, 1)
        if month_start in month_buckets:
            rev, cnt = month_buckets[month_start]
            month_buckets[month_start] = (rev + revenue, cnt + order_count)
    for month_start in month_order:
        revenue, order_count = month_buckets[month_start]
        points.append(
            TrendPoint(bucket_start=month_start, bucket_label=month_start.strftime("%b %Y"), revenue=revenue, order_count=order_count)
        )
    return points


def get_hourly_sales(db: Session, window: AnalyticsWindow, tenant: Tenant) -> list[HourlyPoint]:
    # Only meaningful for a single tenant-local day — a multi-day range averaged by hour would
    # be misleading, so this widget is simply empty outside that case.
    if window.date_from != window.date_to:
        return []
    tz = tenant_zone(tenant)
    rows = db.query(Invoice.created_at, Invoice.total_amount).filter(*_window_filter(window)).all()
    buckets: dict[int, list[float]] = {h: [] for h in range(24)}
    for created_at, total_amount in rows:
        aware = created_at if created_at.tzinfo else created_at.replace(tzinfo=timezone.utc)
        buckets[aware.astimezone(tz).hour].append(float(total_amount))

    returned_by_hour: dict[int, float] = {h: 0.0 for h in range(24)}
    return_rows = db.query(Return.created_at, Return.refund_amount).filter(*_returns_filter(window)).all()
    for created_at, refund_amount in return_rows:
        aware = created_at if created_at.tzinfo else created_at.replace(tzinfo=timezone.utc)
        returned_by_hour[aware.astimezone(tz).hour] += float(refund_amount)

    return [
        HourlyPoint(hour=h, revenue=round(sum(amounts) - returned_by_hour[h], 2), order_count=len(amounts))
        for h, amounts in buckets.items()
    ]


def _split_collections(db: Session, window: AnalyticsWindow):
    return db.query(InvoicePaymentLeg).join(Invoice, Invoice.id == InvoicePaymentLeg.invoice_id).filter(*_window_filter(window))


def get_payment_methods(db: Session, window: AnalyticsWindow) -> list[PaymentMethodBreakdown]:
    rows = (
        db.query(
            Invoice.payment_method,
            func.coalesce(func.sum(Invoice.total_amount), 0.0).label("amount"),
            func.count(Invoice.id).label("count"),
        )
        .filter(*_window_filter(window), Invoice.payment_method != "split")
        .group_by(Invoice.payment_method)
        .all()
    )
    split_rows = _split_collections(db, window).with_entities(
        InvoicePaymentLeg.payment_method, func.sum(InvoicePaymentLeg.amount).label("amount"),
        func.count(func.distinct(InvoicePaymentLeg.invoice_id)).label("count"),
    ).group_by(InvoicePaymentLeg.payment_method).all()
    totals: dict[str, tuple[float, int]] = {}
    for row in [*rows, *split_rows]:
        amount, count = totals.get(row.payment_method, (0.0, 0))
        totals[row.payment_method] = (amount + float(row.amount), count + row.count)
    # Refunds are attributed back to the method they were refunded through, same as the sale side
    # groups by how it was originally paid.
    returned_rows = (
        db.query(Return.refund_method, func.coalesce(func.sum(Return.refund_amount), 0.0))
        .filter(*_returns_filter(window))
        .group_by(Return.refund_method)
        .all()
    )
    returned_by_method = {method: float(amount) for method, amount in returned_rows}
    breakdown = {
        method: PaymentMethodBreakdown(
            method=method, amount=round(amount - returned_by_method.pop(method, 0.0), 2), count=count,
        )
        for method, (amount, count) in totals.items()
    }
    # A method with only refunds this window (no new sales via it) still needs to show up negative.
    for method, returned_amount in returned_by_method.items():
        breakdown[method] = PaymentMethodBreakdown(method=method, amount=round(-returned_amount, 2), count=0)
    return list(breakdown.values())


def _returns_by_product(db: Session, window: AnalyticsWindow) -> dict[str, tuple[float, float]]:
    """product_id -> (quantity_returned, refund_amount), for returns processed within the window."""
    rows = (
        db.query(
            ReturnItem.product_id,
            func.coalesce(func.sum(ReturnItem.quantity_returned), 0.0),
            func.coalesce(func.sum(ReturnItem.line_refund_amount), 0.0),
        )
        .join(Return, Return.id == ReturnItem.return_id)
        .filter(*_returns_filter(window))
        .group_by(ReturnItem.product_id)
        .all()
    )
    return {product_id: (float(qty), float(amount)) for product_id, qty, amount in rows}


def get_top_products(db: Session, window: AnalyticsWindow, limit: int = 5, *, sort_by: str = "quantity") -> list[TopProduct]:
    ranking = InvoiceItem.line_total if sort_by == "revenue" else InvoiceItem.quantity
    rows = (
        db.query(
            InvoiceItem.product_id,
            InvoiceItem.product_name,
            InvoiceItem.identifier_value,
            func.sum(InvoiceItem.quantity).label("qty_sold"),
            func.sum(InvoiceItem.line_total).label("revenue"),
        )
        .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
        .filter(*_window_filter(window))
        .group_by(InvoiceItem.product_id, InvoiceItem.product_name, InvoiceItem.identifier_value)
        .order_by(func.sum(ranking).desc())
        .limit(limit)
        .all()
    )
    returns_by_product = _returns_by_product(db, window)
    result = []
    for row in rows:
        returned_qty, returned_amount = returns_by_product.get(row.product_id, (0.0, 0.0))
        result.append(
            TopProduct(
                product_id=row.product_id, name=row.product_name, identifier_value=row.identifier_value,
                qty_sold=round(float(row.qty_sold) - returned_qty, 2), revenue=round(float(row.revenue) - returned_amount, 2),
            )
        )
    return result


def get_top_categories(db: Session, window: AnalyticsWindow, limit: int = 5) -> list[TopCategory]:
    rows = (
        db.query(
            Product.category_id,
            Category.name,
            func.sum(InvoiceItem.quantity).label("qty_sold"),
            func.sum(InvoiceItem.line_total).label("revenue"),
        )
        .select_from(InvoiceItem)
        .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
        .join(Product, Product.id == InvoiceItem.product_id)
        .outerjoin(Category, Category.id == Product.category_id)
        .filter(*_window_filter(window))
        .group_by(Product.category_id, Category.name)
        .order_by(func.sum(InvoiceItem.line_total).desc())
        .limit(limit)
        .all()
    )
    returns_by_category = (
        db.query(
            Product.category_id,
            func.coalesce(func.sum(ReturnItem.quantity_returned), 0.0),
            func.coalesce(func.sum(ReturnItem.line_refund_amount), 0.0),
        )
        .select_from(ReturnItem)
        .join(Return, Return.id == ReturnItem.return_id)
        .join(Product, Product.id == ReturnItem.product_id)
        .filter(*_returns_filter(window))
        .group_by(Product.category_id)
        .all()
    )
    returns_map = {category_id: (float(qty), float(amount)) for category_id, qty, amount in returns_by_category}
    result = []
    for row in rows:
        returned_qty, returned_amount = returns_map.get(row.category_id, (0.0, 0.0))
        result.append(
            TopCategory(
                category_id=row.category_id, name=row.name or "Uncategorized",
                qty_sold=round(float(row.qty_sold) - returned_qty, 2), revenue=round(float(row.revenue) - returned_amount, 2),
            )
        )
    return result


def get_sales_by_employee(db: Session, window: AnalyticsWindow, limit: int = 10) -> list[EmployeeSales]:
    rows = (
        db.query(
            Invoice.created_by,
            User.first_name,
            User.last_name,
            func.coalesce(func.sum(Invoice.total_amount), 0.0).label("revenue"),
            func.count(Invoice.id).label("order_count"),
        )
        .join(User, User.id == Invoice.created_by)
        .filter(*_window_filter(window))
        .group_by(Invoice.created_by, User.first_name, User.last_name)
        .order_by(func.sum(Invoice.total_amount).desc())
        .limit(limit)
        .all()
    )
    # Attributed to whoever made the ORIGINAL sale, not whoever processed the return.
    returns_by_employee = dict(
        db.query(Invoice.created_by, func.coalesce(func.sum(Return.refund_amount), 0.0))
        .join(Return, Return.invoice_id == Invoice.id)
        .filter(*_returns_filter(window))
        .group_by(Invoice.created_by)
        .all()
    )
    return [
        EmployeeSales(
            user_id=row.created_by, name=f"{row.first_name} {row.last_name}".strip(),
            revenue=round(float(row.revenue) - float(returns_by_employee.get(row.created_by, 0.0)), 2),
            order_count=int(row.order_count),
        )
        for row in rows
    ]


def get_tax_breakdown(db: Session, window: AnalyticsWindow) -> list[TaxBreakdownRow]:
    rows = (
        db.query(
            InvoiceItem.tax_rate_percent,
            # A Multiple GST line stores its taxable value after the bill discount; older lines
            # only have the amount before it.
            func.sum(func.coalesce(InvoiceItem.taxable_amount, InvoiceItem.line_subtotal)).label("taxable_amount"),
            func.sum(InvoiceItem.tax_amount).label("tax_amount"),
        )
        .join(Invoice, Invoice.id == InvoiceItem.invoice_id)
        .filter(*_window_filter(window))
        .group_by(InvoiceItem.tax_rate_percent)
        .order_by(InvoiceItem.tax_rate_percent.asc())
        .all()
    )
    return [
        TaxBreakdownRow(tax_rate_percent=float(row.tax_rate_percent), taxable_amount=float(row.taxable_amount), tax_amount=float(row.tax_amount))
        for row in rows
    ]


def get_discount_analysis(db: Session, window: AnalyticsWindow) -> DiscountAnalysis:
    row = (
        db.query(
            func.coalesce(func.sum(Invoice.discount_amount), 0.0).label("total_discount"),
            func.count(func.distinct(case((Invoice.discount_amount > 0, Invoice.id)))).label("discounted_count"),
            func.count(Invoice.id).label("total_count"),
            func.coalesce(func.sum(Invoice.subtotal), 0.0).label("total_subtotal"),
        )
        .filter(*_window_filter(window))
        .one()
    )
    total_discount = float(row.total_discount)
    total_subtotal = float(row.total_subtotal)
    avg_discount_percent = (total_discount / total_subtotal * 100) if total_subtotal else 0.0
    return DiscountAnalysis(
        total_discount=total_discount,
        discounted_invoice_count=int(row.discounted_count),
        total_invoice_count=int(row.total_count),
        avg_discount_percent=avg_discount_percent,
    )


def get_customer_retention(db: Session, window: AnalyticsWindow) -> CustomerRetention:
    customer_ids = [
        row[0]
        for row in db.query(Invoice.customer_id.distinct())
        .filter(*_window_filter(window), Invoice.customer_id.isnot(None))
        .all()
    ]
    if not customer_ids:
        return CustomerRetention(new_customers=0, returning_customers=0, retention_rate_percent=0.0)

    returning = (
        db.query(func.count(func.distinct(Invoice.customer_id)))
        .filter(
            Invoice.tenant_id == window.tenant_id,
            Invoice.status.in_(_SALE_STATUSES),
            Invoice.created_at < window.start_utc,
            Invoice.customer_id.in_(customer_ids),
        )
        .scalar()
        or 0
    )
    total = len(customer_ids)
    retention_rate = (returning / total * 100) if total else 0.0
    return CustomerRetention(new_customers=total - int(returning), returning_customers=int(returning), retention_rate_percent=retention_rate)


def get_cash_flow_summary(db: Session, window: AnalyticsWindow) -> CashFlowSummary:
    # Cash *inflow* only — there's no expense/outflow tracking in this app (Expenses is an
    # unimplemented roadmap module), so this isn't a full cash-flow statement.
    #
    # `payments.service.record_initial_payment` mirrors a customer-linked invoice's checkout
    # payment into a real Payment row (so the customer ledger reconciles the same way for money
    # collected at checkout and later via Receive Payment) — it's a no-op for walk-in invoices
    # with no customer_id. So: walk-in invoices must be counted from Invoice.paid_amount directly
    # (they never get a Payment row), while customer-linked invoices must be counted from Payment
    # rows only (which already cover both their checkout payment and any later collection) —
    # counting both for a customer-linked invoice would double-count its checkout payment.
    invoice_rows = (
        db.query(
            func.date(Invoice.created_at).label("day"),
            Invoice.payment_method.label("method"),
            func.coalesce(func.sum(Invoice.paid_amount), 0.0).label("amount"),
            func.count(Invoice.id).label("count"),
        )
        .filter(*_window_filter(window), Invoice.customer_id.is_(None), Invoice.payment_method != "split")
        .group_by(func.date(Invoice.created_at), Invoice.payment_method)
        .all()
    )
    payment_rows = (
        db.query(
            func.date(Payment.created_at).label("day"),
            Payment.payment_method.label("method"),
            func.coalesce(func.sum(Payment.amount), 0.0).label("amount"),
            func.count(Payment.id).label("count"),
        )
        .filter(
            Payment.tenant_id == window.tenant_id,
            Payment.created_at >= window.start_utc,
            Payment.created_at < window.end_utc,
        )
        .group_by(func.date(Payment.created_at), Payment.payment_method)
        .all()
    )

    split_walk_ins = _split_collections(db, window).filter(Invoice.customer_id.is_(None)).with_entities(
        func.date(Invoice.created_at).label("day"), InvoicePaymentLeg.payment_method.label("method"),
        func.sum(InvoicePaymentLeg.amount).label("amount"), func.count(InvoicePaymentLeg.id).label("count"),
    ).group_by(func.date(Invoice.created_at), InvoicePaymentLeg.payment_method).all()
    daily: dict[date, float] = {}
    by_method: dict[str, list[float]] = {}
    total = 0.0
    for row in [*invoice_rows, *payment_rows, *split_walk_ins]:
        day = row.day if isinstance(row.day, date) else date.fromisoformat(str(row.day))
        amount = float(row.amount)
        daily[day] = daily.get(day, 0.0) + amount
        total += amount
        bucket = by_method.setdefault(row.method, [0.0, 0])
        bucket[0] += amount
        bucket[1] += int(row.count)

    daily_points = [
        CashFlowPoint(bucket_start=day, bucket_label=day.strftime("%b %d"), amount=amount) for day, amount in sorted(daily.items())
    ]
    method_points = [
        PaymentMethodBreakdown(method=method, amount=amount, count=int(count))
        for method, (amount, count) in sorted(by_method.items())
    ]
    return CashFlowSummary(total_cash_in=total, by_method=method_points, daily=daily_points)


_COMPARISON_UNIT_LABELS: dict[ComparisonUnit, str] = {
    "day": "Day", "week": "Week", "month": "Month", "quarter": "Quarter", "year": "Year",
}


def get_trend_comparison(db: Session, tenant: Tenant, unit: ComparisonUnit) -> TrendComparisonOut:
    today_local = tenant_today(tenant)
    if unit == "day":
        period_start = today_local
    elif unit == "week":
        period_start = today_local - timedelta(days=today_local.weekday())
    elif unit == "month":
        period_start = date(today_local.year, today_local.month, 1)
    elif unit == "quarter":
        quarter_start_month = ((today_local.month - 1) // 3) * 3 + 1
        period_start = date(today_local.year, quarter_start_month, 1)
    else:
        period_start = date(today_local.year, 1, 1)

    # Previous period is the immediately preceding span of the SAME length (in days) as
    # "current period so far" — a fair like-for-like comparison (e.g. 15 days of this month vs
    # the first 15 days of last month), not full-previous-period vs partial-current-period.
    period_days = (today_local - period_start).days + 1
    previous_to = period_start - timedelta(days=1)
    previous_from = previous_to - timedelta(days=period_days - 1)

    current_window = resolve_window(tenant, period_start, today_local)
    previous_window = resolve_window(tenant, previous_from, previous_to)
    current_kpis = get_kpis(db, current_window)
    previous_kpis = get_kpis(db, previous_window)

    metric_defs: list[tuple[str, str, float, float]] = [
        ("revenue", "Revenue", current_kpis.net_sales, previous_kpis.net_sales),
        ("orders", "Orders", float(current_kpis.total_orders), float(previous_kpis.total_orders)),
        ("customers", "Customers", float(current_kpis.new_customers), float(previous_kpis.new_customers)),
        ("average_order_value", "Average Order Value", current_kpis.average_order_value, previous_kpis.average_order_value),
        ("products_sold", "Products Sold", current_kpis.total_units_sold, previous_kpis.total_units_sold),
    ]
    metrics: list[ComparisonMetric] = []
    for key, label, current_value, previous_value in metric_defs:
        diff = current_value - previous_value
        growth = (diff / previous_value * 100) if previous_value else None
        direction: Literal["up", "down", "flat"] = "flat" if diff == 0 else ("up" if diff > 0 else "down")
        metrics.append(
            ComparisonMetric(
                key=key, label=label, current_value=current_value, previous_value=previous_value,
                absolute_difference=diff, growth_percent=growth, direction=direction,
            )
        )

    label = _COMPARISON_UNIT_LABELS[unit]
    return TrendComparisonOut(unit=unit, current_label=f"Current {label}", previous_label=f"Previous {label}", metrics=metrics)


def get_recent_invoices(db: Session, tenant_id: str, limit: int = 10) -> list[RecentInvoice]:
    rows = db.query(Invoice).filter(Invoice.tenant_id == tenant_id).order_by(Invoice.created_at.desc()).limit(limit).all()
    return [
        RecentInvoice(
            id=row.id, invoice_number=row.invoice_number, customer_name=row.customer_name,
            total_amount=row.total_amount, payment_method=row.payment_method, status=row.status,
            created_at=row.created_at,
        )
        for row in rows
    ]


def get_dashboard(db: Session, tenant: Tenant, window: AnalyticsWindow) -> DashboardOut:
    return DashboardOut(
        meta=DateRangeMeta(
            date_from=window.date_from, date_to=window.date_to, days=window.days,
            granularity=window.granularity, preset=window.preset,
        ),
        kpis=get_kpis(db, window),
        sales_trend=get_sales_trend(db, window),
        hourly_sales=get_hourly_sales(db, window, tenant),
        payment_methods=get_payment_methods(db, window),
        top_products=get_top_products(db, window),
        top_categories=get_top_categories(db, window),
        sales_by_employee=get_sales_by_employee(db, window),
        tax_breakdown=get_tax_breakdown(db, window),
        discount_analysis=get_discount_analysis(db, window),
        recent_invoices=get_recent_invoices(db, tenant.id),
        customer_retention=get_customer_retention(db, window),
        cash_flow_summary=get_cash_flow_summary(db, window),
    )
