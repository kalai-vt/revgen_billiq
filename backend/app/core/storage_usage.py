from __future__ import annotations

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.catalog import Product
from app.models.settings import Settings
from app.models.user import User


def tenant_storage_bytes(db: Session, tenant_id: str) -> int:
    """Bytes of uploaded files a tenant is using: user avatars, the logo and product images.

    Each upload records its real size when it's stored (auth/service.py::save_avatar,
    settings/service.py::save_logo, catalog/service.py::save_product_image), and this sums them
    live rather than keeping a running counter, so the figure can't drift. Used both to show usage
    (billing_plans/service.py) and to enforce the plan's storage limit on new uploads.
    """
    avatar_bytes = (
        db.query(func.coalesce(func.sum(User.avatar_size_bytes), 0)).filter(User.tenant_id == tenant_id).scalar() or 0
    )
    product_image_bytes = (
        db.query(func.coalesce(func.sum(Product.image_size_bytes), 0)).filter(Product.tenant_id == tenant_id).scalar()
        or 0
    )
    settings = db.query(Settings).filter(Settings.tenant_id == tenant_id).first()
    logo_bytes = settings.logo_size_bytes if settings and settings.logo_size_bytes else 0
    return int(avatar_bytes) + int(product_image_bytes) + int(logo_bytes)
