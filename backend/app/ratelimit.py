"""Postgres-backed fixed-window rate limiting.

In-memory limiters do not work on serverless: each invocation may land on a different
instance. A single upsert per request keeps the counter shared and atomic.
"""

import random
from datetime import UTC, datetime, timedelta

from fastapi import Request
from sqlalchemy import text

from app.config import get_settings
from app.db import engine
from app.errors import AppError
from app.security import hash_identifier


def client_ip(request: Request) -> str:
    # Forwarding headers are client-controlled unless a trusted proxy (e.g. Vercel's edge)
    # overwrites them, so they are only honoured when TRUST_PROXY_HEADERS is enabled.
    if get_settings().trust_proxy_headers:
        real = request.headers.get("x-real-ip")
        if real:
            return real.strip()
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


_UPSERT = text(
    """
    INSERT INTO rate_limit_buckets (key, window_start, count)
    VALUES (:key, :window_start, 1)
    ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_buckets.count + 1
    RETURNING count
    """
)
_CLEANUP = text("DELETE FROM rate_limit_buckets WHERE window_start < :cutoff")


def enforce(request: Request, scope: str, limit: int, window_seconds: int = 60) -> None:
    settings = get_settings()
    if not settings.rate_limit_enabled:
        return
    now = datetime.now(UTC)
    epoch = int(now.timestamp())
    window_start = datetime.fromtimestamp(epoch - epoch % window_seconds, UTC)
    key = f"{scope}:{hash_identifier(client_ip(request))}"
    retry_after = window_seconds - epoch % window_seconds

    # Own connection + commit so the count survives even if the request transaction rolls back.
    with engine.begin() as conn:
        count = conn.execute(_UPSERT, {"key": key, "window_start": window_start}).scalar_one()
        if random.random() < 0.01:  # noqa: S311 - opportunistic cleanup, not security-relevant
            conn.execute(_CLEANUP, {"cutoff": now - timedelta(hours=1)})

    if count > limit:
        raise AppError(
            429,
            "rate_limited",
            "Too many requests. Please wait a moment and try again.",
            {"retry_after_seconds": retry_after},
            headers={"Retry-After": str(retry_after)},
        )
