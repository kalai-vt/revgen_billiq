from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from pydantic import BaseModel

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.core.tenant_time import tenant_today
from app.core.timeutils import utc_now
from app.models.catalog import Product, ProductIdentifier
from app.models.inventory import Inventory, StockHistory
from app.models.tenant import Tenant
from app.modules.ai_assist.provider import ChartType, MenuRanking, OutstandingFilter, PaymentFilter, QualitySeverity, ReportGroup
from app.modules.analytics import service as analytics
from app.modules.inventory import batches, service as inventory
from app.modules.payments import service as payments
from app.schemas.analytics import TopProduct


def table(headers: list[str], rows: list[list[Any]], *, note: str = "", chart_column: int | None = None,
          chart_type: ChartType = "bar") -> dict:
    result = {"headers": headers, "rows": rows, "note": note, "as_of": utc_now().isoformat()}
    if chart_column is not None and rows:
        points = [{"label": str(row[0]), "value": row[chart_column]} for row in rows]
        if chart_type in {"pie", "donut"}:
            if any(point["value"] < 0 for point in points) or not any(point["value"] > 0 for point in points):
                chart_type = "bar"
            else:
                points = [point for point in points if point["value"] > 0]
                if len(points) > 12:
                    points = [*points[:11], {"label": "Other", "value": sum(point["value"] for point in points[11:])}]
        if chart_type == "line" and len(points) < 2:
            chart_type = "bar"
        chart_limit = 62 if chart_type == "line" else 12
        result["chart"] = {"type": chart_type, "label": headers[chart_column], "points": points[:chart_limit]}
    return result


def date_range(tenant: Tenant, period: str) -> tuple[date, date]:
    today = tenant_today(tenant)
    if period == "today":
        return today, today
    if period == "yesterday":
        yesterday = today - timedelta(days=1)
        return yesterday, yesterday
    end = today.replace(day=1) - timedelta(days=1) if period == "last_month" else today
    return end.replace(day=1), end


def _period(window: analytics.AnalyticsWindow) -> dict:
    return {"from": window.date_from.isoformat(), "to": window.date_to.isoformat()}


class ReportScope(BaseModel):
    start: date
    end: date
    group: ReportGroup
    chart: ChartType | None = None
    payment: PaymentFilter | None = None


def _sales_metrics(db: Session, window: analytics.AnalyticsWindow, currency: str) -> dict[str, float | int]:
    kpis = analytics.get_kpis(db, window)
    return {
        f"Gross sales ({currency})": kpis.total_sales,
        f"Net sales ({currency})": kpis.net_sales,
        "Orders": kpis.total_orders,
        f"Average order ({currency})": kpis.average_order_value,
        f"Discounts ({currency})": kpis.discount_amount,
        f"Tax ({currency})": kpis.tax_collected,
        f"Returns ({currency})": kpis.returned_amount,
    }


def _collections(db: Session, window: analytics.AnalyticsWindow, payment: PaymentFilter | None) -> list[list]:
    cash_flow = analytics.get_cash_flow_summary(db, window)
    return [[entry.method, entry.amount] for entry in cash_flow.by_method if payment is None or entry.method == payment]


def daily_summary(db: Session, tenant: Tenant, currency: str, day: date) -> dict:
    window = analytics.resolve_window(tenant, day, day)
    kpis = analytics.get_kpis(db, window)
    cash_flow = analytics.get_cash_flow_summary(db, window)
    return {"message": "Daily business summary", "table": {
        **table(["Metric", "Value"], [
            [f"Net sales ({currency})", kpis.net_sales], ["Orders", kpis.total_orders],
            [f"Collections ({currency})", cash_flow.total_cash_in], ["Expenses", "Unavailable"],
        ], note="Sources: BillIQ sales and cash flow. Expenses are unavailable in the current ledger."),
        **_period(window),
    }}


def report(db: Session, tenant: Tenant, currency: str, scope: ReportScope) -> dict:
    window = analytics.resolve_window(tenant, scope.start, scope.end)
    group = scope.group
    if group == "payment":
        columns = ["Payment method", f"Collections ({currency})"]
        rows = _collections(db, window, scope.payment)
        note = "Source: BillIQ cash flow. Collections are reported separately from sales."
        if scope.payment:
            note += f" Payment filter: {scope.payment.replace('_', ' ').upper()}."
    elif group == "overview":
        return {"message": "Sales overview", "table": {
            **table(["Metric", "Value"], [list(item) for item in _sales_metrics(db, window, currency).items()],
                    note="Source: BillIQ sales dashboard."), **_period(window),
        }}
    elif group == "category":
        columns = ["Category", "Net quantity", f"Net item revenue ({currency})"]
        rows = [[entry.name, entry.qty_sold, entry.revenue] for entry in analytics.get_top_categories(db, window, limit=100)]
        note = "Source: BillIQ category reports. Up to 100 categories, after item returns."
    elif group == "product":
        columns = ["Product", "Net quantity", f"Net item revenue ({currency})"]
        rows = [[entry.name, entry.qty_sold, entry.revenue] for entry in analytics.get_top_products(db, window, limit=100)]
        note = "Source: BillIQ product reports. Up to 100 product entries, after item returns."
    else:
        columns = ["Date", "Orders", f"Net sales ({currency})"]
        rows = [[entry.bucket_label, entry.order_count, entry.revenue] for entry in analytics.get_sales_trend(db, window)]
        note = "Source: BillIQ sales trend. Returns use their processing date."
    chart_type = scope.chart or {"day": "line", "payment": "donut"}.get(group, "bar")
    return {"message": "Sales report" if group != "payment" else "Collections report", "table": {
        **table(columns, rows, note=note, chart_column=len(columns) - 1, chart_type=chart_type), **_period(window),
    }}


def compare_report(db: Session, tenant: Tenant, currency: str, scope: ReportScope) -> dict:
    current = analytics.resolve_window(tenant, scope.start, scope.end)
    previous = analytics.resolve_window(tenant, scope.start - timedelta(days=current.days), scope.start - timedelta(days=1))
    if scope.group == "payment":
        values = dict(_collections(db, current, scope.payment))
        baseline = dict(_collections(db, previous, scope.payment))
        if scope.payment:
            values.setdefault(scope.payment, 0)
        note = f"Source: BillIQ cash flow. Collections in {currency}."
        heading = "Payment method"
        rows = [[label, baseline.get(label, 0), values.get(label, 0),
                 round(values.get(label, 0) - baseline.get(label, 0), 2)] for label in values.keys() | baseline.keys()]
        rows.sort(key=lambda row: row[0])
    elif scope.group in {"category", "product"}:
        if scope.group == "category":
            earlier = analytics.get_top_categories(db, previous, limit=100)
            later = analytics.get_top_categories(db, current, limit=100)
            baseline = {item.category_id: item.revenue for item in earlier}
            values = {item.category_id: item.revenue for item in later}
            names = {item.category_id: item.name for item in [*earlier, *later]}
            heading = "Category"
        else:
            earlier = analytics.get_top_products(db, previous, limit=100)
            later = analytics.get_top_products(db, current, limit=100)
            baseline = _product_comparison_values(earlier)
            values = _product_comparison_values(later)
            names = {item.product_id: f"{item.name} ({item.identifier_value})" for item in [*earlier, *later]}
            heading = "Product"
        rows = []
        for key, name in sorted(names.items(), key=lambda entry: entry[1].casefold()):
            before = baseline.get(key, 0 if len(earlier) < 100 else None)
            after = values.get(key, 0 if len(later) < 100 else None)
            rows.append([name, before if before is not None else "Outside top 100",
                         after if after is not None else "Outside top 100",
                         round(after - before, 2) if before is not None and after is not None else "Unavailable"])
        note = f"Source: BillIQ {scope.group} reports. Net item revenue in {currency}. Up to 100 entries per period."
    else:
        values = _sales_metrics(db, current, currency)
        baseline = _sales_metrics(db, previous, currency)
        note = "Source: BillIQ sales dashboard. Comparison covers account-wide sales metrics."
        heading = "Metric"
        rows = [[label, baseline[label], value, round(value - baseline[label], 2)] for label, value in values.items()]
    previous_label = f"{previous.date_from} to {previous.date_to}"
    current_label = f"{current.date_from} to {current.date_to}"
    return {"message": "Previous period comparison", "table": {
        **table([heading, previous_label, current_label, "Change"], rows,
                note=f"{note} The periods each cover {current.days} days."), **_period(current),
    }}


def _product_comparison_values(items: list[TopProduct]) -> dict[str, float]:
    values: dict[str, float] = {}
    for item in items:
        values[item.product_id] = values.get(item.product_id, 0) + item.revenue
    return values


def menu(db: Session, tenant: Tenant, currency: str, period: str, ranking: MenuRanking = "quantity") -> dict:
    start, end = date_range(tenant, period)
    window = analytics.resolve_window(tenant, start, end)
    sold = analytics.get_top_products(db, window, limit=100, sort_by=ranking)
    ranked = sorted(sold, key=lambda entry: (-(entry.revenue if ranking == "revenue" else entry.qty_sold), entry.identifier_value))
    rows = [[entry.name, entry.identifier_value, entry.qty_sold, entry.revenue] for entry in ranked[:15]]
    return {"message": "Menu performance", "table": {
        **table(["Product", "Code", "Net quantity", f"Net item revenue ({currency})"], rows,
                chart_column=3 if ranking == "revenue" else 2,
                note=f"Source: BillIQ product sales. Ranked by net {ranking} among the top 100 source entries. "
                     "Historical margin requires a verified cost snapshot."),
        **_period(window),
    }}


def inventory_health(db: Session, tenant: Tenant, inactivity_days: int = 90) -> dict:
    dashboard = inventory.get_dashboard(db, tenant.id)
    low, _ = inventory.list_inventory(db, tenant.id, stock_status="low", page_size=10, active_only=True)
    expired, _ = inventory.list_inventory(db, tenant.id, stock_status="expired", page_size=10, active_only=True)
    expiring, _ = inventory.list_inventory(db, tenant.id, stock_status="expiring", page_size=10, active_only=True)
    out, _ = inventory.list_inventory(db, tenant.id, stock_status="out", page_size=10, active_only=True)
    rows = [[item.product_name, label, item.quantity, item.reorder_level,
             item.next_expiry_date.isoformat() if item.next_expiry_date else ""]
            for label, items in [("Out of stock", out), ("Low stock", low), ("Expiring soon", expiring),
                                 ("Expired stock", expired)] for item in items]
    last = func.max(StockHistory.created_at)
    inactive = db.execute(select(Product.name, Inventory.quantity, Inventory.reorder_level, last).join(
        Inventory, and_(Inventory.product_id == Product.id, Inventory.tenant_id == tenant.id),
    ).join(StockHistory, and_(StockHistory.product_id == Product.id, StockHistory.tenant_id == tenant.id)).where(
        Product.tenant_id == tenant.id, Product.is_active.is_(True), Product.deleted_at.is_(None), Inventory.quantity > 0,
    ).group_by(Product.id, Product.name, Inventory.quantity, Inventory.reorder_level).having(
        last < utc_now() - timedelta(days=inactivity_days),
    ).order_by(last, Product.id).limit(10)).all()
    rows.extend([name, f"No movement for {inactivity_days} days", quantity, threshold, moved.date().isoformat()]
                for name, quantity, threshold, moved in inactive)
    note = (f"BillIQ Inventory shows {dashboard.out_of_stock_count} out of stock and {dashboard.low_stock_count} low stock. "
            f"Up to 10 products per alert. Inactivity window: {inactivity_days} days, based on recorded movement history.")
    if batches.batches_enabled(db, tenant.id):
        note += f" Expiry window: {batches.expiry_alert_days(db, tenant.id)} days, from Inventory settings."
    return {"message": "Inventory intelligence", "table": table(
        ["Product", "Alert", "On hand", "Reorder level", "Expiry or last movement"], rows, note=note,
    )}


def outstanding(db: Session, tenant: Tenant, currency: str, reference: str | None,
                balance_filter: OutstandingFilter | None = None) -> dict:
    ageing = payments.get_ageing_report(db, tenant.id)
    overdue = [entry for entry in ageing.invoices if entry.days_overdue > 0]
    if reference:
        matches = [entry for entry in overdue if entry.invoice_number.casefold() == reference.strip().casefold()]
        if len(matches) != 1:
            return {"message": "Enter the exact reference of one overdue BillIQ invoice."}
        entry = matches[0]
        return {"message": "Reminder draft", "draft": (
            f"Hello, a friendly reminder that invoice {entry.invoice_number} has an outstanding balance of "
            f"{currency} {entry.outstanding_amount:.2f}, due on {entry.due_date.isoformat()}. "
            "Please contact us if you have already arranged payment. Thank you."
        )}
    if balance_filter:
        today = tenant_today(tenant)
        labels = {"due_today": "Due today", "upcoming": "Upcoming", "undated": "No due date", "overdue": "Overdue"}
        balances = []
        for entry in ageing.invoices:
            due = entry.due_date
            status = "undated"
            if due:
                status = "due_today" if due == today else "upcoming" if due > today else "overdue"
            if balance_filter == "all" or status == balance_filter:
                balances.append((entry, labels[status]))
        balances.sort(key=lambda result: (result[0].due_date or date.max, result[0].invoice_number))
        rows = [[entry.invoice_number, entry.due_date.isoformat() if entry.due_date else "—", label, entry.outstanding_amount]
                for entry, label in balances[:30]]
        title = {"all": "Outstanding invoices", "due_today": "Invoices due today", "upcoming": "Upcoming invoices",
                 "undated": "Outstanding invoices without a due date"}[balance_filter]
        return {"message": title, "table": table(["Invoice", "Due date", "Status", f"Outstanding ({currency})"], rows,
                note=f"BillIQ ageing report · {len(balances)} matching invoices as of {today.isoformat()}. Showing up to 30.")}
    overdue.sort(key=lambda item: (item.due_date, item.invoice_number))
    rows = [[entry.invoice_number, entry.due_date.isoformat(), entry.days_overdue, entry.outstanding_amount]
            for entry in overdue[:30]]
    return {"message": "Overdue invoices", "table": table(
        ["Invoice", "Due date", "Days overdue", f"Outstanding ({currency})"], rows,
        note=f"BillIQ ageing report · {len(overdue)} overdue invoices. Showing up to 30, oldest first.",
    ), "suggestions": [f"Draft reminder for {entry.invoice_number}" for entry in overdue[:3]]}


def quality(db: Session, tenant: Tenant, can_read_inventory: bool, severity: QualitySeverity | None = None) -> dict:
    label = func.lower(func.trim(Product.name))
    active = (Product.tenant_id == tenant.id, Product.is_active.is_(True), Product.deleted_at.is_(None))
    duplicates = db.execute(select(label.label("name"), func.count().label("total")).where(*active).group_by(label)
                            .having(func.count() > 1).order_by(label).limit(15)).all()
    rows = [[name, "Similar product names", "Warning", f"{count} active records", "Review matching products."] for name, count in duplicates]
    identifiers = select(func.lower(func.trim(Product.identifier_value)).label("code"), Product.id.label("product_id")).where(*active).union_all(
        select(func.lower(func.trim(ProductIdentifier.identifier_value)), ProductIdentifier.product_id)
        .join(Product, Product.id == ProductIdentifier.product_id)
        .where(ProductIdentifier.tenant_id == tenant.id, *active),
    ).subquery()
    product_count = func.count(func.distinct(identifiers.c.product_id))
    shared_codes = db.execute(select(identifiers.c.code, product_count).where(identifiers.c.code != "")
                              .group_by(identifiers.c.code).having(product_count > 1)
                              .order_by(identifiers.c.code).limit(15))
    rows.extend([code, "Shared identifier", "Warning", f"{count} active products", "Verify the code against the original labels."]
                for code, count in shared_codes)
    bad_prices = db.execute(select(Product.name, Product.identifier_value).where(
        *active, (Product.selling_price < 0) | Product.selling_price.is_(None),
    ).order_by(Product.name).limit(15)).all()
    rows.extend([name, "Invalid selling price", "Critical", code, "Review the selling price in the product catalogue."]
                for name, code in bad_prices)
    if can_read_inventory:
        negatives = db.execute(select(Product.name, Inventory.quantity).join(
            Inventory, and_(Inventory.product_id == Product.id, Inventory.tenant_id == tenant.id),
        ).where(*active, Inventory.quantity < 0).order_by(Product.name).limit(15)).all()
        rows.extend([name, "Negative stock", "Critical", str(quantity), "Reconcile stock with received and sold quantities."]
                    for name, quantity in negatives)
    if severity:
        rows = [row for row in rows if row[2].casefold() == severity]
    note = "Read-only checks. Similar names can be valid, and zero-priced products are allowed."
    if severity:
        note += f" Severity filter: {severity}."
    return {"message": "Data quality check", "workflow": "products",
            "table": table(["Record", "Finding", "Severity", "Evidence", "Suggested action"], rows, note=note),
            "suggestions": ["Check data quality critical", "Check data quality warnings"] if not severity else []}


def recommendation(db: Session, tenant: Tenant, currency: str, product_query: str | None, amount: str | None) -> dict:
    key = (product_query or "").strip().lower()
    matches = db.scalars(select(Product).where(
        Product.tenant_id == tenant.id, Product.is_active.is_(True), Product.deleted_at.is_(None),
        (func.lower(Product.name) == key) | (func.lower(Product.identifier_value) == key),
    ).limit(2)).all()
    if not key or len(matches) != 1:
        return {"message": "Enter one exact product name or code and the target gross margin."}
    product = matches[0]
    try:
        margin = Decimal(amount or "")
    except ArithmeticError:
        margin = Decimal("NaN")
    if not margin.is_finite() or not 0 <= margin < 100 or not product.cost_price or product.cost_price <= 0:
        return {"message": "Enter a margin from 0 to less than 100 percent and use an item with a recorded positive cost."}
    price = (Decimal(str(product.cost_price)) / (1 - margin / 100)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return {"message": "Selling price recommendation", "table": table(["Metric", "Value"], [
        ["Product", product.name], [f"Recorded cost ({currency})", product.cost_price],
        [f"Current selling price ({currency})", product.selling_price], ["Target gross margin (%)", float(margin)],
        [f"Suggested pre-tax price ({currency})", float(price)],
    ], note="Recorded cost ÷ (1 − target gross margin). Rounded to two decimals. Check the tax basis before changing the selling price."),
        "suggestions": [f"Price {product.identifier_value} to {price:.2f}"] if price <= Decimal("99999999.99") else []}


GUIDES = {
    "billing": ("pos_billing", "Create a bill", ["Open Billing and select the products.", "Review quantities and discounts.", "Choose the payment method and complete checkout."]),
    "kitchen": ("kot", "Send an order to the kitchen", ["Open Billing or Tables and add items.", "Add preparation notes where needed.", "Select Send to Kitchen to create the KOT."]),
    "products": ("products", "Manage products", ["Open Products on Web or Menu on Android.", "Choose an item to view or edit, or use the add button to create one.", "Review the product details before saving."]),
    "reports": ("reports_analytics", "View sales reports", ["Open Overview.", "Choose the date range and verify the displayed totals.", "Compare sales and collections as separate metrics."]),
}


def guide(topic: str | None, flags: dict[str, bool]) -> dict:
    if topic is None:
        return {"message": "Choose a BillIQ workflow.", "suggestions": [
            f"Guide {key}" for key, (flag, _, _) in GUIDES.items() if flags.get(flag)
        ]}
    flag, title, instructions = GUIDES[topic]
    if not flags.get(flag):
        return {"message": "That workflow is unavailable for this account."}
    return {"message": title, "steps": instructions, "workflow": topic}
