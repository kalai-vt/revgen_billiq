# Fertilizer demo shop (dev site)

**Green Field Agro Centre (Demo)**: a regular-GST fertilizer and pesticide shop in Erode, Tamil Nadu,
with about ten weeks of history (late Sep to mid Dec 2026). Created by
`backend/scripts/seed_demo_fertilizer.py`.

- Web: https://revgen-billiq-dev.vercel.app (also the **BillIQ Dev** Android app)
- Login: `owner@greenfieldagro.test`. The password is in `D:\android\billiq-dev-logins.txt` (never in the repo)
- Modules: Advanced plan + **Units & Loose Items** + **Batch & Expiry**, switched on in the dev admin portal
  (Feature Management → pick Green Field Agro Centre (Demo)). New modules from the build plan will be switched on there as they ship.

## What's in it

| | |
|---|---|
| Products | 20, in 6 categories, sold in **kg (with 45/50 kg bags), g, ml, l, packets, pieces, metres** |
| Stock | 5 purchases from 3 vendors; expiry batches on pesticides, seeds, bio-fertilizers and micronutrients |
| Expiry | Mancozeb: one batch **already expired** (10 Dec 2026). Imidacloprid: one batch **expiring 1 Jan 2027** |
| Low stock | NPK 20:20:0:13 is below its reorder level |
| Farmers | 8 (5 on credit with limits and 60/90-day terms); part payments; some dues **overdue** |
| Bills | ~120 bills: cash, UPI, credit and part-paid; loose sales such as 12.5 kg urea; one return |
| Vendors | 3 suppliers, two with unpaid purchases (payables) |
| Shop settings | GSTIN, address, invoice prefix `GFA`, licence numbers in the bill footer, selling beyond stock blocked |
| Billing screen | **Multiple GST Billing**: each item at its own GST rate, grouped by rate, CGST + SGST (IGST for a buyer from another state). Bills made before the switch stay as they were |

GSTIN, licence numbers, phone numbers and names are placeholders, not real ones.
Prices are typical shop prices, rounded. GST rates are those in force from 22 Sep 2025:
fertilizers, micronutrients, bio-pesticides, sprayers and drip 5%; chemical pesticides 18%; seeds nil.

## Suggested walk-through (10 minutes)

1. **Overview**: sales for this month and last quarter, payment-mode split, top products.
2. **Billing**: add *Urea*, tap **Bag** (45 kg), then type **12.5 kg** loose; add a 500 ml *Chlorpyrifos*. The cart shows each
   item's GST % and amount, and the GST summary groups 5% and 18% with CGST and SGST. Bill to *Ramasamy K* on credit with a due date.
   For IGST, add a customer with a Karnataka GSTIN (starts with 29), or pick **IGST** in *Tax type*.
3. **Inventory**: stock per unit, the expired and expiring badges and filters, stock by expiry date for Mancozeb, the low-stock item.
4. **Purchases**: receive a delivery with an expiry date; see stock and batches go up.
5. **Customers / Outstanding**: a farmer's ledger, overdue bills, ageing, collect a part payment.
6. **Reports**: download sales and tax breakdown as Excel / PDF for a month.
7. **Android**: the same shop on the phone: bill by bag or loose kg, reprint.

## Not in the app yet (shown as "coming": build plan P0–P2)

HSN code field (today it's in the product description), the one-click
Month / Quarter / FY tax download, credit notes, batch numbers, bag-to-loose conversion, farmer
village/crop fields, licence on the bill (today it's in the footer).

## Re-running

`SEED_PASSWORD=... python -m scripts.seed_demo_fertilizer` against the dev database. If the shop
already exists it only re-applies its settings and modules; delete the tenant first for a fresh copy.
