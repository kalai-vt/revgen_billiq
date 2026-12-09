"""set tenant business types

Revision ID: 37f306526fae
Revises: fbebb25e34b1
Create Date: 2026-12-09 12:00:00.000000

Every tenant gets a business type (tenants.industry, see app/core/business_types.py), which now
decides the apps' wording (Menu vs Products) and whether restaurant-only modules can be on.

Nothing set it before, so existing tenants are classified by what they actually use: a tenant
with the Restaurant module switched on becomes a restaurant (nothing it has today goes away);
everyone else becomes a retail shop. A value that isn't one of the known types is treated the
same way as an empty one.

Data only, no schema change. Downgrade leaves the values in place: the column existed before and
older code ignores it.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '37f306526fae'
down_revision: Union[str, Sequence[str], None] = 'fbebb25e34b1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Frozen copy of app/core/business_types.py's keys at the time of this migration.
_KNOWN_TYPES = ("restaurant", "retail")


def upgrade() -> None:
    conn = op.get_bind()
    known = ", ".join(f"'{key}'" for key in _KNOWN_TYPES)
    unset = f"(industry IS NULL OR industry NOT IN ({known}))"
    conn.execute(
        sa.text(
            f"UPDATE tenants SET industry = 'restaurant' WHERE {unset} AND id IN ("
            "SELECT tenant_id FROM tenant_feature_flags WHERE module_key = 'restaurant' AND status = 'enabled')"
        )
    )
    conn.execute(sa.text(f"UPDATE tenants SET industry = 'retail' WHERE {unset}"))


def downgrade() -> None:
    pass
