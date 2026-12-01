import uuid
from datetime import date, datetime
from typing import Annotated, Literal
from zoneinfo import available_timezones

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

Role = Literal["owner", "admin", "staff"]
OrgKind = Literal["clinic", "college_office", "service_centre", "small_business", "other"]
QueueStatus = Literal["open", "paused", "closed"]
TokenStatus = Literal["waiting", "called", "serving", "completed", "skipped", "cancelled"]
TokenAction = Literal["start", "complete", "skip", "cancel", "requeue"]

_TIMEZONES = available_timezones()


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def Text(min_length: int, max_length: int) -> type[str]:
    """Whitespace-trimmed string with length bounds applied after trimming."""
    return Annotated[  # type: ignore[return-value]
        str, StringConstraints(strip_whitespace=True, min_length=min_length, max_length=max_length)
    ]


# ---------- auth ----------


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    full_name: Text(1, 120)  # type: ignore[valid-type]


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserOut(ORM):
    id: uuid.UUID
    email: str
    full_name: str


class OrganizationOut(ORM):
    id: uuid.UUID
    name: str
    slug: str
    kind: OrgKind
    timezone: str
    is_demo: bool


class SessionOut(BaseModel):
    user: UserOut
    organization: OrganizationOut | None
    role: Role | None
    access_token: str | None = Field(
        default=None, description="Also set as an HttpOnly cookie. Use as Bearer for API clients."
    )
    expires_in: int | None = None


# ---------- organization ----------


class OrgCreate(BaseModel):
    name: Text(2, 120)  # type: ignore[valid-type]
    kind: OrgKind = "other"
    timezone: str = "UTC"

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str) -> str:
        if v not in _TIMEZONES:
            raise ValueError("Unknown time zone")
        return v


class OrgUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    kind: OrgKind | None = None
    timezone: str | None = None

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        if v is not None and v not in _TIMEZONES:
            raise ValueError("Unknown time zone")
        return v


class MemberOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    email: str
    full_name: str
    role: Role
    created_at: datetime
    is_you: bool


class MemberCreate(BaseModel):
    email: EmailStr
    full_name: Text(1, 120)  # type: ignore[valid-type]
    password: str = Field(min_length=10, max_length=128, description="Initial password")
    role: Literal["admin", "staff"] = "staff"


class MemberUpdate(BaseModel):
    role: Literal["admin", "staff"]


# ---------- queues & counters ----------


class TokenStaffOut(ORM):
    id: uuid.UUID
    code: str
    number: int
    customer_name: str | None
    status: TokenStatus
    counter_id: uuid.UUID | None
    service_date: date
    created_at: datetime
    called_at: datetime | None
    started_at: datetime | None
    finished_at: datetime | None
    cancel_reason: str | None


class CounterOut(ORM):
    id: uuid.UUID
    queue_id: uuid.UUID
    name: str
    is_active: bool
    current_token: TokenStaffOut | None = None


class CounterCreate(BaseModel):
    name: Text(1, 40)  # type: ignore[valid-type]


class CounterUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    is_active: bool | None = None


class QueueStats(BaseModel):
    waiting: int
    active: int
    completed_today: int
    joined_today: int
    avg_wait_seconds_today: int | None
    estimated_wait_seconds: int = Field(description="Expected wait for someone joining now")
    avg_service_seconds: int = Field(description="Blend of recent history and configured default")
    active_counters: int


class QueueOut(ORM):
    id: uuid.UUID
    name: str
    description: str | None
    public_slug: str
    token_prefix: str
    status: QueueStatus
    default_service_minutes: int
    max_waiting: int | None
    created_at: datetime
    counters: list[CounterOut] = []
    stats: QueueStats | None = None


_PREFIX = r"^[A-Z]{1,3}$"


class QueueCreate(BaseModel):
    name: Text(2, 80)  # type: ignore[valid-type]
    description: str | None = Field(default=None, max_length=500)
    token_prefix: str = Field(default="A", pattern=_PREFIX)
    default_service_minutes: int = Field(default=5, ge=1, le=240)
    max_waiting: int | None = Field(default=None, ge=1, le=10000)
    counters: list[str] = Field(default_factory=lambda: ["Counter 1"], max_length=20)


class QueueUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    token_prefix: str | None = Field(default=None, pattern=_PREFIX)
    default_service_minutes: int | None = Field(default=None, ge=1, le=240)
    max_waiting: int | None = Field(default=None, ge=1, le=10000)


class QueueStatusIn(BaseModel):
    status: QueueStatus


class QueueStatusOut(BaseModel):
    queue: QueueOut
    cancelled_tokens: int


class WaitingTokenOut(TokenStaffOut):
    position: int
    waited_seconds: int


class QueueBoardOut(BaseModel):
    """Everything the control room needs in one poll."""

    queue: QueueOut
    waiting: list[WaitingTokenOut]
    recent: list[TokenStaffOut]
    server_time: datetime


class WalkInCreate(BaseModel):
    customer_name: str | None = Field(default=None, max_length=80)


class WalkInOut(BaseModel):
    token: TokenStaffOut
    tracking_path: str


class CallNextOut(BaseModel):
    token: TokenStaffOut | None
    message: str


class TransitionIn(BaseModel):
    action: TokenAction


class CounterDeskOut(BaseModel):
    counter: CounterOut
    queue: QueueOut
    up_next: list[WaitingTokenOut]
    served_today: int
    server_time: datetime


class ActivityOut(BaseModel):
    id: int
    token_id: uuid.UUID
    code: str
    queue_name: str
    from_status: str | None
    to_status: str
    counter_name: str | None
    actor_name: str | None
    created_at: datetime


# ---------- public ----------


class NowServing(BaseModel):
    code: str
    counter_name: str
    status: Literal["called", "serving"]


class PublicQueueOut(BaseModel):
    name: str
    description: str | None
    organization_name: str
    status: QueueStatus
    accepting: bool
    waiting: int
    estimated_wait_seconds: int
    now_serving: list[NowServing]
    server_time: datetime


class JoinIn(BaseModel):
    customer_name: str | None = Field(default=None, max_length=80)
    idempotency_key: str = Field(
        min_length=16,
        max_length=64,
        pattern=r"^[A-Za-z0-9_-]+$",
        description="Client-generated random key. Retries with the same key return the "
        "same token instead of creating a duplicate.",
    )


class PublicTokenOut(BaseModel):
    id: uuid.UUID
    code: str
    status: TokenStatus
    customer_name: str | None
    queue_name: str
    queue_slug: str
    queue_status: QueueStatus
    organization_name: str
    position: int | None = Field(description="1 = next to be called. Null unless waiting.")
    ahead: int | None
    estimated_wait_seconds: int | None
    approaching: bool
    counter_name: str | None
    now_serving: list[NowServing]
    created_at: datetime
    called_at: datetime | None
    finished_at: datetime | None
    cancel_reason: str | None
    server_time: datetime
    poll_after_ms: int = Field(description="Suggested delay before the next poll")


class JoinOut(BaseModel):
    token: PublicTokenOut
    secret: str = Field(description="Shown once. Required to view or cancel this token.")
    created: bool


# ---------- analytics ----------


class AnalyticsTotals(BaseModel):
    joined: int
    completed: int
    cancelled: int
    skipped: int
    completion_rate: float | None
    avg_wait_seconds: int | None
    p90_wait_seconds: int | None
    avg_service_seconds: int | None
    peak_hour: int | None


class DailyPoint(BaseModel):
    date: date
    joined: int
    completed: int
    avg_wait_seconds: int | None


class HourlyPoint(BaseModel):
    hour: int
    joined: int
    avg_wait_seconds: int | None


class QueueBreakdown(BaseModel):
    queue_id: uuid.UUID
    name: str
    joined: int
    completed: int
    dropped: int
    avg_wait_seconds: int | None
    avg_service_seconds: int | None


class CounterBreakdown(BaseModel):
    counter_id: uuid.UUID
    name: str
    queue_name: str
    completed: int
    avg_service_seconds: int | None


class AnalyticsOut(BaseModel):
    range_days: int
    start_date: date
    end_date: date
    timezone: str
    totals: AnalyticsTotals
    daily: list[DailyPoint]
    hourly: list[HourlyPoint]
    queues: list[QueueBreakdown]
    counters: list[CounterBreakdown]
