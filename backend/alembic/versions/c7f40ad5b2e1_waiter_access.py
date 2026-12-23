"""Add per-order waiter attribution and platform-bound waiter sessions."""

from alembic import op
import sqlalchemy as sa

revision = "c7f40ad5b2e1"
down_revision = "b4c96a5d2387"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("refresh_tokens", sa.Column("waiter_platform", sa.String(8), nullable=True))
    op.add_column("users", sa.Column("waiter_session_version", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("users", sa.Column("can_view_waiter_reports", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("settings", sa.Column("waiter_checkout_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    for table in ("restaurant_orders", "invoices"):
        with op.batch_alter_table(table) as batch:
            batch.add_column(sa.Column("waiter_id", sa.String(36), nullable=True))
            batch.create_foreign_key(f"fk_{table}_waiter_id", "users", ["waiter_id"], ["id"])
            batch.create_index(f"ix_{table}_waiter_id", ["waiter_id"])


def downgrade() -> None:
    for table in ("invoices", "restaurant_orders"):
        with op.batch_alter_table(table) as batch:
            batch.drop_index(f"ix_{table}_waiter_id")
            batch.drop_constraint(f"fk_{table}_waiter_id", type_="foreignkey")
            batch.drop_column("waiter_id")
    for table, column in (
        ("settings", "waiter_checkout_enabled"), ("users", "can_view_waiter_reports"), ("users", "waiter_session_version"),
        ("refresh_tokens", "waiter_platform"),
    ):
        with op.batch_alter_table(table) as batch:
            batch.drop_column(column)
