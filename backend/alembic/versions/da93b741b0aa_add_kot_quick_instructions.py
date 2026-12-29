"""Store tenant kitchen note presets."""

import sqlalchemy as sa
from alembic import op

revision = "da93b741b0aa"
down_revision = "aa13e99c42f8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("settings", sa.Column("kot_quick_instructions", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("settings", "kot_quick_instructions")
