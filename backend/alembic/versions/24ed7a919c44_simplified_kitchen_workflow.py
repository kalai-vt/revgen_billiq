"""Let each cafe choose the one-step kitchen workflow."""

import sqlalchemy as sa
from alembic import op

revision = "24ed7a919c44"
down_revision = "c7f40ad5b2e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("settings", sa.Column("simplified_kitchen_workflow", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("settings", "simplified_kitchen_workflow")
