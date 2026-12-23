# BillIQ waiter access

Cafe A keeps its existing account and enabled modules. The owner creates a named login for each waiter under **Settings → Team**. The waiter signs in through the same BillIQ web or Android app and sees the screens needed to serve tables and review their own work.

## Market patterns

| POS | What it provides | What BillIQ can adopt |
| --- | --- | --- |
| Square | Individual POS passcodes with role permissions. A shared team passcode cannot attribute sales to an individual. | Give each waiter a distinct identity. Consider personal PINs for shared tills after the first release. [Square passcodes](https://squareup.com/help/us/en/article/8357-require-passcodes-at-point-of-sale) |
| Toast | Employees can access their own shift review. Managers with the appropriate permission can review employee shifts. | Give waiters **My Overview** and authorized managers **Team Performance**. [Toast shift permissions](https://doc.toasttab.com/doc/platformguide/platformShiftReviewPermissions.html) |
| Odoo | Employees can switch on a shared POS using a PIN or badge, with configurable access levels. | Keep checkout fast on shared devices by adding employee switching after named logins are in use. [Odoo employee login](https://www.odoo.com/documentation/19.0/applications/sales/point_of_sale/employee_login.html) |
| Petpooja | Its Android Captain Ordering App supports table orders and settling bills, synchronized with the POS. | Put Tables, Orders, and kitchen tickets within easy reach on Android and web. [Petpooja Captain Ordering App](https://www.petpooja.com/poss/captain-ordering-app) |

## Access and workflow

| Action | Waiter | Cafe owner or authorized manager |
| --- | --- | --- |
| Find a table and read menu prices | See table availability and read the menu. Other waiters' order details stay restricted. | See all tables and orders |
| Take orders and send kitchen order tickets | Create orders, edit their assigned open orders, and send kitchen order tickets when enabled | Manage all orders and reassign them when needed |
| Checkout and receipt printing | Generate bills and take standard payments for their assigned orders if the owner allows checkout. View and reprint bills they served. | Settle and reprint all bills |
| Reports | My Overview with their own orders, bills, and billed amount | Cafe-wide sales, exports, and Team Performance |
| Sensitive actions | Access restricted | Refunds, voids, price changes, credit sales, inventory costs, customer directory, configuration, and team management follow the existing owner and manager permissions |

1. A RevGen admin opens **Feature Management**, selects Cafe A, and enables **Waiter Access · Web** under Restaurant and **Waiter Access · Android** under Android App. Both flags start off and can be changed independently. Each depends on the restaurant and billing modules. Checkout and kitchen actions also respect the cafe's settings.
2. The cafe owner adds a waiter with a name and individual email using the existing BillIQ password flow. The waiter can edit their own profile and change their password. The cafe owner assigns the role and controls deactivation.
3. The waiter lands on **Tables** and can switch to **My Orders**, **My Overview**, or **Profile**. Both apps use the same permissions and report definitions. When waiter checkout is off, the owner or manager can resume a waiter order from **Team Performance → Open waiter orders**, take payment, and print the receipt.
4. The owner opens **Team Performance**, filters by date and waiter, and drills into the underlying bills. Owners can view the report. Managers receive access only if the cafe grants the reporting permission. RevGen's toggle controls feature availability for the cafe.
5. Disabling a platform blocks waiter sign-in and refresh there and denies subsequent requests from that platform. Access on the other enabled platform continues. The owner can handle open orders through their regular screens. Orders and attribution stay in the database.

### Credit and metrics

Keep a waiter assignment on the open order and copy it to an immutable waiter field on the invoice at billing. Keep a separate field for who processed the bill using the existing invoice creator. Record who reassigned an order and when. Keep waiter assignment through table moves, holds, and resumes. Split child orders inherit their current waiter. An owner or manager must assign orders to the same waiter before merging them. Credit each resulting invoice once.

Example. Priya serves Table 4 and Arun closes the ₹1,250 bill. Priya sees one served bill worth ₹1,250 in My Overview. The owner sees Priya as **Served by** and Arun as **Billed by**. Cafe sales count ₹1,250 once. If Priya is allowed to close it herself, both labels show Priya.

- **Orders opened** counts orders the waiter created during the selected period.
- **Bills served** counts finalized invoices credited to that waiter in the period. **Bills processed** counts finalized invoices they personally created. These metrics can overlap.
- **Net billed** uses finalized invoice totals including GST, excludes voids, and deducts finalized refunds against those invoices. This measures billed sales. Partial collections or later payments do not change sales credit. Match the existing report's rounding. Use the cafe timezone for all date filters.
- Show each amount once per invoice. Legacy invoices without a reliable waiter link appear as **Unassigned**. Historical invoice creators remain visible as **Billed by**.

## Implementation plan

| Phase | Work | Acceptance |
| --- | --- | --- |
| 1. Role and availability | Add a distinct `waiter` role to the backend and app role types. Extend the existing team form and profile screen. Add independent `waiter_web` and `waiter_android` per-cafe RevGen feature flags. Add an owner option for waiter checkout. Keep temporary login credentials subject to the existing password flow. | Owner can create and deactivate a waiter. Turning off the feature blocks waiter sessions, including sessions that were already open. Disabled by default on rollout. |
| 2. Order and bill attribution | Add nullable waiter ownership and attribution fields on orders, held bills, and invoices, with an additive migration and tenant/date/waiter indexes as needed. Reuse existing order and checkout services. Capture the actor from the authenticated session and validate any reassignment within the same tenant. Save the credited waiter in the same transaction as invoice finalization. Hold keeps the open order on the server, so the waiter can resume it from either enabled platform. Reuse existing receipt printing and idempotency. | Orders opened on Android appear on web for the assigned waiter. When a cashier bills a waiter's order, both names and the same totals appear on both platforms. A retry creates a single bill. |
| 3. Waiter and owner screens | Add shared API response types and queries for My Overview, the waiter's own orders and receipts, and Team Performance. Render BillIQ-native screens on web and Android. Add tenant-scoped aggregates for owners and the managers granted reporting access. Limit the waiter's data to operational menu prices, table availability, assigned orders, and their own metrics. | The same filter returns matching figures on both clients. Waiters see no cafe-wide totals, rankings, or sales exports. Owners can drill into bills by waiter. |
| 4. Test and pilot | Test direct routes and API requests for every allowed and restricted action. Test two waiters and two cafes. Cover invoice PDF and receipt endpoints, search, exports, refunds, voids, hold/resume, order transfers, split/merge, stale sessions, and switching accounts on one device. Deploy to dev, then pilot with one cafe on web and the Android release. | A waiter cannot access another waiter's order or bill by guessing its ID. Owner totals reconcile with invoices and refunds. Turning off the toggle takes effect during an existing session. Physical receipt printing is tested on the pilot cafe's setup. |

Use the signed-in identity to scope waiter reports on the server. A self-service endpoint such as `GET /api/waiter/me/overview` may accept a date range. It must derive both tenant and waiter from the active session. The owner report can accept a waiter filter after checking the reporting permission and validating the waiter belongs to the tenant. Apply those checks to detail, PDF, reprint, and export routes as well as list routes.

For a shared counter, consider personal PIN or badge switching after the pilot. Shift attendance, payroll, commission, and advanced team analytics can follow separately.

## Current BillIQ pieces to reuse

- The existing team flow supports manager and staff accounts. Extend it with a dedicated waiter role using [the team schema](../backend/app/schemas/auth.py).
- The backend already loads the current active user and tenant on each request. Enforce waiter account availability there and check order permissions in the relevant services. [Authentication dependencies](../backend/app/core/deps.py)
- Restaurant orders and invoices already record `created_by`. Preserve those fields for audit, and add the waiter assignment and served-by fields. [Restaurant order model](../backend/app/models/restaurant.py) · [Invoice model](../backend/app/models/sales.py)
- Use the existing RevGen admin feature management panel. [Feature catalog](../backend/app/core/feature_catalog.py) · [Feature Management page](../admin-portal/src/pages/features/FeatureManagementPage.tsx)

## Mockups

- [Waiter My Overview on web](mockups/waiter-access/web-waiter.png)
- [Waiter My Overview on Android](mockups/waiter-access/android-waiter.png)
- [Cafe owner Team Performance](mockups/waiter-access/web-owner.png)
- [RevGen Admin Portal concept with separate platform switches](mockups/waiter-access/admin-toggle.png)
- [HTML preview of all four screens](mockups/waiter-access/index.html)

## Local verification

The local browser test used a sample cafe to check order hold and resume, kitchen tickets, checkout, the owner's report and takeaway handoff, and revocation of a signed-in waiter's web access while Android stayed enabled. Backend tests also exercised Android revocation, order and receipt access, cross-platform order retrieval, and refund-adjusted totals. The Android screen test used the same local backend and checked receipt output with a simulated network printer. Device and physical printer verification remain pending.

- [Waiter workspace at mobile width](mockups/waiter-access/qc/web-waiter.png)
- [Owner Team Performance](mockups/waiter-access/qc/web-owner.png)
- [RevGen Web switch](mockups/waiter-access/qc/admin-web.png)
- [RevGen Android switch](mockups/waiter-access/qc/admin-android.png)
