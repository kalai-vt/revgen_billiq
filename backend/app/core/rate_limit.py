from __future__ import annotations

import os

from slowapi import Limiter
from slowapi.util import get_remote_address
from starlette.requests import Request


def client_ip(request: Request) -> str:
    """The real client IP to rate-limit on.

    On Vercel every request reaches the app through Vercel's proxy, so the socket peer address is
    not the customer's IP — keying on it would put many customers' requests into one shared bucket
    (and the Print Agent pairing endpoint allows only 10/hour). Vercel sets `x-real-ip` and
    `x-forwarded-for` itself and overwrites any client-supplied values, so they're trustworthy
    *there*. Anywhere else (local dev, tests) those headers are client-controlled, so they're
    ignored and the socket address is used, exactly as before.
    """
    if os.environ.get("VERCEL"):
        real_ip = request.headers.get("x-real-ip", "").strip()
        if real_ip:
            return real_ip
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded:
            return forwarded
    return get_remote_address(request)


# IP-based, in-memory (per-process) rate limiting on public/auth endpoints — registration, login,
# password reset. In-memory is an honest v1 given this app runs as short-lived Vercel serverless
# functions rather than one long-running process: limits are per-instance, not globally shared
# across every concurrent function invocation. That's still a real improvement over the previous
# "no limiting at all" state (registration in particular had zero throttling), and swapping the
# storage backend to something shared (e.g. Redis via `storage_uri=`) is a config-only change
# later if abuse patterns show the per-instance limit isn't enough.
limiter = Limiter(key_func=client_ip)
