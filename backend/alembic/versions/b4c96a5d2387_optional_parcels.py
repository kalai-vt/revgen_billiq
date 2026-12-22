"""Persist optional parcel selections and the rate charged on completed bills."""

from alembic import op
import sqlalchemy as sa

revision = "b4c96a5d2387"
down_revision = "8c3e5f1a2b47"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("held_bills", sa.Column("parcel_count", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("invoices", sa.Column("parcel_rate", sa.Float(), nullable=False, server_default="0"))
    op.execute("UPDATE invoices SET parcel_rate = parcel_charge * 1.0 / parcel_count WHERE parcel_count > 0")
    op.add_column("restaurant_orders", sa.Column("parcel_count", sa.Integer(), nullable=False, server_default="0"))
    for field in ("parcel_rate", "parcel_charge"):
        op.add_column("restaurant_orders", sa.Column(field, sa.Float(), nullable=False, server_default="0"))
    op.execute("""
        UPDATE restaurant_orders SET (parcel_count, parcel_rate, parcel_charge) = (
            SELECT parcel_count, parcel_rate, parcel_charge FROM invoices
            WHERE invoices.id = restaurant_orders.invoice_id
        ) WHERE invoice_id IN (SELECT id FROM invoices WHERE parcel_count > 0)
    """)


def downgrade() -> None:
    with op.batch_alter_table("restaurant_orders") as batch:
        for field in ("parcel_charge", "parcel_rate", "parcel_count"):
            batch.drop_column(field)
    with op.batch_alter_table("invoices") as batch:
        batch.drop_column("parcel_rate")
    with op.batch_alter_table("held_bills") as batch:
        batch.drop_column("parcel_count")
