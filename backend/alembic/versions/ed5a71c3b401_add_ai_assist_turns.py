"""Add scoped AI Assist turns and approvals."""

from alembic import op
import sqlalchemy as sa

revision = "ed5a71c3b401"
down_revision = "da93b741b0aa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The master key previously represented a roadmap feature. Start the live feature off.
    flags = sa.table("tenant_feature_flags", sa.column("module_key"), sa.column("status"))
    op.execute(flags.update().where(flags.c.module_key == "ai_assistance", flags.c.status == "enabled").values(status="disabled"))
    op.create_table(
        "ai_assist_turns",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(36), sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("response", sa.JSON()),
        sa.Column("proposal", sa.JSON()),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ai_assist_turns_tenant_created", "ai_assist_turns", ["tenant_id", "created_at"])
    op.create_index("ix_ai_assist_turns_actor_created", "ai_assist_turns", ["tenant_id", "user_id", "created_at"])


def downgrade() -> None:
    op.drop_table("ai_assist_turns")
