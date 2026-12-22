"""add billing layout and GST split

Revision ID: 8c3e5f1a2b47
Revises: 5d2c8e41a7b9
Create Date: 2026-12-18 12:00:00.000000

Two billing layouts, chosen per shop by RevGenAI in the admin portal:
- simple: today's billing screen, one Tax % for the bill (restaurants);
- multi_gst: every line taxed at its own product's GST rate, with CGST + SGST or IGST and
  GST-inclusive or exclusive prices (retail shops).

Adds settings.billing_layout and prices_include_tax, the customer's GSTIN and state, and the
GST split on invoices and their lines. Split amounts are exact decimals (NUMERIC(14,2)).

Additive with server defaults: every existing shop stays on 'simple', every existing bill has
no supply type and reads exactly as before. Nothing changes for a shop until an admin switches
it to Multiple GST billing.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '8c3e5f1a2b47'
down_revision: Union[str, Sequence[str], None] = '5d2c8e41a7b9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _money(name: str) -> sa.Column:
    return sa.Column(name, sa.Numeric(14, 2), nullable=False, server_default='0')


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('settings') as batch_op:
        batch_op.add_column(sa.Column('billing_layout', sa.String(length=20), nullable=False, server_default='simple'))
        batch_op.add_column(sa.Column('prices_include_tax', sa.Boolean(), nullable=False, server_default=sa.false()))
    with op.batch_alter_table('customers') as batch_op:
        batch_op.add_column(sa.Column('gstin', sa.String(length=15), nullable=True))
        batch_op.add_column(sa.Column('state_code', sa.String(length=2), nullable=True))
    with op.batch_alter_table('invoices') as batch_op:
        batch_op.add_column(sa.Column('supply_type', sa.String(length=10), nullable=True))
        batch_op.add_column(sa.Column('place_of_supply', sa.String(length=2), nullable=True))
        batch_op.add_column(sa.Column('customer_gstin', sa.String(length=15), nullable=True))
        batch_op.add_column(sa.Column('prices_include_tax', sa.Boolean(), nullable=False, server_default=sa.false()))
        batch_op.add_column(_money('cgst_amount'))
        batch_op.add_column(_money('sgst_amount'))
        batch_op.add_column(_money('igst_amount'))
    with op.batch_alter_table('invoice_items') as batch_op:
        batch_op.add_column(sa.Column('taxable_amount', sa.Numeric(14, 2), nullable=True))
        batch_op.add_column(_money('cgst_amount'))
        batch_op.add_column(_money('sgst_amount'))
        batch_op.add_column(_money('igst_amount'))


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('invoice_items') as batch_op:
        for name in ('igst_amount', 'sgst_amount', 'cgst_amount', 'taxable_amount'):
            batch_op.drop_column(name)
    with op.batch_alter_table('invoices') as batch_op:
        for name in ('igst_amount', 'sgst_amount', 'cgst_amount', 'prices_include_tax', 'customer_gstin', 'place_of_supply', 'supply_type'):
            batch_op.drop_column(name)
    with op.batch_alter_table('customers') as batch_op:
        batch_op.drop_column('state_code')
        batch_op.drop_column('gstin')
    with op.batch_alter_table('settings') as batch_op:
        batch_op.drop_column('prices_include_tax')
        batch_op.drop_column('billing_layout')
