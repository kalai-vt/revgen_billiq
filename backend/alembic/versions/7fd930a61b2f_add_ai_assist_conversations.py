"""Group AI Assist turns into private conversations."""

import sqlalchemy as sa
from alembic import op

revision = "7fd930a61b2f"
down_revision = "eb2c35d91d76"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ai_assist_turns", sa.Column("conversation_id", sa.String(36), nullable=True))
    op.add_column("ai_assist_turns", sa.Column("question", sa.String(1200), nullable=True))
    op.add_column("ai_assist_turns", sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_ai_assist_turns_actor_chat", "ai_assist_turns", ["tenant_id", "user_id", "conversation_id"])


def downgrade() -> None:
    op.drop_index("ix_ai_assist_turns_actor_chat", table_name="ai_assist_turns")
    op.drop_column("ai_assist_turns", "answered_at")
    op.drop_column("ai_assist_turns", "question")
    op.drop_column("ai_assist_turns", "conversation_id")
