"""Server-side waiting-time estimates. Clients never compute queue math themselves."""

import math
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import Float, and_, cast, func, select, tuple_
from sqlalchemy.orm import Session

from app.models import Counter, Queue, Token

HISTORY_WINDOW = timedelta(days=14)
HISTORY_SAMPLE = 50
# Weight of the configured default, expressed as "pseudo-observations". With few real samples
# the configured value dominates; after ~20 completions history takes over.
PRIOR_WEIGHT = 5
APPROACHING_MIN_POSITION = 2


@dataclass(frozen=True)
class QueueCapacity:
    avg_service_seconds: int
    active_counters: int
    busy_counters: int
    sample_size: int


def blended_service_seconds(default_minutes: int, hist_avg: float | None, n: int) -> int:
    prior = default_minutes * 60
    if not n or hist_avg is None:
        return prior
    return round((hist_avg * n + prior * PRIOR_WEIGHT) / (n + PRIOR_WEIGHT))


def estimate_wait_seconds(ahead: int, cap: QueueCapacity) -> int:
    """Expected wait for someone with `ahead` waiting tokens in front of them.

    Each counter that is busy is assumed to be half-way through its current customer, so it
    frees up after avg/2 on average. Remaining work is shared across active counters.
    """
    counters = max(cap.active_counters, 1)
    work = ahead * cap.avg_service_seconds + cap.busy_counters * cap.avg_service_seconds * 0.5
    if ahead == 0 and cap.busy_counters < counters:
        return 0
    return math.ceil(work / counters)


def queue_capacity(db: Session, queue: Queue) -> QueueCapacity:
    since = datetime.now(UTC) - HISTORY_WINDOW
    durations = (
        select(
            cast(func.extract("epoch", Token.finished_at - Token.started_at), Float).label("secs")
        )
        .where(
            Token.queue_id == queue.id,
            Token.status == "completed",
            Token.started_at.is_not(None),
            Token.finished_at >= since,
        )
        .order_by(Token.finished_at.desc())
        .limit(HISTORY_SAMPLE)
        .subquery()
    )
    hist_avg, n = db.execute(select(func.avg(durations.c.secs), func.count())).one()

    active = db.scalar(
        select(func.count()).where(Counter.queue_id == queue.id, Counter.is_active.is_(True))
    )
    busy = db.scalar(
        select(func.count()).where(
            Token.queue_id == queue.id, Token.status.in_(("called", "serving"))
        )
    )
    return QueueCapacity(
        avg_service_seconds=blended_service_seconds(
            queue.default_service_minutes, float(hist_avg) if hist_avg else None, int(n or 0)
        ),
        active_counters=int(active or 0),
        busy_counters=int(busy or 0),
        sample_size=int(n or 0),
    )


def tokens_ahead(db: Session, token: Token) -> int:
    return int(
        db.scalar(
            select(func.count()).where(
                Token.queue_id == token.queue_id,
                Token.status == "waiting",
                tuple_(Token.service_date, Token.number) < tuple_(token.service_date, token.number),
            )
        )
        or 0
    )


def waiting_count(db: Session, queue_id: uuid.UUID) -> int:
    return int(
        db.scalar(
            select(func.count()).where(and_(Token.queue_id == queue_id, Token.status == "waiting"))
        )
        or 0
    )


def is_approaching(position: int, cap: QueueCapacity) -> bool:
    return position <= max(APPROACHING_MIN_POSITION, cap.active_counters)
