# BillIQ restaurant enhancements rollout

## Staging

1. Back up the staging database and apply the billing database migrations through `aa13e99c42f8`. Deploy the API, web app, and admin portal from the same revision. The migrations add takeaway drafts, payment legs, kitchen cancellation records, and restaurant modifier snapshots.
2. Use a separate restaurant tenant. In RevGen Feature Management, enable **Restaurant**, then enable **Product Add-ons**, **Preparation Instructions**, and **Split Payments** individually. Enable **KOT** for the kitchen workflow and **Outstanding** to test an unpaid balance. Set the parcel rate in the tenant's Billing Settings.
3. Install the BillIQ Dev APK and sign in to that tenant. Use the same order from web and Android. Verify draft recovery after restart, an unpaid bill with amount due, a completed split receipt, its method totals in reports, and the original, cancellation, and replacement tickets in kitchen history.
4. Verify the tenant's configured printer connections with the project owner's approval. Test an unavailable printer, a retry of the same ticket, and successful output on the supported devices. Use disposable orders and recorded test payments.

## Rollback

Disable the optional restaurant features in RevGen Feature Management if new selections need to stop. Keep the migrated columns and tables so already recorded drafts, split payment legs, and audit history survive. Preserve a release that can read those records before rolling back clients. Rehearse any schema downgrade on a database copy since dropping the new columns and tables would remove data.

## Existing configuration

The app uses its existing tenant boundary and kitchen printer destination. Branch-specific permissions and routing need a separate branch and station model before they can be enabled. The Dev APK uses the configured development backend, which needs the matching API version before device acceptance testing.
