"""add product deleted_at

Revision ID: cf06f3bafe3b
Revises: a8c4e2f19d73
Create Date: 2026-12-08 15:00:00.000000

Deleting a product that's already on bills used to fail with a foreign-key error (500): invoice
lines, returns, table orders, purchases and stock history all point at it. Such a product is now
archived instead — `deleted_at` is set and every list, search and picker skips it, while old
records keep resolving it. Nullable and additive: every existing product stays as it is.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'cf06f3bafe3b'
down_revision: Union[str, Sequence[str], None] = 'a8c4e2f19d73'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('products') as batch_op:
        batch_op.add_column(sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('products') as batch_op:
        batch_op.drop_column('deleted_at')
