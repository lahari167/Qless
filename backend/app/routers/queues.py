import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.deps import AdminOrg, DbSession, Org
from app.errors import conflict, not_found
from app.models import Counter, Queue, Token
from app.schemas import (
    AnalyticsOut,
    CallNextOut,
    CounterCreate,
    CounterDeskOut,
    CounterOut,
    CounterUpdate,
    QueueBoardOut,
    QueueCreate,
    QueueOut,
    QueueStats,
    QueueStatusIn,
    QueueStatusOut,
    QueueUpdate,
    TokenStaffOut,
    TransitionIn,
    WaitingTokenOut,
    WalkInCreate,
    WalkInOut,
)
from app.services import queues as qsvc
from app.services import tokens as tsvc
from app.services.analytics import org_analytics

router = APIRouter(tags=["queues"])


# ---------- helpers ----------


def _counters_with_tokens(
    db: DbSession, org_id: uuid.UUID, queue_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[CounterOut]]:
    counters = db.scalars(
        select(Counter)
        .where(Counter.organization_id == org_id, Counter.queue_id.in_(queue_ids))
        .order_by(Counter.created_at, Counter.name)
    ).all()
    active = {
        t.counter_id: t
        for t in db.scalars(
            select(Token).where(
                Token.organization_id == org_id,
                Token.queue_id.in_(queue_ids),
                Token.status.in_(("called", "serving")),
            )
        )
    }
    out: dict[uuid.UUID, list[CounterOut]] = {qid: [] for qid in queue_ids}
    for c in counters:
        co = CounterOut.model_validate(c)
        tok = active.get(c.id)
        co.current_token = TokenStaffOut.model_validate(tok) if tok else None
        out[c.queue_id].append(co)
    return out


def _queue_outs(db: DbSession, ctx: Org, queues: list[Queue]) -> list[QueueOut]:
    if not queues:
        return []
    stats = qsvc.live_stats_for_org(db, ctx.organization)
    counters = _counters_with_tokens(db, ctx.org_id, [q.id for q in queues])
    result = []
    for q in queues:
        qo = QueueOut.model_validate(q, from_attributes=True)
        qo.counters = counters.get(q.id, [])
        s = stats.get(q.id)
        qo.stats = QueueStats(**s.__dict__) if s else None
        result.append(qo)
    return result


def _queue_out(db: DbSession, ctx: Org, queue: Queue) -> QueueOut:
    return _queue_outs(db, ctx, [queue])[0]


def _waiting(db: DbSession, queue_id: uuid.UUID, limit: int | None = None) -> list[WaitingTokenOut]:
    stmt = (
        select(Token)
        .where(Token.queue_id == queue_id, Token.status == "waiting")
        .order_by(Token.service_date, Token.number)
    )
    if limit:
        stmt = stmt.limit(limit)
    now = datetime.now(UTC)
    return [
        WaitingTokenOut(
            **TokenStaffOut.model_validate(t).model_dump(),
            position=i + 1,
            waited_seconds=int((now - t.created_at).total_seconds()),
        )
        for i, t in enumerate(db.scalars(stmt))
    ]


def _get_counter(db: DbSession, counter_id: uuid.UUID, org_id: uuid.UUID) -> Counter:
    c = db.scalar(
        select(Counter).where(Counter.id == counter_id, Counter.organization_id == org_id)
    )
    if c is None:
        raise not_found("Counter")
    return c


# ---------- queues ----------


@router.get("/queues", response_model=list[QueueOut])
def list_queues(ctx: Org, db: DbSession) -> list[QueueOut]:
    queues = list(
        db.scalars(
            select(Queue).where(Queue.organization_id == ctx.org_id).order_by(Queue.created_at)
        )
    )
    return _queue_outs(db, ctx, queues)


@router.post("/queues", response_model=QueueOut, status_code=status.HTTP_201_CREATED)
def create_queue(body: QueueCreate, ctx: AdminOrg, db: DbSession) -> QueueOut:
    """Create a queue (starts paused) with its initial service counters."""
    queue = qsvc.create_queue(
        db,
        ctx.org_id,
        name=body.name,
        description=body.description,
        token_prefix=body.token_prefix,
        default_service_minutes=body.default_service_minutes,
        max_waiting=body.max_waiting,
        counter_names=body.counters,
    )
    return _queue_out(db, ctx, queue)


@router.get("/queues/{queue_id}", response_model=QueueOut)
def get_queue(queue_id: uuid.UUID, ctx: Org, db: DbSession) -> QueueOut:
    return _queue_out(db, ctx, qsvc.get_queue(db, queue_id, ctx.org_id))


@router.patch("/queues/{queue_id}", response_model=QueueOut)
def update_queue(queue_id: uuid.UUID, body: QueueUpdate, ctx: AdminOrg, db: DbSession) -> QueueOut:
    queue = qsvc.get_queue(db, queue_id, ctx.org_id, lock=True)
    data = body.model_dump(exclude_unset=True)
    for field in ("name", "token_prefix", "default_service_minutes"):
        if field in data and data[field] is None:
            data.pop(field)
    for field, value in data.items():
        setattr(queue, field, value.strip() if isinstance(value, str) else value)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("duplicate_name", "A queue with this name already exists.") from exc
    return _queue_out(db, ctx, queue)


@router.delete("/queues/{queue_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_queue(queue_id: uuid.UUID, ctx: AdminOrg, db: DbSession) -> None:
    """Permanently delete a queue and its history. The queue must be closed first."""
    queue = qsvc.get_queue(db, queue_id, ctx.org_id, lock=True)
    if queue.status != "closed":
        raise conflict("queue_not_closed", "Close the queue before deleting it.")
    db.delete(queue)
    db.commit()


@router.post("/queues/{queue_id}/status", response_model=QueueStatusOut)
def set_status(queue_id: uuid.UUID, body: QueueStatusIn, ctx: Org, db: DbSession) -> QueueStatusOut:
    """Open, pause or close a queue. Closing cancels every token still waiting."""
    queue, cancelled = qsvc.set_queue_status(db, queue_id, ctx.org_id, body.status, ctx.user.id)
    return QueueStatusOut(queue=_queue_out(db, ctx, queue), cancelled_tokens=cancelled)


@router.get("/queues/{queue_id}/board", response_model=QueueBoardOut)
def queue_board(queue_id: uuid.UUID, ctx: Org, db: DbSession) -> QueueBoardOut:
    """Control-room snapshot: queue, counters, full waiting list and recent outcomes."""
    queue = qsvc.get_queue(db, queue_id, ctx.org_id)
    recent = db.scalars(
        select(Token)
        .where(Token.queue_id == queue.id, Token.status.in_(("completed", "skipped", "cancelled")))
        .order_by(Token.finished_at.desc().nulls_last())
        .limit(15)
    ).all()
    return QueueBoardOut(
        queue=_queue_out(db, ctx, queue),
        waiting=_waiting(db, queue.id),
        recent=[TokenStaffOut.model_validate(t) for t in recent],
        server_time=datetime.now(UTC),
    )


@router.post(
    "/queues/{queue_id}/tokens", response_model=WalkInOut, status_code=status.HTTP_201_CREATED
)
def issue_walk_in(queue_id: uuid.UUID, body: WalkInCreate, ctx: Org, db: DbSession) -> WalkInOut:
    """Issue a token at the desk for a customer without a phone."""
    token, secret = tsvc.staff_add_token(db, queue_id, ctx.org_id, body.customer_name, ctx.user.id)
    return WalkInOut(
        token=TokenStaffOut.model_validate(token), tracking_path=f"/t/{token.id}#{secret}"
    )


# ---------- counters ----------


@router.post(
    "/queues/{queue_id}/counters", response_model=CounterOut, status_code=status.HTTP_201_CREATED
)
def add_counter(queue_id: uuid.UUID, body: CounterCreate, ctx: AdminOrg, db: DbSession) -> Counter:
    queue = qsvc.get_queue(db, queue_id, ctx.org_id)
    count = db.scalar(select(func.count()).where(Counter.queue_id == queue.id)) or 0
    if count >= 20:
        raise conflict("too_many_counters", "A queue can have at most 20 counters.")
    counter = Counter(organization_id=ctx.org_id, queue_id=queue.id, name=body.name)
    db.add(counter)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("duplicate_name", "A counter with this name already exists.") from exc
    return counter


@router.patch("/counters/{counter_id}", response_model=CounterOut)
def update_counter(
    counter_id: uuid.UUID, body: CounterUpdate, ctx: AdminOrg, db: DbSession
) -> Counter:
    counter = db.scalar(
        select(Counter)
        .where(Counter.id == counter_id, Counter.organization_id == ctx.org_id)
        .with_for_update()
    )
    if counter is None:
        raise not_found("Counter")
    if body.is_active is False:
        busy = db.scalar(
            select(Token.code).where(
                Token.counter_id == counter.id, Token.status.in_(("called", "serving"))
            )
        )
        if busy:
            raise conflict("counter_busy", f"Finish {busy} before switching this counter off.")
    for field, value in body.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(counter, field, value.strip() if isinstance(value, str) else value)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise conflict("duplicate_name", "A counter with this name already exists.") from exc
    return counter


@router.delete("/counters/{counter_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_counter(counter_id: uuid.UUID, ctx: AdminOrg, db: DbSession) -> None:
    # Lock the row so a concurrent call-next cannot assign a token while we delete.
    counter = db.scalar(
        select(Counter)
        .where(Counter.id == counter_id, Counter.organization_id == ctx.org_id)
        .with_for_update()
    )
    if counter is None:
        raise not_found("Counter")
    busy = db.scalar(
        select(Token.code).where(
            Token.counter_id == counter.id, Token.status.in_(("called", "serving"))
        )
    )
    if busy:
        raise conflict("counter_busy", f"Finish {busy} before removing this counter.")
    db.delete(counter)
    db.commit()


@router.get("/counters/{counter_id}/desk", response_model=CounterDeskOut)
def counter_desk(counter_id: uuid.UUID, ctx: Org, db: DbSession) -> CounterDeskOut:
    """Everything one service counter needs: its current token and who is next."""
    counter = _get_counter(db, counter_id, ctx.org_id)
    queue = qsvc.get_queue(db, counter.queue_id, ctx.org_id)
    qo = _queue_out(db, ctx, queue)
    co = next(c for c in qo.counters if c.id == counter.id)
    today = tsvc.service_day(ctx.organization.timezone)
    served = db.scalar(
        select(func.count()).where(
            Token.counter_id == counter.id,
            Token.status == "completed",
            Token.service_date == today,
        )
    )
    return CounterDeskOut(
        counter=co,
        queue=qo,
        up_next=_waiting(db, queue.id, limit=5),
        served_today=int(served or 0),
        server_time=datetime.now(UTC),
    )


@router.post("/counters/{counter_id}/call-next", response_model=CallNextOut)
def call_next(counter_id: uuid.UUID, ctx: Org, db: DbSession) -> CallNextOut:
    """Assign the oldest waiting token (FIFO) to this counter.

    Safe under concurrency: simultaneous calls from different counters always receive
    different tokens; a counter that already holds a token gets `409 counter_busy`.
    """
    token = tsvc.call_next(db, counter_id, ctx.org_id, ctx.user.id)
    if token is None:
        return CallNextOut(token=None, message="Nobody is waiting.")
    return CallNextOut(token=TokenStaffOut.model_validate(token), message=f"Calling {token.code}.")


# ---------- tokens ----------


@router.post("/tokens/{token_id}/transition", response_model=TokenStaffOut)
def transition_token(token_id: uuid.UUID, body: TransitionIn, ctx: Org, db: DbSession) -> Token:
    """Move a token through the state machine.

    | action | from | to |
    |---|---|---|
    | start | called | serving |
    | complete | serving | completed |
    | skip | called | skipped |
    | cancel | waiting, called, serving | cancelled |
    | requeue | skipped | waiting |
    """
    return tsvc.apply_transition(db, token_id, body.action, ctx.org_id, ctx.user.id)


# ---------- analytics ----------


@router.get("/analytics", response_model=AnalyticsOut, tags=["analytics"])
def analytics(
    ctx: Org,
    db: DbSession,
    days: int = Query(7, ge=1, le=90),
    queue_id: uuid.UUID | None = None,
) -> dict:
    if queue_id is not None:
        qsvc.get_queue(db, queue_id, ctx.org_id)  # isolation check
    return org_analytics(db, ctx.organization, days, queue_id)
