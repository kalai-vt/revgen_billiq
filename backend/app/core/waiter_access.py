"""Waiter availability for a tenant's selected BillIQ application."""

from sqlalchemy.orm import Session

WAITER_FLAGS = {"web": "waiter_web", "android": "waiter_android"}
WAITER_DISABLED = "Waiter access is disabled on this platform. Contact your cafe owner."


def waiter_flags(db: Session, tenant_id: str) -> dict[str, bool]:
    from app.modules.admin_features.service import get_effective_flags_for_tenant

    flags = get_effective_flags_for_tenant(db, tenant_id)
    return {platform: bool(flags.get(key)) for platform, key in WAITER_FLAGS.items()}
