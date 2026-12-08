# RevGen BillIQ

RevGen BillIQ is a cloud-native, multi-tenant SaaS billing and POS platform designed for retail, restaurant, hospitality, pharmacy, and service businesses.

## What is included
- A FastAPI backend covering auth/tenancy, catalog, customers, inventory, POS/billing, invoices & returns, analytics, notifications, settings, and billing plans
- A Vite + React + TypeScript + Tailwind frontend covering the full authenticated app plus branded auth screens (login, sign up, password reset, email verification, sign out)
- Alembic migrations tracking the full schema history
- A pytest suite covering the backend modules

## Repository structure
- backend/ - FastAPI services, SQLAlchemy models, and Alembic migrations
- billing-app/ - customer-facing React app covering dashboards, POS, and billing workflows

## Local development

### One-time setup
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env           # macOS/Linux: cp .env.example .env

cd ../billing-app  && npm install
cd ../admin-portal && npm install
```
The `.env` defaults are SQLite files and the `console` email provider, so nothing external is
needed to run locally.

### Running it
One command, which does the setup above if it hasn't been done and then starts all three:

```bash
./dev.sh                                            # macOS/Linux
powershell -ExecutionPolicy Bypass -File .\dev.ps1   # Windows
```

It waits for the API before seeding (migrations run on the backend's own startup) and prints the
login when everything is up. To run the pieces by hand instead — three processes, each in its own
terminal. **The backend port is not optional** — both frontends
proxy `/api` to `127.0.0.1:8010` (hardcoded in their `vite.config.ts`), so a backend started on
any other port leaves every request in the app failing with nothing listening on the other end.

| | Port | Start |
|---|---|---|
| Backend API | 8010 | `cd backend && uvicorn app.main:app --reload --port 8010` |
| Billing app | 5173 | `cd billing-app && npm run dev` |
| Admin Portal | 5174 | `cd admin-portal && npm run dev` |

### Getting a login

Registering through the UI leaves the owner in `pending_verification` with the verification link
buried in the backend log, and restaurant/table/KOT are deliberately not in any plan's defaults,
so a freshly registered tenant cannot exercise them at all. The seed script solves both:

```bash
cd backend
python -m scripts.seed_dev      # http://localhost:5173 — owner@ogcafe.test / DevPassword@123
python -m scripts.bootstrap_admin   # http://localhost:5174 — prompts for the admin credentials
```

`seed_dev` creates a pre-verified owner, switches the restaurant modules and QR payments on for
that tenant the way the Admin Portal would, and seeds a menu, a floor and six tables. It is
idempotent (re-run it to repair flags someone toggled off) and refuses to run when
`REVGENIQ_ENVIRONMENT` is production, since its password is well-known on purpose.

## Deploying
Each environment is one Vercel project hosting three services, all defined in the root
`vercel.json`: `billing-app` (served under `/billiq`), `admin-portal` (served under `/admin`), and
`backend` (the FastAPI API, served under `/api`). Production is `rev-gen-ai/revgen-billiq` at
`https://app.revgenai.in`; dev is a second project, `revgen-billiq-dev`, with its own databases,
Blob store and secrets. [`docs/environments.md`](docs/environments.md) has the full dev/prod map,
the per-project environment variables and the one-time setup checklist.

**Branches map to environments.** `dev` is the integration branch for development work and deploys
to the dev project; `main` is production. Feature branches merge into `dev`, and `dev` is promoted
to `main` once it's stable.
**Pushing to `main` deploys straight to production** — there's no CI gate blocking it today.
`.github/workflows/ci.yml` runs backend tests + `pip-audit`, and a typecheck+build for both
frontends, on every push/PR to either branch, but it and the Vercel deploy are independent
pipelines: a failing CI run does not stop or roll back a Vercel deploy.

**The `dev` environment needs its own databases — this is a safety requirement, not a preference.**
Both schemas are migrated automatically on every cold start (see *Migrations apply automatically*
below), so a `dev` deployment pointed at the production `REVGENIQ_DATABASE_URL` /
`REVGENIQ_ADMIN_DATABASE_URL` will run in-development migrations against production data. Give
`dev` its own Neon databases — `docs/disaster-recovery.md` §3 is the procedure for standing up a
fresh environment's databases and Super Admin account.

Beyond the two database URLs, these must hold different values on `dev` than on production:
`REVGENIQ_ENVIRONMENT` (`development`, which also relaxes the production-only startup guards
below), `REVGENIQ_JWT_SECRET` and `REVGENIQ_ADMIN_JWT_SECRET` (so a dev token can never
authenticate against production), `REVGENIQ_COMMERCE_ENCRYPTION_KEY`, `CRON_SECRET`, the three
public URLs used to build email links and the promotion QR code (`REVGENIQ_APP_URL`,
`REVGENIQ_ADMIN_PORTAL_URL`, `REVGENIQ_API_BASE_URL`) plus `REVGENIQ_CORS_ORIGINS`, and the
Razorpay keys (use Razorpay's test-mode credentials). Leave `REVGENIQ_EMAIL_PROVIDER=console` on
`dev` so test signups print their verification emails to the logs instead of mailing real people.

**Environment variables** — `backend/.env.example` is the source of truth for the full list; treat
this README as a pointer to it, not a copy (copies drift). In production specifically, the app
refuses to boot at all unless these are set to real, non-default values (see
`backend/app/core/config.py`'s `_guard_insecure_settings`):
- `REVGENIQ_JWT_SECRET` and `REVGENIQ_ADMIN_JWT_SECRET` — 32+ characters, not the dev defaults
- `REVGENIQ_COMMERCE_ENCRYPTION_KEY` — a real Fernet key, not the dev default
- `REVGENIQ_EMAIL_PROVIDER` — must be `resend` or `smtp` with matching credentials filled in;
  anything else (including the default, `console`) fails startup rather than silently dropping
  verification/password-reset emails

**Migrations apply automatically.** Both databases' schemas are brought up to date on every cold
start — the tenant database by `apply_pending_migrations()`, the Admin Portal's by its own
`apply_pending_admin_migrations()` (both in `backend/app/core/migrate.py`) — there's no separate
migration step in the deploy process for either. If you're touching `app/models_admin/*` on an
environment that predates the admin migration chain, see `docs/disaster-recovery.md` for the
one-time `stamp head` step it needs first.

**First-time setup on a fresh environment:** after the first successful deploy, create the initial
Super Admin account — there's no sign-up flow for the Admin Portal and no other way to get one in:
```bash
cd backend
python -m scripts.bootstrap_admin
```
See `backend/scripts/bootstrap_admin.py` for the exact env vars it reads.

**Backups and restores** are handled entirely by Neon's point-in-time recovery — see
[`docs/disaster-recovery.md`](docs/disaster-recovery.md) for the restore procedure and for standing
up a brand new environment from scratch.

**Optional integrations** are opt-in and never block a deploy if left unset: Razorpay
(`REVGENIQ_RAZORPAY_KEY_ID` / `_KEY_SECRET` / `_WEBHOOK_SECRET`) powers self-service subscription
checkout and is inert without it (see `backend/app/core/payments/razorpay_client.py`); Sentry
(`REVGENIQ_SENTRY_DSN`) powers error tracking and is never initialized without it (see
`backend/app/core/observability.py`).
