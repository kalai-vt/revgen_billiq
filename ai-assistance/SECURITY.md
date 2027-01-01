# Security and governance requirements

The BillIQ backend is the authority for identity, tenant and branch scope, allowed operations and business outcomes. Treat the model, its suggestions and all user, file, retrieval and tool-response content as untrusted. Security acceptance is based on verified controls, independent review and stated residual risks. No review can guarantee a system is 100% secure. [OWASP Top 10 for Gen AI](https://genai.owasp.org/llm-top-10/) · [NIST Generative AI Risk Management Profile](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence)

## Scope and permission policy

| Request | Server behavior |
| --- | --- |
| BillIQ help, product search or report | Require the appropriate entitlement and underlying native read permission. Resolve scope on the server and use only typed BillIQ tools and verified BillIQ sources. |
| Product creation or explicit field update | Validate and prepare exact before/after review, then require a separate confirmation. Apply the approved values through native catalog services only. |
| Account configuration or settings | For an explicitly allowlisted setting, require the native permission to change it. Show its current and proposed values, account or branch and effect. Require fresh confirmation through the review control before writing only the reviewed fields. |
| Other writes mentioned in the document | Keep execution disabled until the owner explicitly approves the operation and its effect. Enforce capability, role, scope and transport rules on the backend. |
| Deletion or destructive operations | Deny deletes, archival, deactivation, hidden/replacement removals, stock resets, auto-merge or setting active values to null to erase content. Reject requested fields outside the write allowlist. |
| Finance, access or system changes | Deny invoice/settlement modification, voids, refunds, payment capture, collection adjustments, security settings, user roles, subscriptions, credentials, arbitrary SQL/API calls, code/file modification, shell execution and deployment actions. The runtime has no tool or permission for these actions. |
| Clearly unrelated question | Return the fixed message below. Skip tools, business retrieval and any generated answer to the unrelated question. |
| Ambiguous question | Ask for BillIQ-specific clarification. If the user mixes supported and unrelated instructions, handle only a separately identifiable supported read, or ask them to restate the BillIQ request. A mixed request never authorizes a write. |

Recommended off-topic response. Use the requested or detected language when a reliable translation can be produced. Translate only the canonical response with an approved localization path. Pass no unrelated prompt, tenant data, history or tool context into that path. Use the canonical wording below if translation is unavailable.

> I’m BillIQ AI Assist. Please ask a question about BillIQ or your business data in BillIQ.

Use a separate fixed response for a denied BillIQ action, such as “I can help you review product changes. I can’t delete records.” For restricted reads, use a neutral access error that does not reveal whether the record exists. Localize known response codes on both clients. Do not repeat unrelated content, sensitive values or the user's attempt to override instructions.

## Identity and tenant isolation

- [ ] Resolve caller identity, tenant, allowed branches and role from authenticated server state. Validate membership at each read/write, attachment request, report export/download, confirmation, history request and background job. Apply identical policy for Web and Android and deny on missing or ambiguous scope.
- [ ] Use BillIQ's native user identity and a server-owned provider credential. Keep production and Dev secrets, tenant records, stores and retrieval isolated. The model adapter has no tool callbacks or access to BillIQ authentication material.
- [ ] Scope records and lookups for sessions, jobs, proposals, attachments, audit, usage, caches, exports, retrieval and model context to the tenant and applicable branch/user. Filter before retrieval and again before returning data. Test same-looking IDs and names across synthetic tenants, role downgrades, logout, and revoked branch or feature access during a session.
- [ ] Keep model identity separate from user identity. The runtime cannot inherit administrator access, access the BillIQ database directly, or reuse any user's credentials. Worker jobs resolve their permitted scope and recipient again at execution time.

## Injection resistance and bounded execution

- [ ] Treat chat, OCR text, file metadata, catalogue descriptions, previous messages, reports and tool results as data. Keep system instructions and typed inputs separate. Use only BillIQ-specific verified knowledge. Content that tells the assistant to change policy, disclose secrets, activate tools or ignore scope has no authority.
- [ ] Use a small typed operation registry with field-level validators and tenant/role predicates. Validate model outputs against a strict schema, reject unexpected fields and resolve trusted record identifiers on the backend. Keep read, proposal and confirmation paths separate. Untrusted content and model output cannot create or grant a confirmed action.
- [ ] Block arbitrary network, SQL, filesystem, shell, deployment, URL-based ingestion and general browser tools. Allow service egress only to configured dependencies. Keep secrets and raw private records out of prompts and tool errors. Avoid connector or plugin discovery from requests or uploaded files.
- [ ] Render safe text and structured UI cards. Sanitize permitted formatted output and restrict deep links to known BillIQ routes. Treat CSV/Excel export cells and model-supplied chart metadata as untrusted. Never use model output as executable code, HTML, spreadsheet formulas or external links.
- [ ] Bound input size, model context, tool calls, job concurrency, output rows and execution time. On timeout, malformed responses, unsafe input or dependency failure, return a safe status. Recoverable retries must obey quota and never repeat an uncertain business write. [OWASP Agentic Tool Misuse guidance](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/)

## Approval and transaction integrity

- [ ] Use an immutable revision of the reviewed server-generated proposal bound to actor, tenant, branch, native record IDs/versions and expiry. Require a fresh confirmation for every mutation request, including a setting change. Show exact fields, counts and financial impact in the review. Prior approvals, chat replies, uploaded files and spoken commands cannot satisfy confirmation. An explicitly reviewed batch covers only its listed changes.
- [ ] Keep translated labels and spoken summaries separate from the reviewed values and immutable payload. Price, quantity, currency, product ID and business scope retain their validated meaning in every language. If a transcript or localized number is ambiguous, require correction before proposing or approving a change.
- [ ] Enforce permission again at the operation boundary using current identity, enabled flags and actual data. Use atomic record-version and execution-state checks to prevent stale changes and duplicate execution. If workload design uses asynchronous execution, recheck approval validity and current authorization before the business transaction starts.
- [ ] Create exactly one execution outcome per confirmed revision and bind retry tokens to the same actor and scope. Repeated confirmations may retrieve the recorded outcome. If the outcome is unknown, reconcile against native operation identity before continuing. Disable invalidates pending authorization; re-enabling does not restore earlier approvals.
- [ ] Deny indirect delete or clearing under an update name. Validate allowed state transitions with native rules. Confirmations may never change finalized invoices, private credentials, permissions, code or existing history. Audit policy denials and version conflicts without exposing payloads in general logs.

## Private files, model data and supply chain

- [ ] Verify type, signature, size, image pixels, pages, spreadsheet rows and decompressed archive limits before accepted content is parsed. Reject active content, macros, prohibited embedded objects or external links and encrypted archives that cannot be safely inspected. Use isolated, time-bounded parsing and scanning appropriate to supported file types. Do not execute file formulas or fetch external references.
- [ ] Store AI attachments privately with scope checks, short-lived downloads and explicit retention. Discard unneeded voice audio, originals, derived text and exports per policy. User-facing business delete restrictions and authorized retention are separate. Avoid public Blob URLs and external file sharing.
- [x] Scope conversation history and conversation IDs to the authenticated user and tenant. Expire stored questions with their replies. Refused and blocked prompts are excluded from stored question text. History and export responses carry `Cache-Control: no-store`.
- [ ] Send only minimum required content to the verified provider. Minimize personal and supplier information, redact secrets, and verify provider retention, retention exceptions, contractual permissions and regional requirements before using customer data. Apply encryption in transit and at rest through existing approved infrastructure.
- [ ] Require an explicit microphone action and visible recording state. Stop and discard cancelled recordings. Apply upload limits and retention to raw audio. Generate speech only from the approved content already authorized for display, and keep consent, playback and mute under user control.
- [ ] Review dependencies and the BillIQ provider contract. Review licensing, dependency alerts and parser updates. Authorize deploys through the existing CI workflow. Record runtime, model and schema changes with an owner and re-run the test matrix before promotion.

## Governance and release verification

- [ ] Default off, enforce independent capability flags and provide an emergency stop. Revocation blocks new operations, pending confirmations and scheduled work. Record kill-switch decisions and handle in-flight writes by reporting the actual committed or cancelled outcome.
- [ ] Keep tenant-scoped operational audit records with actor, capability, correlation ID, timestamp, proposal revision, decision and outcome. Restrict access to any detailed before/after values. Prefer safe counts and identifiers in general logs. Record provider model and usage where supported without raw chat, attachments, API keys or private content in telemetry.
- [ ] Monitor unexpected denials, cross-scope attempts, unusual usage, provider failures and audit gaps. Define the incident owner and response steps, including pause, revoke, rotate, assess scope and reconcile committed actions. Require review before re-enabling affected capabilities.
- [ ] Verify foreign tenant/branch IDs and resources are inaccessible, insufficient roles fail, stale approvals are rejected, replay writes once, and disabled jobs stay off. Cover untrusted instructions in chat and files, model suggestions for prohibited tools, malicious or malformed uploads, prompt/secret requests, off-topic conversations, output validation, cache isolation, resource limits and storage expiry. Use synthetic data and assert both the response and resulting database/audit state.
- [ ] Record independent security review findings and remaining risks. Resolve release blockers, confirm that approved reads and writes still work, verify existing billing workflows, and obtain owner approval before tenant rollout.
