"""Persist kitchen cancellation tickets and quantity history."""

import sqlalchemy as sa
from alembic import op

revision = "b81a3a2037e5"
down_revision = "72ba0d816f43"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("restaurant_order_items", sa.Column("cancelled_quantity", sa.Float(), nullable=False, server_default="0"))
    with op.batch_alter_table("kots") as batch:
        batch.add_column(sa.Column("parent_kot_id", sa.String(36), nullable=True))
        batch.add_column(sa.Column("request_key", sa.String(64), nullable=True))
        batch.create_foreign_key("fk_kot_parent", "kots", ["parent_kot_id"], ["id"])


def downgrade() -> None:
    with op.batch_alter_table("kots") as batch:
        batch.drop_constraint("fk_kot_parent", type_="foreignkey")
        batch.drop_column("request_key")
        batch.drop_column("parent_kot_id")
    op.drop_column("restaurant_order_items", "cancelled_quantity")
