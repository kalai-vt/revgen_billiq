from __future__ import annotations

import importlib
import pkgutil

from sqlalchemy import Column, case, func, literal, or_, select
from sqlalchemy.orm import Session

import app.models as models_package
from app.core.db import Base
from app.models.commerce import CommerceProductMapping

from app.core.activity import ACTION_CREATED, ACTION_DELETED, ACTION_UPDATED, MODULE_PRODUCT, log_activity
from app.core.barcode import generate_ean13
from app.core.blob import UploadValidationError, upload_file
from app.core.limits import LimitExceededError, assert_feature, assert_under_limit, get_effective_limits, get_plan_config
from app.core.storage_usage import tenant_storage_bytes
from app.core.timeutils import utc_now
from app.core.notifications import TYPE_NEW_PRODUCT, create_notification
from app.models.catalog import Category, Product, ProductIdentifier
from app.models.inventory import Inventory
from app.models.settings import Settings
from app.modules.catalog.search import product_name_shortcut, product_search_pattern
from app.schemas.catalog import IdentifierItem, ProductCreate, ProductUpdate


class CatalogError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message


def _assert_barcode_available(db: Session, barcode: str | None, exclude_id: str | None = None) -> None:
    # Deliberately global, not tenant-scoped: a barcode (EAN/UPC) identifies a real physical
    # product, so it's meant to be unique platform-wide, not just within one tenant — see
    # test_barcode_uniqueness_is_global_across_tenants. The generic error message here never
    # names the other tenant's product (unlike check_duplicate's barcode_match below, which does
    # for the *same* tenant's own product and must not for a cross-tenant one).
    if not barcode:
        return
    query = db.query(Product).filter(Product.barcode == barcode, Product.deleted_at.is_(None))
    if exclude_id:
        query = query.filter(Product.id != exclude_id)
    if query.first():
        raise CatalogError(400, f"Barcode '{barcode}' is already assigned to another product")


def _assert_identifier_available(
    db: Session, tenant_id: str, value: str, exclude_id: str | None = None
) -> None:
    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
    if settings and not settings.require_unique_identifier:
        return

    primary_query = db.query(Product).filter(
        Product.tenant_id == tenant_id, Product.identifier_value == value, Product.deleted_at.is_(None)
    )
    if exclude_id:
        primary_query = primary_query.filter(Product.id != exclude_id)
    if primary_query.first():
        raise CatalogError(400, f"Identifier '{value}' is already used by another product")

    secondary_query = db.query(ProductIdentifier).filter(
        ProductIdentifier.tenant_id == tenant_id, ProductIdentifier.identifier_value == value
    )
    if exclude_id:
        secondary_query = secondary_query.filter(ProductIdentifier.product_id != exclude_id)
    if secondary_query.first():
        raise CatalogError(400, f"Identifier '{value}' is already used by another product")


def check_duplicate(
    db: Session,
    tenant_id: str,
    name: str | None,
    identifier_value: str | None,
    barcode: str | None,
    exclude_id: str | None = None,
) -> dict[str, Product | None]:
    name_match: Product | None = None
    if name and name.strip():
        query = db.query(Product).filter(
            Product.tenant_id == tenant_id,
            func.lower(Product.name) == name.strip().lower(),
            Product.deleted_at.is_(None),
        )
        if exclude_id:
            query = query.filter(Product.id != exclude_id)
        name_match = query.first()

    identifier_match: Product | None = None
    if identifier_value:
        settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
        if not settings or settings.require_unique_identifier:
            primary_query = db.query(Product).filter(
                Product.tenant_id == tenant_id,
                Product.identifier_value == identifier_value,
                Product.deleted_at.is_(None),
            )
            if exclude_id:
                primary_query = primary_query.filter(Product.id != exclude_id)
            identifier_match = primary_query.first()

            if not identifier_match:
                secondary_query = db.query(ProductIdentifier).filter(
                    ProductIdentifier.tenant_id == tenant_id,
                    ProductIdentifier.identifier_value == identifier_value,
                )
                if exclude_id:
                    secondary_query = secondary_query.filter(ProductIdentifier.product_id != exclude_id)
                secondary = secondary_query.first()
                if secondary:
                    identifier_match = db.get(Product, secondary.product_id)

    # Global, not tenant-scoped — mirrors _assert_barcode_available's uniqueness rule (a barcode
    # identifies a real physical product platform-wide). The router redacts this to a generic
    # "taken" signal when the match belongs to a different tenant, since the raw Product here may
    # not be this caller's own — see post_check_duplicate in catalog/router.py.
    barcode_match: Product | None = None
    if barcode:
        barcode_query = db.query(Product).filter(Product.barcode == barcode, Product.deleted_at.is_(None))
        if exclude_id:
            barcode_query = barcode_query.filter(Product.id != exclude_id)
        barcode_match = barcode_query.first()

    return {"name_match": name_match, "identifier_match": identifier_match, "barcode_match": barcode_match}


def _validate_custom_label(identifier_type: str, identifier_label: str | None) -> None:
    if identifier_type == "custom" and not (identifier_label and identifier_label.strip()):
        raise CatalogError(400, "A label is required when Identifier Type is Custom")


def _validate_identifiers(
    db: Session,
    tenant_id: str,
    identifier_type: str,
    identifier_label: str | None,
    identifier_value: str,
    additional_identifiers: list[IdentifierItem] | None,
    exclude_id: str | None = None,
) -> None:
    _validate_custom_label(identifier_type, identifier_label)
    _assert_identifier_available(db, tenant_id, identifier_value, exclude_id=exclude_id)

    if not additional_identifiers:
        return
    seen = {identifier_value}
    for item in additional_identifiers:
        _validate_custom_label(item.identifier_type, item.identifier_label)
        if item.identifier_value in seen:
            raise CatalogError(400, f"Identifier '{item.identifier_value}' is duplicated within this product")
        seen.add(item.identifier_value)
        _assert_identifier_available(db, tenant_id, item.identifier_value, exclude_id=exclude_id)


def _sync_additional_identifiers(
    db: Session, tenant_id: str, product_id: str, items: list[IdentifierItem]
) -> None:
    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
    if not settings or not settings.enable_multiple_identifiers:
        return
    db.query(ProductIdentifier).filter(ProductIdentifier.product_id == product_id).delete()
    for item in items:
        db.add(
            ProductIdentifier(
                tenant_id=tenant_id,
                product_id=product_id,
                identifier_type=item.identifier_type,
                identifier_label=item.identifier_label,
                identifier_value=item.identifier_value,
            )
        )


def _attach_category_names(db: Session, tenant_id: str, products: list[Product]) -> list[Product]:
    category_ids = {p.category_id for p in products if p.category_id}
    names_by_id: dict[str, str] = {}
    if category_ids:
        rows = (
            db.query(Category.id, Category.name)
            .filter(Category.tenant_id == tenant_id, Category.id.in_(category_ids))
            .all()
        )
        names_by_id = dict(rows)
    for product in products:
        product.category_name = names_by_id.get(product.category_id) if product.category_id else None  # type: ignore[attr-defined]
    return products


def _attach_additional_identifiers(db: Session, tenant_id: str, products: list[Product]) -> list[Product]:
    product_ids = [p.id for p in products]
    items_by_product: dict[str, list[ProductIdentifier]] = {}
    if product_ids:
        rows = (
            db.query(ProductIdentifier)
            .filter(ProductIdentifier.tenant_id == tenant_id, ProductIdentifier.product_id.in_(product_ids))
            .all()
        )
        for row in rows:
            items_by_product.setdefault(row.product_id, []).append(row)
    for product in products:
        product.additional_identifiers = items_by_product.get(product.id, [])  # type: ignore[attr-defined]
    return products


def _hydrate(db: Session, tenant_id: str, products: list[Product]) -> list[Product]:
    return _attach_additional_identifiers(db, tenant_id, _attach_category_names(db, tenant_id, products))


_SORTABLE_FIELDS = {
    "name": Product.name,
    "identifier_value": Product.identifier_value,
    "cost_price": Product.cost_price,
    "selling_price": Product.selling_price,
    "tax_rate_percent": Product.tax_rate_percent,
}


def list_products(
    db: Session,
    tenant_id: str,
    q: str | None = None,
    category_id: str | None = None,
    is_active: bool | None = None,
    page: int = 1,
    page_size: int = 20,
    sort_by: str = "name",
    sort_dir: str = "asc",
    shortcuts: bool = False,
    *,
    price_under: float | None = None,
    in_stock: bool = False,
) -> tuple[list[Product], int]:
    query = _filtered_products_query(
        db, tenant_id, q, category_id, is_active, shortcuts=shortcuts, include_secondary=True,
    )
    if price_under is not None:
        query = query.filter(Product.selling_price < price_under)
    if in_stock:
        query = query.filter(Product.id.in_(db.query(Inventory.product_id).filter(
            Inventory.tenant_id == tenant_id, Inventory.quantity > 0,
        )))
    total = query.order_by(None).with_entities(func.count(Product.id)).scalar() or 0
    sort_column = _SORTABLE_FIELDS.get(sort_by, Product.name)
    order = sort_column.asc() if sort_dir == "asc" else sort_column.desc()
    items = query.order_by(order, Product.id).offset((page - 1) * page_size).limit(page_size).all()
    return _hydrate(db, tenant_id, items), total


def _filtered_products_query(
    db: Session,
    tenant_id: str,
    q: str | None,
    category_id: str | None,
    is_active: bool | None,
    *,
    shortcuts: bool,
    include_secondary: bool,
):
    query = db.query(Product).filter(Product.tenant_id == tenant_id, Product.deleted_at.is_(None))
    if shortcuts and q:
        q = q.strip()
    if q:
        pattern = product_search_pattern(q) if shortcuts else f"%{q}%"
        escape = "\\" if shortcuts else None
        query = query.outerjoin(Category, Product.category_id == Category.id)
        conditions = [
            Product.name.ilike(pattern, escape=escape),
            Product.identifier_value.ilike(pattern, escape=escape),
            Product.barcode.ilike(pattern, escape=escape),
            Category.name.ilike(pattern, escape=escape),
        ]
        if include_secondary:
            settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
            if settings and settings.enable_multiple_identifiers:
                secondary_matches = db.query(ProductIdentifier.product_id).filter(
                    ProductIdentifier.tenant_id == tenant_id, ProductIdentifier.identifier_value.ilike(pattern, escape=escape)
                )
                conditions.append(Product.id.in_(secondary_matches))
        direct = or_(*conditions)
        shortcut = product_name_shortcut(Product.name, q) if shortcuts else None
        if shortcut is None:
            query = query.filter(direct)
        else:
            query = query.filter(or_(direct, shortcut)).order_by(case((direct, 0), else_=1))
    if category_id:
        query = query.filter(Product.category_id == category_id)
    if is_active is not None:
        query = query.filter(Product.is_active == is_active)
    return query


def list_products_for_export(
    db: Session, tenant_id: str, q: str | None = None, category_id: str | None = None, is_active: bool | None = None,
    *, shortcuts: bool = False,
) -> list[Product]:
    query = _filtered_products_query(
        db, tenant_id, q, category_id, is_active, shortcuts=shortcuts, include_secondary=shortcuts,
    )
    items = query.order_by(Product.name, Product.id).all()
    return _hydrate(db, tenant_id, items)


def create_product(
    db: Session, tenant_id: str, payload: ProductCreate, user_id: str | None = None, *, commit: bool = True
) -> Product:
    _assert_barcode_available(db, payload.barcode)

    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
    barcode = payload.barcode
    if barcode:
        # A user-supplied barcode is a deliberate ask — gate it behind the plan feature.
        assert_feature(db, tenant_id, "barcode_support")
    elif settings and settings.enable_barcode and get_plan_config(db, tenant_id)["features"]["barcode_support"]:
        # Auto-generation is a convenience, not something the user asked for — silently skip
        # it on plans without barcode support rather than failing the whole product creation.
        barcode = generate_ean13(db)

    _validate_identifiers(
        db,
        tenant_id,
        payload.identifier_type,
        payload.identifier_label,
        payload.identifier_value,
        payload.additional_identifiers,
    )

    product_count = (
        db.query(func.count(Product.id)).filter(Product.tenant_id == tenant_id, Product.deleted_at.is_(None)).scalar() or 0
    )
    assert_under_limit(db, tenant_id, "max_products", product_count)

    data = payload.model_dump(exclude={"additional_identifiers", "barcode"})
    product = Product(tenant_id=tenant_id, barcode=barcode, **data)
    db.add(product)
    db.flush()

    if payload.additional_identifiers is not None:
        _sync_additional_identifiers(db, tenant_id, product.id, payload.additional_identifiers)

    reorder_level = settings.default_low_stock_threshold if settings else 5.0
    db.add(Inventory(tenant_id=tenant_id, product_id=product.id, quantity=0.0, reorder_level=reorder_level))

    log_activity(
        db,
        tenant_id=tenant_id,
        user_id=user_id,
        module=MODULE_PRODUCT,
        action=ACTION_CREATED,
        description=f"Created product '{product.name}'",
        entity_type="Product",
        entity_id=product.id,
    )
    create_notification(
        db,
        tenant_id=tenant_id,
        type=TYPE_NEW_PRODUCT,
        title="New product added",
        message=f"'{product.name}' was added to your catalog.",
        entity_type="Product",
        entity_id=product.id,
    )

    if commit:
        db.commit()
        db.refresh(product)
        return _hydrate(db, tenant_id, [product])[0]
    db.flush()
    return product


def get_product(db: Session, tenant_id: str, product_id: str) -> Product | None:
    product = (
        db.query(Product)
        .filter(Product.tenant_id == tenant_id, Product.id == product_id, Product.deleted_at.is_(None))
        .first()
    )
    if not product:
        return None
    return _hydrate(db, tenant_id, [product])[0]


def update_product(
    db: Session, product: Product, payload: ProductUpdate, user_id: str | None = None, *, commit: bool = True
) -> Product:
    updates = payload.model_dump(exclude_unset=True, exclude={"additional_identifiers"})
    # Columns that can't be empty: an explicit null leaves them as they are.
    for field in ("unit", "track_expiry"):
        if field in updates and updates[field] is None:
            del updates[field]
    # The pack is one setting: changing or clearing either half sets both (the schema checked them).
    if "pack_label" in updates or "pack_size" in updates:
        updates["pack_label"] = payload.pack_label
        updates["pack_size"] = payload.pack_size
    if "barcode" in updates:
        _assert_barcode_available(db, updates["barcode"], exclude_id=product.id)
        if updates["barcode"]:
            assert_feature(db, product.tenant_id, "barcode_support")

    final_type = updates.get("identifier_type", product.identifier_type)
    final_label = updates.get("identifier_label", product.identifier_label)
    final_value = updates.get("identifier_value", product.identifier_value)
    additional = (
        payload.additional_identifiers if "additional_identifiers" in payload.model_fields_set else None
    )
    _validate_identifiers(
        db, product.tenant_id, final_type, final_label, final_value, additional, exclude_id=product.id
    )

    for field, value in updates.items():
        setattr(product, field, value)
    db.add(product)
    db.flush()

    if "additional_identifiers" in payload.model_fields_set:
        _sync_additional_identifiers(db, product.tenant_id, product.id, payload.additional_identifiers or [])

    log_activity(
        db,
        tenant_id=product.tenant_id,
        user_id=user_id,
        module=MODULE_PRODUCT,
        action=ACTION_UPDATED,
        description=f"Updated product '{product.name}'",
        entity_type="Product",
        entity_id=product.id,
    )

    if commit:
        db.commit()
        db.refresh(product)
        return _hydrate(db, product.tenant_id, [product])[0]
    return product


ALLOWED_PRODUCT_IMAGE_CONTENT_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MAX_PRODUCT_IMAGE_SIZE_BYTES = 2 * 1024 * 1024


def save_product_image(
    db: Session, product: Product, content: bytes, content_type: str, user_id: str | None = None
) -> Product:
    """Stores a product photo the same way the tenant logo is stored (Vercel Blob in production,
    local uploads/ in development) and records its size, so it counts toward the plan's storage
    limit. Raster formats only — no SVG, which can carry script."""
    if not content:
        raise CatalogError(400, "The image file is empty.")
    if content_type not in ALLOWED_PRODUCT_IMAGE_CONTENT_TYPES:
        raise CatalogError(400, "Unsupported image type. Use a JPEG, PNG or WebP photo.")
    if len(content) > MAX_PRODUCT_IMAGE_SIZE_BYTES:
        raise CatalogError(400, "The image must be smaller than 2MB.")

    limit_mb = get_effective_limits(db, product.tenant_id)["max_storage_mb"]
    if limit_mb is not None:
        # Replacing a photo frees the old one's bytes, so only the difference counts.
        used = tenant_storage_bytes(db, product.tenant_id) - (product.image_size_bytes or 0)
        if used + len(content) > limit_mb * 1024 * 1024:
            plan = get_plan_config(db, product.tenant_id)
            raise LimitExceededError(
                f"{plan['label']} plan storage limit reached ({limit_mb} MB). Remove unused images or upgrade your plan."
            )

    ext = ALLOWED_PRODUCT_IMAGE_CONTENT_TYPES[content_type]
    try:
        url = upload_file(
            f"products/{product.tenant_id}/{product.id}.{ext}",
            content,
            content_type,
            allowed_content_types=ALLOWED_PRODUCT_IMAGE_CONTENT_TYPES,
            max_size_bytes=MAX_PRODUCT_IMAGE_SIZE_BYTES,
        )
    except UploadValidationError as exc:
        raise CatalogError(400, exc.message) from exc

    # Cache-busting suffix, as for the logo: the path is stable per product, so a replaced photo
    # would otherwise keep showing the old one from every device's image cache.
    product.image_url = f"{url}?v={int(utc_now().timestamp())}"
    product.image_size_bytes = len(content)
    log_activity(
        db,
        tenant_id=product.tenant_id,
        user_id=user_id,
        module=MODULE_PRODUCT,
        action=ACTION_UPDATED,
        description=f"Updated the photo of '{product.name}'",
        entity_type="Product",
        entity_id=product.id,
    )
    db.commit()
    db.refresh(product)
    return _hydrate(db, product.tenant_id, [product])[0]


def remove_product_image(db: Session, product: Product, user_id: str | None = None) -> Product:
    if product.image_url:
        product.image_url = None
        product.image_size_bytes = None
        log_activity(
            db,
            tenant_id=product.tenant_id,
            user_id=user_id,
            module=MODULE_PRODUCT,
            action=ACTION_UPDATED,
            description=f"Removed the photo of '{product.name}'",
            entity_type="Product",
            entity_id=product.id,
        )
        db.commit()
        db.refresh(product)
    return _hydrate(db, product.tenant_id, [product])[0]


# Rows that belong to the product itself and go with it however it's deleted: its extra codes, its
# stock row, and its online-store mappings (a mapping left pointing at a deleted product would keep
# routing Swiggy/Zomato orders to it). Every other table that points at products is history.
_OWNED_BY_PRODUCT = frozenset({"product_identifiers", "inventory", "commerce_product_mappings"})
_history_columns: list[Column] | None = None


def _product_history_columns() -> list[Column]:
    """Every column outside _OWNED_BY_PRODUCT with a foreign key to products.id — read from the
    models themselves (all of them loaded first), so a table added later is covered without
    anyone remembering to list it here."""
    global _history_columns
    if _history_columns is None:
        for module in pkgutil.iter_modules(models_package.__path__):
            importlib.import_module(f"{models_package.__name__}.{module.name}")
        _history_columns = [
            fk.parent
            for table in Base.metadata.sorted_tables
            if table.name not in _OWNED_BY_PRODUCT
            for fk in table.foreign_keys
            if fk.column.table.name == Product.__tablename__ and fk.column.name == "id"
        ]
    return _history_columns


def _has_history(db: Session, product_id: str) -> bool:
    return any(
        db.execute(select(literal(1)).select_from(column.table).where(column == product_id).limit(1)).first()
        for column in _product_history_columns()
    )


def delete_product(db: Session, product: Product, user_id: str | None = None) -> bool:
    """Deletes a product. One that's on bills, returns, orders, purchases or stock history can't be
    erased without breaking those records (Postgres refuses: a foreign-key violation, which used
    to surface as a 500), so it's archived instead: hidden from every list, search and picker, its
    codes free to reuse, while those records keep resolving it. Returns True when archived."""
    archive = _has_history(db, product.id)
    log_activity(
        db,
        tenant_id=product.tenant_id,
        user_id=user_id,
        module=MODULE_PRODUCT,
        action=ACTION_DELETED,
        description=(
            f"Deleted product '{product.name}' (archived: it stays on past bills and reports)"
            if archive
            else f"Deleted product '{product.name}'"
        ),
        entity_type="Product",
        entity_id=product.id,
    )
    db.query(ProductIdentifier).filter(ProductIdentifier.product_id == product.id).delete()
    db.query(Inventory).filter(Inventory.product_id == product.id).delete()
    db.query(CommerceProductMapping).filter(CommerceProductMapping.product_id == product.id).delete()
    if archive:
        product.deleted_at = utc_now()
        product.is_active = False
        # The photo is only for menu tiles; dropping it releases its share of the storage limit.
        product.image_url = None
        product.image_size_bytes = None
    else:
        db.delete(product)
    db.commit()
    return archive
