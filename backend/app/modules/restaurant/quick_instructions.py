from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.settings import Settings
from app.modules.admin_features.service import get_effective_flags_for_tenant
from app.modules.restaurant.modifiers import ModifierError
from app.schemas.restaurant_modifiers import QuickInstructionInput


DEFAULT_INSTRUCTIONS = (
    ("no-sugar", "No Sugar"),
    ("low-sugar", "Low Sugar"),
    ("without-ice", "Without Ice"),
    ("extra-spicy", "Extra Spicy"),
    ("less-salt", "Less Salt"),
)


def _read(settings: Settings | None) -> list[dict]:
    configured = settings.kot_quick_instructions if settings else None
    if configured is not None:
        return list(configured)
    return [{"id": key, "label": label, "enabled": True} for key, label in DEFAULT_INSTRUCTIONS]


def get_config(db: Session, tenant_id: str, *, include_inactive: bool = False) -> dict:
    enabled = bool(get_effective_flags_for_tenant(db, tenant_id).get("kot_quick_instructions"))
    if not enabled:
        return {"enabled": False, "items": []}
    settings = db.scalar(select(Settings).where(Settings.tenant_id == tenant_id))
    return {"enabled": True, "items": [item for item in _read(settings) if include_inactive or item["enabled"]]}


def save_config(
    db: Session, tenant_id: str, instruction_id: str | None, payload: QuickInstructionInput | None,
) -> dict:
    settings = db.scalar(select(Settings).where(Settings.tenant_id == tenant_id).with_for_update())
    if settings is None:
        raise ModifierError(404, "Tenant settings not found.")
    items = _read(settings)
    if instruction_id is not None and not any(item["id"] == instruction_id for item in items):
        raise ModifierError(404, "Quick instruction not found.")
    if payload is None:
        items = [item for item in items if item["id"] != instruction_id]
    else:
        if any(item["id"] != instruction_id and item["label"].casefold() == payload.label.casefold() for item in items):
            raise ModifierError(409, "A quick instruction with this label already exists.")
        entry = {"id": instruction_id or str(uuid4()), **payload.model_dump()}
        if instruction_id is None:
            if len(items) >= 100:
                raise ModifierError(400, "Keep at most 100 quick instructions.")
            items.append(entry)
        else:
            items = [entry if item["id"] == instruction_id else item for item in items]
    settings.kot_quick_instructions = items
    db.commit()
    return {"enabled": True, "items": items}


def snapshot_choices(
    config: dict, ids: list[str], previous: dict | None,
) -> list[dict]:
    if not config["enabled"]:
        raise ModifierError(402, "KOT Quick Instructions is disabled. You can still enter a manual note.")
    if len(set(ids)) != len(ids):
        raise ModifierError(400, "Select each quick instruction once.")
    labels = {item["id"]: item["label"] for item in config["items"]}
    labels.update({item["id"]: item["label"] for item in (previous or {}).get("quick_instructions", [])})
    if any(key not in labels for key in ids):
        raise ModifierError(400, "A quick instruction is no longer available. Reopen the notes and choose again.")
    return [{"id": key, "label": labels[key]} for key in ids]
