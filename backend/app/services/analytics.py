"""Operational analytics computed directly from token history in the org's local time."""

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models import Organization


def _range(org: Organization, days: int) -> tuple[datetime, date, date]:
    tz = ZoneInfo(org.timezone)
    today = datetime.now(UTC).astimezone(tz).date()
    start_day = today - timedelta(days=days - 1)
    start = datetime.combine(start_day, datetime.min.time(), tzinfo=tz)
    return start, start_day, today


_TOTALS = text(
    """
    SELECT
      count(*)                                              AS joined,
      count(*) FILTER (WHERE status = 'completed')          AS completed,
      count(*) FILTER (WHERE status = 'cancelled')          AS cancelled,
      count(*) FILTER (WHERE status = 'skipped')            AS skipped,
      avg(extract(epoch FROM called_at - created_at))
          FILTER (WHERE called_at IS NOT NULL)              AS avg_wait,
      percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM called_at - created_at))
          FILTER (WHERE called_at IS NOT NULL)              AS p90_wait,
      avg(extract(epoch FROM finished_at - started_at))
          FILTER (WHERE status = 'completed' AND started_at IS NOT NULL) AS avg_service
    FROM tokens
    WHERE organization_id = :org AND created_at >= :start
      AND (CAST(:queue AS uuid) IS NULL OR queue_id = CAST(:queue AS uuid))
    """
)

_DAILY = text(
    """
    SELECT d::date AS day,
           count(t.id)                                       AS joined,
           count(t.id) FILTER (WHERE t.status = 'completed') AS completed,
           avg(extract(epoch FROM t.called_at - t.created_at))
               FILTER (WHERE t.called_at IS NOT NULL)        AS avg_wait
    FROM generate_series(CAST(:start_day AS date), CAST(:end_day AS date), interval '1 day') d
    LEFT JOIN tokens t
      ON t.organization_id = :org
     AND (CAST(:queue AS uuid) IS NULL OR t.queue_id = CAST(:queue AS uuid))
     AND (t.created_at AT TIME ZONE :tz)::date = d::date
    GROUP BY d ORDER BY d
    """
)

_HOURLY = text(
    """
    SELECT h AS hour,
           count(t.id) AS joined,
           avg(extract(epoch FROM t.called_at - t.created_at))
               FILTER (WHERE t.called_at IS NOT NULL) AS avg_wait
    FROM generate_series(0, 23) h
    LEFT JOIN tokens t
      ON t.organization_id = :org AND t.created_at >= :start
     AND (CAST(:queue AS uuid) IS NULL OR t.queue_id = CAST(:queue AS uuid))
     AND extract(hour FROM t.created_at AT TIME ZONE :tz) = h
    GROUP BY h ORDER BY h
    """
)

_BY_QUEUE = text(
    """
    SELECT q.id, q.name,
           count(t.id) AS joined,
           count(t.id) FILTER (WHERE t.status = 'completed') AS completed,
           count(t.id) FILTER (WHERE t.status IN ('cancelled', 'skipped')) AS dropped,
           avg(extract(epoch FROM t.called_at - t.created_at))
               FILTER (WHERE t.called_at IS NOT NULL) AS avg_wait,
           avg(extract(epoch FROM t.finished_at - t.started_at))
               FILTER (WHERE t.status = 'completed' AND t.started_at IS NOT NULL) AS avg_service
    FROM queues q
    LEFT JOIN tokens t ON t.queue_id = q.id AND t.created_at >= :start
    WHERE q.organization_id = :org
      AND (CAST(:queue AS uuid) IS NULL OR q.id = CAST(:queue AS uuid))
    GROUP BY q.id, q.name ORDER BY joined DESC, q.name
    """
)

_BY_COUNTER = text(
    """
    SELECT c.id, c.name, q.name AS queue_name,
           count(t.id) AS completed,
           avg(extract(epoch FROM t.finished_at - t.started_at)) AS avg_service
    FROM counters c
    JOIN queues q ON q.id = c.queue_id
    LEFT JOIN tokens t ON t.counter_id = c.id AND t.status = 'completed'
                      AND t.started_at IS NOT NULL AND t.created_at >= :start
    WHERE c.organization_id = :org
      AND (CAST(:queue AS uuid) IS NULL OR q.id = CAST(:queue AS uuid))
    GROUP BY c.id, c.name, q.name ORDER BY completed DESC, q.name, c.name
    """
)


def _r(v: Any) -> int | None:
    return round(float(v)) if v is not None else None


def org_analytics(
    db: Session, org: Organization, days: int, queue_id: uuid.UUID | None = None
) -> dict[str, Any]:
    start, start_day, today = _range(org, days)
    p = {"org": org.id, "start": start, "tz": org.timezone, "queue": queue_id}

    t = db.execute(_TOTALS, p).mappings().one()
    joined = int(t["joined"])
    completed = int(t["completed"])
    daily = db.execute(_DAILY, {**p, "start_day": start_day, "end_day": today}).mappings().all()
    hourly = db.execute(_HOURLY, p).mappings().all()
    by_queue = db.execute(_BY_QUEUE, p).mappings().all()
    by_counter = db.execute(_BY_COUNTER, p).mappings().all()

    peak = max(hourly, key=lambda r: r["joined"]) if hourly else None
    return {
        "range_days": days,
        "start_date": start_day,
        "end_date": today,
        "timezone": org.timezone,
        "totals": {
            "joined": joined,
            "completed": completed,
            "cancelled": int(t["cancelled"]),
            "skipped": int(t["skipped"]),
            "completion_rate": round(completed / joined, 4) if joined else None,
            "avg_wait_seconds": _r(t["avg_wait"]),
            "p90_wait_seconds": _r(t["p90_wait"]),
            "avg_service_seconds": _r(t["avg_service"]),
            "peak_hour": peak["hour"] if peak and peak["joined"] else None,
        },
        "daily": [
            {
                "date": r["day"],
                "joined": r["joined"],
                "completed": r["completed"],
                "avg_wait_seconds": _r(r["avg_wait"]),
            }
            for r in daily
        ],
        "hourly": [
            {"hour": r["hour"], "joined": r["joined"], "avg_wait_seconds": _r(r["avg_wait"])}
            for r in hourly
        ],
        "queues": [
            {
                "queue_id": r["id"],
                "name": r["name"],
                "joined": r["joined"],
                "completed": r["completed"],
                "dropped": r["dropped"],
                "avg_wait_seconds": _r(r["avg_wait"]),
                "avg_service_seconds": _r(r["avg_service"]),
            }
            for r in by_queue
        ],
        "counters": [
            {
                "counter_id": r["id"],
                "name": r["name"],
                "queue_name": r["queue_name"],
                "completed": r["completed"],
                "avg_service_seconds": _r(r["avg_service"]),
            }
            for r in by_counter
        ],
    }
