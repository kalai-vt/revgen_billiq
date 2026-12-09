"""add product units and stock batches with expiry

Revision ID: 5d2c8e41a7b9
Revises: 37f306526fae
Create Date: 2026-12-10 10:00:00.000000

Two modules for shops like a fertiliser store:
- Units & Loose Items: a product is sold in a unit (pcs, kg, litre...) with an optional pack
  ("Bag" of 45 kg). Bills snapshot the unit.
- Batch & Expiry: products that track expiry keep their stock in batches by expiry date
  (stock_batches); every stock movement records the batches it touched; purchase lines and
  inventory import rows carry the expiry of the stock they add; the shop is alerted
  expiry_alert_days before a batch expires.

Additive with server defaults: every existing product is "pcs" with no pack and doesn't track
expiry, every existing bill line reads as pcs, and no batches exist until a product starts
tracking expiry. Nothing changes for a shop until an admin turns the modules on.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '5d2c8e41a7b9'
down_revision: Union[str, Sequence[str], None] = '37f306526fae'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    with op.batch_alter_table('products') as batch_op:
        batch_op.add_column(sa.Column('unit', sa.String(length=20), nullable=False, server_default='pcs'))
        batch_op.add_column(sa.Column('pack_label', sa.String(length=30), nullable=True))
        batch_op.add_column(sa.Column('pack_size', sa.Float(), nullable=True))
        batch_op.add_column(sa.Column('track_expiry', sa.Boolean(), nullable=False, server_default=sa.false()))
    with op.batch_alter_table('invoice_items') as batch_op:
        batch_op.add_column(sa.Column('unit', sa.String(length=20), nullable=True))
    with op.batch_alter_table('settings') as batch_op:
        batch_op.add_column(sa.Column('expiry_alert_days', sa.Integer(), nullable=False, server_default='15'))
    with op.batch_alter_table('stock_history') as batch_op:
        batch_op.add_column(sa.Column('batch_movements', sa.JSON(), nullable=True))
    with op.batch_alter_table('purchase_entry_items') as batch_op:
        batch_op.add_column(sa.Column('expiry_date', sa.Date(), nullable=True))
    with op.batch_alter_table('inventory_import_rows') as batch_op:
        batch_op.add_column(sa.Column('expiry_date', sa.Date(), nullable=True))
    with op.batch_alter_table('product_import_rows') as batch_op:
        batch_op.add_column(sa.Column('unit', sa.String(length=20), nullable=True))
        batch_op.add_column(sa.Column('track_expiry', sa.Boolean(), nullable=True))

    op.create_table(
        'stock_batches',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('tenant_id', sa.String(length=36), nullable=False),
        sa.Column('product_id', sa.String(length=36), nullable=False),
        sa.Column('expiry_date', sa.Date(), nullable=True),
        sa.Column('quantity', sa.Float(), nullable=False, server_default='0'),
        sa.Column('received_quantity', sa.Float(), nullable=False, server_default='0'),
        sa.Column('alerted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id']),
        sa.ForeignKeyConstraint(['product_id'], ['products.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_stock_batches_tenant_id'), 'stock_batches', ['tenant_id'], unique=False)
    op.create_index(op.f('ix_stock_batches_product_id'), 'stock_batches', ['product_id'], unique=False)
    op.create_index(op.f('ix_stock_batches_expiry_date'), 'stock_batches', ['expiry_date'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_stock_batches_expiry_date'), table_name='stock_batches')
    op.drop_index(op.f('ix_stock_batches_product_id'), table_name='stock_batches')
    op.drop_index(op.f('ix_stock_batches_tenant_id'), table_name='stock_batches')
    op.drop_table('stock_batches')
    with op.batch_alter_table('product_import_rows') as batch_op:
        batch_op.drop_column('track_expiry')
        batch_op.drop_column('unit')
    with op.batch_alter_table('inventory_import_rows') as batch_op:
        batch_op.drop_column('expiry_date')
    with op.batch_alter_table('purchase_entry_items') as batch_op:
        batch_op.drop_column('expiry_date')
    with op.batch_alter_table('stock_history') as batch_op:
        batch_op.drop_column('batch_movements')
    with op.batch_alter_table('settings') as batch_op:
        batch_op.drop_column('expiry_alert_days')
    with op.batch_alter_table('invoice_items') as batch_op:
        batch_op.drop_column('unit')
    with op.batch_alter_table('products') as batch_op:
        batch_op.drop_column('track_expiry')
        batch_op.drop_column('pack_size')
        batch_op.drop_column('pack_label')
        batch_op.drop_column('unit')
