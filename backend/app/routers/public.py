"""Unauthenticated customer endpoints.

A token is only readable with its secret (`X-Token-Secret`). The secret is returned once on
join and lives in the URL fragment on the client, so it never appears in server logs.
"""

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Header, Request, Response, status
from sqlalchemy import select

from app.config import get_settings
from app.deps import DbSession
from app.errors import not_found
from app.models import Counter, Organization, Queue, Token
from app.ratelimit import enforce
from app.schemas import JoinIn, JoinOut, NowServing, PublicQueueOut, PublicTokenOut
from app.security import token_secret_matches
from app.services import estimates
from app.services import tokens as tsvc

router = APIRouter(prefix="/public", tags=["public"])

TokenSecret = Annotated[str | None, Header(alias="X-Token-Secret", description="Token secret")]


def _now_serving(db: DbSession, queue_id: uuid.UUID) -> list[NowServing]:
    rows = db.execute(
        select(Token.code, Counter.name, Token.status)
        .join(Counter, Counter.id == Token.counter_id)
        .where(Token.queue_id == queue_id, Token.status.in_(("called", "serving")))
        .order_by(Token.called_at.desc())
    ).all()
    return [NowServing(code=c, counter_name=n, status=s) for c, n, s in rows]


def _queue_with_org(db: DbSession, slug: str) -> tuple[Queue, Organization]:
    row = db.execute(
        select(Queue, Organization)
        .join(Organization, Organization.id == Queue.organization_id)
        .where(Queue.public_slug == slug)
    ).first()
    if row is None:
        raise not_found("Queue")
    return row[0], row[1]


def _poll_after(token: Token, position: int | None, approaching: bool) -> int:
    if token.status in tsvc.TERMINAL:
        return 0
    if token.status in ("called", "serving") or approaching:
        return 3000
    if position is not None and position > 15:
        return 15000
    return 7000


def build_public_token(db: DbSession, token: Token) -> PublicTokenOut:
    queue = db.get(Queue, token.queue_id)
    assert queue is not None
    org = db.get(Organization, token.organization_id)
    assert org is not None
    position = ahead = eta = None
    approaching = False
    if token.status == "waiting":
        cap = estimates.queue_capacity(db, queue)
        ahead = estimates.tokens_ahead(db, token)
        position = ahead + 1
        eta = estimates.estimate_wait_seconds(ahead, cap)
        approaching = estimates.is_approaching(position, cap)
    counter_name = None
    if token.counter_id and token.status in ("called", "serving"):
        counter = db.get(Counter, token.counter_id)
        counter_name = counter.name if counter else None
    return PublicTokenOut(
        id=token.id,
        code=token.code,
        status=token.status,
        customer_name=token.customer_name,
        queue_name=queue.name,
        queue_slug=queue.public_slug,
        queue_status=queue.status,
        organization_name=org.name,
        position=position,
        ahead=ahead,
        estimated_wait_seconds=eta,
        approaching=approaching,
        counter_name=counter_name,
        now_serving=_now_serving(db, queue.id),
        created_at=token.created_at,
        called_at=token.called_at,
        finished_at=token.finished_at,
        cancel_reason=token.cancel_reason,
        server_time=datetime.now(UTC),
        poll_after_ms=_poll_after(token, position, approaching),
    )


def _authorised_token(db: DbSession, token_id: uuid.UUID, secret: str | None) -> Token:
    token = db.get(Token, token_id)
    # Same 404 for "missing" and "wrong secret" so token ids cannot be probed.
    if token is None or not token_secret_matches(secret, token.secret_hash):
        raise not_found("Token")
    return token


@router.get("/queues/{slug}", response_model=PublicQueueOut)
def public_queue(slug: str, request: Request, db: DbSession) -> PublicQueueOut:
    enforce(request, "public_read", get_settings().rate_public_read_per_min)
    queue, org = _queue_with_org(db, slug)
    cap = estimates.queue_capacity(db, queue)
    waiting = estimates.waiting_count(db, queue.id)
    full = queue.max_waiting is not None and waiting >= queue.max_waiting
    return PublicQueueOut(
        name=queue.name,
        description=queue.description,
        organization_name=org.name,
        status=queue.status,
        accepting=queue.status == "open" and not full,
        waiting=waiting,
        estimated_wait_seconds=estimates.estimate_wait_seconds(waiting, cap),
        now_serving=_now_serving(db, queue.id),
        server_time=datetime.now(UTC),
    )


@router.post("/queues/{slug}/join", response_model=JoinOut)
def join(slug: str, body: JoinIn, request: Request, response: Response, db: DbSession) -> JoinOut:
    """Take a token. Retrying with the same `idempotency_key` returns the same token."""
    enforce(request, "join", get_settings().rate_join_per_min)
    token, secret, created = tsvc.join_queue(db, slug, body.customer_name, body.idempotency_key)
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return JoinOut(token=build_public_token(db, token), secret=secret, created=created)


@router.get("/tokens/{token_id}", response_model=PublicTokenOut)
def get_token(
    token_id: uuid.UUID, request: Request, db: DbSession, x_token_secret: TokenSecret = None
) -> PublicTokenOut:
    enforce(request, "public_read", get_settings().rate_public_read_per_min)
    return build_public_token(db, _authorised_token(db, token_id, x_token_secret))


@router.post("/tokens/{token_id}/cancel", response_model=PublicTokenOut)
def cancel_token(
    token_id: uuid.UUID, request: Request, db: DbSession, x_token_secret: TokenSecret = None
) -> PublicTokenOut:
    enforce(request, "public_write", get_settings().rate_join_per_min)
    token = _authorised_token(db, token_id, x_token_secret)
    return build_public_token(db, tsvc.customer_cancel(db, token))
