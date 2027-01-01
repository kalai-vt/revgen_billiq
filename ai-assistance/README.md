# BillIQ AI Assist

BillIQ AI Assist currently runs through the BillIQ backend in `backend/app/modules/ai_assist`. Web and Android share the API client, conversation history and review state in `billing-app/src/features/ai-assist`. This folder tracks the design, security requirements and verification.

- [Development and acceptance checklist](IMPLEMENTATION_CHECKLIST.md)
- [Security and governance requirements](SECURITY.md)

## Specification review

Reviewed `RevGen_BillIQ_AI_Assist_Development_Specification.docx`, including sections 0–7, all ten additional capabilities, the acceptance scenarios and the twelve illustrative mockups. The checklist maps to the numbered sections. Sample records and figures guide the UI. Actual templates, permitted fields, metric definitions and business rules come from the repository and validated tenant data.

Reviewed BillIQ at `1551ec810aacd81e2d6640f4fe86e83d1f6a4a3e` and the SalesIQ remote at `7291bdfca8a99386fff20b1df12ecdab7eb315be`. The latest user instructions limit initial confirmed writes to explicitly allowed menu and product changes, expand text chat to any language, and add two-way voice chat with a microphone icon in the composer on Web and Android. The wider operations proposed in the specification require a capability-by-capability decision before activation.

Every AI-requested modification or allowed account configuration change requires fresh confirmation from the authorized user. BillIQ shows the affected account or branch, the current and proposed values, and the effect before enabling **Confirm changes**. Confirmation covers only that reviewed proposal. Settings outside the allowlist remain protected.

## Implemented capabilities

| Area | Current behavior | Enablement |
| --- | --- | --- |
| Access | Floating AI button opens a same-screen popup on Web and Android. Owners and managers see it after tenant opt-in. The RevGenIQ portal offers capability switches, a monthly request limit and a usage and review activity panel. Existing master flags from the roadmap start disabled after migration. | Enable the master and selected capabilities for an isolated single-store tenant. AI Assist rejects tenants with the Multi Branch flag enabled until branch scope is available. |
| Chat presentation | A fixed header and composer frame the scrolling conversation. User and assistant bubbles show the request and reply times. Typed replies can combine KPIs, tables, line, bar, pie or donut charts and review actions. | Use the header to reopen a chat or start a new one. For example, ask `Report by payment last month as a donut chart`. |
| Reads | Product search with optional price and available-stock filters, native sales KPIs, BillIQ workflow guide, daily sales and collections, inventory and outstanding reports, reminder drafts, data checks, menu rankings and cost-based price suggestions. Report snapshots can be exported as Excel or PDF. | Enable the relevant capability and native module. Expenses and historical margin require reliable native data. Reminder drafts are available in chat. |
| Writes | Single-product and reviewed category-wide price updates, menu creates/edits, and separately enabled owner-only parcel rate, daily summary schedule and supplier receipt approval. Each review binds to actor, tenant, exact revision, target version and permissions. | Enable the relevant write capability. Supplier receipts require existing vendor and product records and reconcile the invoice total before posting stock and an unpaid purchase. Checkout, finalized invoices, direct stock resets and protected settings have no AI write tool. |
| Documents | CSV/XLSX menus and supplier bills use deterministic parsing. PDF and image extraction use the configured provider. Inventory and customer CSV/XLSX previews use the native mapping and validation functions and export the exact native Excel columns. | Enable each preview separately. Complete customer and inventory changes through the standard importer after reviewing the exported template. Add a vision-capable approved model for menu and supplier PDF/image inputs. |
| Text and speech | Typed shortcuts work without a provider. Configured multilingual text uses typed intent classification and translates the canonical summary. Voice supports recording, editable transcripts and playback of the canonical reply where the corresponding model is configured. | Set `REVGENIQ_AI_OPENAI_API_KEY`, `REVGENIQ_AI_OPENAI_MODEL`, `REVGENIQ_AI_TRANSCRIPTION_MODEL` and `REVGENIQ_AI_SPEECH_MODEL` as applicable in the BillIQ backend only. Verify provider billing, settings and retention before enabling customer use. |
| History | Conversations, eligible submitted questions, replies and approvals are scoped to the signed-in actor and tenant. The assistant keeps recent chat content for up to 30 days and customer and inventory previews for up to 24 hours. Original attachments, recordings, refused prompts and unsupported write prompts are excluded from saved chat. The scheduled worker clears expired details while retaining usage and deduplication metadata. | Open the floating button and select **Chat history** to reopen an earlier discussion. Each request is interpreted independently of previous messages. |

For local development, examples include `what is the today sales?`, `Find coffee under 100`, `Guide kitchen`, `Inventory health`, `Report by category last month`, `Increase Pizza prices by 10%`, `Recommend price for Coffee at 45%`, `Parcel charge to 10`, `Enable parcel charges` and `Daily summary at 20:00`. Owners review and confirm setting changes, including `Pause daily summary`.

Reports also accept an explicit range, such as `Report by overview from 2026-12-01 to 2026-12-31`. Within the same chat, `Same report by payment only UPI` keeps the dates and changes the grouping and filter. `Compare with previous period` uses an equally long preceding range. The **Edit report request** action puts the validated options back in the composer for editing.

The Admin Portal shows measured input and output tokens by model when returned by the provider. Optional model-specific USD rates estimate the cost of those measured calls. Set the rates as input and output prices per million tokens in `REVGENIQ_AI_MODEL_TOKEN_RATES_USD`. Actual billed totals can include other charges or discounts.

An APK needs the AI Assist routes on the BillIQ server it connects to. A healthy Billing API with a 404 on `/api/ai-assist/config` indicates that server still needs the AI Assist release. Retry is available for connection failures. After a server update, access still depends on the tenant master switch and the required capability switches.

The existing daily subscription cron processes due summaries and clears expired previews using the configured `CRON_SECRET`. This provides a daily catch-up. For delivery close to the tenant's selected time, configure an authorized environment scheduler to call `GET /api/internal/cron/ai-assist-summary` with the same bearer secret at the intended interval. Both routes share the same once-per-day delivery check. Before a pilot, verify the provider, deployed trigger and physical-device behavior with synthetic data.

For structured purchase sheets, use `Supplier`, `Invoice Number`, `Invoice Date`, `Invoice Total`, `Product Code`, `Quantity`, `Unit Cost`, `Tax %`, `Discount`, `Expiry Date` and `Unit`. Use ISO dates and explicit zero for no tax or discount. Upload one invoice at a time.

### Repository baseline

| Baseline | Result | Scope |
| --- | --- | --- |
| BillIQ backend at the revision above | 35 passed | Local test databases verified product and invoice tenant isolation, role restrictions, waiter access, authentication, admin module controls, product import confirmation and settings plan lockdown. |
| Prior SalesIQ feasibility check | 3 passed | Historical result from the original reuse plan. No SalesIQ deployment or credential is required by the BillIQ runtime. |

BillIQ test command, run from `backend/`:

```sh
python -m pytest -q tests/test_tenancy.py tests/test_waiter_access.py tests/test_auth_security.py tests/test_admin_features.py tests/test_admin_features_effective.py tests/test_products_import.py tests/test_settings_plan_lockdown.py
```

Run the new integration tests with `python -m pytest -q tests/test_ai_assist.py` from `backend/`. The suite covers opt-in, quota, tenant-scoped reads, before/after review, cancellation, stale approval, revocation, idempotency and edit-before-send voice handling using synthetic fixtures.

Local verification also covered the Web confirmation component, both web builds, Android lint, type checking and Metro export, and upgrade/downgrade of the new migration on a temporary SQLite database. The backend test suite uses fixture tenant databases. It cannot verify a real provider call, production PostgreSQL concurrency, or microphone and playback behavior on a physical device. The Web test-only TypeScript sweep reports prior fixture errors in unrelated tests, while the production TypeScript build and targeted runtime tests pass.

## Existing BillIQ entry points

- Tenant user identity and permissions in `backend/app/core/deps.py` and `backend/app/core/limits.py`. Preserve restrictions on waiter accounts. Tenant module controls already exist in `backend/app/modules/admin_features/router.py`. The AI entry in the feature catalog is a placeholder, so rollout needs an explicit master switch that defaults off regardless of plan.
- Product and category workflows in `backend/app/modules/catalog/`, inventory imports in `backend/app/modules/inventory/`, and customer imports in `backend/app/modules/customers/`. Discover each native template and importer before supporting it. Eligible product operations call the existing catalog services.
- Native procurement draft and confirmation in `backend/app/modules/procurement/purchases_router.py`. Treat confirmed purchase and resulting stock movements as one separately authorized operation if that capability is approved.
- Analytics and exports in `backend/app/modules/analytics/router.py`, outstanding balances in `backend/app/modules/payments/router.py`, existing environment separation in `docs/environments.md`, and existing scheduled route in `vercel.json`.
- `vercel.json` sets `backend` as a separate service root. FastAPI, database migrations, and the server-side adapter stay within that existing build. No additional service is needed for the first release.

## Decisions to confirm

1. **Provider configuration.** The server owner configures the approved API project and model IDs. A real provider call and device recording/playback remain release checks.
2. **Wider write support.** Confirm separate scope for category, add-on, KOT quick instructions, additional settings, new suppliers and customers. Native stock receipts are implemented. Reminder delivery needs its own authorized messaging workflow.
3. **Branch scope.** Choose whether an explicitly single-store pilot can precede branch support, or whether branch-level authorization must ship before the first pilot.
