import re
import secrets
import uuid
from dataclasses import dataclass

from sqlalchemy import Float, and_, cast, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import conflict, not_found
from app.models import Counter, Organization, Queue, Token
from app.services.estimates import estimate_wait_seconds, queue_capacity
from app.services.tokens import cancel_waiting_on_close, service_day

QUEUE_TRANSITIONS: dict[str, frozenset[str]] = {
    "open": frozenset({"paused", "closed"}),
    "paused": frozenset({"open", "closed"}),
    "closed": frozenset({"open"}),
}

_SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alikes (0/o, 1/l/i)


def new_public_slug() -> str:
    return "".join(secrets.choice(_SLUG_ALPHABET) for _ in range(8))


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:48] or "org"


def get_queue(db: Session, queue_id: uuid.UUID, org_id: uuid.UUID, lock: bool = False) -> Queue:
    stmt = select(Queue).where(Queue.id == queue_id, Queue.organization_id == org_id)
    if lock:
        stmt = stmt.with_for_update()
    queue = db.scalar(stmt)
    if queue is None:
        raise not_found("Queue")
    return queue


def create_queue(
    db: Session,
    org_id: uuid.UUID,
    *,
    name: str,
    description: str | None,
    token_prefix: str,
    default_service_minutes: int,
    max_waiting: int | None,
    counter_names: list[str],
) -> Queue:
    for _ in range(5):
        queue = Queue(
            organization_id=org_id,
            name=name.strip(),
            description=(description or "").strip() or None,
            public_slug=new_public_slug(),
            token_prefix=token_prefix,
            status="paused",
            default_service_minutes=default_service_minutes,
            max_waiting=max_waiting,
        )
        db.add(queue)
        try:
            db.flush()
        except IntegrityError as exc:
            db.rollback()
            if "uq_queue_org_name" in str(exc.orig):
                raise conflict("duplicate_name", "A queue with this name already exists.") from exc
            continue  # public_slug collision — retry with a new one
        for cname in dict.fromkeys(n.strip() for n in counter_names if n.strip()):
            db.add(Counter(organization_id=org_id, queue_id=queue.id, name=cname))
        db.commit()
        return queue
    raise conflict("slug_exhausted", "Could not allocate a public link. Please retry.")


def set_queue_status(
    db: Session, queue_id: uuid.UUID, org_id: uuid.UUID, status: str, actor: uuid.UUID
) -> tuple[Queue, int]:
    queue = get_queue(db, queue_id, org_id, lock=True)
    if status == queue.status:
        db.rollback()
        return queue, 0
    if status not in QUEUE_TRANSITIONS[queue.status]:
        raise conflict(
            "invalid_transition",
            f"A {queue.status} queue cannot be set to {status}.",
            {"status": queue.status},
        )
    cancelled = cancel_waiting_on_close(db, queue, actor) if status == "closed" else 0
    queue.status = status
    db.commit()
    return queue, cancelled


@dataclass
class LiveStats:
    waiting: int = 0
    active: int = 0
    completed_today: int = 0
    joined_today: int = 0
    avg_wait_seconds_today: int | None = None
    estimated_wait_seconds: int = 0
    avg_service_seconds: int = 0
    active_counters: int = 0


def live_stats_for_org(db: Session, org: Organization) -> dict[uuid.UUID, LiveStats]:
    """Live numbers for every queue in one grouped query (no N+1)."""
    today = service_day(org.timezone)
    wait_secs = cast(func.extract("epoch", Token.called_at - Token.created_at), Float)
    rows = db.execute(
        select(
            Token.queue_id,
            func.count().filter(Token.status == "waiting"),
            func.count().filter(Token.status.in_(("called", "serving"))),
            func.count().filter(and_(Token.status == "completed", Token.service_date == today)),
            func.count().filter(Token.service_date == today),
            func.avg(wait_secs).filter(
                and_(Token.service_date == today, Token.called_at.is_not(None))
            ),
        )
        .where(Token.organization_id == org.id)
        .where((Token.service_date == today) | Token.status.in_(("waiting", "called", "serving")))
        .group_by(Token.queue_id)
    ).all()
    stats = {
        qid: LiveStats(
            waiting=w,
            active=a,
            completed_today=c,
            joined_today=j,
            avg_wait_seconds_today=round(avg) if avg is not None else None,
        )
        for qid, w, a, c, j, avg in rows
    }
    for queue in db.scalars(select(Queue).where(Queue.organization_id == org.id)):
        s = stats.setdefault(queue.id, LiveStats())
        cap = queue_capacity(db, queue)
        s.avg_service_seconds = cap.avg_service_seconds
        s.active_counters = cap.active_counters
        s.estimated_wait_seconds = estimate_wait_seconds(s.waiting, cap)
    return stats
