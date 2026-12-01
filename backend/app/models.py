"""Database schema.

Organization-scoped tables carry `organization_id` directly (even where it is derivable
through a parent) so every tenant query can filter on an indexed column and isolation
does not depend on a join being remembered.
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

ROLES = ("owner", "admin", "staff")
QUEUE_STATUSES = ("open", "paused", "closed")
TOKEN_STATUSES = ("waiting", "called", "serving", "completed", "skipped", "cancelled")
ACTIVE_TOKEN_STATUSES = ("called", "serving")
ORG_KINDS = ("clinic", "college_office", "service_centre", "small_business", "other")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class Organization(TimestampMixin, Base):
    __tablename__ = "organizations"
    __table_args__ = (CheckConstraint(_in("kind", ORG_KINDS), name="ck_org_kind"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, default="other")
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="UTC")
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    memberships: Mapped[list["Membership"]] = relationship(
        back_populates="organization", passive_deletes=True
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (Index("uq_users_email_lower", text("lower(email)"), unique=True),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    memberships: Mapped[list["Membership"]] = relationship(
        back_populates="user", passive_deletes=True
    )


class Membership(TimestampMixin, Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("user_id", "organization_id", name="uq_membership_user_org"),
        CheckConstraint(_in("role", ROLES), name="ck_membership_role"),
        Index("ix_memberships_org", "organization_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)

    user: Mapped[User] = relationship(back_populates="memberships")
    organization: Mapped[Organization] = relationship(back_populates="memberships")


class Queue(TimestampMixin, Base):
    __tablename__ = "queues"
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_queue_org_name"),
        CheckConstraint(_in("status", QUEUE_STATUSES), name="ck_queue_status"),
        CheckConstraint(
            "default_service_minutes BETWEEN 1 AND 240", name="ck_queue_service_minutes"
        ),
        CheckConstraint("max_waiting IS NULL OR max_waiting > 0", name="ck_queue_max_waiting"),
        CheckConstraint("seq_value >= 0", name="ck_queue_seq_value"),
        Index("ix_queues_org", "organization_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    public_slug: Mapped[str] = mapped_column(String(24), nullable=False, unique=True)
    token_prefix: Mapped[str] = mapped_column(String(3), nullable=False, default="A")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="paused")
    default_service_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=5)
    max_waiting: Mapped[int | None] = mapped_column(Integer)
    # Per-day token sequence. Mutated only while the queue row is locked FOR UPDATE.
    seq_date: Mapped[date | None] = mapped_column(Date)
    seq_value: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    counters: Mapped[list["Counter"]] = relationship(
        back_populates="queue", order_by="Counter.created_at", passive_deletes=True
    )


class Counter(TimestampMixin, Base):
    __tablename__ = "counters"
    __table_args__ = (
        UniqueConstraint("queue_id", "name", name="uq_counter_queue_name"),
        Index("ix_counters_org", "organization_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    queue_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("queues.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(40), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    queue: Mapped[Queue] = relationship(back_populates="counters")


class Token(TimestampMixin, Base):
    __tablename__ = "tokens"
    __table_args__ = (
        UniqueConstraint("queue_id", "service_date", "number", name="uq_token_queue_day_number"),
        UniqueConstraint("queue_id", "idempotency_key", name="uq_token_queue_idempotency"),
        CheckConstraint(_in("status", TOKEN_STATUSES), name="ck_token_status"),
        CheckConstraint("number > 0", name="ck_token_number"),
        CheckConstraint(
            "status NOT IN ('called', 'serving') OR counter_id IS NOT NULL",
            name="ck_token_active_has_counter",
        ),
        # A counter can hold at most one called/serving token. This is the database-level
        # backstop for "never assign two customers to one counter".
        Index(
            "uq_token_one_active_per_counter",
            "counter_id",
            unique=True,
            postgresql_where=text("status IN ('called', 'serving')"),
        ),
        # FIFO scan for call-next and position lookups.
        Index("ix_tokens_queue_status_order", "queue_id", "status", "service_date", "number"),
        Index("ix_tokens_org_created", "organization_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    queue_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("queues.id", ondelete="CASCADE"), nullable=False
    )
    counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL")
    )
    service_date: Mapped[date] = mapped_column(Date, nullable=False)
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    code: Mapped[str] = mapped_column(String(12), nullable=False)
    customer_name: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="waiting")
    secret_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(64))
    called_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_reason: Mapped[str | None] = mapped_column(String(32))

    counter: Mapped[Counter | None] = relationship()


class TokenEvent(Base):
    """Append-only audit trail of every token state transition."""

    __tablename__ = "token_events"
    __table_args__ = (
        Index("ix_token_events_token", "token_id"),
        Index("ix_token_events_org_created", "organization_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    token_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tokens.id", ondelete="CASCADE"), nullable=False
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    counter_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("counters.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class RateLimitBucket(Base):
    """Fixed-window counters shared by every serverless instance."""

    __tablename__ = "rate_limit_buckets"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
