# Requirements — Tyre & Alignment shop and Fertilizer shop

Written for: the BillIQ owner and the developers who will build the gaps.
Status of each line is checked against the code on branch `dev` (Dec 2026). **Have / Partial / Gap.**
Tax rates and licence rules below are from general knowledge of Indian GST: **confirm them with the shop's CA before go-live.**

## 1. Verdict

| | Tyre & alignment | Fertilizer |
|---|---|---|
| Can bill and track stock today | Yes, as a plain retail shop | Yes, and it is the closer fit |
| Ready for tax filing / auditor | **No** | **No** |
| Main blockers | No HSN/SAC, no service (non-stock) items, no serial/DOT number, no vehicle on the bill | No HSN, no lot/licence details, no auditor report pack |

The two shared blockers are the same: **HSN/SAC codes and a GST filing/auditor pack.** Build those first and both shops benefit.

## 2. What exists today (verified in code)

- Business type is only `restaurant` or `retail` (`backend/app/core/business_types.py`). Both shops sign up as **Retail**; there are no tyre or fertilizer presets.
- Products: name, category, barcode, cost price, selling price, **one tax rate %**, unit, pack (e.g. Bag = 45 kg), track-expiry flag, photo, bulk import/export.
- Inventory: stock per product, reorder level, low-stock alerts, full stock history, vendors, purchase entry, purchase returns, vendor payments.
- Batch & Expiry module: expiry date required on every stock-in, earliest expiry sold first, returns/voids restore the same batch, alert N days before expiry (default 15), expiring/expired badges and filters.
- Units & Loose Items module: kg/g/l/ml/m/box/pack/bag, decimal quantities, one-tap pack.
- Billing: discounts, credit/part-paid bills, customer credit limits and ledger, returns/refunds, UPI QR, held bills, thermal and PDF print, invoice designer, Android app.
- Reports: sales dashboard with tax breakdown by rate, top products, payment methods, per-employee sales; Excel/PDF export per widget with date range; procurement GST report.
- Both modules above are **off by default** and switched on per customer in the admin portal; inventory itself is an Advanced-plan module.

## 3. Requirements common to both shops

### 3.1 Inventory (mandatory)
| # | Requirement | Status |
|---|---|---|
| I1 | Stock in/out with history, reorder level, low-stock alert | Have |
| I2 | Stock in from purchase entry updates stock and cost | Have |
| I3 | Expiry date per stock-in, earliest-expiry-first, alerts | Have (module must be on) |
| I4 | **Inventory valuation** report (stock × cost) as on a date, for the auditor | Gap |
| I5 | **Expiry report**: expired / expiring in 30-60-90 days, by product, exportable | Partial (filters and tiles exist; confirm a downloadable report) |
| I6 | Stock adjustment with reason (damage, theft, expired write-off) and approval | Partial (adjust exists; write-off reason and approval to confirm) |
| I7 | Physical stock-take: count sheet, enter counted qty, post differences | Gap |
| I8 | Dead/slow-moving stock and fast-moving report | Gap |
| I9 | Barcode / QR label printing; scan to bill | Partial (barcode field exists; printing and camera scan are roadmap A8) |
| I10 | Multi-godown stock (shop vs godown) and transfer | Gap (roadmap `warehouse`) |

### 3.2 HSN and GST (mandatory for filing)
| # | Requirement | Status |
|---|---|---|
| G1 | **HSN code on every product** (and SAC for services), in import/export, shown on the invoice | **Gap: no field exists** |
| G2 | GST rate per item, **CGST + SGST split** (same state) or **IGST** (other state) on bill and PDF | Gap: only a single tax rate is stored |
| G3 | **Customer GSTIN and state** on the customer record, with place of supply; B2B vs B2C marked per bill | Partial: GSTIN typed on the bill only, not saved on the customer |
| G4 | Tax-invoice format with HSN column, taxable value, tax per rate, amount in words, shop GSTIN | Partial (invoice designer; verify HSN column) |
| G5 | **Credit notes** for returns with the GST reversed, numbered in their own series | Partial (returns exist; credit-note numbering and GST reversal to confirm) |
| G6 | Purchase side: vendor GSTIN, vendor invoice number/date, **input tax credit** report | Partial (purchase GST report exists, no GSTIN or ITC view) |
| G7 | Bill of supply / composition-dealer mode (no tax charged) | Gap |

### 3.3 One-click auditor and tax-filing downloads
Expected: one **Reports > Tax & Audit** page. Pick **Month / Quarter / Financial year (Apr-Mar)** or a custom range, press **Download**, get a ZIP or one Excel workbook with every sheet below.

| # | Report | Status |
|---|---|---|
| R1 | **GSTR-1 workbook**: B2B, B2C large/small, credit notes, **HSN summary**; also the JSON the GST portal accepts | Gap |
| R2 | **GSTR-3B summary**: outward taxable value and tax, inward ITC, net payable | Gap |
| R3 | Sales register (invoice-wise: date, number, party, GSTIN, taxable, CGST, SGST, IGST, total) | Partial (recent invoices and tax breakdown exist, no full register) |
| R4 | Purchase register with vendor GSTIN and ITC | Partial |
| R5 | HSN-wise summary of sales and purchases | Gap |
| R6 | Stock summary and valuation (opening, in, out, closing) for the period | Gap |
| R7 | Expiry/batch report | Partial |
| R8 | Customer outstanding (ageing) and vendor payable (ageing) | Partial (outstanding exists, no ageing buckets confirmed) |
| R9 | Cash/bank/UPI day-book and payment-mode summary | Partial |
| R10 | Profit and loss (sales − cost of goods − expenses) | Gap |
| R11 | Period presets: this/last month, quarter, financial year | Partial (presets exist; quarter and FY to confirm) |
| R12 | Share with the auditor: email the pack, or a read-only auditor login (view and download only) | Gap |
| R13 | Reports locked per period after filing, so numbers cannot change silently | Gap |

### 3.4 Customer convenience
| # | Requirement | Status |
|---|---|---|
| C1 | Send bill by **WhatsApp/SMS** with a link; payment reminders for dues | Gap (roadmap B13, needs a paid provider) |
| C2 | **Split payment** (part cash, part UPI) on one bill | Gap (B2) |
| C3 | **Works offline**: bills saved on the phone and synced later | Gap (D1; important in villages and basements) |
| C4 | Quotation / estimate that converts to a bill | Gap |
| C5 | Customer ledger, credit limit, due date, collect payment | Have (collect-payment on Android is gap A2) |
| C6 | Round-off and amount in words on the bill | Verify |
| C7 | Staff PIN switch, discount/price-change approval, shift close with cash count | Gap (B7, B8) |
| C8 | Tamil/Hindi/regional-language screens and bill | Gap (D5) |
| C9 | Daily summary to the owner on WhatsApp/email | Gap |
| C10 | Customer-wise sales history, search by mobile | Have |

## 4. Tyre & alignment shop

Typical GST (confirm with CA): tyres HSN 4011 (tubes 4013), alignment/balancing/fitting is a **service, SAC 9987**; nitrogen, valves, weights, wheel covers are goods.

| # | Requirement | Status |
|---|---|---|
| T1 | **Service items** (alignment, balancing, rotation, fitting, puncture) that carry a price and tax but **no stock**, with SAC | Gap: no non-stock item flag found |
| T2 | Tyre attributes: brand, model, size (205/55 R16), ply, tube/tubeless, load/speed rating, vehicle type | Gap (only a name and description today; sizes could be crudely encoded in the name) |
| T3 | **Serial number / DOT (manufacture week-year) per tyre** captured at sale; search an old bill by serial | Gap |
| T4 | **Warranty**: period per product, warranty claim linked to the original bill, claim status | Gap |
| T5 | **Vehicle details on the bill and customer**: registration number, make/model, odometer; vehicle history per customer | Gap |
| T6 | **Job card** per vehicle: services requested, technician, status (waiting, in progress, ready), final bill from the job card | Gap (the restaurant table-order-KOT-invoice flow is the closest pattern to copy) |
| T7 | **Packages / combos**: "4 tyres + alignment + balancing" at a fixed price | Gap (roadmap B3) |
| T8 | **Old-tyre exchange / trade-in** deducted from the bill (and tracked as scrap stock) | Gap |
| T9 | **Service reminders**: next alignment/rotation due by date or km, sent by WhatsApp/SMS | Gap (needs C1) |
| T10 | Appointment booking and a simple queue | Gap |
| T11 | Technician-wise work and **commission** report | Gap (the sales-by-employee report is a start) |
| T12 | Fleet / company customers with monthly credit billing, consolidated monthly invoice, GSTIN | Partial (credit exists; consolidated invoice is a gap) |
| T13 | Stock by size and brand: "show all 205/55 R16 in stock", fast search by size | Gap (depends on T2) |
| T14 | Expiry tracking | Not needed. Tyres age, so DOT-age alerts (e.g. older than 4 years) are the equivalent |
| T15 | Retread / puncture repair as quick-add counter items | Covered by T1 |

## 5. Fertilizer shop

Typical GST (confirm with CA): most fertilizers **HSN 3101-3105** (urea 3102, NPK/complex 3105, DAP 3105) at a low rate; pesticides HSN 3808 at a different rate. Pesticides and fertilizers are licensed goods.

| # | Requirement | Status |
|---|---|---|
| F1 | Sell by kg and by bag, loose from an opened bag | Have (Units & Loose Items) |
| F2 | Expiry per batch, earliest first, alerts | Have (Batch & Expiry) |
| F3 | **Batch / lot number** and manufacturer on stock-in and on the stock report | Verify (expiry is stored; batch number field not confirmed) |
| F4 | HSN per product | Gap (G1) |
| F5 | **Open-bag conversion**: open a 50 kg bag into loose kg stock, with weight-loss tracking | Gap |
| F6 | **Seasonal / farmer credit**: sell on credit until harvest, due date by season (Kharif/Rabi), payments in instalments, interest optional | Partial (credit, due date and limit exist; season view is a gap) |
| F7 | **Farmer details** on the customer: village, land/crop, Aadhaar or farmer ID where required | Gap |
| F8 | **Government-subsidised fertilizer sales** are reported through the government PoS system (iFMS/e-PoS); confirm with the shop whether they need it, as it may be a separate integration with its own rules | Gap, to scope |
| F9 | **Licence details** (fertilizer/pesticide licence number, validity) printed on the bill, with a **licence expiry reminder** | Gap |
| F10 | **Pesticide/regulated item register** (buyer name, product, batch, quantity, date) in the format inspectors ask for | Gap |
| F11 | **MRP and maximum-retail-price check**: selling price may not exceed MRP for controlled-price fertilizers | Gap |
| F12 | **Expired-stock write-off and return to company/distributor** with a purchase-return credit | Partial (purchase returns exist; link to expiry write-off to confirm) |
| F13 | **Season demand planning**: stock-up suggestions from last season's sales | Gap (AI forecasting is roadmap) |
| F14 | Weighing-scale integration | Gap, optional |
| F15 | Distributor-wise purchase and payment tracking | Have (vendors, payments) |

## 6. Suggested build order

**Phase 1: tax-ready (both shops, must have)**
G1 HSN/SAC on products, import and bills · G2 CGST/SGST/IGST split · G3 customer GSTIN and state · R1-R5, R6, R11 the one-click Tax & Audit download · I4 valuation · G5 credit notes.

**Phase 2: shop fit**
Tyre: T1 service items, T2 attributes and size search, T3 serial/DOT, T5 vehicle on bill, T6 job card.
Fertilizer: F3 batch number, F5 open-bag conversion, F6 season credit, F7 farmer details, F9 licence on bill, F10 regulated-item register.

**Phase 3: convenience**
C1 WhatsApp bills and reminders (needs a provider account) · C2 split payment · C3 offline billing · C4 quotations · C7 PIN, approvals, shift close · T4 warranty, T7 packages, T9 service reminders, T8 trade-in · R12/R13 auditor login and period lock.

## 7. Questions for the shops

1. Is each shop **composition** or **regular** GST? (Changes the invoice and the reports.)
2. Do they sell across states (IGST) or only within the state?
3. Fertilizer: do they sell **subsidised** fertilizer through the government PoS machine? Do they also sell pesticides?
4. Tyre: do they run **fleet customers** on monthly credit? Do they give a **warranty** and take **old tyres** back?
5. How many shops, and how many godowns each? Does the owner want to see several shops together?
6. Which language should the staff screen and the bill use?
7. Will the auditor receive the pack by email, or should they get a login?

## 8. Setup the app can do today for a trial

Sign up as Retail → admin portal: Advanced plan, switch on **Inventory, Units & Loose Items, Batch & Expiry, Purchase Entry, Vendors, Reports**. For the tyre shop, enter alignment as a normal product with a large stock number for now; leave HSN in the product name until G1 is built. This is a stop-gap, not something to hand a customer for tax filing.
