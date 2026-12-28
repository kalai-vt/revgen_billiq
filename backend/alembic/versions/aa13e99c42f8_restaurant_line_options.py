"""Add restaurant item fulfillment and modifier snapshots."""

import sqlalchemy as sa
from alembic import op

revision = "aa13e99c42f8"
down_revision = "b81a3a2037e5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "restaurant_modifiers",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(36), sa.ForeignKey("tenants.id"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("rate", sa.Numeric(14, 2), nullable=False),
        sa.Column("max_quantity", sa.Integer(), nullable=False),
        sa.Column("category_ids", sa.JSON(), nullable=False),
        sa.Column("product_ids", sa.JSON(), nullable=False),
        sa.Column("choices", sa.JSON(), nullable=False),
        sa.Column("allow_multiple", sa.Boolean(), nullable=False),
        sa.Column("required", sa.Boolean(), nullable=False),
    )
    op.create_index("ix_restaurant_modifiers_tenant", "restaurant_modifiers", ["tenant_id"])
    op.add_column("restaurant_orders", sa.Column("parcel_count_overridden", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("restaurant_order_items", sa.Column("fulfillment_mode", sa.String(12), nullable=True))
    op.add_column("restaurant_order_items", sa.Column("modifier_snapshot", sa.JSON(), nullable=True))
    op.add_column("invoice_items", sa.Column("restaurant_snapshot", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("invoice_items", "restaurant_snapshot")
    op.drop_column("restaurant_order_items", "modifier_snapshot")
    op.drop_column("restaurant_order_items", "fulfillment_mode")
    op.drop_column("restaurant_orders", "parcel_count_overridden")
    op.drop_table("restaurant_modifiers")
