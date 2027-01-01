from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, time, timedelta, timezone

from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from app.core.subscription_access import is_subscription_blocked
from app.core.tenant_time import tenant_zone
from app.core.timeutils import utc_now
from app.models.ai_assist import AiAssistTurn
from app.models.feature_flag import TenantFeatureFlag
from app.models.settings import Settings
from app.models.tenant import Tenant
from app.models.user import User
from app.modules.ai_assist.insights import daily_summary
from app.modules.ai_assist.template_import import SOURCES


TEMPLATE_RETENTION = timedelta(days=1)


def next_due(tenant: Tenant, at: str, after: datetime) -> datetime:
    local = after.astimezone(tenant_zone(tenant))
    candidate = datetime.combine(local.date(), time.fromisoformat(at), tzinfo=local.tzinfo)
    if candidate <= local:
        candidate += timedelta(days=1)
    return candidate.astimezone(timezone.utc)


def apply_schedule(row: Settings, tenant: Tenant, user: User, at: str | None) -> None:
    previous = row.ai_daily_summary or {}
    row.ai_daily_summary = {"recipient": user.id, "at": at,
                            "next_due": next_due(tenant, at, utc_now()).isoformat() if at else None,
                            "last_day": previous.get("last_day")}


def run_due(db: Session, permit: Callable[[Session, User], bool], now: datetime | None = None) -> dict[str, int]:
    now = now or utc_now()
    now_iso = now.astimezone(timezone.utc).isoformat()
    candidates = db.execute(select(Settings.id, Settings.tenant_id).where(
        Settings.ai_daily_summary["next_due"].as_string() <= now_iso,
    ).order_by(Settings.ai_daily_summary["next_due"].as_string(), Settings.id).limit(100)).all()
    delivered = skipped = 0
    for row_id, tenant_id in candidates:
        # Match the approval/usage lock order so a scheduled delivery shares the tenant quota.
        db.execute(update(TenantFeatureFlag).where(
            TenantFeatureFlag.tenant_id == tenant_id, TenantFeatureFlag.module_key.in_(["ai_assistance", "ai_assist_daily"]),
        ).values(updated_at=TenantFeatureFlag.updated_at))
        row = db.scalar(select(Settings).where(Settings.id == row_id).with_for_update().execution_options(populate_existing=True))
        current = row.ai_daily_summary if row else None
        if not current or not current.get("at") or not current.get("next_due") or current["next_due"] > now_iso:
            db.rollback()
            continue
        tenant, recipient = db.get(Tenant, row.tenant_id), db.get(User, current["recipient"])
        if not tenant:
            db.rollback()
            continue
        day = now.astimezone(tenant_zone(tenant)).date() - timedelta(days=1)
        can_deliver = (recipient and recipient.tenant_id == tenant.id and recipient.role == "owner"
                       and not is_subscription_blocked(row) and permit(db, recipient) and current.get("last_day") != day.isoformat())
        new = {**current, "next_due": next_due(tenant, current["at"], now).isoformat()}
        if can_deliver:
            new["last_day"] = day.isoformat()
        # The conditional update also makes delivery single-winner in local SQLite runs.
        changed = db.execute(update(Settings).where(Settings.id == row.id, Settings.updated_at == row.updated_at).values(ai_daily_summary=new)).rowcount
        if not changed:
            db.rollback()
            continue
        if can_deliver:
            db.add(AiAssistTurn(tenant_id=tenant.id, user_id=recipient.id, kind="daily", status="answered",
                                response=daily_summary(db, tenant, row.currency, day)))
            delivered += 1
        else:
            skipped += 1
        db.commit()
    return {"delivered": delivered, "skipped": skipped}


def expire_review_content(db: Session, now: datetime | None = None) -> int:
    """Clear expired response detail while retaining outcome, usage and dedupe metadata."""
    now = now or utc_now()
    old = db.scalars(select(AiAssistTurn).where(
        or_(AiAssistTurn.created_at < now - timedelta(days=30),
            and_(AiAssistTurn.kind.in_(list(SOURCES)), AiAssistTurn.created_at < now - TEMPLATE_RETENTION)),
        AiAssistTurn.response.is_not(None),
    ).order_by(AiAssistTurn.created_at).limit(200)).all()
    for turn in old:
        digest = (turn.proposal or {}).get("digest")
        turn.response = None
        turn.question = None
        turn.proposal = {"digest": digest} if digest and turn.status == "applied" else None
    db.commit()
    return len(old)
