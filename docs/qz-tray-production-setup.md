# QZ Tray Production Setup — Certificate & Signing

> **Status (2026-12-09):** production has the certificate and key below configured since
> 2026-08-08, and tills still see **"Untrusted website"** on every print. The reason: the
> certificate is self-signed (`CN=RevGen BillIQ`, issued by itself), and QZ Tray only trusts
> certificates issued by QZ Industries, or a certificate installed on that PC as an
> *override*. Signing alone is not enough. Fix it with one of the two options in section 3,
> or move the till to the RevGenAI Print Agent (`print-agent/`), which has no trust prompt.

This document sets up BillIQ's own QZ Tray signing identity. Without one, every connection to
QZ Tray arrives unsigned/anonymous and QZ Tray asks for permission each time.

The signing architecture itself (`backend/app/modules/printing/`) is already correct and
needs no code change: the private key lives only in a backend environment variable and
is never sent to the browser.

## 1. Generate the certificate/key pair

Run this **on your own machine, not in any shared/logged environment** — the private
key must never be pasted into a chat, ticket, or committed to source control:

```sh
openssl req -x509 -newkey rsa:2048 -keyout private-key.pem -out digital-certificate.txt \
  -days 3650 -nodes -subj "/CN=RevGen BillIQ"
```

- `-days 3650` (10 years) — QZ Tray's trust prompt shows the certificate's Common Name,
  not its expiry, so a long validity avoids an unplanned re-trust event across every
  till years from now. Rotate before expiry regardless.
- `-subj "/CN=RevGen BillIQ"` — this exact string is what will replace "QZ Industries,
  LLC" in the trust dialog. Change it if you want a different display name, but keep it
  short and recognizable to a cashier.
- `-nodes` — no passphrase on the key. The signing endpoint (`app/modules/printing/service.py`)
  loads the key at process start with no prompt; an encrypted key would require plumbing
  a passphrase into the deployment environment too, for no real security benefit here
  (the key's confidentiality already depends entirely on env var access control).

This produces two files: `private-key.pem` (secret) and `digital-certificate.txt`
(public — safe to share, it's what gets handed to every browser).

## 2. Configure production

In the Vercel project's environment variables (Production environment):

- `REVGENIQ_QZ_TRAY_PRIVATE_KEY` — paste the full contents of `private-key.pem`,
  including the `-----BEGIN/END PRIVATE KEY-----` lines.
- `REVGENIQ_QZ_TRAY_CERTIFICATE` — paste the full contents of `digital-certificate.txt`.

Redeploy so the backend process picks up the new environment variables (`backend/app/core/config.py`
reads them once at import time via `_get_private_key()`'s module-level cache — a redeploy
is required, a hot env-var change alone won't be picked up by an already-running process).

Delete both local files after pasting them into Vercel. Do not commit them, attach them
to a ticket, or leave them in a Downloads folder.

## 3. Make each till trust the certificate

A self-signed certificate is shown as **"Untrusted website"**, and QZ Tray does not keep an
"Allow" for an untrusted site, so the prompt comes back on every print. Pick one:

**Option A — override certificate on each till (free, needs admin rights on that PC once).**
The public certificate production uses is saved in this repo as
[`docs/qz-tray/override.crt`](qz-tray/override.crt) (public, safe to share; it is what every
browser already receives). On each till:

1. Exit QZ Tray (system tray icon → Exit).
2. Copy `override.crt` into QZ Tray's install folder, normally `C:\Program Files\QZ Tray\`
   (Windows asks for administrator permission).
3. Start QZ Tray again, open BillIQ, print once, tick **Remember this decision** and click
   **Allow**. The dialog now names "RevGen BillIQ" as trusted, and it stays allowed.

If the production certificate is ever replaced, replace `override.crt` on every till too.

**Option B — a certificate issued by QZ Industries (paid licence).** Replace the two
environment variables in section 2 with the certificate and key QZ Industries issues and
redeploy. Every till trusts it with no per-PC step.

## 4. Manual verification script

Run this on the real Windows/QZ Tray/POS58 (or 80mm) setup — this cannot be verified
from an automated test suite, since it depends on a physical printer, a real QZ Tray
install, and real Chrome permission prompts:

1. Complete steps 1–2 above and confirm the deploy finished.
2. Open a **fresh Chrome profile** (or clear QZ Tray's trust for this site first — see
   below) and go to `https://app.revgenai.in/billiq/pos`.
3. Go to Settings → Automatic Printing. Confirm the new status header renders (QZ Tray /
   Local Network Access / Printer, each with a status dot).
4. Click **Detect**. Confirm the QZ Tray dialog now reads **"Verified by RevGen
   BillIQ"** (or whatever CN you chose) — not "QZ Industries, LLC". Check "Remember this
   decision" and click **Allow**.
5. Click **Test Print**. Confirm the printer outputs the test page layout (RevGen
   BillIQ / Printer Test / paper size / date-time / "Printer connection successful") —
   and confirm nothing appears under Invoices/Sales in BillIQ as a result; a test print
   must never create a transaction.
6. Complete 10 real checkouts in a row with auto-print on. Confirm **zero** further QZ
   popups.
7. Fully quit and reopen Chrome (not just the tab). Print again. Confirm still zero
   popups — this is the actual proof that trust persisted across sessions, not just
   within one.
8. Restart QZ Tray itself (system tray icon → Exit, relaunch). Print again. Confirm a
   clean reconnect with no popup, or at most QZ Tray's own one-time restart handshake
   (not a repeat of the full trust dialog).
9. Unplug/disconnect the printer, attempt a print, confirm BillIQ shows a clear "printer
   not connected" message rather than silently claiming success. Reconnect the printer
   and confirm printing resumes without restarting the browser.
10. If, at any point, Chrome shows its own **separate** "wants to connect to your local
    network" permission prompt (distinct from QZ Tray's own dialog — this is Chrome
    147+'s Local Network Access feature, not a QZ Tray dialog): confirm BillIQ's own
    explainer screen appeared *before* that browser prompt, with wording distinct from
    the QZ Tray trust dialog. This one is a genuine one-time browser permission — it
    cannot be eliminated by BillIQ, only clearly explained.

Report back specifically: what the trust dialog's certificate name read in step 4, and
whether the Chrome LNA prompt in step 10 ever appeared and what it looked like. Those
two are the only outcomes that depend on the real browser/OS rather than on code in this
repo.

## Resetting QZ Tray's local trust state (for re-testing only)

QZ Tray stores its per-site trust decisions in `%APPDATA%\qz\allowed.dat` (allowed) and
a corresponding blocked list on the same machine. To force step 4 above to show the
trust dialog again for testing (e.g. after generating a new certificate), close QZ Tray
and delete or rename that file, then relaunch QZ Tray. This is a local, manual,
user-initiated action for testing only — BillIQ's own code must never read, write, or
delete this file automatically.
