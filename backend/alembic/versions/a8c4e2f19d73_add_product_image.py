"""add product image

Revision ID: a8c4e2f19d73
Revises: f1a6c3d80b95
Create Date: 2026-12-07 10:00:00.000000

An optional photo per product, shown on menu tiles in the Android POS app. Both columns are
nullable and additive: existing products simply have no image, and nothing that reads products
today changes. The size is recorded at upload time so it counts toward the tenant's storage limit
the same way avatars and the logo already do (billing_plans/service.py).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a8c4e2f19d73'
down_revision: Union[str, Sequence[str], None] = 'f1a6c3d80b95'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('products') as batch_op:
        batch_op.add_column(sa.Column('image_url', sa.String(length=500), nullable=True))
        batch_op.add_column(sa.Column('image_size_bytes', sa.Integer(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('products') as batch_op:
        batch_op.drop_column('image_size_bytes')
        batch_op.drop_column('image_url')
