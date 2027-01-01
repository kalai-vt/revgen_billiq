# Development and acceptance checklist

The numbered sections follow the attached development specification. A check requires an implementation and a recorded verification result. Capability flags control rollout order. All ten additional capabilities remain in scope, subject to the approved write and delivery policy.

## 0. BillIQ-owned integration and staging

- [x] Read the full specification and review SalesIQ and BillIQ source and deployment structure. Record current evidence and [open decisions](README.md#decisions-to-confirm).
- [x] Run and record [the local baseline](README.md#repository-baseline). Under the revised direction the feature uses the BillIQ backend and its own provider configuration.
- [x] Add an authenticated BillIQ API, typed intent parsing, scoped result history, usage reservation and atomic review execution. Keep provider output separate from permissions and writes.
- [ ] Verify the actual provider configuration, request quotas, retention, OCR/vision and supported speech languages with synthetic BillIQ Dev tenants. Capture production-package and device verification before rollout.
- [ ] Complete retrieval for BillIQ-specific guidance, private attachments, background work, usage/audit reporting and supported branch scope.

## Shared contracts and execution

- [ ] Define typed, versioned request and response contracts shared by Web and Android. Session/message records carry server-resolved tenant, branch and user scope, ID, timestamps, content type, source references, intent and status. Every history read and resumed operation rechecks access.
- [ ] Store import module/template version, file ID, parsed rows, field evidence, validation errors, create/update intent, dedupe key and job status. Save editable working rows separately from confirmed proposals.
- [ ] Persist immutable proposal revisions with allowlisted operation, target IDs and versions, field-level before/after values, exact validated payload, affected count or totals, initiator, scope and expiry. Editing an approved field invalidates its prior review.
- [ ] Require fresh explicit authenticated confirmation through the review control for every AI-requested modification, including allowed tenant/account configuration and settings. Cover the exact server-issued revision only. Recheck permission to change those specific fields, role, feature, quota, ownership, scope and record version. Use transactional idempotency and native uniqueness rules. Resolve uncertain results before retry. Store actual outcome, safe errors and audit correlation ID.
- [ ] Define an analytics result with approved metric IDs, units, aggregation, scope, period/timezone, filters, values, data timestamp, source and server-validated KPI/table/chart specifications.
- [ ] Persist scoped usage and audit metadata for actor, capability, time, provider/model, measured tokens or requests, available cost estimate and outcome. Apply the release checks in [Security and governance requirements](SECURITY.md).

## 1. Workspace and Admin Portal

- [x] Wire the first Web workspace, Android More entry, opt-in Admin feature flags and scoped history to the same BillIQ backend. The capability switches cover current features only.
- [x] Open the workspace from a floating icon in a Web dialog or Android modal while keeping the current route mounted. Expose per-tenant request usage and recent reviewed outcomes in the Admin Portal.
- [x] Verify responsive chat bubbles, a fixed header and composer, automatic latest-message scrolling, history and new chats in Web and Android component previews. Exercise typed charts, report downloads and approval actions against the shared backend.
- [ ] Add AI Assist to existing Web and Android navigation with contextual entry from permitted product, import and analytics screens. Retain BillIQ styling, navigation and the return path to the originating screen.
- [ ] Provide shared chat, history, suggestions, attachments and file/source preview, review/edit and confirm actions, progress and clear empty/error/retry states. Use stacked cards and a screen-sized Android review for long tables, with responsive Web, tablet and phone layouts.
- [ ] Accept text in any language, including mixed-language input, without a fixed language allowlist. Reply in the user's language or the language they request. Apply this across help, search, imports and reports. Retain original names, identifiers, amounts and approval values. Ask for clarification when interpretation is uncertain, especially for writes and financial reports.
- [ ] Add an explicit tenant master switch defaulting off for existing and new tenants, even where a plan lists AI. Add separate controls for import, business updates, stock/procurement, analytics, search, guide, summary, inventory, outstanding, quality, reports, menu, pricing and voice.
- [ ] Configure and display per-tenant request/token limits, current usage, estimate when available, role access, audit view and emergency stop. Enforce limits atomically across devices. Disabling master or a capability blocks calls, confirmation/execution and scheduled jobs. Refresh app visibility on login, resume and settings refresh. Preserve regular non-AI workflows.
- [ ] Verify owner/manager/staff/waiter and admin roles, direct API denials, switch changes while a request or proposal is open, and consistency between both apps. Verify signed-out access and quotas under concurrent requests.

## 2. Smart import

- [x] Implement menu review and confirmation through the native catalog services. Inputs support CSV/XLSX locally and provider-backed PDF/images. Existing products start skipped. Users can edit source rows and export the native product template before confirming.
- [x] Validate standalone inventory and customer CSV/XLSX files with the native import validators and export the exact template headers. Verify the preview, expiry, and tenant-scoped download. The standard import screens handle inventory and customer writes.

- [ ] Inventory all enabled native import modules. Record exact template headers, order, data types, required fields, version, numbering, validation and native endpoints. Start with products, inventory and customers where an authorized workflow exists.
- [ ] Accept validated XLSX, CSV, PDF and supported images. Use deterministic parsing for tabular and text data where practical. Use the approved BillIQ provider path for interpretation, mapping and supported image/scanned PDF extraction. Reject unsupported inputs and file features safely.
- [ ] Present source page/row and uncertainty per field, category mapping, native duplicate matching, create/edit classification and review counts. Ask for missing required prices, taxes, quantities, batches or other inputs instead of filling them in. Existing rows are protected against default overwrite.
- [ ] Support editing all mapped fields, excluding rows, duplicate disposition, revalidation and exact native template export. Keep the review export logically equivalent while making text fields safe for spreadsheet viewing using existing validated export rules.
- [ ] Show exact approved payload and affected counts. Run validated authorized rows through the native importer while preserving transaction behavior. Show actual per-row successes/failures and save history. Unsupported write types remain review/export only pending authorization.
- [ ] Run the same sample menu through all four formats. Compare exact native template and outcomes. Check unresolved values, malformed or oversized files, untrusted instructions in file content, duplicate replay, exclusion, cancellation and import failure.

## 3. Reviewed business operations

- [x] Implement reviewed selling price and parcel rate changes with separate switches. Verify tenant exclusion, before/after review, explicit confirmation, cancellation, stale records, disable/re-enable and replay in local integration tests.
- [x] Add owner-only confirmation for parcel availability changes. Verify chat replies do not approve changes and confirming a toggle preserves the configured parcel rate.
- [x] Prepare category-wide percentage price changes with current and proposed values, selectable rows and editing limited to the proposed selling price.
- [ ] Start with menu/product creation and updates to explicitly allowed product fields. Document the field allowlist and validate its effect through native services. Keep category, add-on, KOT instruction and parcel-setting writes disabled until their scope is confirmed. Proposals for disabled writes must not be executable.
- [ ] For bulk requests resolve exact permitted IDs, scope and target versions. Show each before/after value, calculation, rounding and affected count. Require clarification for ambiguous items and support exclusions and corrections before confirmation.
- [ ] For any enabled account setting, show the account and applicable branch, setting name, current and proposed values, and the change's effect. Use the native settings service to apply only the reviewed fields. Test that configuration remains unchanged before confirmation or after cancellation, an in-chat yes, insufficient permissions or a stale proposal. Test that an authorized confirmation changes the reviewed fields exactly once and preserves unrelated settings.
- [ ] Apply native currency, price bounds, unique code, mapping and audit rules. Preserve historical invoices and price history. Reject unsupported fields, destructive replacement or clearing, archive/deactivation and deletion, arbitrary SQL/API requests, stock resets, financial and permission changes.
- [ ] Verify a 10% increase changes ₹200 to ₹220, ₹250 to ₹275 and ₹300 to ₹330 only after confirmation. Test cancellation, expiry, conflicting product updates, simultaneous approvals, retry after uncertain responses and replay. Check that completed bills retain original values.

## 4. Inventory, procurement and other imports

- [x] Stage supplier receipts from CSV/XLSX and provider-backed PDF/images. Match existing vendors and products, reconcile amounts, review stock effects and post once through the native purchase workflow after confirmation.

- [ ] Extract and display source evidence for supplier identity, invoice number/date, product identity, ordered/received quantities, amounts, unit cost, taxes, discounts, batch and expiry. Use native templates and distinguish unavailable values from zero values.
- [ ] Match exact permitted supplier and product records or request review. Preview units, quantity, cost, lots, expiry, reconciliation and stock before/after. Present separate supplier or product creation proposals and show combined impact. Unsupported creation stays blocked.
- [ ] Keep inventory and purchase execution behind explicit capability approval. If granted, use the existing receipt confirmation and native purchase/stock permissions. Link attachment/job keys and invoice identity to deduplicate. Confirm once through the native workflow and account for stock and payable effects together. Preserve native atomicity and report failures accurately.
- [ ] Verify the sample purchase has a ₹3,500 subtotal and would post 100, 50 and 30 units exactly once if approved and enabled. Check duplicate invoices, retries, ambiguous records, inconsistent totals, cancellation and partial failure. Repeat template discovery and acceptance for every other authorized import module.

## 5. Conversational analytics

- [x] Return and export native sales and collections snapshots with bounded grouping, report period, source and as-of time. Verify downloads require current permissions and reject foreign-tenant results.

- [ ] Interpret multilingual queries using allowlisted metrics, dimensions, scopes and validated date ranges. Resolve relative periods in the tenant timezone. Last month means the previous complete calendar month. Verify requests in English, Tamil, Tanglish and languages beyond those examples, including mixed scripts and locale-specific dates and numbers.
- [ ] Compute native net/gross sales, order counts, taxes, discounts, returns, voids, collections, stock and margin using existing authorized services. Keep sales and collections separate and handle split payments without duplicate totals. Show unavailable cost, expense or comparison data explicitly.
- [ ] Validate KPI, table and chart data against source results. Show range, filters, currency, scope, units, data-as-of and report source. Compare equivalent intervals. Preserve report query context for follow-ups and verify empty/error paths.
- [ ] Export the same authorized dataset as Excel/PDF where supported. Compare last-month sales, daily orders, category totals, UPI collections, returns and split-payment results with native reports in both apps.

## 6.1. Search, application guide and daily summary

- [x] Add core guide topics and on-demand daily summary. Store the owner-approved delivery time and deliver in-app through a secret-protected scheduled endpoint. Verify that a repeated worker run does not duplicate a delivery.

- [ ] **Smart Product Search.** Resolve name, SKU/PID, synonyms, category, price and availability through authorized native search. Show ranked results and match fields. Opening a product or using normal add-to-cart UI is a separate user action. Check scope and relevance across supported languages.
- [ ] **AI Application Guide.** Use verified BillIQ help, onboarding and routes. Link only to permitted screens, explain unavailable or disabled modules, and keep SalesIQ customer retrieval outside the BillIQ profile. Test against actual routes and role restrictions.
- [ ] **Daily Business Summary.** Offer on-demand and owner-configured time, recipient and scope. Use tenant-local periods and separate sales, collections and supported expense metrics. Generate in-app first. Use existing authorized external channels only if separately enabled. Deduplicate per recipient, scope and period. Verify timezone, missing expenses, disable and retry behavior.

## 6.2. Inventory and outstanding intelligence

- [x] Report stock exceptions, inactivity and overdue invoices, and prepare reminder drafts from the native ledger.

- [ ] **Inventory Intelligence.** Use reorder thresholds, configurable inactivity and expiry windows, posted movements and tracked batches. Show thresholds, current stock, source timestamps and unavailable fields. Exclude cancelled/unposted movements per native policy. Provide permitted links and route any eligible corrections through exact proposal review.
- [ ] **Outstanding Intelligence.** Use existing credit ledger for due dates, partial receipts, credits and refunds. Distinguish overdue, due today and future amounts. Show as-of date and privacy-filtered evidence. Prepare reminder draft with correct amount, invoice, due date, recipient and channel. Sending requires separate explicit user confirmation and an existing permitted workflow. Verify draft-only behavior, disabled channels, authorizations and ledger reconciliation.

## 6.3. Data quality and report generation

- [x] Return product and stock data-quality findings and generate report tables with Excel and PDF exports.

- [ ] **Data Quality Checker.** Detect duplicate SKU/ID and normalized-name candidates, missing required prices and invalid/inconsistent quantities using native rules. Distinguish valid free items and similar products from errors. Provide severity, evidence, scoped filters, export and eligible reviewed corrections. Prohibit automatic merge, deletion and stock adjustment.
- [ ] **Smart Report Generator.** Validate measures, dimensions, aggregation grain, filters, ordering and periods. Clarify ambiguity and bound server-side pagination and export size. Preserve scope, title, units, timestamp and filters in Excel/PDF exports. Recheck access at generation and download. Validate seeded examples and compare output to native totals.

## 6.4. Menu intelligence and pricing

- [x] Rank menu entries by recorded net quantities and show net revenue. Recommend pre-tax prices using recorded cost and target gross margin. Offer to prepare a separate price review where permitted.

- [ ] **Menu Intelligence.** Rank quantity, net revenue, profit and margin where supported, with period, category, availability and comparison basis. Explain popularity and low-sales thresholds. Reconcile voids and returns. Show when historical cost data is unavailable. Keep assortment and pricing changes under review.
- [ ] **AI Price Recommendations.** Use authoritative cost, current effective price and user-selected margin. Distinguish markup from margin and validate the denominator and ranges. Calculate pre-tax price from `cost / (1 - target_margin)`, show assumptions, tax basis, rounding and future-order impact. Test ₹96 at 45% for ₹174.55 before optional rounding to ₹175. Require a separately authorized price approval. Review missing/invalid cost and completed invoice behavior.

## 6.5. Voice chat and cross-platform behavior

- [x] Add an accessible microphone icon inside the chat composer on Web and Android, with visible recording state and stop and discard actions. Request permission on tap. Transcribed text stays editable in the composer and uses the same send and approval flows.
- [x] Wire optional speech-to-text and spoken-reply provider calls behind the tenant voice flag. Generate speech from the canonical stored response only after the user selects playback. Keep the review values visible and require visual confirmation.
- [ ] Verify provider-supported speech languages, permissions, format handling, playback, text fallback and stopping audio on physical devices. Add document attachment actions during the smart-import phase.
- [ ] Keep visual approval for any write, even when requested by voice. Test permission allowed/denied, recording cancellation, transcript correction in multiple languages, voice fallback, playback and mute, read-only queries and product-price proposals with flags and quota checks. Verify the mic icon and controls on phones, tablets and desktop.
- [ ] Verify accessibility, usable touch controls, scrollable tables, safe dialogs, pagination and progress/error states across Web, phones and tablets. Preserve drafts and job references across navigation where supported, reuse shared backend state and refresh affected data after confirmation. Verify review on one platform and authorized continuation on the other without duplicate jobs.

## 7. Security verification, rollout and delivery

- [ ] Review changed files, routes, schemas, indexes, migrations, dependencies and backward compatibility. Use typed contracts, explicit capability handlers, existing validators and readable names. Keep auth and business decisions in testable server code. Document secret ownership, observability, package/build integration and supported operations.
- [ ] Test the full [security policy](SECURITY.md) with isolated test tenants, role changes, provider errors and concurrency. Record native reconciliation and verification evidence for each numbered scenario. Deny protected operations without business data changes and verify stable refusal text for unrelated requests.
- [ ] Deliver backend integration, Web, Android, Admin Portal, migrations, test fixtures and operational documentation. Run existing suites, build, lint and typecheck. Build and validate the Dev APK with the established workflow. Smoke-test billing, KOT, checkout, inventory, analytics and original SalesIQ flows.
- [ ] Pilot with explicit owner approval, low quota and selected capabilities in an isolated staging tenant. Document known limitations, rollback, the emergency stop, proposal invalidation and in-flight job handling. Review independent security findings and fix release-blocking issues before enabling additional tenants.
