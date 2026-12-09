# Environments: dev and prod

BillIQ runs in two completely separate environments. Code is built and tested on **dev**, and only
reaches **prod** (the live shops) through a reviewed merge to `main`.

| | **dev** | **prod** |
|---|---|---|
| Git branch | `dev` | `main` |
| Vercel project | `revgen-billiq-dev` | `revgen-billiq` |
| Web app | `https://revgen-billiq-dev.vercel.app/billiq` | `https://app.revgenai.in/billiq` |
| API | `https://revgen-billiq-dev.vercel.app/api` | `https://app.revgenai.in/api` |
| Admin portal | `https://revgen-billiq-dev.vercel.app/admin` | `https://app.revgenai.in/admin` |
| Databases (tenant + admin) | own Neon databases | production Neon databases |
| File storage | own Vercel Blob store | production Blob store |
| Email | `console` (printed to logs, never sent) | Resend / SMTP |
| Payments | Razorpay **test** keys | Razorpay live keys |
| Android app | "BillIQ Dev" (`com.revgenai.billiq.dev`) | "RevGen BillIQ" (`com.revgenai.billiq`) |

dev uses the dev project's free Vercel address. `dev.revgenai.in` is already attached to the dev
project and can replace it later: add a CNAME record `dev` at revgenai.in's DNS provider (DNS is
managed outside Vercel), then update the URLs in the env var table and `android-app/app.config.js`.

## How a change moves

1. Work on a branch, open a PR into `dev`. CI (`.github/workflows/ci.yml`) runs on it.
2. Merge into `dev` → the **dev** project deploys automatically. Test there: web, Android dev
   build, printing.
3. When dev is good, open a PR from `dev` into `main`. Merge → the **prod** project deploys.

Nothing is edited by hand between steps 2 and 3. Each project carries its own settings, so the same
code picks up dev settings on dev and prod settings on prod:

- **Web apps** call the API on their own origin (`/api/...`), so they always talk to the backend
  deployed beside them.
- **Backend** reads everything environment-specific from that project's environment variables
  (below).
- **Android** is always built twice — a dev APK and a prod APK — by
  `android-app/scripts/build-apks.ps1`; each has its own server address, name and package id,
  passed as build parameters (defaults in `android-app/environments.json`).

## Safety rules (why two projects)

- **Migrations run on every cold start** of the backend (`backend/app/core/migrate.py`). Any
  deployment migrates whatever database its env vars point at. dev must never be able to see the
  prod database URL — separate projects make that structural rather than a matter of careful
  clicking.
- **Upload paths aren't per-environment** (`logos/{tenant}.png`, `products/{tenant}/{id}.jpg`) and
  overwrite is on (`backend/app/core/blob.py`). dev and prod each need their own Blob store.
- **Each project deploys only its own branch.** Both projects use Vercel's *Ignored Build Step →
  Only build production*, and each project's production branch is its own (`dev` / `main`), so
  feature-branch previews don't build at all (they would otherwise migrate the dev database with
  unmerged code).
- **Different secrets.** A token issued by dev can never sign in to prod.

## Environment variables per project

Set in Vercel → project → Settings → Environment Variables, **Production** scope (each project's
"production" is its own branch). `backend/.env.example` documents each one.

| Variable | dev | prod |
|---|---|---|
| `REVGENIQ_ENVIRONMENT` | `development` | `production` |
| `REVGENIQ_DATABASE_URL` | dev Neon (tenant) | prod Neon (tenant) |
| `REVGENIQ_ADMIN_DATABASE_URL` | dev Neon (admin) | prod Neon (admin) |
| `REVGENIQ_JWT_SECRET`, `REVGENIQ_ADMIN_JWT_SECRET` | generated for dev | prod values |
| `REVGENIQ_COMMERCE_ENCRYPTION_KEY` | generated Fernet key | prod value |
| `CRON_SECRET` | generated for dev | prod value |
| `REVGENIQ_APP_URL` | `https://revgen-billiq-dev.vercel.app/billiq` | `https://app.revgenai.in/billiq` |
| `REVGENIQ_ADMIN_PORTAL_URL` | `https://revgen-billiq-dev.vercel.app/admin` | `https://app.revgenai.in/admin` |
| `REVGENIQ_API_BASE_URL` | `https://revgen-billiq-dev.vercel.app` | `https://app.revgenai.in` |
| `REVGENIQ_CORS_ORIGINS` | `https://revgen-billiq-dev.vercel.app` | `https://app.revgenai.in` |
| `REVGENIQ_EMAIL_PROVIDER` | `console` | `resend` / `smtp` (+ credentials) |
| `REVGENIQ_RAZORPAY_*` | test-mode keys (or blank) | live keys |
| `BLOB_READ_WRITE_TOKEN` | dev Blob store (added by Vercel) | prod Blob store |
| `REVGENIQ_PRINT_AGENT_SIGNING_*` | own keypair (or blank) | prod keypair |
| `REVGENIQ_SENTRY_DSN` | same DSN is fine (events are tagged by environment) | |

## One-time setup of the dev project

Dashboard steps are marked **(dashboard)**; the rest can be done with the Vercel CLI.

1. ✅ The project `revgen-billiq-dev` exists in the `rev-gen-ai` team, connected to
   `kalai-vt/revgen_billiq`.
2. ✅ **(dashboard)** Settings → Environments → Production → **Branch tracking: `dev`** (it was
   created tracking `main`).
3. ✅ Ignored Build Step "Only build production" is set on *both* projects
   (`commandForIgnoringBuildStep`; Vercel builds when it exits 1).
4. ✅ Database: Neon resource `revgen-billiq-dev-db` (free plan, us-east-1), connected only to the
   dev project, with two databases — `neondb` (tenant) and `revgen_admin` (Admin Portal). Not a
   branch of the production database (a branch would copy the shops' real data).
   `REVGENIQ_DATABASE_URL` / `REVGENIQ_ADMIN_DATABASE_URL` point at them (pooled; sensitive on
   Production and Preview). Without them the backend falls back to a throwaway SQLite file.
5. ✅ Blob store `revgen-billiq-dev-uploads` (public, iad1), connected only to the dev project.
6. ✅ Address: `https://revgen-billiq-dev.vercel.app`.
7. ✅ URL env vars point at `https://revgen-billiq-dev.vercel.app`; `REVGENIQ_ENVIRONMENT=development`,
   `REVGENIQ_EMAIL_PROVIDER=console`.
8. ✅ Deploy `dev`, then create the dev Super Admin: `python -m scripts.bootstrap_admin` with the dev
   admin database URL, and optionally a demo restaurant with `python -m scripts.seed_dev`. Both were
   run with random passwords (set `BOOTSTRAP_ADMIN_PASSWORD` / `SEED_PASSWORD`): the dev site is
   public, so never leave `seed_dev`'s well-known default password on it.
9. ✅ Check `https://revgen-billiq-dev.vercel.app/api/health` → `"database":"ok"` and
   `"migrations"` errors `null`, sign in on the web, build the Android dev app and sign in there.

## Android builds

Every release produces two APKs from the same code:

| | dev APK | prod APK |
|---|---|---|
| For | testing | customers |
| Name / package | BillIQ Dev / `com.revgenai.billiq.dev` | RevGen BillIQ / `com.revgenai.billiq` |
| Server | `https://revgen-billiq-dev.vercel.app` | `https://app.revgenai.in` |
| Signed with | debug key | release key, plus an `.aab` for Google Play |

```powershell
powershell -ExecutionPolicy Bypass -File android-app\scripts\build-apks.ps1
# -Target dev|prod builds one; -DevApiUrl, -ProdApiUrl, -VersionName, -VersionCode, ... override a value
```

All the values are parameters; their defaults are in `android-app/environments.json` (name,
package, server) and `android-app/app.json` (version). The script checks each finished APK
against the values it was given. `android-app/README.md` → *Dev and prod builds* lists every
parameter and the environment variables other build tools can use (EAS profiles in `eas.json` set
`APP_ENV`).

Test a change on the dev APK against the dev server first. The prod APK only works fully once the
same backend change has reached `main`.

## Desktop print agent

The installed agent pairs with one backend and only accepts the web origins it knows.
Production agents use `https://app.revgenai.in`. To test printing against dev, point a test PC's
agent at the dev backend with `REVGENAI_PRINT_AGENT_BACKEND_URL=https://revgen-billiq-dev.vercel.app` and
`REVGENAI_PRINT_AGENT_EXTRA_ORIGINS=https://revgen-billiq-dev.vercel.app` (see `print-agent/release/README.md`).
