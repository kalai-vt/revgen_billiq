# Feature gaps — for review and approval

What BillIQ (web + Android) is missing compared with the restaurant POS apps shops in India
already know (Petpooja, Posist, DotPe, Zoho POS, and globally Square / Toast).
Nothing here is built yet. Tick what you approve (or reply with the numbers, e.g. "A1 A2 B2 D1").

Size: **S** small · **M** medium · **L** large. "Roadmap" = already listed as a planned module in
`backend/app/core/feature_catalog.py`. "Package" = needs a new app library installed — I will ask
before installing anything.

**My suggestion for the first round:** A1, A2, A3, B2, B4, B7, B8, D1, D2.

## A. Android app catching up with the web (the server already supports these)

| # | Feature | Why | Size |
|---|---|---|---|
| [ ] A1 | **Returns & refunds** from an invoice on the phone | Web has it; today the phone can't undo a sale | M |
| [ ] A2 | **Customers**: list, add/edit, bill history, **credit balance and collect payment** | Web has it; phone only picks a customer at checkout | M |
| [ ] A3 | **Merge and split tables** | Web has it; phone has transfer only | M |
| [ ] A4 | **Floors and tables setup** (add / rename / remove) | Web only today | S |
| [ ] A5 | **Stock**: levels, low-stock list, quick adjust | Web has inventory | M |
| [ ] A6 | **Reports**: day summary, table sales, payments, KOTs; share as PDF | Server reports exist; phone has Overview only | M |
| [ ] A7 | **Online orders** (Swiggy / Zomato): accept, mark ready | Web has it | M |
| [ ] A8 | **Camera barcode scan** while billing (retail shops) | Faster billing for packaged goods · Package | S |

## B. Restaurant POS features missing everywhere (server + web + Android)

| # | Feature | Why | Size |
|---|---|---|---|
| [ ] B1 | **Add-ons and variants**: extra cheese, spice level, half / full plate, each with its own price, printed on the KOT | The most-used feature in Indian restaurant POS | L |
| [ ] B2 | **Split payment**: part cash + part UPI on one bill; split the bill per guest | Today one payment method per bill | M |
| [ ] B3 | **Combos / meal deals** | Common menu format | M |
| [ ] B4 | **Service charge** (optional %, shown separately, with its GST) | Standard for dine-in | S |
| [ ] B5 | **Tips** (cash / UPI, per staff) | Common in cafés | S |
| [ ] B6 | **Kitchen stations**: drinks KOT → bar printer, food → kitchen printer; per-station kitchen screen | Busy kitchens need it | M |
| [ ] B7 | **Shift and day close**: opening cash, cash in/out, closing count, end-of-day (Z) report | Owners check cash daily | M |
| [ ] B8 | **Staff PIN switch** on a shared till (4-digit PIN), with approval for void / discount / price change | Faster than full sign-in; stops misuse | M |
| [ ] B9 | **Offers and coupons**: happy hour, % off a category, buy-1-get-1, coupon codes | Marketing basics | M |
| [ ] B10 | **Loyalty points and customer wallet** | Repeat customers · Roadmap | L |
| [ ] B11 | **Reservations and waitlist** | Dine-in restaurants | M |
| [ ] B12 | **QR table ordering**: guest scans the table QR, orders, KOT goes to the kitchen | Post-COVID standard | L |
| [ ] B13 | **Send bill on WhatsApp / SMS** | Customers expect it · Roadmap · needs a paid WhatsApp Business provider account | M |
| [ ] B14 | **HSN / SAC codes on items, GSTR-1 export** | GST filing | M |
| [ ] B15 | **Recipes**: selling a dish reduces ingredient stock | Food-cost control | L |

## C. Enterprise and multi-tenant platform

| # | Feature | Why | Size |
|---|---|---|---|
| [ ] C1 | **Multi-outlet**: one company, many branches; central menu, per-outlet price and stock, combined reports | Chains and franchises · Roadmap | L |
| [ ] C2 | **Custom roles and permissions** (beyond owner / manager / staff) | Bigger teams | M |
| [ ] C3 | **Two-step login (OTP / authenticator) for owners and admins** | Account security | M |
| [ ] C4 | **Data export and account deletion for a shop** | DPDP Act 2023; trust | M |
| [ ] C5 | **Crash reporting for the Android app** (same Sentry as the server) | Find phone crashes before shops call | S · Package |
| [ ] C6 | **Public API and webhooks** | Integrations, accountants · Roadmap | L |

## D. Android app quality

| # | Feature | Why | Size |
|---|---|---|---|
| [ ] D1 | **Full offline billing**: bills and KOTs saved on the phone when the internet drops, sent when it's back — even if the app was closed | Today work waits for the network but is lost if the app closes. Internet drops are common in shops | L |
| [ ] D2 | **Fingerprint / face unlock** after the 10-minute lock, instead of typing the password | Faster, and no password on screen · Package | S |
| [ ] D3 | **Push notifications**: order ready, new online order, low stock | Staff miss events today · Package + Firebase project | M |
| [ ] D4 | **App updates without reinstalling** (EAS Update), and a Play Store release | No more sharing APK files | M |
| [ ] D5 | **Tamil and Hindi** screens (web too) | Staff comfort | L |
| [ ] D6 | **Dark mode** | Dim restaurants, battery | S |

## Questions that come with some items

- **B13** needs a WhatsApp Business provider (for example Gupshup, Interakt or Meta directly);
  each message costs money. Which provider, if any?
- **D3 / D4** need a Firebase project and an Expo (EAS) account owned by the business.
- **D4 (Play Store)** needs a Google Play developer account (one-time fee) and a signing key kept
  safely by the business.
