from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.catalog import Category, Product
from app.models.restaurant import RestaurantModifier
from app.modules.admin_features.service import get_effective_flags_for_tenant
from app.schemas.restaurant_modifiers import ModifierInput, ModifierSelections

FEATURES = {"addon": "restaurant_addons", "instruction": "restaurant_instructions"}


class ModifierError(Exception):
    def __init__(self, status_code: int, message: str):
        self.status_code = status_code
        self.message = message


def list_modifiers(db: Session, tenant_id: str, product: Product | None = None) -> list[RestaurantModifier]:
    flags = get_effective_flags_for_tenant(db, tenant_id)
    kinds = [kind for kind, feature in FEATURES.items() if flags.get(feature)]
    if not kinds:
        return []
    rows = list(db.scalars(select(RestaurantModifier).where(
        RestaurantModifier.tenant_id == tenant_id, RestaurantModifier.kind.in_(kinds),
    ).order_by(RestaurantModifier.name, RestaurantModifier.id)))
    if product is None:
        return rows
    return [row for row in rows if row.active and (
        product.id in row.product_ids or product.category_id in row.category_ids
    )]


def save_modifier(db: Session, tenant_id: str, body: ModifierInput, modifier_id: str | None = None) -> RestaurantModifier:
    if not get_effective_flags_for_tenant(db, tenant_id).get(FEATURES[body.kind]):
        raise ModifierError(402, "This restaurant option is disabled for this cafe.")
    categories, products = set(body.category_ids), set(body.product_ids)
    if not categories and not products:
        raise ModifierError(400, "Select an applicable category or product.")
    if categories != set(db.scalars(select(Category.id).where(Category.id.in_(categories), Category.tenant_id == tenant_id))):
        raise ModifierError(404, "Category not found.")
    if products != set(db.scalars(select(Product.id).where(Product.id.in_(products), Product.tenant_id == tenant_id, Product.deleted_at.is_(None)))):
        raise ModifierError(404, "Product not found.")
    choices = [choice.strip() for choice in body.choices]
    if body.kind == "instruction" and (body.rate or not choices or len({choice.casefold() for choice in choices}) != len(choices)
                                        or any(not choice or len(choice) > 120 for choice in choices)):
        raise ModifierError(400, "Enter distinct instruction options and leave the price at zero.")
    if body.kind == "addon" and (choices or body.allow_multiple or body.required):
        raise ModifierError(400, "Choice rules apply only to preparation instructions.")
    data = body.model_dump(exclude={"rate"}) | {"choices": choices, "rate": float(body.rate)}
    if modifier_id:
        row = db.scalar(select(RestaurantModifier).where(
            RestaurantModifier.id == modifier_id, RestaurantModifier.tenant_id == tenant_id,
        ).with_for_update())
        if row is None or row.kind != body.kind:
            raise ModifierError(404, "Restaurant option not found.")
        for field, value in data.items():
            setattr(row, field, value)
    else:
        row = RestaurantModifier(tenant_id=tenant_id, **data)
        db.add(row)
    db.commit()
    return row


def snapshot_options(supplied: ModifierSelections, eligible: list[RestaurantModifier], previous: dict | None) -> dict:
    snapshot = dict(previous or {})
    by_id = {option.id: option for option in eligible}
    if supplied.addons is not None:
        addons = []
        if len({extra.id for extra in supplied.addons}) != len(supplied.addons):
            raise ModifierError(400, "Select each add-on once.")
        for extra in supplied.addons:
            option = by_id.get(extra.id)
            if option is None or option.kind != "addon" or extra.quantity > option.max_quantity:
                raise ModifierError(400, "An add-on is unavailable or exceeds its quantity limit.")
            addons.append({"id": option.id, "name": option.name, "quantity": extra.quantity, "rate": option.rate})
        snapshot["addons"] = addons
    if supplied.instructions is not None:
        instructions = []
        if len({group.id for group in supplied.instructions}) != len(supplied.instructions):
            raise ModifierError(400, "Select each instruction group once.")
        for group in supplied.instructions:
            option = by_id.get(group.id)
            values = set(group.choices)
            if (option is None or option.kind != "instruction" or values - set(option.choices)
                    or (not option.allow_multiple and len(values) > 1)):
                raise ModifierError(400, "Choose valid preparation instructions for this item.")
            if values:
                instructions.append({"id": option.id, "name": option.name, "choices": [value for value in option.choices if value in values]})
        snapshot["instructions"] = instructions
    return snapshot


def resolve_selections(
    db: Session, tenant_id: str, product: Product, selections: ModifierSelections | None,
) -> dict | None:
    if selections is None:
        return None
    return snapshot_options(selections, list_modifiers(db, tenant_id, product), None) or None


def addon_unit_charge(snapshot: dict | None) -> float:
    return sum(extra["quantity"] * extra["rate"] for extra in (snapshot or {}).get("addons", []))


def kitchen_item_notes(fulfillment: str, snapshot: dict | None, note: str | None) -> str | None:
    data = snapshot or {}
    lines = ["PARCEL"] if fulfillment == "parcel" else []
    lines.extend(f"Extra {extra['name']} × {extra['quantity']} per item" for extra in data.get("addons", []))
    lines.extend(" / ".join(group["choices"]) for group in data.get("instructions", []))
    lines.extend(choice["label"] for choice in data.get("quick_instructions", []))
    if note:
        lines.append(note)
    return "\n".join(lines) or None
