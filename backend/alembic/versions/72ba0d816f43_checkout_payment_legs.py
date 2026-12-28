"""Store the recorded payment methods for split checkout."""

import sqlalchemy as sa
from alembic import op

revision = "72ba0d816f43"
down_revision = "7e56f9e3a186"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "invoice_payment_legs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("invoice_id", sa.String(36), sa.ForeignKey("invoices.id"), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("payment_method", sa.String(20), nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("payment_reference", sa.String(80), nullable=True),
        sa.CheckConstraint("amount > 0", name="ck_invoice_payment_leg_positive"),
        sa.UniqueConstraint("invoice_id", "position", name="uq_invoice_payment_leg_position"),
    )


def downgrade() -> None:
    op.drop_table("invoice_payment_legs")
