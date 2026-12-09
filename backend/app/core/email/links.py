"""Where the links in account emails (verify email, reset password) point.

They used to come only from the REVGENIQ_APP_URL setting. On production that setting pointed at
the marketing website (revgenai.in), so every verification link opened the website, the token was
never used, and new customers could not sign in. The setting is stored as a write-only secret on
Vercel, so nobody could see it was wrong.

Now, when the request comes from a browser page on one of BillIQ's own domains, the link goes
back to that same domain, e.g. someone who signs up on billiq.revgenai.in gets a
billiq.revgenai.in link. vercel.json redirects /verify-email and /reset-password there to the
app's /billiq pages.

Only domains in the allowlist below (plus the configured app URL and CORS origins) are accepted.
Taking any Origin header as-is would let an attacker request a password reset for someone else
with a forged Origin and receive that person's reset token when they clicked the link.
"""
from __future__ import annotations

from urllib.parse import urlsplit

from starlette.requests import Request

from app.core.config import settings

# BillIQ's own web domains, production and dev, all served by this repo's vercel.json.
KNOWN_APP_HOSTS = frozenset(
    {
        "app.revgenai.in",
        "billiq.revgenai.in",
        "revgen-billiq.vercel.app",
        "revgen-billiq-dev.vercel.app",
        "dev.revgenai.in",
    }
)


def _https_host(url: str) -> str | None:
    """The lower-cased host of an https URL with no explicit port, else None."""
    try:
        parts = urlsplit(url.strip())
        port = parts.port
    except ValueError:
        return None
    if parts.scheme != "https" or port is not None or not parts.hostname:
        return None
    return parts.hostname.lower()


def _trusted_hosts() -> set[str]:
    hosts = set(KNOWN_APP_HOSTS)
    for origin in settings.cors_origins.split(","):
        host = _https_host(origin)
        if host:
            hosts.add(host)
    return hosts


def account_link_base(request: Request | None) -> str:
    """Base URL for links in account emails sent while handling `request`."""
    configured = settings.app_url.rstrip("/")
    if request is None:
        return configured
    host = _https_host(request.headers.get("origin", ""))
    if host is None:
        return configured
    if host == _https_host(configured):
        return configured
    if host in _trusted_hosts():
        return f"https://{host}"
    return configured
