"""Retain measured token counts with the private request usage record."""

import sqlalchemy as sa
from alembic import op

revision = "4c31ec76d2ba"
down_revision = "7fd930a61b2f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ai_assist_turns", sa.Column("provider_usage", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("ai_assist_turns", "provider_usage")
