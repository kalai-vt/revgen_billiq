"""Record when a takeaway order is held."""

import sqlalchemy as sa
from alembic import op

revision = "7e56f9e3a186"
down_revision = "24ed7a919c44"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("restaurant_orders", sa.Column("held_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("restaurant_orders", sa.Column("checkout_draft", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("restaurant_orders", "checkout_draft")
    op.drop_column("restaurant_orders", "held_at")
