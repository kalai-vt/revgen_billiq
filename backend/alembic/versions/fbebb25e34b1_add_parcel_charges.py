"""add parcel charges

Revision ID: fbebb25e34b1
Revises: cf06f3bafe3b
Create Date: 2026-12-09 10:00:00.000000

A shop-wide parcel (takeaway packing) charge: the owner turns it on with a per-parcel amount, and
checkout adds parcel_count × that amount after tax, untaxed. The invoice keeps the count and the
charged amount, so a later change to the setting never rewrites old bills.

Additive with server defaults: every existing shop starts with it off, and every existing invoice
reads as 0 parcels / 0.00.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'fbebb25e34b1'
down_revision: Union[str, Sequence[str], None] = 'cf06f3bafe3b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('settings') as batch_op:
        batch_op.add_column(sa.Column('parcel_charge_enabled', sa.Boolean(), nullable=False, server_default=sa.false()))
        batch_op.add_column(sa.Column('parcel_charge_amount', sa.Float(), nullable=False, server_default='0'))
    with op.batch_alter_table('invoices') as batch_op:
        batch_op.add_column(sa.Column('parcel_count', sa.Integer(), nullable=False, server_default='0'))
        batch_op.add_column(sa.Column('parcel_charge', sa.Float(), nullable=False, server_default='0'))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('invoices') as batch_op:
        batch_op.drop_column('parcel_charge')
        batch_op.drop_column('parcel_count')
    with op.batch_alter_table('settings') as batch_op:
        batch_op.drop_column('parcel_charge_amount')
        batch_op.drop_column('parcel_charge_enabled')
