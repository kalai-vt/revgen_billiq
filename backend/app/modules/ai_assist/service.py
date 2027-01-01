from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from decimal import Decimal
from math import isfinite
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.activity import ACTION_UPDATED, log_activity
from app.core.config import settings
from app.core.tenant_time import tenant_today
from app.core.timeutils import as_aware_utc, utc_now
from app.models.ai_assist import AiAssistTurn
from app.models.catalog import Product
from app.models.feature_flag import TenantFeatureFlag
from app.models.settings import Settings
from app.models.tenant import Tenant
from app.models.user import User
from app.modules.admin_features.service import get_effective_flags_for_tenant
from app.modules.ai_assist import insights, menu_import, receipt_import, schedule, template_import
from app.modules.ai_assist.provider import Intent, ProviderUsage, localize
from app.modules.analytics.service import get_kpis, resolve_window
from app.modules.catalog import service as catalog
from app.modules.settings import service as business_settings
from app.schemas.catalog import ProductUpdate
from app.schemas.settings import SettingsUpdate


MASTER = "ai_assistance"
CAPABILITIES = {kind: f"ai_assist_{kind}" for kind in (
    "search", "sales", "price", "parcel", "voice", "guide", "daily", "inventory", "outstanding", "quality", "report",
    "menu", "recommend", "import_products", "procurement", *template_import.SOURCES,
)}
CAPABILITIES["schedule"] = CAPABILITIES["daily"]
CAPABILITIES["bulk_price"] = CAPABILITIES["price"]
CAPABILITIES["parcel_enabled"] = CAPABILITIES["parcel"]
WRITES = {"price": "products", "bulk_price": "products", "parcel": "parcel_charges", "import_products": "products",
          "parcel_enabled": "parcel_charges", "procurement": "purchase_entries", "schedule": "reports_analytics"}
REFUSAL = "I’m BillIQ AI Assist. Please ask a question about BillIQ or your business data in BillIQ."
PROPOSAL_LIFETIME = timedelta(minutes=10)


def accessible(db: Session, user: User, kind: str | None = None) -> bool:
    if user.status != "active" or user.role not in {"owner", "manager"}:
        return False
    if kind in {"parcel", "parcel_enabled", "procurement", "schedule"} and user.role != "owner":
        return False
    tenant = db.get(Tenant, user.tenant_id)
    if not tenant or tenant.status != "active":
        return False
    flags = get_effective_flags_for_tenant(db, user.tenant_id)
    # Branch-level authorization is not implemented in the existing model.
    if not flags.get(MASTER) or flags.get("multi_branch"):
        return False
    if kind in CAPABILITIES and not flags.get(CAPABILITIES[kind]):
        return False
    if kind in template_import.SOURCES and not flags.get(template_import.SOURCES[kind]):
        return False
    if kind == "bulk_price" and not flags.get("categories"):
        return False
    if kind in WRITES:
        if not flags.get(WRITES[kind]):
            return False
        modules = [MASTER, CAPABILITIES[kind], WRITES[kind]]
        if db.scalar(select(TenantFeatureFlag.id).where(
            TenantFeatureFlag.tenant_id == user.tenant_id,
            TenantFeatureFlag.module_key.in_(modules),
            TenantFeatureFlag.access_level == "read_only",
        )):
            return False
    return True


def require_access(db: Session, user: User, kind: str | None = None) -> None:
    if not accessible(db, user, kind):
        raise HTTPException(status_code=403, detail="AI Assist or this action is unavailable for your account.")


def _lock_flags(db: Session, user: User, kind: str) -> None:
    """Serialize usage/approval against the explicit tenant switches in the same transaction."""
    keys = sorted({MASTER, CAPABILITIES.get(kind, MASTER), WRITES.get(kind, MASTER)})
    db.execute(update(TenantFeatureFlag).where(
        TenantFeatureFlag.tenant_id == user.tenant_id,
        TenantFeatureFlag.module_key.in_(keys),
    ).values(updated_at=TenantFeatureFlag.updated_at))
    db.expire_all()


def reserve_request(db: Session, user: User, kind: str, conversation_id: str | None = None) -> str:
    _lock_flags(db, user, kind)
    require_access(db, user, kind)
    usage = monthly_usage(db, user.tenant_id)
    if usage["used"] >= usage["limit"]:
        raise HTTPException(status_code=429, detail="This account has reached its monthly AI Assist limit.")
    if conversation_id and not db.scalar(select(AiAssistTurn.id).where(
        AiAssistTurn.tenant_id == user.tenant_id, AiAssistTurn.user_id == user.id,
        AiAssistTurn.conversation_id == conversation_id, AiAssistTurn.response.is_not(None),
        AiAssistTurn.created_at >= utc_now() - timedelta(days=30),
    ).limit(1)):
        raise HTTPException(status_code=404, detail="Conversation not found. Start a new chat.")
    chat = conversation_id or (str(uuid4()) if kind != "voice" else None)
    turn = AiAssistTurn(tenant_id=user.tenant_id, user_id=user.id, kind=kind, status="received", conversation_id=chat)
    db.add(turn)
    db.flush()
    turn_id = turn.id
    db.commit()
    return turn_id


def monthly_usage(db: Session, tenant_id: str) -> dict:
    month = utc_now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    rows = db.execute(select(AiAssistTurn.kind, func.count(AiAssistTurn.id)).where(
        AiAssistTurn.tenant_id == tenant_id, AiAssistTurn.created_at >= month,
    ).group_by(AiAssistTurn.kind)).all()
    by_kind = {kind: count for kind, count in rows}
    flag = db.scalar(select(TenantFeatureFlag).where(
        TenantFeatureFlag.tenant_id == tenant_id, TenantFeatureFlag.module_key == MASTER,
    ))
    config = flag.config if flag and isinstance(flag.config, dict) else {}
    limit = config.get("monthly_request_limit", settings.ai_monthly_request_limit)
    if type(limit) is not int or not 0 <= limit <= 100_000:
        limit = settings.ai_monthly_request_limit
    return {"month": month.date().isoformat(), "used": sum(by_kind.values()), "limit": limit, "capabilities": by_kind}


def admin_usage(db: Session, tenant_id: str) -> dict:
    recent = db.execute(select(AiAssistTurn.id, AiAssistTurn.kind, AiAssistTurn.status, AiAssistTurn.created_at).where(
        AiAssistTurn.tenant_id == tenant_id, AiAssistTurn.status.in_(("applied", "cancelled")),
    ).order_by(AiAssistTurn.created_at.desc(), AiAssistTurn.id).limit(20)).all()
    usage = monthly_usage(db, tenant_id)
    models: dict[str, dict[str, int]] = {}
    measured = db.scalars(select(AiAssistTurn.provider_usage).where(
        AiAssistTurn.tenant_id == tenant_id,
        AiAssistTurn.created_at >= datetime.fromisoformat(f"{usage['month']}T00:00:00+00:00"),
        AiAssistTurn.provider_usage.is_not(None),
    ).execution_options(yield_per=500))
    for request in measured:
        for entry in request:
            model = models.setdefault(entry["model"], {"calls": 0, "input_tokens": 0, "output_tokens": 0})
            model["calls"] += 1
            model["input_tokens"] += entry["input_tokens"]
            model["output_tokens"] += entry["output_tokens"]
    estimated = Decimal(0)
    priced_calls = 0
    for name, model in models.items():
        rates = settings.ai_model_token_rates_usd.get(name)
        if rates and all(isfinite(rate) and rate >= 0 for rate in rates):
            input_rate, output_rate = (Decimal(str(rate)) for rate in rates)
            estimated += (model["input_tokens"] * input_rate + model["output_tokens"] * output_rate) / 1_000_000
            priced_calls += model["calls"]
    estimate = float(estimated)
    provider_usage = {
        "models": models,
        "priced_calls": priced_calls,
        "estimated_cost_usd": round(estimate, 6) if priced_calls and isfinite(estimate) else None,
    }
    return {**usage, "provider_usage": provider_usage, "review_activity": [
        {"id": row.id, "capability": row.kind, "status": row.status, "requested_at": as_aware_utc(row.created_at).isoformat()}
        for row in recent
    ]}


def record_provider_usage(db: Session, user: User, turn_id: str, entries: list[ProviderUsage]) -> None:
    if entries:
        turn = _turn(db, user, turn_id)
        turn.provider_usage = [dict(entry) for entry in entries]
        db.commit()


def _turn(db: Session, user: User, turn_id: str) -> AiAssistTurn:
    turn = db.scalar(select(AiAssistTurn).where(
        AiAssistTurn.id == turn_id, AiAssistTurn.user_id == user.id, AiAssistTurn.tenant_id == user.tenant_id,
    ).execution_options(populate_existing=True))
    if not turn:
        raise HTTPException(status_code=404, detail="AI Assist request not found.")
    return turn


def _revision(row: Product | Settings | TenantFeatureFlag) -> str:
    return as_aware_utc(row.updated_at).isoformat()


def _permission_revision(db: Session, user: User, kind: str) -> dict[str, str]:
    return {flag.module_key: _revision(flag) for flag in db.scalars(select(TenantFeatureFlag).where(
        TenantFeatureFlag.tenant_id == user.tenant_id,
        TenantFeatureFlag.module_key.in_([MASTER, CAPABILITIES[kind], WRITES[kind]]),
    ))}


def _target(db: Session, user: User, kind: str, target_id: str, *, lock: bool = False) -> Product | Settings | None:
    if kind == "price":
        query = select(Product).where(
            Product.tenant_id == user.tenant_id, Product.id == target_id,
            Product.deleted_at.is_(None), Product.is_active.is_(True),
        )
    else:
        query = select(Settings).where(Settings.tenant_id == user.tenant_id, Settings.id == target_id)
    if lock:
        query = query.with_for_update()
    return db.scalar(query)


def _amount(value: str | None, maximum: Decimal) -> float:
    if not value or not re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,2})?", value) or Decimal(value) > maximum:
        raise HTTPException(status_code=422, detail="Enter one valid amount with up to two decimal places.")
    return float(Decimal(value))


def _report_response(db: Session, user: User, turn: AiAssistTurn, tenant: Tenant, currency: str, intent: Intent) -> dict:
    previous = None
    if intent.use_previous_report:
        if turn.conversation_id:
            entries = db.execute(select(AiAssistTurn.kind, AiAssistTurn.response).where(
                AiAssistTurn.tenant_id == user.tenant_id, AiAssistTurn.user_id == user.id,
                AiAssistTurn.conversation_id == turn.conversation_id, AiAssistTurn.kind.in_(("report", "sales")),
                AiAssistTurn.created_at >= utc_now() - timedelta(days=30),
                AiAssistTurn.id != turn.id, AiAssistTurn.response.is_not(None),
            ).order_by(AiAssistTurn.created_at.desc(), AiAssistTurn.id.desc()).limit(30))
            previous = next((entry["report_options"] for kind, entry in entries
                             if "report_options" in entry and accessible(db, user, kind)), None)
        if not previous:
            return {"message": "Run a sales or collections report in this chat first."}
        previous = insights.ReportScope.model_validate(previous)

    if bool(intent.date_from) != bool(intent.date_to):
        return {"message": "Enter both dates in YYYY-MM-DD format."}
    try:
        if intent.date_from and intent.date_to:
            start, end = date.fromisoformat(intent.date_from), date.fromisoformat(intent.date_to)
        elif previous and not intent.period:
            start, end = previous.start, previous.end
        else:
            start, end = insights.date_range(tenant, intent.period or "this_month")
        group = intent.group or (previous.group if previous else "day")
        if intent.payment and not intent.group:
            group = "payment"
        payment = intent.payment or (previous.payment if previous and group == "payment" else None)
        if payment and group != "payment":
            return {"message": "Choose a payment report to apply a payment-method filter."}
        chart = intent.chart or (previous.chart if previous and previous.group == group else None)
        scope = insights.ReportScope(start=start, end=end, group=group, chart=chart, payment=payment)
        reply = (insights.compare_report(db, tenant, currency, scope) if intent.compare_previous
                 else insights.report(db, tenant, currency, scope))
    except (ValueError, OverflowError, insights.analytics.AnalyticsError):
        return {"message": "Choose a valid date range of up to 366 days."}
    reply["table"]["note"] = f"{reply['table']['note']} Timezone: {tenant.timezone}."
    return {**reply, "report_options": scope.model_dump(mode="json"),
            "suggestions": ["Compare with previous period", "Same report by payment", "Same report by category"]
            if not intent.compare_previous else []}


def _build_proposal(db: Session, user: User, turn: AiAssistTurn, intent: Intent, currency: str) -> dict:
    if intent.kind == "price":
        key = (intent.product or "").strip().lower()
        rows = db.scalars(select(Product).where(
            Product.tenant_id == user.tenant_id, Product.deleted_at.is_(None), Product.is_active.is_(True),
            (func.lower(Product.name) == key) | (func.lower(Product.identifier_value) == key),
        ).limit(2)).all()
        if not key or len(rows) != 1:
            return {"message": "Enter one exact active product name or code. Use the code if names match."}
        row = rows[0]
        label, field, before = row.name, "Selling price", row.selling_price
        after = _amount(intent.amount, Decimal("99999999.99"))
    else:
        row = business_settings.get_settings(db, user.tenant_id)
        if not row:
            raise HTTPException(status_code=404, detail="Account settings not found.")
        label = "Account settings"
        if intent.kind == "parcel_enabled":
            field, before, after = "Parcel Charges", row.parcel_charge_enabled, not intent.pause
        else:
            field, before = "Charge per parcel", row.parcel_charge_amount
            after = _amount(intent.amount, Decimal("10000"))
    if before == after:
        return {"message": "The current value already matches your request."}
    expires_at = utc_now() + PROPOSAL_LIFETIME
    turn.proposal = {
        "target_id": row.id,
        "target_revision": _revision(row),
        "permission_revision": _permission_revision(db, user, intent.kind),
        "after": after,
        "expires_at": expires_at.isoformat(),
    }
    turn.status = "pending"
    if intent.kind == "parcel_enabled":
        return {"message": "Review the proposed setting change before confirming.", "setting": {
            "target": db.get(Tenant, user.tenant_id).company_name, "field": field,
            "before": "Enabled" if before else "Disabled", "after": "Enabled" if after else "Disabled",
            "effect": "Shows the optional parcel charge control on future bills." if after else
                      "Hides the parcel charge control on future bills.",
        }}
    return {"message": "Review the proposed change before confirming.", "review": {
        "target": label, "field": field, "before": before, "after": after, "currency": currency,
        "account": db.get(Tenant, user.tenant_id).company_name,
        "expires_at": expires_at.isoformat(),
        "effect": "Future orders" if intent.kind == "price" else "Future bills when parcel charges are applied",
    }}


def _reply(db: Session, user: User, turn: AiAssistTurn, intent: Intent) -> dict:
    if intent.kind == "unrelated":
        return {"message": REFUSAL}
    if intent.kind == "blocked":
        return {"message": "This action is unavailable. Ask for BillIQ help or choose a supported action."}
    if intent.kind in {"help", "clarify"}:
        examples = [("search", "Find coffee"), ("sales", "Last month's sales"), ("guide", "BillIQ guide"),
                    ("inventory", "Inventory health"), ("outstanding", "Overdue invoices"), ("daily", "Daily summary"),
                    ("quality", "Check data quality"), ("report", "Report by category last month"),
                    ("menu", "Menu performance"), ("recommend", "Recommend price for Coffee at 45%"),
                    ("schedule", "Daily summary at 20:00"),
                    ("price", "Price Coffee to 120"), ("parcel", "Parcel charge to 10"),
                    ("parcel_enabled", "Enable parcel charges")]
        message = "Choose an action to get started." if intent.kind == "help" else (
            "Could you clarify what you want to do in BillIQ? Try one of the available shortcuts."
        )
        return {"message": message,
                "suggestions": [example for kind, example in examples if accessible(db, user, kind)]}
    settings_row = business_settings.get_settings(db, user.tenant_id)
    currency = settings_row.currency if settings_row else "INR"
    if intent.kind == "schedule":
        if not settings_row or (not intent.schedule_at and not intent.pause):
            return {"message": "Specify a local time, for example Daily summary at 20:00, or Pause daily summary."}
        tenant = db.get(Tenant, user.tenant_id)
        at = None if intent.pause else intent.schedule_at
        current = (settings_row.ai_daily_summary or {}).get("at")
        if at == current:
            return {"message": "The daily summary schedule already matches your request."}
        expiry = (utc_now() + PROPOSAL_LIFETIME).isoformat()
        turn.proposal = {"target_id": settings_row.id, "target_revision": _revision(settings_row), "at": at,
                         "permission_revision": _permission_revision(db, user, "schedule"), "expires_at": expiry}
        turn.status = "pending"
        return {"message": "Review the daily summary schedule.", "setting": {
            "target": tenant.company_name, "field": "Daily summary schedule", "before": current or "Paused",
            "after": at or "Paused", "effect": f"In-app delivery of the previous day’s report in {tenant.timezone}.",
        }}
    if intent.kind in WRITES:
        return _build_proposal(db, user, turn, intent, currency)
    if intent.kind == "search":
        if not (intent.product or "").strip():
            return {"message": "Enter a product name or code to search."}
        if intent.in_stock and not get_effective_flags_for_tenant(db, user.tenant_id).get("inventory"):
            return {"message": "Stock availability is unavailable for this account."}
        rows, _ = catalog.list_products(
            db, user.tenant_id, q=intent.product, is_active=True, page=1, page_size=10, shortcuts=True,
            price_under=_amount(intent.amount, Decimal("99999999.99")) if intent.amount else None,
            in_stock=bool(intent.in_stock),
        )
        return {"message": "Matching products" if rows else "No matching products.", "items": [
            {"name": item.name, "code": item.identifier_value, "price": item.selling_price}
            for item in rows
        ], "currency": currency, "_source_flags": ["inventory"] if intent.in_stock else []}
    tenant = db.get(Tenant, user.tenant_id)
    if intent.kind == "guide":
        reply = insights.guide(intent.topic, get_effective_flags_for_tenant(db, tenant.id))
        if intent.topic and "steps" in reply:
            reply["_source_flags"] = [insights.GUIDES[intent.topic][0]]
        return reply
    if intent.kind == "inventory":
        return insights.inventory_health(db, tenant, intent.inactivity_days or 90)
    if intent.kind == "outstanding":
        return insights.outstanding(db, tenant, currency, intent.reference, intent.outstanding_filter)
    if intent.kind == "quality":
        inventory_allowed = bool(get_effective_flags_for_tenant(db, tenant.id).get("inventory"))
        return {**insights.quality(db, tenant, inventory_allowed, intent.quality_severity),
                "_source_flags": ["inventory"] if inventory_allowed else []}
    if intent.kind == "daily":
        day = tenant_today(tenant) - timedelta(days=1) if intent.period == "yesterday" else tenant_today(tenant)
        return insights.daily_summary(db, tenant, currency, day)
    if intent.kind == "report":
        return _report_response(db, user, turn, tenant, currency, intent)
    if intent.kind == "menu":
        return insights.menu(db, tenant, currency, intent.period or "this_month", intent.menu_ranking or "quantity")
    if intent.kind == "recommend":
        reply = insights.recommendation(db, tenant, currency, intent.product, intent.amount)
        if not accessible(db, user, "price"):
            reply.pop("suggestions", None)
        return reply
    if not intent.period:
        return {"message": "Choose today, yesterday, this month, or last month."}
    start, end = insights.date_range(tenant, intent.period)
    kpis = get_kpis(db, resolve_window(tenant, start, end))
    reply = {"message": "Sales summary", "sales": {
        "from": start.isoformat(), "to": end.isoformat(), "net_sales": kpis.net_sales,
        "orders": kpis.total_orders, "average_order": kpis.average_order_value,
        "currency": currency, "as_of": utc_now().isoformat(),
    }}
    if accessible(db, user, "report"):
        scope = insights.ReportScope(start=start, end=end, group="day")
        reply["report_options"] = scope.model_dump(mode="json")
        reply["suggestions"] = ["Same report by category", "Compare with previous period"]
    return reply


def public_turn(turn: AiAssistTurn) -> dict:
    response = dict(turn.response or {})
    response.pop("_source_flags", None)
    if turn.status == "applied":
        response["message"] = "Confirmed and saved."
    status = turn.status
    if status == "pending" and turn.proposal and datetime.fromisoformat(turn.proposal["expires_at"]) <= utc_now():
        status = "expired"
    created = as_aware_utc(turn.created_at).isoformat()
    return {
        "id": turn.id, "status": status, "created_at": created, **response,
        "conversation_id": turn.conversation_id, "question": turn.question, "question_at": created,
        "answered_at": as_aware_utc(turn.answered_at).isoformat() if turn.answered_at else created,
    }


def finish_turn(db: Session, user: User, turn_id: str, intent: Intent, message: str | None = None) -> dict:
    require_access(db, user, intent.kind)
    turn = _turn(db, user, turn_id)
    turn.kind = intent.kind
    if intent.kind not in {"unrelated", "blocked"}:
        turn.question = message
    turn.answered_at = utc_now()
    if intent.kind == "bulk_price":
        category, inputs = menu_import.price_batch(db, user.tenant_id, intent.product, intent.amount, intent.direction)
        return _save_menu_review(db, user, turn, f"{category} · {intent.direction} {intent.amount}%", turn.id, inputs)
    turn.status = "answered"
    turn.response = _reply(db, user, turn, intent)
    turn.response["message"] = localize(turn.response["message"], intent.locale)
    output = public_turn(turn)
    db.commit()
    return output


def recent_turns(db: Session, user: User) -> list[dict]:
    rows = db.scalars(select(AiAssistTurn).where(
        AiAssistTurn.tenant_id == user.tenant_id, AiAssistTurn.user_id == user.id,
        AiAssistTurn.response.is_not(None), AiAssistTurn.created_at >= utc_now() - timedelta(days=30),
    ).order_by(AiAssistTurn.created_at.desc()).limit(30))
    kinds: dict[str, bool] = {}
    output = []
    flags = get_effective_flags_for_tenant(db, user.tenant_id)
    for row in rows:
        if row.kind not in kinds:
            kinds[row.kind] = accessible(db, user, row.kind)
        if (kinds[row.kind] and all(flags.get(key) for key in row.response.get("_source_flags", []))
                and not _template_expired(row)):
            output.append(public_turn(row))
    return output


def confirm(db: Session, user: User, turn_id: str, revision: str | None = None) -> dict:
    turn = _turn(db, user, turn_id)
    if turn.kind not in WRITES or not turn.proposal:
        raise HTTPException(status_code=409, detail="This request has no change to confirm.")
    _lock_flags(db, user, turn.kind)
    turn = _turn(db, user, turn_id)
    require_access(db, user, turn.kind)
    if turn.status == "applied":
        return public_turn(turn)
    usage = monthly_usage(db, user.tenant_id)
    if usage["limit"] == 0 or usage["used"] > usage["limit"]:
        raise HTTPException(status_code=429, detail="This account has exceeded its monthly AI Assist limit.")
    if not turn.response or "expires_at" not in turn.proposal:
        raise HTTPException(status_code=409, detail="This review expired. Request a new review.")
    claimed = db.execute(update(AiAssistTurn).where(
        AiAssistTurn.id == turn.id, AiAssistTurn.status == "pending",
    ).values(status="applied")).rowcount
    proposal = turn.proposal
    if not claimed or datetime.fromisoformat(proposal["expires_at"]) <= utc_now():
        raise HTTPException(status_code=409, detail="This review expired or is no longer pending. Request a new review.")
    if proposal["permission_revision"] != _permission_revision(db, user, turn.kind):
        raise HTTPException(status_code=409, detail="Permissions changed. Request a new review.")
    if turn.kind in {"import_products", "bulk_price"}:
        preview = turn.response["import"]
        if revision != preview["revision"] or preview["blocked"] or not preview["ready"]:
            raise HTTPException(status_code=409, detail="Review and save the current valid import before confirming.")
        if _completed_document(db, user, turn.kind, proposal["digest"], exclude=turn.id):
            raise HTTPException(status_code=409, detail="This file has already been imported for the account.")
        turn.response = {**turn.response, "import_result": menu_import.apply(db, user, proposal)}
        output = public_turn(turn)
        db.commit()
        return output
    if turn.kind == "procurement":
        receipt = turn.response["purchase"]
        if revision != receipt["revision"] or not receipt["ready"]:
            raise HTTPException(status_code=409, detail="Review and save the current valid receipt before confirming.")
        if _completed_document(db, user, turn.kind, proposal["digest"], exclude=turn.id):
            raise HTTPException(status_code=409, detail="This file has already been received for the account.")
        turn.response = {**turn.response, "purchase_result": receipt_import.apply(db, user, receipt["receipt"], proposal["snapshot"])}
        output = public_turn(turn)
        db.commit()
        return output
    row = _target(db, user, turn.kind, proposal["target_id"], lock=True)
    if not row or _revision(row) != proposal["target_revision"]:
        raise HTTPException(status_code=409, detail="The record changed. Request a new review.")
    if turn.kind == "schedule":
        schedule.apply_schedule(row, db.get(Tenant, user.tenant_id), user, proposal["at"])
        log_activity(db, tenant_id=user.tenant_id, user_id=user.id, module="settings", action=ACTION_UPDATED,
                     description="Updated daily AI summary schedule", entity_type="Settings", entity_id=row.id)
    elif isinstance(row, Product):
        catalog.update_product(db, row, ProductUpdate(selling_price=proposal["after"]), user.id, commit=False)
    else:
        change = (SettingsUpdate(parcel_charge_enabled=proposal["after"]) if turn.kind == "parcel_enabled"
                  else SettingsUpdate(parcel_charge_amount=proposal["after"]))
        business_settings.update_settings(db, row, change, commit=False)
        log_activity(db, tenant_id=user.tenant_id, user_id=user.id, module="settings", action=ACTION_UPDATED,
                     description="Updated parcel settings via AI Assist", entity_type="Settings", entity_id=row.id)
    output = public_turn(turn)
    db.commit()
    return output


def cancel(db: Session, user: User, turn_id: str) -> dict:
    turn = _turn(db, user, turn_id)
    require_access(db, user, turn.kind)
    changed = db.execute(update(AiAssistTurn).where(
        AiAssistTurn.id == turn.id, AiAssistTurn.status == "pending",
    ).values(status="cancelled")).rowcount
    if not changed and turn.status != "cancelled":
        raise HTTPException(status_code=409, detail="This review is no longer pending.")
    output = public_turn(turn)
    db.commit()
    return output


def speech_text(db: Session, user: User, turn_id: str) -> str:
    turn = _turn(db, user, turn_id)
    _require_snapshot(db, user, turn)
    if not turn.response:
        raise HTTPException(status_code=404, detail="This reply is unavailable.")
    # Speak only the stored BillIQ summary. Reviews, identifiers and values remain on-screen.
    return public_turn(turn)["message"]


def report_snapshot(db: Session, user: User, turn_id: str) -> tuple[str, str, dict]:
    turn = _turn(db, user, turn_id)
    _require_snapshot(db, user, turn)
    if not turn.response or "table" not in turn.response:
        raise HTTPException(status_code=404, detail="This request has no exportable result.")
    return turn.kind, turn.response["message"], turn.response["table"]


def _template_expired(turn: AiAssistTurn) -> bool:
    return turn.kind in template_import.SOURCES and as_aware_utc(turn.created_at) < utc_now() - schedule.TEMPLATE_RETENTION


def finish_template_upload(db: Session, user: User, turn_id: str, kind: str, response: dict) -> dict:
    require_access(db, user, kind)
    turn = _turn(db, user, turn_id)
    turn.question = f"Review {template_import.SOURCES[kind]} import"
    turn.answered_at = utc_now()
    turn.status = "answered"
    turn.response = response
    output = public_turn(turn)
    db.commit()
    return output


def _require_snapshot(db: Session, user: User, turn: AiAssistTurn) -> None:
    require_access(db, user, turn.kind)
    if _template_expired(turn):
        raise HTTPException(status_code=404, detail="Upload the file again to prepare a new preview.")
    flags = get_effective_flags_for_tenant(db, user.tenant_id)
    if not all(flags.get(key) for key in (turn.response or {}).get("_source_flags", [])):
        raise HTTPException(status_code=403, detail="A source module is unavailable for this account.")


def _completed_document(db: Session, user: User, kind: str, digest: str, *, exclude: str | None = None) -> bool:
    return db.scalar(select(AiAssistTurn.id).where(
        AiAssistTurn.tenant_id == user.tenant_id, AiAssistTurn.kind == kind, AiAssistTurn.status == "applied",
        AiAssistTurn.proposal["digest"].as_string() == digest, AiAssistTurn.id != (exclude or ""),
    ).limit(1)) is not None


def _save_menu_review(db: Session, user: User, turn: AiAssistTurn, filename: str, digest: str, inputs: list[dict]) -> dict:
    if _completed_document(db, user, turn.kind, digest):
        raise HTTPException(status_code=409, detail="This file has already been imported for the account.")
    preview, operations = menu_import.review(db, user, inputs)
    expiry = (utc_now() + timedelta(hours=1)).isoformat()
    turn.proposal = {"inputs": preview["rows"], "digest": digest, "operations": operations, "expires_at": expiry,
                     "permission_revision": _permission_revision(db, user, turn.kind)}
    price_only = turn.kind == "bulk_price"
    turn.response = {"message": "Review the proposed price changes." if price_only else "Review the proposed menu import.",
                     "import": {**preview, "filename": filename, "expires_at": expiry, "price_only": price_only}}
    turn.status = "pending"
    output = public_turn(turn)
    db.commit()
    return output


def finish_menu_upload(db: Session, user: User, turn_id: str, filename: str, digest: str, inputs: list[dict]) -> dict:
    require_access(db, user, "import_products")
    turn = _turn(db, user, turn_id)
    turn.question = "Review menu import"
    turn.answered_at = utc_now()
    return _save_menu_review(db, user, turn, filename, digest, inputs)


def edit_menu_review(db: Session, user: User, turn_id: str, edit: menu_import.MenuReview) -> dict:
    turn = _turn(db, user, turn_id)
    if turn.kind not in {"import_products", "bulk_price"}:
        raise HTTPException(status_code=409, detail="This import is no longer open for review.")
    _lock_flags(db, user, turn.kind)
    turn = _turn(db, user, turn_id)
    require_access(db, user, turn.kind)
    if turn.status != "pending" or not turn.proposal:
        raise HTTPException(status_code=409, detail="This import is no longer open for review.")
    current = turn.response["import"]
    if edit.revision != current["revision"]:
        raise HTTPException(status_code=409, detail="The import review changed. Reload it before editing.")
    edits = {item.row: item for item in edit.rows}
    if len(edits) != len(edit.rows) or not edits.keys() <= {row["row"] for row in current["rows"]}:
        raise HTTPException(status_code=422, detail="The edit contains invalid row references.")
    if turn.kind == "bulk_price":
        for row in current["rows"]:
            if row["row"] in edits:
                edit_row = edits[row["row"]]
                values = edit_row.values.model_dump(exclude={"selling_price"})
                if values != {key: value for key, value in row["values"].items() if key != "selling_price"}:
                    raise HTTPException(status_code=422, detail="This review permits price edits only.")
                if edit_row.include:
                    _amount(edit_row.values.selling_price, Decimal("99999999.99"))
    inputs = [{**row, "values": edits[row["row"]].values.model_dump(), "include": edits[row["row"]].include}
              if row["row"] in edits else row for row in current["rows"]]
    return _save_menu_review(db, user, turn, current["filename"], turn.proposal["digest"], inputs)


def menu_template(db: Session, user: User, turn_id: str) -> bytes:
    turn = _turn(db, user, turn_id)
    if turn.kind not in {"import_products", "bulk_price"} or not turn.response:
        raise HTTPException(status_code=404, detail="Import review not found.")
    require_access(db, user, turn.kind)
    return menu_import.template(turn.response["import"]["rows"])


def save_purchase_review(db: Session, user: User, turn_id: str, receipt: receipt_import.Receipt, *,
                         filename: str | None = None, digest: str | None = None, revision: str | None = None) -> dict:
    _lock_flags(db, user, "procurement")
    require_access(db, user, "procurement")
    turn = _turn(db, user, turn_id)
    if turn.kind != "procurement" or turn.status not in {"received", "pending"}:
        raise HTTPException(status_code=409, detail="This receipt is no longer open for review.")
    if turn.status == "pending":
        current = turn.response["purchase"]
        if revision != current["revision"]:
            raise HTTPException(status_code=409, detail="The receipt changed. Reload the review before editing.")
        filename, digest = current["filename"], turn.proposal["digest"]
    else:
        turn.question = "Review purchase bill"
        turn.answered_at = utc_now()
    if not digest or not filename or _completed_document(db, user, "procurement", digest):
        raise HTTPException(status_code=409, detail="This document cannot be received again.")
    preview, snapshot = receipt_import.review(db, user, receipt)
    expiry = (utc_now() + timedelta(hours=1)).isoformat()
    turn.proposal = {"digest": digest, "snapshot": snapshot, "expires_at": expiry,
                     "permission_revision": _permission_revision(db, user, turn.kind)}
    turn.response = {"message": "Review the supplier invoice before receiving stock.",
                     "purchase": {**preview, "filename": filename, "expires_at": expiry}}
    turn.status = "pending"
    output = public_turn(turn)
    db.commit()
    return output


def allow_scheduled_summary(db: Session, user: User) -> bool:
    if not accessible(db, user, "daily"):
        return False
    usage = monthly_usage(db, user.tenant_id)
    return usage["used"] < usage["limit"]
