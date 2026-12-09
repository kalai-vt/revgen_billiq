# RevGen BillIQ — Android POS & Restaurant app

React Native + TypeScript (Expo SDK 58, React Native 0.88), for Android phones and tablets in
portrait and landscape. It is a second front end for the **same** BillIQ backend, database,
tenants and accounts as the web app at `app.revgenai.in/billiq`. There is no separate server.

## What it does

| Area | Screen | Backed by |
|---|---|---|
| Sign in | `src/app/login.tsx` | `/api/auth/*` (same accounts as the web) |
| **Billing** (the web Billing screen) | Billing tab, the landing screen | `/api/invoices`, `/api/pos/held-bills`, `/api/restaurant/tables/{id}/order` |
| Floors & tables | Tables tab | `/api/restaurant/layout`, `/orders`, `/tables/*` |
| Table orders | `order/[id]` | `/api/restaurant/orders/*` |
| KOT, additional KOT, reprint, cancel | Order screen, Kitchen tab | `/api/restaurant/orders/{id}/kot`, `/kots/*` |
| Checkout & invoice | `bill/[id]`, `invoice/[id]`, Invoices | `/api/restaurant/orders/{id}/bill`, `/api/invoices` |
| Dashboard | Overview tab (owner/manager) | `/api/analytics/dashboard` |
| Products & categories, with photos | Menu tab, `product/[id]` | `/api/products`, `/api/products/{id}/image`, `/api/categories` |
| Billing & KOT printers | More › Printers | device settings + `/api/printing/config/kot` |
| Profile & password | More › Profile | `/api/auth/me`, `/api/auth/change-password` |

**Billing** works like the web Billing screen, and runs the web's own `useOrderCart` hook:
- **No table (counter sale):** a local cart, as on the web. A user allowed to (owners; managers if
  the business enables it) can change a line's price. Every change is recorded for audit by the server.
- **Table selected:** the cart *is* that table's order on the server. Every tap, quantity change
  and removal is saved immediately, so the web app and other tills see it within one sync
  interval, before any KOT or print.
- **Every bill:** quantities may be decimal (units such as kg). Discount, a tax % override (empty
  means each item's own rate), paid/partial/credit, payment method and reference, amount received
  and change due, and customer are all available.
- **Shared rules:** checkout fields follow the tenant's Checkout Elements settings. Totals come from
  the shared `computeTotals`, so the screen total always equals the invoice.
- **Actions:** Send KOT, Print bill (the customer's provisional bill), Hold/resume, and Checkout,
  which bills the table's order or creates a counter invoice with an idempotency key.

**Product photos:** take or choose a photo on the item screen. It's cropped square, shrunk on the
device (800 px JPEG), uploaded to the existing backend (stored like the logo, counted toward the
plan's storage limit), and shown on menu tiles, the cart and lists. Products without a photo show
the web's colored initial.

Tabs and actions follow the same rules as the web app:
- **Feature flags:** a module the tenant doesn't have is hidden. This fails closed, using the web's own `useFeatureFlag`.
- **Roles:** an action the server would refuse for that role isn't offered, so cancelling a KOT, releasing a table, editing the menu and the Overview tab are owner/manager only.

## How it reuses the web app (no duplicated business logic)

`metro.config.js`, `tsconfig.json` and `jest.config.js` all resolve `@/…` imports to
`../billing-app/src`. The app therefore runs the web's own code:
- the restaurant, products, categories, settings, POS/invoice and auth API modules;
- ESC/POS rendering (`escpos.ts`) and KOT ticket building (`kotPrint.ts`);
- the receipt builders in `silentPrint.ts`;
- the checkout visibility rules and the pricing engine (`computeTotals`);
- the feature-flag hook.

A few web modules are browser-bound (localStorage, Web USB/Bluetooth, QZ Tray, `<canvas>`).
`shims.config.json` swaps each one for an Android implementation of the **same contract** in
`src/shims/`. The main ones:
- **`api-client`:** absolute URL, tokens in Android's Keystore, request timeouts, and one shared token refresh.
- **`printerManager`:** native printing.
- **`authStore`:** the app's session store.

Changes outside `android-app/` (small, additive):
- **Web: sync.** The Tables, Order and Kitchen pages, and the Billing screen's table cart
  (`useOrderCart`), poll at the shared `RESTAURANT_SYNC_INTERVAL_MS`. Before this, the web Billing
  cart only showed another device's items after its own next action, such as a print.
- **Web: stale-cart fix.** `getTableActiveOrder` returns `null` instead of `undefined` for a free
  table. React Query keeps the previous data when given `undefined`, so a table billed on another
  till kept showing its old order.
- **Web: small.** `buildProvisionalReceiptPayload` is exported from `silentPrint.ts`, and
  `Product.image_url` is added to the product type.
- **Backend: product photos.** `image_url` and `image_size_bytes` on products (migration
  `a8c4e2f19d73`), `POST`/`DELETE /api/products/{id}/image` for owners and managers (JPEG/PNG/WebP,
  2 MB max, no SVG), and photo bytes counted in storage use and the plan's storage limit.

## Sync with the web app

The backend runs on Vercel serverless functions, which cannot hold WebSockets. The web pages and
this app both poll the same endpoints every 3 seconds (`billing-app/src/features/restaurant/lib/sync.ts`).
A change on either side shows on the other within one interval.

Polling pauses while the app is in the background. On a dropped connection, queries pause, a
banner says so, and everything resumes when the network returns. Checkout sends a
`client_reference_id`, so retrying after a dropped connection can never bill a table twice.

## Printing

Receipts and KOTs are rendered by the shared `escpos.ts`, so they are byte-identical to the web's.
A small native module, `modules/escpos-printer` (Kotlin, Expo Modules API), sends the bytes over:
- **Bluetooth (SPP):** printers already paired in Android settings. It asks for "Nearby devices" permission.
- **LAN / Wi-Fi:** raw TCP, usually port 9100.
- **USB (OTG):** it asks for USB permission.

Jobs to one printer are queued, so an auto-print and a reprint never collide.

- **Receipt printer:** chosen per device in More › Printers, with paper width (58/80 mm) and auto-print after checkout.
- **Kitchen printer:** a printer paired to this device, otherwise the restaurant's LAN kitchen printer from BillIQ settings (its IP/port, copies, enabled switch, paper width and ticket fields). Unlike the browser, Android can reach a LAN printer directly.

A KOT that fails to print is never silent. The KOT still exists in the kitchen, the failure is
recorded on the server (`/kots/{id}/print-failed`) and shown with a Retry button, and staff are
told to hand the ticket over.

## Android permissions

The app declares only what it uses. Libraries and Expo's template add more by default, so
`app.json` removes the extras: `blockedPermissions`, plus `microphonePermission: false` on the image
picker.

| Permission | Why it's there |
|---|---|
| `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE` | Talking to BillIQ and LAN printers; the offline banner (NetInfo) |
| `BLUETOOTH_CONNECT` (+ `BLUETOOTH`/`BLUETOOTH_ADMIN` up to Android 11) | Bluetooth printers |
| `CAMERA` | Taking a menu-item photo |
| `WRITE_EXTERNAL_STORAGE` (up to Android 12) | The image picker requires it for camera photos on Android 9 and older |

Removed on purpose: microphone, draw over other apps, vibrate, read storage, and
fingerprint/biometric. Picking from the gallery uses Android's system photo picker, which needs no
permission. Before declaring a new permission, check that the app really calls the API needing it.

## Develop & test

```bash
npm install
npm run typecheck        # app + every shared web module it compiles
npm test                 # unit tests (printing pipeline, base64, …)
```

End-to-end workflow test, against a real backend: Login → table → products → KOT → print → web
sync → checkout → invoice. It uses a local TCP server as the LAN printer, and a second session
as the web app.

```bash
BILLIQ_E2E_URL=http://127.0.0.1:8010 BILLIQ_E2E_EMAIL=… BILLIQ_E2E_PASSWORD=… npx jest e2e
```

The account must be an owner on a tenant with the **Restaurant** module enabled (Admin Portal ›
Feature Management). Restaurant is not a plan default.

## Build the installable APK

Both routes produce `RevGen BillIQ` (package `com.revgenai.billiq`), the production variant —
see *Dev and prod builds* below for the dev variant.

**A. In the cloud (nothing installed locally):**
```bash
npx eas-cli@latest login
npm run build:apk:eas            # eas build -p android --profile preview → .apk download link
```

**B. On a machine with the Android toolchain:** JDK 17 and Android SDK Platform 36/37, with
`ANDROID_HOME` set.
```bash
npm run build:apk:local          # expo prebuild + gradlew assembleRelease
# → android/app/build/outputs/apk/release/app-release.apk
```
The generated `android/` folder is not committed (continuous native generation).

### Customer releases: sign with the release key

A local release build is signed with Android's public **debug** key unless you pass in the release
key. Phones only accept an update signed with the same key as the installed app, so **never give
customers a debug-signed build**: every later update would need an uninstall, losing the app's
local data.

`scripts/build-apks.ps1` (*Dev and prod builds* below) does this for you: it reads the key's
settings from `-ReleaseKeyProperties`, hands them to Gradle through environment variables, and
checks the certificate on the finished APK and `.aab`.

`plugins/withReleaseSigning.js` (a config plugin, so it survives `prebuild --clean`) signs release
builds with the key given as Gradle properties. To build by hand, pass them as environment
variables so the password stays off the command line:

```bash
export ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_FILE=/path/to/revgen-billiq-release.jks
export ORG_GRADLE_PROJECT_BILLIQ_RELEASE_STORE_PASSWORD=...
export ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_ALIAS=revgen-billiq
export ORG_GRADLE_PROJECT_BILLIQ_RELEASE_KEY_PASSWORD=...
APP_ENV=production npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease bundleRelease   # .apk to share, .aab for Google Play
```

Without them, the build warns and falls back to the debug key, which is fine for testing.
EAS Build ignores all this and uses its own managed credentials.

- The key (`revgen-billiq-release.jks`, alias `revgen-billiq`, certificate `CN=RevGen BillIQ`) is
  kept **outside the repo**, with offline backups. `*.jks` is git-ignored.
- On Google Play, enrol in Play App Signing and upload with this key.
- Every release must raise `android.versionCode` in `app.json` (and usually `version`). Phones
  refuse an "update" whose versionCode isn't higher than the installed one.

## Dev and prod builds

Every release is built twice from the same code: a **dev** APK for testing and a **prod** APK for
customers. Nothing is edited by hand between them; the differences are build parameters.

| | dev | prod |
|---|---|---|
| App name | BillIQ Dev (orange **DEV** badge) | RevGen BillIQ |
| Package | `com.revgenai.billiq.dev` | `com.revgenai.billiq` |
| Server | `https://revgen-billiq-dev.vercel.app` | `https://app.revgenai.in` |
| Signed with | debug key | release key (+ `.aab` for Google Play) |

The defaults live in [`environments.json`](environments.json); the version comes from `app.json`.
The packages differ, so both can sit on one test phone, and a dev build can never replace a
shop's real app.

### Build both APKs (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File android-app\scripts\build-apks.ps1
```

Output: `D:\android\dev\BillIQ-Dev-<version>.apk` and
`D:\android\release\RevGen-BillIQ-<version>.apk` + `.aab`, each with a `.sha256` file. It takes
about 35 minutes per APK; logs go to `%TEMP%\billiq-apk-builds`.

Every value can be passed as a parameter (`Get-Help .\build-apks.ps1 -Full` lists them all):

| Parameter | Default |
|---|---|
| `-Target both\|dev\|prod` | `both` |
| `-VersionName`, `-VersionCode` | `version` / `android.versionCode` in `app.json` |
| `-DevAppName`, `-DevPackage`, `-DevApiUrl` | `environments.json` → `development` |
| `-ProdAppName`, `-ProdPackage`, `-ProdApiUrl` | `environments.json` → `production` |
| `-DevOutputDir`, `-ProdOutputDir` | `D:\android\dev`, `D:\android\release` |
| `-ReleaseKeyProperties` | `D:\android\release-signing\keystore.properties` |
| `-DevBuildDir`, `-ProdBuildDir` | `D:\bq\dev`, `D:\bq\app` (short paths; the native build fails in deep folders) |
| `-JavaHome`, `-AndroidHome`, `-GradleUserHome`, `-Architectures`, `-LogDir` | the local toolchain |
| `-InstallDependencies` | off: stops if `package-lock.json` changed; on: runs `npm ci` in the build folder |

```powershell
.\build-apks.ps1 -Target dev -DevApiUrl https://my-preview.vercel.app   # dev APK against another server
.\build-apks.ps1 -VersionName 1.2.0 -VersionCode 3                       # next release
```

The script copies the app into each build folder, so the repository is only read. Before
building, it refuses addresses that aren't `https://` and dev/prod values that collide. After
each build it opens the APK and checks the package id, version, app name, server address and
permissions; for prod it also checks that the APK and `.aab` carry the release certificate. It
stops at the first mismatch.

### Other ways to build

`app.config.js` reads the same parameters as environment variables, so any build tool can use them:

| Variable | Meaning |
|---|---|
| `APP_ENV` | `development` or `production` (default) — picks the defaults from `environments.json` |
| `BILLIQ_APP_NAME`, `BILLIQ_ANDROID_PACKAGE`, `BILLIQ_API_URL` | override one value |
| `BILLIQ_VERSION_NAME`, `BILLIQ_VERSION_CODE` | override the version from `app.json` |

```bash
# EAS (cloud): the profiles in eas.json set APP_ENV
npx eas-cli@latest build -p android --profile development   # dev
npx eas-cli@latest build -p android --profile production    # prod

# Local Gradle by hand: prebuild again when switching (the package id is baked into android/)
APP_ENV=development npm run build:apk:local
```

`BILLIQ_DEV_API_URL` (the older name) still sets the dev server address.
`EXPO_PUBLIC_API_BASE_URL` overrides the server inside the bundle for any build; `build-apks.ps1`
clears it so the parameter wins. For testing, the login screen's "Server" link changes the
address per device. Older builds defaulted to `https://revgenai.in` (now the marketing site); a
saved address pointing there is dropped automatically on start-up.
See `docs/environments.md` for the full dev → prod flow.

## Known limits (v1)

- **No logo image on printed receipts.** The web draws it with a browser canvas. Everything else
  prints, and uploaded QR images fall back to generated QR codes with the same content.
- **Table merge and split** stay on the web app. Transfer is available here.
- **The native printing module is compiled for the first time by your APK build**, because this
  repo's development machine had no Android SDK. Build the APK and test-print to each printer
  type before rolling it out to tills.
