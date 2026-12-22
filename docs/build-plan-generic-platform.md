# Build plan: one BillIQ for every kind of shop

Written for: the BillIQ owner, to review and approve before development starts.
It builds on [requirements-tyre-and-fertilizer-shops.md](requirements-tyre-and-fertilizer-shops.md) and [feature-gap-review.md](feature-gap-review.md).
Tick what you approve, or reply with numbers (e.g. "P0 P1, D1 yes, D3 no").

---

## 1. The rule: one product, configured per shop

BillIQ stays **one SaaS application**: one backend, one web app, one Android app, one tenant database, one admin database. Every row carries `tenant_id`. A tyre shop, a fertilizer shop and a restaurant run the same code on the same servers.

What changes between shops is **data and switches, never code**:

| Layer | Already exists | What this plan adds |
|---|---|---|
| **Modules** (on/off per shop) | Feature catalog + admin portal switches + feature templates | New generic modules below, all off by default |
| **Business profile** (what kind of shop) | Only 2 types: Restaurant, Retail | A list of profiles: each one is a ready-made set of modules, fields, units, wording and report pack |
| **Custom fields** (extra details per shop) | None | Shop-defined fields on products, customers and bills (tyre size, vehicle number, farmer village...) |
| **Wording** | Menu vs Products | Per profile: "Vehicle", "Job card", "Farmer"... |
| **Bill layout** | Invoice designer | Custom fields and licence numbers available as bill fields |

**Rules every feature in this plan follows**

1. **Named for what it does, not for the trade.** We build "serial number tracking", not "tyre DOT tracking"; "open a pack into loose stock", not "fertilizer bag opening". A tyre shop, a mobile shop and a battery shop then all get serial tracking for free.
2. **No `if business == "tyre"` anywhere in the code.** Code checks modules and settings only. Profiles just decide which modules and fields a new shop starts with.
3. **Off by default and additive.** Each block is a module in the feature catalog. Migrations only add columns or tables. Existing customers see no change until the admin switches a module on.
4. **Web first, Android follows.** Both use the same API. Each phase lists what reaches Android.
5. **Bills are snapshots.** A bill copies the HSN, tax rate and tax split at billing time, so editing a product later never changes a filed month.

---

## 2. Business profiles (replaces the 2 fixed business types)

A **profile** is data: label, kind, default modules, default custom fields, default units and categories, wording, bill fields, and which reports appear first. It applies at signup. The admin can change it later; changing it **adds** missing defaults and never deletes data.

- **Kind** grows from `food | retail` to `food | retail | service`. The current `food_only` check becomes "allowed kinds" per module (restaurant tables stay food-only, job cards are for retail + service).
- The server serves profiles through the API, so the web and Android apps stop keeping their own copy of the list. The current copy and its lockstep test go away.
- Existing tenants: `restaurant` → Restaurant / Café, `retail` → General Retail. No change in what they see.

**First profiles:** Restaurant / Café · General Retail · **Tyre & Alignment** · **Fertilizer & Agri Inputs**.
Ready to add later as data only, with no new code: Pharmacy, Grocery, Hardware & Electricals, Mobile & Electronics, Garage, Salon.

---

## 3. The generic building blocks

Each block is one module. "Who uses it" shows why it is generic.

| # | Block | What it does | Tyre | Fert. | Also useful for | Size |
|---|---|---|:-:|:-:|---|---|
| **K1** | **GST tax engine** | HSN/SAC per item; CGST+SGST or IGST from place of supply; customer GSTIN and state; tax-inclusive or tax-exclusive prices; cess (optional); round-off; regular vs composition (bill of supply) | ✔ | ✔ | every Indian shop | L |
| **K2** | **Tax & Audit pack** | One page: pick Month / Quarter / Financial year → one **Download** in **Excel, CSV or PDF** that the owner shares with the auditor: GSTR-1 tables (B2B, B2C, credit notes, HSN summary), GSTR-3B summary, sales and purchase registers, stock summary and valuation, expiry, customer/vendor ageing, day book, P&L. No GST-portal JSON (decided) | ✔ | ✔ | every shop | L |
| **K3** | **Credit notes and filing lock** | Returns become numbered credit notes with GST reversed; a filed month can be locked so its bills can't change. No auditor login (decided): the owner downloads and shares | ✔ | ✔ | every shop | M |
| **K4** | **Service items** | Item kind = goods or service. Services have SAC and tax, **no stock** | ✔ | | salon, repair, garage, clinic | S |
| **K5** | **Tracking modes** | Per product: none / quantity / **batch** (batch no., expiry, MRP per batch, already half-built) / **serial** (serial no. + manufacture date on stock-in, picked at sale, searchable, returns restore it) | serial | batch | pharmacy (batch), mobiles (IMEI), batteries (serial) | M |
| **K6** | **Custom fields** | The shop (or its profile) defines fields on **product, customer, bill**: text / number / date / dropdown; required or not; print on bill; searchable and filterable; included in import/export and the invoice designer | size, brand, ply, vehicle no., odometer | village, crop, farmer ID | every shop | L |
| **K7** | **Inventory operations** | Stock-take (count sheet → post differences); stock valuation on a date; slow and dead stock; write-off with reason and approval | ✔ | ✔ | every shop | M |
| **K8** | **Repack / convert stock** | Open a pack into loose stock (1 bag → 50 kg); record handling loss | | ✔ | grocery, hardware (cable roll → metres) | S |
| **K9** | **Compliance documents** | Shop licences (number, valid till, print on bill, expiry alert); products marked **regulated** ask for buyer details at sale; regulated-sales register report | | ✔ | pharmacy (Schedule H), food (FSSAI) | M |
| **K10** | **Customer assets** | Something the customer owns that the shop services: label set by profile (Vehicle / Device / Machine), with custom fields; a bill or job card links one; service history per asset | ✔ | | garage, mobile repair, AC service | M |
| **K11** | **Job cards (work orders)** | Open a job for an asset, add services and parts, assign staff, status (waiting → in progress → ready), convert to bill. New generic module; the restaurant order flow stays as is | ✔ | | repair, tailoring, garage | L |
| **K12** | **Warranty** | Warranty months per product; look up by serial or bill; claims with status and replacement | ✔ | | electronics, batteries | M |
| **K13** | **Bundles / packages** | Fixed-price set of items and services ("4 tyres + alignment + balancing") | ✔ | | restaurant combos (gap B3), gift packs | M |
| **K14** | **Exchange / buy-back** | Old item taken back as a minus line on the bill, optionally into scrap stock | ✔ | | mobiles, gold, batteries | S |
| **K15** | **Reminders and messaging** | Rules: "N days/km after selling X", credit due date, licence expiry. Sent in-app, and by WhatsApp/SMS once a provider is chosen. Bills sent on WhatsApp | ✔ | ✔ | every shop | L |
| **K16** | **Counter convenience** | Split payment (B2), quotation → bill, staff PIN + approvals (B8), shift close (B7), offline Android billing (D1), Tamil/Hindi (D5) | ✔ | ✔ | every shop | L |

---

## 4. Phases

Every phase ends with a working, released product. Nothing waits for a later phase to be usable.

### [ ] P0: Foundations (needed by everything after)
- [ ] Business profiles + `service` kind + profiles served by the API (§2)
- [ ] Custom fields engine **K6** (product, customer, bill), web forms, import/export, invoice designer fields
- [ ] Financial-year start month in Settings (default April); FY and quarter presets in every date picker
- [ ] Money precision (decision **D1**)
- **Android:** profile wording, custom fields on product and bill screens
- **Done when:** an admin can create a Tyre shop and a Fertilizer shop from profiles, each with its own fields, and existing shops are unchanged

### [ ] P1: Tax-ready (both shops can file with their CA)
- [ ] **K1** GST engine: HSN/SAC, shop state, customer GSTIN/state, CGST/SGST/IGST on bill, PDF and thermal receipt; inclusive pricing; composition mode
- [ ] **K3** credit notes, filing lock
- [ ] **K2** Tax & Audit pack (one-click Month / Quarter / FY; Excel, CSV, PDF)
- [ ] Purchase side: vendor GSTIN, vendor bill no./date, input tax credit in the pack
- [ ] HSN column in product import (and bulk-fill HSN by category)
- **Android:** GST split on bill and receipt; customer GSTIN; download the pack as a share
- **Done when:** a CA checks one test month's downloaded pack and confirms it is enough to file GSTR-1 and GSTR-3B, and the registers match the bills to the paisa

### [ ] P2: Shop fit (generic blocks the two pilots need)
- [ ] **K4** service items · **K5** batch number + serial tracking · **K7** stock-take, valuation, write-off · **K8** repack · **K9** licences + regulated register
- [ ] Seed **Tyre & Alignment** and **Fertilizer & Agri Inputs** profiles with their fields, units, categories and HSN suggestions
- **Android:** service items, serial pick at sale, batch view, stock-take count entry
- **Done when:** one tyre shop and one fertilizer shop bill on BillIQ for 2 weeks without workarounds

### [ ] P3: Service businesses
- [ ] **K10** customer assets · **K11** job cards · **K12** warranty · **K13** bundles · **K14** exchange
- **Android:** job card list and status, vehicle lookup by number
- **Done when:** a tyre shop runs a vehicle from job card → bill → warranty lookup on the phone

### [ ] P4: Customer convenience and messaging
- [ ] **K15** reminders + WhatsApp/SMS bills (needs decision **D4**)
- [ ] **K16** split payment, quotations, staff PIN, shift close, offline Android, languages
- **Done when:** the pilot shops send bills and reminders on WhatsApp, and the Android app bills through an internet drop

---

## 5. Database changes (all in the one tenant database, all additive)

| Where | Adds |
|---|---|
| `products` | `hsn_sac_code`, `item_kind` (goods/service), `tracking` (none/batch/serial; the current `track_expiry` maps to batch), `mrp`, `warranty_months`, `is_regulated`, `custom_fields` (JSONB) |
| `stock_batches` | `batch_number`, `mrp`, `manufacture_date` |
| new `stock_serials` | product, serial no., manufacture date, status (in stock / sold / returned / claimed), purchase and sale references |
| `customers` | `gstin`, `state_code`, `custom_fields` |
| `invoices` / items | `place_of_supply`, `supply_type`, `document_type` (tax invoice / bill of supply), CGST/SGST/IGST/cess per line and total, `round_off`, HSN snapshot per line, `custom_fields`, `asset_id` |
| `settings` | `state_code`, `gst_scheme` (regular / composition / unregistered), `fy_start_month`, `prices_include_tax` |
| new tables | `custom_field_definitions`, `credit_notes`, `filing_locks`, `tenant_documents`, then in P3/P4 `assets`, `work_orders`, `warranty_claims`, `bundles`, `reminder_rules`, `message_log` |

Custom fields use Postgres **JSONB** with an index, so search and filter stay fast without a column per trade.
No per-tenant tables, schemas or databases.

---

## 6. Deliberately not in this plan

- **Separate apps or databases per domain or per customer.** All customisation is modules + profile + custom fields + invoice designer.
- **Rewriting the restaurant module** into job cards. It works; job cards are a new module beside it.
- **Filing GST directly with the government (GSP), e-invoice IRN, e-way bill.** The pack exports what the CA uploads. Those three are only needed by bigger businesses (e-invoice is mandatory above ₹5 crore turnover) and need a GSP partner; revisit after P4.
- **Government fertilizer subsidy PoS (iFMS).** That runs on the government's own device; scope it only if a pilot shop asks.

---

## 7. How we check each block

- Backend tests per block. **Golden tests for GST**: same state, other state, inclusive price, bill discount, round-off, credit note, composition; and the GSTR-1 JSON checked against the portal schema.
- Existing test suites stay green. A test confirms a shop with the new modules off sees no change.
- Each phase is tried on the dev environment with demo tenants of both profiles, then switched on only for the pilot shops in production.
- Android: both APKs (dev + prod) per release.

---

## 8. Decisions

**Taken (2026-12-18):**
- **P1:** no auditor login. The owner downloads the reports (Excel / CSV / PDF) and shares them with the auditor. No GST-portal JSON file.
- **D1 yes:** bill, tax and money amounts become exact decimals, like other billing apps on the market.
- **D3 yes:** P1 supports both regular and composition dealers.
- **D6:** a **Fertilizer demo shop** on the dev site, created now with today's features and 20 products in different units. It grows as each phase lands, and its new modules are switched on from the admin portal. Regular GST, Tamil Nadu.

Original questions and recommendations:

| # | Question | My recommendation |
|---|---|---|
| **D1** | Money is stored as floating-point numbers today. Tax reports must match to the paisa. Change the bill and tax amounts to exact decimals in P0? | **Yes.** It's a careful one-time migration, much cheaper now than after shops file returns from BillIQ |
| **D2** | Profiles defined in code (reviewed and tested with each release) or editable in the admin portal? | **Code first**; admin-editable later if you add profiles often |
| **D3** | Support composition dealers (bill of supply, no tax charged) in P1? | **Yes**: many small fertilizer and village shops are composition dealers |
| **D4** | WhatsApp/SMS provider for P4 (Gupshup, Interakt, Meta direct...)? Each message costs money | Decide before P4 starts |
| **D5** | Which plan includes the Tax & Audit pack? | **Every plan**: every shop has to file, and it is a strong selling point |
| **D6** | Can you line up one tyre shop and one fertilizer shop as pilots for P2, and a CA to check P1's output? | Needed to call P1 and P2 done |
| **D7** | Start order: P0 → P1 → P2 as written, or put some of P2 (service items, batch number) before P1 so the pilots can start billing sooner? | **As written**: the tax pack is the one thing both shops can't work around |
