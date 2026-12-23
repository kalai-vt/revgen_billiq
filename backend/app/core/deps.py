from __future__ import annotations

from collections.abc import Callable
import re
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import decode_access_token
from app.core.subscription_access import enforce_subscription_access
from app.core.timeutils import as_aware_utc
from app.core.waiter_access import WAITER_DISABLED, waiter_flags
from app.models.settings import Settings
from app.models.tenant import Tenant
from app.models.user import User


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    auth_header = request.headers.get("authorization") or request.headers.get("Authorization")
    if not auth_header or not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")

    token = auth_header.split(" ", 1)[1]
    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    user = db.get(User, payload["sub"])
    if not user or user.status != "active":
        raise HTTPException(status_code=401, detail="User not found")

    # A tenant suspended by RevGenIQ staff must lose access immediately, even mid-session —
    # not just be blocked from a fresh login — so this is checked on every request, not only
    # in the login flow.
    tenant = db.get(Tenant, user.tenant_id)
    if not tenant or tenant.status != "active":
        raise HTTPException(status_code=403, detail="This account has been suspended. Please contact support.")

    # Billing-level check, distinct from the account-level one above: a tenant can be
    # Tenant.status == "active" (RevGenIQ staff hasn't suspended the account) while their
    # *subscription* is suspended/expired/cancelled or their trial has run out. Exempts
    # /api/auth, /api/billing, /api/health, /api/modules — see subscription_access.py.
    settings_row = db.query(Settings).filter(Settings.tenant_id == user.tenant_id).first()
    if settings_row:
        enforce_subscription_access(db, settings_row, request.url.path)

    if user.session_invalidated_at is not None and payload.get("iat") is not None:
        issued_at = datetime.fromtimestamp(payload["iat"], tz=timezone.utc)
        # JWT `iat` is truncated to whole seconds, while session_invalidated_at keeps
        # microsecond precision — flooring it to the second before comparing avoids spuriously
        # rejecting a token minted in the same wall-clock second as the invalidation (which
        # matters here since change-password sets session_invalidated_at and mints a fresh
        # token moments apart, often within the same second).
        invalidated_at = as_aware_utc(user.session_invalidated_at).replace(microsecond=0)
        if issued_at < invalidated_at:
            raise HTTPException(status_code=401, detail="Session expired, please log in again")

    if user.role == "waiter":
        if payload.get("waiter_version") != user.waiter_session_version:
            raise HTTPException(status_code=401, detail="Session expired, please log in again")
        platform = payload.get("waiter_platform")
        if not isinstance(platform, str) or not waiter_flags(db, user.tenant_id).get(platform):
            raise HTTPException(status_code=401, detail=WAITER_DISABLED)
        request.state.waiter_platform = platform
        path = request.url.path
        profile = path in {"/api/auth/me", "/api/auth/change-password"}
        print_read = request.method == "GET" and (
            path in {"/api/settings/business-preferences", "/api/settings/branding",
                     "/api/invoice-templates/defaults", "/api/v1/promotion/config",
                     "/api/printing/qz-certificate"}
            or re.fullmatch(r"/api/invoices/[^/]+(?:/pdf)?", path)
        )
        print_session = request.method == "POST" and path in {
            "/api/printing/agent/session-token", "/api/printing/qz-sign",
        }
        if not (path.startswith("/api/waiter/") or profile or print_read or print_session):
            raise HTTPException(status_code=403, detail="This feature is not available to waiter accounts.")
    return user


def require_role(*roles: str) -> Callable[..., User]:
    def dependency(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in roles:
            raise HTTPException(status_code=403, detail=f"Requires role: {', '.join(roles)}")
        return current_user

    return dependency
