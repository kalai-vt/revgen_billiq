"""Creates the Fertilizer demo shop: a retail tenant with 20 agri-input products in different
units (kg with bags, ml, g, l, packets, pieces, metres), expiry batches, vendors, farmers on
credit and about ten weeks of purchases and sales, so every screen and report has data in it.

Everything goes through the app's own services (purchase entry, billing, payments, returns), so
stock, expiry batches, credit balances and stock history are exactly what the app itself would
have written. Each record is then dated back to the day it "happened" so the reports, the
stock history and the customer ledger read like a real shop's last few weeks.

For the dev site only: it refuses to run with a production environment. There is no default
password; pass one in SEED_PASSWORD, and keep it out of the repo.

    cd backend
    SEED_PASSWORD=... python -m scripts.seed_demo_fertilizer

Run it again and it only refreshes the shop's settings and modules; the products, purchases and
bills are created once. HSN codes go into each product's description until products get an HSN
field (build plan P1); `PRODUCTS` below keeps them so they can be moved there then.
"""
from __future__ import annotations

import os
import random
from datetime import date, datetime, time, timedelta, timezone

from app.core.config import settings as app_settings
from app.core.db import SessionLocal
from app.core.security import hash_password
from app.models.activity_log import ActivityLog
from app.models.catalog import Category, Product
from app.models.customer import Customer
from app.models.feature_flag import TenantFeatureFlag
from app.models.inventory import Inventory, StockBatch, StockHistory
from app.models.notification import Notification
from app.models.payment import Payment
from app.models.procurement import Vendor
from app.models.returns import Return
from app.models.sales import Invoice
from app.models.settings import Settings
from app.models.tenant import Tenant
from app.models.user import User
from app.modules.catalog.service import create_product
from app.modules.payments.service import create_payment
from app.modules.procurement.purchases_service import create_purchase_entry
from app.modules.procurement.vendors_service import create_vendor
from app.modules.sales.service import create_invoice, create_return
from app.modules.settings.service import create_default_settings
from app.schemas.catalog import ProductCreate
from app.schemas.payment import PaymentCreate
from app.schemas.purchases import PurchaseEntryCreate, PurchaseEntryItemCreate
from app.schemas.sales import InvoiceCreate, InvoiceLineCreate, ReturnCreate, ReturnLineCreate
from app.schemas.vendors import VendorCreate

SEED_EMAIL = os.environ.get("SEED_EMAIL", "owner@greenfieldagro.test")
SEED_PASSWORD = os.environ.get("SEED_PASSWORD")
SEED_PHONE = os.environ.get("SEED_PHONE", "9000000201")
COMPANY = "Green Field Agro Centre (Demo)"

# Regular GST dealer in Tamil Nadu (state code 33). Placeholder GSTIN and licence numbers:
# obviously not real ones, so nothing printed by the demo can be mistaken for a real shop's.
GSTIN = "33AAAAA0000A1Z5"
RECEIPT_FOOTER = (
    "Fertilizer Licence No: DEMO-FL-0001 | Pesticide Licence No: DEMO-PL-0001\n"
    "Read the label before use. Goods once sold can be returned unopened within 7 days."
)

# What the admin portal would switch on for a fertilizer shop: the Advanced plan gives inventory,
# procurement and analytics; these two are not in any plan and are switched on per shop.
EXTRA_MODULES = ["units_of_measure", "batch_expiry"]

TODAY = date(2026, 12, 18)
IST = timezone(timedelta(hours=5, minutes=30))

CATEGORIES = [
    "Chemical Fertilizers",
    "Water Soluble & Micronutrients",
    "Organic & Bio Inputs",
    "Crop Protection",
    "Seeds",
    "Sprayers & Irrigation",
]

# code: (name, category, unit, pack label, pack size, MRP incl. GST per unit, GST %, HSN,
#        track expiry, cost as a share of the pre-tax price, reorder level)
# Prices are typical Tamil Nadu shop prices in late 2025-26, rounded; demo only. GST rates as
# revised from 22 Sep 2025: fertilizers, micronutrients, bio-pesticides, sprayers and drip
# irrigation 5%; chemical pesticides 18%; seeds for sowing nil.
PRODUCTS: dict[str, tuple] = {
    "UREA-45": ("Urea (Neem Coated)", "Chemical Fertilizers", "kg", "Bag", 45, 266.50 / 45, 5, "3102", False, 0.93, 225),
    "DAP-50": ("DAP 18:46:0", "Chemical Fertilizers", "kg", "Bag", 50, 27.00, 5, "3105", False, 0.93, 250),
    "MOP-50": ("Muriate of Potash (MOP) 0:0:60", "Chemical Fertilizers", "kg", "Bag", 50, 34.00, 5, "3104", False, 0.92, 150),
    "SSP-50": ("Single Super Phosphate (SSP)", "Chemical Fertilizers", "kg", "Bag", 50, 11.00, 5, "3103", False, 0.90, 150),
    "NPK-102626": ("NPK Complex 10:26:26", "Chemical Fertilizers", "kg", "Bag", 50, 29.40, 5, "3105", False, 0.93, 150),
    "NPK-20200013": ("NPK Complex 20:20:0:13", "Chemical Fertilizers", "kg", "Bag", 50, 26.00, 5, "3105", False, 0.93, 150),
    "WSF-191919": ("Water Soluble NPK 19:19:19 (1 kg)", "Water Soluble & Micronutrients", "pack", None, None, 180.00, 5, "3105", True, 0.80, 10),
    "ZNSO4-21": ("Zinc Sulphate 21% (Micronutrient)", "Water Soluble & Micronutrients", "kg", "Pack", 5, 75.00, 5, "2833", True, 0.78, 20),
    "GYPSUM-50": ("Agricultural Gypsum", "Organic & Bio Inputs", "kg", "Bag", 50, 6.00, 5, "2520", False, 0.75, 200),
    "NEEMCAKE-50": ("Neem Cake Powder", "Organic & Bio Inputs", "kg", "Bag", 50, 32.00, 5, "3101", False, 0.80, 100),
    "VERMI-25": ("Vermicompost", "Organic & Bio Inputs", "kg", "Bag", 25, 14.00, 5, "3101", False, 0.70, 100),
    "AZOS-500": ("Azospirillum Liquid Bio-fertilizer", "Organic & Bio Inputs", "ml", "Bottle", 500, 0.30, 5, "3101", True, 0.70, 2000),
    "CHLOR-20EC": ("Chlorpyrifos 20% EC (Insecticide)", "Crop Protection", "ml", "Bottle", 500, 0.52, 18, "3808", True, 0.75, 2000),
    "IMIDA-178SL": ("Imidacloprid 17.8% SL (Insecticide)", "Crop Protection", "ml", "Bottle", 100, 2.20, 18, "3808", True, 0.72, 500),
    "MANCO-75WP": ("Mancozeb 75% WP (Fungicide)", "Crop Protection", "g", "Pack", 500, 0.42, 18, "3808", True, 0.75, 2000),
    "GLYPHO-41SL": ("Glyphosate 41% SL (Herbicide)", "Crop Protection", "l", "Bottle", 1, 480.00, 18, "3808", True, 0.78, 5),
    "NEEMOIL-1500": ("Neem Oil 1500 ppm (Bio-pesticide)", "Crop Protection", "l", "Bottle", 0.5, 380.00, 5, "3808", True, 0.75, 4),
    "SPRAYER-16L": ("Knapsack Sprayer 16 L (Manual)", "Sprayers & Irrigation", "pcs", None, None, 1450.00, 5, "8424", False, 0.80, 3),
    "SEED-TOM-10G": ("Hybrid Tomato Seeds (10 g packet)", "Seeds", "pack", None, None, 120.00, 0, "1209", True, 0.75, 10),
    "DRIP-16MM": ("Drip Irrigation Lateral 16 mm", "Sprayers & Irrigation", "m", "Roll", 100, 9.00, 5, "8424", False, 0.70, 200),
}

VENDORS = {
    "kaveri": VendorCreate(
        name="Kaveri Agri Distributors", contact_person="S. Murugesan", phone="9000000211",
        gst_number="33AAAAA0001A1Z3", address="12 Market Road, Erode, Tamil Nadu 638001",
        payment_terms_days=30, credit_limit=500000, notes="Fertilizer stockist (demo)",
    ),
    "greenshield": VendorCreate(
        name="Green Shield Crop Care", contact_person="R. Anitha", phone="9000000212",
        gst_number="33AAAAA0002A1Z1", address="45 Perundurai Road, Erode, Tamil Nadu 638011",
        payment_terms_days=45, credit_limit=200000, notes="Pesticides, seeds and specialty nutrients (demo)",
    ),
    "lakshmi": VendorCreate(
        name="Sri Lakshmi Agro Equipments", contact_person="K. Prakash", phone="9000000213",
        gst_number="33AAAAA0003A1Z9", address="7 Brough Road, Erode, Tamil Nadu 638001",
        payment_terms_days=30, credit_limit=100000, notes="Sprayers and drip irrigation (demo)",
    ),
}

# Farmers. name, mobile, village address, credit (limit, days) or None for cash-only.
FARMERS = [
    ("Ramasamy K", "9000000221", "Kodumudi, Erode", (40000, 90)),
    ("Palanisamy V", "9000000222", "Chennimalai, Erode", (30000, 90)),
    ("Selvi M", "9000000223", "Perundurai, Erode", (25000, 60)),
    ("Arumugam P", "9000000224", "Gobichettipalayam, Erode", (50000, 90)),
    ("Kalaiyarasi S", "9000000225", "Bhavani, Erode", (20000, 60)),
    ("Velusamy R", "9000000226", "Modakurichi, Erode", None),
    ("Govindaraj T", "9000000227", "Anthiyur, Erode", None),
    ("Mahalakshmi N", "9000000228", "Sivagiri, Erode", None),
]

# Deliveries: date, vendor, payment mode (None = on credit), [(code, quantity, expiry)].
PURCHASES = [
    (date(2026, 9, 26), "kaveri", "upi", [
        ("UREA-45", 1350, None), ("DAP-50", 1500, None), ("MOP-50", 750, None), ("SSP-50", 750, None),
        ("NPK-102626", 1000, None), ("NPK-20200013", 750, None), ("GYPSUM-50", 1500, None),
        ("NEEMCAKE-50", 750, None), ("VERMI-25", 625, None),
    ]),
    (date(2026, 10, 3), "greenshield", None, [
        ("WSF-191919", 40, date(2027, 9, 30)), ("ZNSO4-21", 100, date(2028, 3, 31)),
        ("AZOS-500", 20000, date(2027, 4, 30)), ("CHLOR-20EC", 10000, date(2028, 6, 30)),
        # A batch that expires two weeks after "today", and one that already has: the demo's
        # expiring / expired badges and alerts have something to show.
        ("IMIDA-178SL", 2000, date(2027, 1, 1)), ("MANCO-75WP", 2500, date(2026, 12, 10)),
        ("GLYPHO-41SL", 40, date(2028, 1, 31)), ("NEEMOIL-1500", 20, date(2027, 6, 30)),
        ("SEED-TOM-10G", 50, date(2027, 8, 31)),
    ]),
    (date(2026, 10, 10), "lakshmi", "card", [("SPRAYER-16L", 10, None), ("DRIP-16MM", 1000, None)]),
    (date(2026, 11, 20), "greenshield", None, [
        ("MANCO-75WP", 10000, date(2028, 10, 31)), ("IMIDA-178SL", 3000, date(2028, 5, 31)),
        ("CHLOR-20EC", 5000, date(2028, 9, 30)),
    ]),
    (date(2026, 12, 8), "kaveri", None, [("UREA-45", 900, None), ("DAP-50", 1000, None), ("NPK-102626", 500, None)]),
]

# What a farmer typically buys in one visit: (code, choices of quantity in the product's unit).
BASKETS = [
    [("UREA-45", [45, 90, 135]), ("DAP-50", [50, 100])],
    [("UREA-45", [45, 90]), ("MOP-50", [50])],
    [("NPK-102626", [50, 100]), ("ZNSO4-21", [5])],
    [("NPK-20200013", [50, 100]), ("GYPSUM-50", [50, 100])],
    [("UREA-45", [10, 12.5, 20, 25])],
    [("SSP-50", [50, 100]), ("NEEMCAKE-50", [50])],
    [("CHLOR-20EC", [250, 500]), ("NEEMOIL-1500", [0.5, 1])],
    [("IMIDA-178SL", [100]), ("AZOS-500", [500])],
    [("GLYPHO-41SL", [1, 2])],
    [("WSF-191919", [1, 2]), ("SEED-TOM-10G", [1, 2, 3]), ("VERMI-25", [5, 10, 25])],
    [("DRIP-16MM", [100, 200]), ("SPRAYER-16L", [1])],
    [("MANCO-75WP", [500]), ("CHLOR-20EC", [500])],
    [("DAP-50", [50]), ("AZOS-500", [500, 1000]), ("NEEMCAKE-50", [25, 50])],
]
# Caps on what the seeded sales take, so the demo keeps the stock it is meant to show: the
# expired Mancozeb batch keeps some stock, the expiring Imidacloprid batch keeps stock, and
# sprayers don't run out.
SALE_CAPS = {
    "MANCO-75WP": 1500, "IMIDA-178SL": 1200, "SPRAYER-16L": 6, "SEED-TOM-10G": 30, "WSF-191919": 25,
    "DRIP-16MM": 700, "NEEMCAKE-50": 550,
}


def _guard() -> None:
    if (app_settings.environment or "").lower().startswith("prod"):
        raise SystemExit("seed_demo_fertilizer refuses to run against production.")
    if not SEED_PASSWORD or len(SEED_PASSWORD) < 10:
        raise SystemExit("Set SEED_PASSWORD (10+ characters) for the demo owner's login.")


def _at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), IST).astimezone(timezone.utc)


# Rows the services write alongside a bill or purchase, each with its own created_at.
_SIDE_ROWS = (StockHistory, StockBatch, ActivityLog, Notification, Payment)


def _mark() -> datetime:
    return datetime.now(timezone.utc)


def _backdate(db, tenant_id: str, mark: datetime, when: datetime) -> None:
    """Moves every side row written since `mark` (stock history, batches, activity, notifications,
    payments) to `when`, the moment the bill or purchase is meant to have happened. Rows dated
    earlier are already backdated, so only the last service call's rows match."""
    for model in _SIDE_ROWS:
        db.query(model).filter(model.tenant_id == tenant_id, model.created_at >= mark).update(
            {"created_at": when}, synchronize_session=False
        )


def _ex_tax(mrp: float, gst: float) -> float:
    return round(mrp / (1 + gst / 100), 2)


def _apply_settings_and_modules(db, tenant: Tenant) -> None:
    row = db.query(Settings).filter(Settings.tenant_id == tenant.id).first()
    row.plan = "advance"
    row.subscription_status = "active"
    row.subscription_started_at = _at(date(2026, 9, 20), 10)
    row.subscription_ends_at = _at(date(2027, 12, 31), 23)
    row.gst_number = GSTIN
    row.invoice_prefix = "GFA"
    row.tagline = "Fertilizers · Pesticides · Seeds · Sprayers"
    row.address_line1 = "18 Kodumudi Main Road"
    row.city = "Erode"
    row.state = "Tamil Nadu"
    row.pincode = "638151"
    row.receipt_footer = RECEIPT_FOOTER
    row.allow_negative_stock = False
    row.expiry_alert_days = 30
    # A retail shop selling at 5%, 12% and 18% on one bill: the Multiple GST billing screen.
    # Product prices are stored before GST (_ex_tax), so GST is added on top and the bill comes
    # back to the bag's MRP.
    row.billing_layout = "multi_gst"
    row.prices_include_tax = False
    db.add(row)
    for key in EXTRA_MODULES:
        flag = db.query(TenantFeatureFlag).filter(TenantFeatureFlag.tenant_id == tenant.id, TenantFeatureFlag.module_key == key).first()
        flag = flag or TenantFeatureFlag(tenant_id=tenant.id, module_key=key)
        flag.status = "enabled"
        flag.reason = "Fertilizer demo shop"
        db.add(flag)
    db.commit()


def _create_shop(db) -> tuple[Tenant, User]:
    tenant = Tenant(
        company_name=COMPANY, legal_name=COMPANY, email=SEED_EMAIL, phone=SEED_PHONE,
        country="IN", timezone="Asia/Kolkata", industry="retail",
    )
    db.add(tenant)
    db.flush()
    create_default_settings(db, tenant.id, currency="INR")
    owner = User(
        tenant_id=tenant.id, first_name="Demo", last_name="Owner", email=SEED_EMAIL, mobile=SEED_PHONE,
        password_hash=hash_password(SEED_PASSWORD), role="owner", status="active", is_email_verified=True,
    )
    db.add(owner)
    db.commit()
    tenant.created_at = _at(date(2026, 9, 20), 10)
    db.add(tenant)
    db.commit()
    return tenant, owner


def _seed_catalog(db, tenant: Tenant, owner: User) -> dict[str, Product]:
    categories = {}
    for name in CATEGORIES:
        category = Category(tenant_id=tenant.id, name=name)
        db.add(category)
        categories[name] = category
    db.commit()
    products = {}
    mark = _mark()
    for code, (name, cat, unit, pack_label, pack_size, mrp, gst, hsn, expiry, cost_share, _reorder) in PRODUCTS.items():
        price = _ex_tax(mrp, gst)
        # The same call as Products > Add product, so the product gets its stock row, barcode and
        # activity entry exactly as it would in the app.
        product = create_product(db, tenant.id, ProductCreate(
            name=name, category_id=categories[cat].id, identifier_type="pid", identifier_value=code,
            description=f"HSN {hsn} · GST {gst}%",
            cost_price=round(price * cost_share, 2), selling_price=price, tax_rate_percent=gst,
            unit=unit, pack_label=pack_label, pack_size=pack_size, track_expiry=expiry,
        ), user_id=owner.id)
        products[code] = product
    _backdate(db, tenant.id, mark, _at(date(2026, 9, 22), 10))
    db.commit()
    return products


def _purchase(db, tenant, owner, vendors, products, day, vendor_key, mode, lines) -> None:
    mark = _mark()
    payload = PurchaseEntryCreate(
        vendor_id=vendors[vendor_key].id,
        vendor_invoice_number=f"{vendor_key[:3].upper()}/{day:%y%m%d}",
        purchase_date=day,
        payment_mode=mode,
        due_date=None if mode else day + timedelta(days=vendors[vendor_key].payment_terms_days or 30),
        items=[
            PurchaseEntryItemCreate(
                product_id=products[code].id, quantity=qty, unit=products[code].unit,
                unit_cost_price=products[code].cost_price, tax_rate_percent=products[code].tax_rate_percent,
                expiry_date=expiry,
            )
            for code, qty, expiry in lines
        ],
    )
    purchase = create_purchase_entry(db, tenant.id, owner, payload)
    when = _at(day, 11)
    purchase.created_at = when
    db.add(purchase)
    _backdate(db, tenant.id, mark, when)
    db.commit()


def _sale(db, tenant, owner, products, stock, sold, rng, day, customer) -> Invoice | None:
    basket = rng.choice(BASKETS)
    lines = []
    for code, choices in basket:
        qty = rng.choice(choices)
        if stock[code] - qty < 0 or sold.get(code, 0) + qty > SALE_CAPS.get(code, float("inf")):
            continue
        lines.append((code, qty))
    if not lines:
        return None
    on_credit = customer is not None and customer.is_credit_enabled and rng.random() < 0.55
    total = sum(products[c].selling_price * q * (1 + products[c].tax_rate_percent / 100) for c, q in lines)
    if on_credit:
        partial = rng.random() < 0.4
        payment = dict(
            payment_type="partial" if partial else "credit",
            paid_now=round(total * 0.3, 0) if partial else 0.0,
            due_date=day + timedelta(days=customer.credit_days or 60),
        )
    else:
        payment = dict(payment_type="paid")
    payload = InvoiceCreate(
        customer_id=customer.id if customer else None,
        customer_name=customer.name if customer else None,
        customer_phone=customer.mobile if customer else None,
        lines=[InvoiceLineCreate(product_id=products[c].id, quantity=q) for c, q in lines],
        payment_method=rng.choice(["cash", "cash", "upi", "upi", "upi"]),
        **payment,
    )
    mark = _mark()
    invoice = create_invoice(db, tenant.id, owner, payload)
    when = _at(day, rng.randint(8, 18), rng.choice([0, 10, 20, 30, 40, 50]))
    invoice.created_at = when
    db.add(invoice)
    _backdate(db, tenant.id, mark, when)
    db.commit()
    for c, q in lines:
        stock[c] -= q
        sold[c] = sold.get(c, 0) + q
    return invoice


def _seed_history(db, tenant: Tenant, owner: User, products: dict[str, Product]) -> None:
    vendors = {}
    mark = _mark()
    for key, payload in VENDORS.items():
        vendors[key] = create_vendor(db, tenant.id, owner, payload)
    _backdate(db, tenant.id, mark, _at(date(2026, 9, 22), 11))
    farmers = []
    for name, mobile, village, credit in FARMERS:
        customer = Customer(
            tenant_id=tenant.id, name=name, mobile=mobile, address=village,
            is_credit_enabled=credit is not None,
            credit_limit=credit[0] if credit else None, credit_days=credit[1] if credit else None,
            created_at=_at(date(2026, 9, 22), 10),
        )
        db.add(customer)
        farmers.append(customer)
    db.commit()

    rng = random.Random(20261218)
    stock = {code: 0.0 for code in PRODUCTS}
    sold: dict[str, float] = {}
    purchases = sorted(PURCHASES, key=lambda p: p[0])
    invoices: list[tuple[date, Invoice]] = []
    day = date(2026, 9, 27)
    while day < TODAY:
        while purchases and purchases[0][0] <= day:
            p_day, vendor_key, mode, lines = purchases.pop(0)
            _purchase(db, tenant, owner, vendors, products, p_day, vendor_key, mode, lines)
            for code, qty, _ in lines:
                stock[code] += qty
        # A rabi-season shop: busier on weekdays, a few bills most days.
        for _ in range(rng.choice([0, 1, 1, 2, 2, 3])):
            customer = rng.choice(farmers) if rng.random() < 0.65 else None
            invoice = _sale(db, tenant, owner, products, stock, sold, rng, day, customer)
            if invoice:
                invoices.append((day, invoice))
        # Farmers settle part of their dues every couple of weeks.
        if day.weekday() == 5 and day.day % 2 == 0:
            debtor = next((f for f in farmers if f.is_credit_enabled and _owes(db, f)), None)
            if debtor:
                owed = _owes(db, debtor)
                mark = _mark()
                create_payment(
                    db, tenant.id, owner,
                    PaymentCreate(customer_id=debtor.id, amount=round(owed * 0.5, 0), payment_method="upi", notes="Part payment"),
                )
                _backdate(db, tenant.id, mark, _at(day, 17))
                db.commit()
        day += timedelta(days=1)

    # One returned, unopened bottle of insecticide.
    for r_day, invoice in invoices:
        item = next((i for i in invoice.items if i.product_id == products["CHLOR-20EC"].id and i.quantity >= 500), None)
        if item and r_day > date(2026, 11, 1):
            mark = _mark()
            ret = create_return(db, invoice, owner, ReturnCreate(
                lines=[ReturnLineCreate(invoice_item_id=item.id, quantity=500, reason="changed_mind")],
                refund_method="cash",
            ))
            when = _at(r_day + timedelta(days=2), 12)
            db.query(Return).filter(Return.id == ret.id).update({"created_at": when}, synchronize_session=False)
            _backdate(db, tenant.id, mark, when)
            db.commit()
            break

    for code, product in products.items():
        db.query(Inventory).filter(Inventory.product_id == product.id).update(
            {"reorder_level": PRODUCTS[code][10]}, synchronize_session=False
        )
    # The owner has long since seen the alerts from before last week; newer ones stay unread.
    db.query(Notification).filter(
        Notification.tenant_id == tenant.id, Notification.created_at < _at(TODAY - timedelta(days=7), 0)
    ).update({"is_read": True}, synchronize_session=False)
    db.commit()
    print(f"  {len(invoices)} bills, {len(PURCHASES)} purchases, {len(farmers)} farmers, {len(vendors)} vendors.")


def _owes(db, customer: Customer) -> float:
    return sum(
        i.outstanding_amount
        for i in db.query(Invoice).filter(Invoice.customer_id == customer.id, Invoice.outstanding_amount > 0)
    )


def main() -> None:
    _guard()
    db = SessionLocal()
    try:
        owner = db.query(User).filter(User.email == SEED_EMAIL).first()
        if owner:
            tenant = db.get(Tenant, owner.tenant_id)
            print(f"Demo shop already exists ({SEED_EMAIL}): refreshing its settings and modules only.")
            _apply_settings_and_modules(db, tenant)
        else:
            tenant, owner = _create_shop(db)
            _apply_settings_and_modules(db, tenant)
            products = _seed_catalog(db, tenant, owner)
            _seed_history(db, tenant, owner, products)
    finally:
        db.close()

    print(f"\n{COMPANY} ready.")
    print(f"  Login   {SEED_EMAIL}  (password: the SEED_PASSWORD you passed)")
    print("  Modules Advanced plan + " + ", ".join(EXTRA_MODULES))


if __name__ == "__main__":
    main()
