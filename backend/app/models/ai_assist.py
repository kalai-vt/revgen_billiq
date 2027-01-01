from __future__ import annotations

from datetime import datetime
from uuid import uuid4

from sqlalchemy import JSON, DateTime, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.core.timeutils import utc_now


class AiAssistTurn(Base):
    __tablename__ = "ai_assist_turns"
    __table_args__ = (
        Index("ix_ai_assist_turns_tenant_created", "tenant_id", "created_at"),
        Index("ix_ai_assist_turns_actor_created", "tenant_id", "user_id", "created_at"),
        Index("ix_ai_assist_turns_actor_chat", "tenant_id", "user_id", "conversation_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(ForeignKey("tenants.id", ondelete="CASCADE"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(24))
    response: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    proposal: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    status: Mapped[str] = mapped_column(String(16), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    conversation_id: Mapped[str | None] = mapped_column(String(36))
    question: Mapped[str | None] = mapped_column(String(1200))
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    provider_usage: Mapped[list[dict] | None] = mapped_column(JSON(none_as_null=True))
