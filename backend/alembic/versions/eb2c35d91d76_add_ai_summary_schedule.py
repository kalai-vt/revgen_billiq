"""Store the tenant's explicitly confirmed AI summary schedule."""

import sqlalchemy as sa
from alembic import op

revision = "eb2c35d91d76"
down_revision = "ed5a71c3b401"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("settings", sa.Column("ai_daily_summary", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("settings", "ai_daily_summary")
