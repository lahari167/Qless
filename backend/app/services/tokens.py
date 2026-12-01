"""Token lifecycle: joining, FIFO calling and the validated state machine.

Concurrency model
-----------------
* Joining locks the queue row (`SELECT ... FOR UPDATE`). The per-day sequence lives on that
  row, so concurrent joins are serialised and numbers are gap-free and unique. The unique
  constraint (queue_id, service_date, number) is the backstop.
* Calling next locks the *counter* row first (a counter cannot call twice at once), then picks
  the oldest waiting token with `FOR UPDATE SKIP LOCKED`. Two counters calling at the same
  moment receive two different tokens instead of blocking on, or double-assigning, the same
  one. The partial unique index `uq_token_one_active_per_counter` is the backstop.
* Every other transition locks the token row and re-validates its current state.
"""

import base64
import hashlib
import hmac
import uuid
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import AppError, conflict, not_found
from app.models import Counter, Organization, Queue, Token, TokenEvent
from app.security import hash_token_secret, new_token_secret

TERMINAL = frozenset({"completed", "skipped", "cancelled"})

# action -> (allowed source states, target state)
TRANSITIONS: dict[str, tuple[frozenset[str], str]] = {
    "start": (frozenset({"called"}), "serving"),
    "complete": (frozenset({"serving"}), "completed"),
    "skip": (frozenset({"called"}), "skipped"),
    "cancel": (frozenset({"waiting", "called", "serving"}), "cancelled"),
    "requeue": (frozenset({"skipped"}), "waiting"),
}
CUSTOMER_CANCELLABLE = frozenset({"waiting", "called"})


def service_day(tz_name: str, now: datetime | None = None) -> date:
    now = now or datetime.now(UTC)
    return now.astimezone(ZoneInfo(tz_name)).date()


def _derive_secret(token_id: uuid.UUID, idempotency_key: str) -> str:
    """Re-derivable secret so a retried join (same idempotency key) gets the same credential.

    Only the original client knows its idempotency key, so returning the secret again on a
    duplicate submission does not leak it to anyone else.
    """
    key = get_settings().jwt_secret.encode()
    digest = hmac.new(key, f"{token_id}:{idempotency_key}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def record_event(
    db: Session,
    token: Token,
    from_status: str | None,
    actor_user_id: uuid.UUID | None = None,
) -> None:
    db.add(
        TokenEvent(
            token_id=token.id,
            organization_id=token.organization_id,
            from_status=from_status,
            to_status=token.status,
            actor_user_id=actor_user_id,
            counter_id=token.counter_id,
        )
    )


def join_queue(
    db: Session,
    public_slug: str,
    customer_name: str | None,
    idempotency_key: str,
) -> tuple[Token, str, bool]:
    """Create a token. Returns (token, secret, created). Commits."""
    row = db.execute(
        select(Queue, Organization)
        .join(Organization, Organization.id == Queue.organization_id)
        .where(Queue.public_slug == public_slug)
        .with_for_update(of=Queue)
    ).first()
    if row is None:
        raise not_found("Queue")
    queue, org = row

    existing = db.scalar(
        select(Token).where(Token.queue_id == queue.id, Token.idempotency_key == idempotency_key)
    )
    if existing is not None:
        db.commit()
        return existing, _derive_secret(existing.id, idempotency_key), False

    if queue.status != "open":
        raise conflict(
            "queue_not_accepting",
            "This queue is paused right now."
            if queue.status == "paused"
            else "This queue is closed.",
            {"status": queue.status},
        )

    if queue.max_waiting is not None:
        waiting = db.scalar(
            select(func.count()).where(Token.queue_id == queue.id, Token.status == "waiting")
        )
        if (waiting or 0) >= queue.max_waiting:
            raise conflict("queue_full", "This queue is full. Please try again later.")

    today = service_day(org.timezone)
    if queue.seq_date != today:
        queue.seq_date = today
        queue.seq_value = 0
    queue.seq_value += 1

    token_id = uuid.uuid4()
    secret = _derive_secret(token_id, idempotency_key)
    token = Token(
        id=token_id,
        organization_id=queue.organization_id,
        queue_id=queue.id,
        service_date=today,
        number=queue.seq_value,
        code=f"{queue.token_prefix}-{queue.seq_value:03d}",
        customer_name=(customer_name or "").strip() or None,
        status="waiting",
        secret_hash=hash_token_secret(secret),
        idempotency_key=idempotency_key,
    )
    db.add(token)
    db.flush()
    record_event(db, token, None)
    db.commit()
    return token, secret, True


def staff_add_token(
    db: Session, queue_id: uuid.UUID, org_id: uuid.UUID, customer_name: str | None, actor: uuid.UUID
) -> tuple[Token, str]:
    """Walk-in issued at the desk. Allowed while open or paused."""
    queue = db.scalar(
        select(Queue).where(Queue.id == queue_id, Queue.organization_id == org_id).with_for_update()
    )
    if queue is None:
        raise not_found("Queue")
    if queue.status == "closed":
        raise conflict("queue_closed", "Open the queue before issuing tokens.")
    org = db.get(Organization, org_id)
    assert org is not None
    today = service_day(org.timezone)
    if queue.seq_date != today:
        queue.seq_date = today
        queue.seq_value = 0
    queue.seq_value += 1
    secret = new_token_secret()
    token = Token(
        organization_id=org_id,
        queue_id=queue.id,
        service_date=today,
        number=queue.seq_value,
        code=f"{queue.token_prefix}-{queue.seq_value:03d}",
        customer_name=(customer_name or "").strip() or None,
        status="waiting",
        secret_hash=hash_token_secret(secret),
    )
    db.add(token)
    db.flush()
    record_event(db, token, None, actor)
    db.commit()
    return token, secret


def call_next(
    db: Session, counter_id: uuid.UUID, org_id: uuid.UUID, actor: uuid.UUID
) -> Token | None:
    """Assign the oldest waiting token to this counter. Returns None if nobody is waiting."""
    counter = db.scalar(
        select(Counter)
        .where(Counter.id == counter_id, Counter.organization_id == org_id)
        .with_for_update()
    )
    if counter is None:
        raise not_found("Counter")
    if not counter.is_active:
        raise conflict("counter_inactive", "This counter is switched off.")

    queue = db.get(Queue, counter.queue_id)
    assert queue is not None
    if queue.status == "closed":
        raise conflict("queue_closed", "This queue is closed.")

    current = db.scalar(
        select(Token).where(Token.counter_id == counter.id, Token.status.in_(("called", "serving")))
    )
    if current is not None:
        raise conflict(
            "counter_busy",
            f"{counter.name} is still handling {current.code}. Finish or skip it first.",
            {"token_id": str(current.id), "code": current.code},
        )

    token = db.scalar(
        select(Token)
        .where(Token.queue_id == counter.queue_id, Token.status == "waiting")
        .order_by(Token.service_date, Token.number)
        .limit(1)
        .with_for_update(skip_locked=True)
    )
    if token is None:
        db.rollback()
        return None

    token.status = "called"
    token.counter_id = counter.id
    token.called_at = datetime.now(UTC)
    record_event(db, token, "waiting", actor)
    db.commit()
    return token


def _lock_token(db: Session, token_id: uuid.UUID, org_id: uuid.UUID | None = None) -> Token:
    stmt = select(Token).where(Token.id == token_id).with_for_update()
    if org_id is not None:
        stmt = stmt.where(Token.organization_id == org_id)
    token = db.scalar(stmt)
    if token is None:
        raise not_found("Token")
    return token


def invalid_transition(token: Token, action: str) -> AppError:
    return conflict(
        "invalid_transition",
        f"Cannot {action} token {token.code} while it is {token.status}.",
        {"status": token.status, "action": action},
    )


def apply_transition(
    db: Session,
    token_id: uuid.UUID,
    action: str,
    org_id: uuid.UUID,
    actor: uuid.UUID,
) -> Token:
    if action not in TRANSITIONS:
        raise AppError(400, "unknown_action", f"Unknown action '{action}'.")
    sources, target = TRANSITIONS[action]
    token = _lock_token(db, token_id, org_id)
    if token.status not in sources:
        raise invalid_transition(token, action)

    if action == "requeue":
        queue_status = db.scalar(select(Queue.status).where(Queue.id == token.queue_id))
        if queue_status == "closed":
            raise conflict("queue_closed", "Open the queue before returning tokens to it.")

    previous = token.status
    now = datetime.now(UTC)
    token.status = target
    if target == "serving":
        token.started_at = now
    elif target in TERMINAL:
        token.finished_at = now
        if target == "cancelled":
            token.cancel_reason = "staff"
    elif target == "waiting":  # requeue
        token.counter_id = None
        token.called_at = None
        token.finished_at = None
    record_event(db, token, previous, actor)
    db.commit()
    return token


def customer_cancel(db: Session, token: Token) -> Token:
    """Caller must have verified the token secret."""
    locked = _lock_token(db, token.id)
    if locked.status not in CUSTOMER_CANCELLABLE:
        raise invalid_transition(locked, "cancel")
    previous = locked.status
    locked.status = "cancelled"
    locked.cancel_reason = "customer"
    locked.finished_at = datetime.now(UTC)
    record_event(db, locked, previous)
    db.commit()
    return locked


def cancel_waiting_on_close(db: Session, queue: Queue, actor: uuid.UUID) -> int:
    """Cancel everything still waiting when a queue closes. Caller holds the queue lock."""
    ids = db.scalars(
        update(Token)
        .where(Token.queue_id == queue.id, Token.status == "waiting")
        .values(status="cancelled", cancel_reason="queue_closed", finished_at=datetime.now(UTC))
        .returning(Token.id)
    ).all()
    for tid in ids:
        db.add(
            TokenEvent(
                token_id=tid,
                organization_id=queue.organization_id,
                from_status="waiting",
                to_status="cancelled",
                actor_user_id=actor,
            )
        )
    return len(ids)
