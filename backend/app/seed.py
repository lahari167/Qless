"""Seed (or reset) the isolated demo organization.

    python -m app.seed

Only rows belonging to the demo organization and its users are touched. History is produced
by simulating real FIFO service on multiple counters, so every analytics number the demo shows
is computed by the same SQL that runs for real organizations.
"""

import math
import random
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, func, insert, select
from sqlalchemy.orm import Session

from app.auth_constants import DEMO_EMAIL
from app.config import get_settings
from app.db import SessionLocal
from app.models import Counter, Membership, Organization, Queue, Token, TokenEvent, User
from app.security import hash_password, hash_token_secret, new_token_secret

DEMO_SLUG = "demo-northside-clinic"
DEMO_TZ = "Europe/London"
HISTORY_DAYS = 30
LIVE_MOMENT = time(10, 50)

STAFF = [
    (DEMO_EMAIL, "Alex Morgan", "owner"),
    ("priya.demo@queueless.app", "Priya Shah", "admin"),
    ("sam.demo@queueless.app", "Sam Okafor", "staff"),
]


@dataclass
class QueueSpec:
    name: str
    description: str
    prefix: str
    minutes: int
    counters: list[str]
    daily_mean: int
    public_slug: str


QUEUES = [
    QueueSpec(
        "General consultation",
        "Walk-in GP appointments. Please have your health card ready.",
        "A",
        12,
        ["Room 1", "Room 2", "Room 3"],
        92,
        "demo-gp",
    ),
    QueueSpec(
        "Pharmacy pickup",
        "Collect prescriptions prepared by the clinic pharmacy.",
        "P",
        4,
        ["Window A", "Window B"],
        140,
        "demo-pharmacy",
    ),
    QueueSpec(
        "Blood tests",
        "Fasting samples are taken first thing in the morning.",
        "L",
        6,
        ["Lab desk"],
        48,
        "demo-lab",
    ),
]

FIRST_NAMES = [
    "Maya",
    "Arjun",
    "Sofia",
    "Liam",
    "Aisha",
    "Noah",
    "Chen",
    "Grace",
    "Omar",
    "Ella",
    "Ravi",
    "Hannah",
    "Diego",
    "Zara",
    "Tom",
    "Leila",
    "Ben",
    "Ana",
    "Kofi",
    "Ruth",
]

# Relative arrival intensity per local hour (clinic open 08:00-18:00).
HOUR_WEIGHTS = {
    8: 1.4,
    9: 2.2,
    10: 2.6,
    11: 2.0,
    12: 1.2,
    13: 1.0,
    14: 1.3,
    15: 1.5,
    16: 1.9,
    17: 1.4,
}


def _arrivals(rng: random.Random, day: date, tz: ZoneInfo, mean: int) -> list[datetime]:
    weekday = day.weekday()
    if weekday == 6:  # closed Sunday
        return []
    scale = 0.55 if weekday == 5 else (1.15 if weekday == 0 else 1.0)
    total_w = sum(HOUR_WEIGHTS.values())
    out = []
    for hour, w in HOUR_WEIGHTS.items():
        lam = mean * scale * w / total_w
        # Poisson draw by inversion (small lambdas).
        n, p, threshold = 0, 1.0, math.exp(-lam)
        while True:
            p *= rng.random()
            if p <= threshold:
                break
            n += 1
        base = datetime.combine(day, time(hour), tzinfo=tz)
        out += [base + timedelta(seconds=rng.uniform(0, 3600)) for _ in range(n)]
    return sorted(out)


def _simulate(
    rng: random.Random,
    spec: QueueSpec,
    queue: Queue,
    counters: list[Counter],
    day: date,
    tz: ZoneInfo,
    now: datetime,
) -> list[dict]:
    free_at = {c.id: datetime.combine(day, time(8), tzinfo=tz) for c in counters}
    rows: list[dict] = []
    for i, arrived in enumerate(_arrivals(rng, day, tz, spec.daily_mean), start=1):
        if arrived > now:
            break
        row = {
            "id": uuid.uuid4(),
            "organization_id": queue.organization_id,
            "queue_id": queue.id,
            "service_date": day,
            "number": i,
            "code": f"{spec.prefix}-{i:03d}",
            "customer_name": (
                f"{rng.choice(FIRST_NAMES)} {rng.choice('ABCDEFGHJKLMNPRSTW')}."
                if rng.random() < 0.7
                else None
            ),
            "secret_hash": hash_token_secret(new_token_secret()),
            "created_at": arrived.astimezone(UTC),
            "counter_id": None,
            "called_at": None,
            "started_at": None,
            "finished_at": None,
            "cancel_reason": None,
            "status": "waiting",
        }
        roll = rng.random()
        if roll < 0.06:  # gave up while waiting
            left = arrived + timedelta(minutes=rng.uniform(4, 25))
            if left <= now:
                row.update(status="cancelled", cancel_reason="customer", finished_at=left)
            rows.append(row)
            continue
        cid = min(free_at, key=lambda k: free_at[k])
        called = max(arrived, free_at[cid])
        if called > now:
            rows.append(row)  # still waiting
            # Others behind are waiting too, but keep looping to preserve numbering.
            continue
        row.update(counter_id=cid, called_at=called)
        if roll < 0.12:  # no-show
            skipped = called + timedelta(seconds=rng.uniform(60, 150))
            free_at[cid] = skipped
            row.update(
                status="skipped" if skipped <= now else "called",
                finished_at=skipped if skipped <= now else None,
            )
            rows.append(row)
            continue
        started = called + timedelta(seconds=rng.uniform(25, 100))
        service = rng.lognormvariate(math.log(spec.minutes * 60), 0.35)
        finished = started + timedelta(seconds=service)
        free_at[cid] = finished
        if started > now:
            row.update(status="called")
        elif finished > now:
            row.update(status="serving", started_at=started)
        else:
            row.update(status="completed", started_at=started, finished_at=finished)
        rows.append(row)
    for r in rows:
        for k in ("called_at", "started_at", "finished_at"):
            if r[k] is not None:
                r[k] = r[k].astimezone(UTC)
    return rows


def _fix_active_per_counter(rows: list[dict]) -> None:
    """The simulation is sequential, but guarantee the one-active-token-per-counter invariant."""
    seen: set[uuid.UUID] = set()
    for r in sorted(
        rows, key=lambda r: r["called_at"] or datetime.max.replace(tzinfo=UTC), reverse=True
    ):
        if r["status"] in ("called", "serving"):
            if r["counter_id"] in seen:
                r.update(
                    status="completed",
                    finished_at=r["started_at"] or r["called_at"],
                    started_at=r["started_at"] or r["called_at"],
                )
            seen.add(r["counter_id"])


def reset_demo(db: Session, seed: int = 2026) -> Organization:
    settings = get_settings()
    rng = random.Random(seed)  # noqa: S311 - demo data, not security relevant

    # Core DELETE so ON DELETE CASCADE removes the demo org's queues, tokens and memberships.
    db.execute(delete(Organization).where(Organization.slug == DEMO_SLUG))
    emails = [e for e, _, _ in STAFF]
    db.execute(delete(User).where(func.lower(User.email).in_(emails)))
    db.flush()

    org = Organization(
        name="Northside Family Clinic",
        slug=DEMO_SLUG,
        kind="clinic",
        timezone=DEMO_TZ,
        is_demo=True,
    )
    db.add(org)
    db.flush()
    pw = hash_password(settings.demo_password)
    for email, name, role in STAFF:
        user = User(email=email, full_name=name, password_hash=pw)
        db.add(user)
        db.flush()
        db.add(Membership(user_id=user.id, organization_id=org.id, role=role))

    tz = ZoneInfo(DEMO_TZ)
    now = datetime.now(UTC).astimezone(tz)
    today = now.date()
    owner_id = db.scalar(select(User.id).where(User.email == DEMO_EMAIL))

    for spec in QUEUES:
        db.execute(delete(Queue).where(Queue.public_slug == spec.public_slug))
        queue = Queue(
            organization_id=org.id,
            name=spec.name,
            description=spec.description,
            public_slug=spec.public_slug,
            token_prefix=spec.prefix,
            status="open",
            default_service_minutes=spec.minutes,
        )
        db.add(queue)
        db.flush()
        counters = [
            Counter(organization_id=org.id, queue_id=queue.id, name=n) for n in spec.counters
        ]
        db.add_all(counters)
        db.flush()

        all_rows: list[dict] = []
        for offset in range(HISTORY_DAYS, -1, -1):
            day = today - timedelta(days=offset)
            if day == today:
                # Anchor today's live state to a busy mid-morning moment, then shift it so that
                # moment is "now". The demo always shows a working queue, whatever the hour.
                # During opening hours the real clock is used as-is.
                in_hours = time(9) <= now.time() <= time(17, 30)
                sim_now = now if in_hours else datetime.combine(day, LIVE_MOMENT, tzinfo=tz)
                rows = _simulate(rng, spec, queue, counters, day, tz, sim_now)
                shift = now - sim_now
                for r in rows:
                    for k in ("created_at", "called_at", "started_at", "finished_at"):
                        if r[k] is not None:
                            r[k] = r[k] + shift
            else:
                day_end = datetime.combine(day, time(23, 59), tzinfo=tz)
                rows = _simulate(rng, spec, queue, counters, day, tz, day_end)
            if day != today:
                for r in rows:  # historical days end with nothing left open
                    if r["status"] in ("waiting", "called", "serving"):
                        r.update(
                            status="cancelled",
                            cancel_reason="queue_closed",
                            finished_at=r["created_at"] + timedelta(hours=1),
                            counter_id=r["counter_id"] if r["called_at"] else None,
                        )
            all_rows += rows
            if day == today:
                queue.seq_date = today
                queue.seq_value = len(rows)
        _fix_active_per_counter(all_rows)
        if all_rows:
            db.execute(insert(Token), all_rows)
        todays = [r for r in all_rows if r["service_date"] == today]
        events = []
        for r in todays:
            events.append(
                {
                    "token_id": r["id"],
                    "organization_id": org.id,
                    "from_status": None,
                    "to_status": "waiting",
                    "actor_user_id": None,
                    "counter_id": None,
                    "created_at": r["created_at"],
                }
            )
            if r["called_at"]:
                events.append(
                    {
                        "token_id": r["id"],
                        "organization_id": org.id,
                        "from_status": "waiting",
                        "to_status": "called",
                        "actor_user_id": owner_id,
                        "counter_id": r["counter_id"],
                        "created_at": r["called_at"],
                    }
                )
            if r["started_at"]:
                events.append(
                    {
                        "token_id": r["id"],
                        "organization_id": org.id,
                        "from_status": "called",
                        "to_status": "serving",
                        "actor_user_id": owner_id,
                        "counter_id": r["counter_id"],
                        "created_at": r["started_at"],
                    }
                )
            if r["finished_at"]:
                events.append(
                    {
                        "token_id": r["id"],
                        "organization_id": org.id,
                        "from_status": {"completed": "serving", "skipped": "called"}.get(
                            r["status"], "waiting"
                        ),
                        "to_status": r["status"],
                        "actor_user_id": owner_id,
                        "counter_id": r["counter_id"],
                        "created_at": r["finished_at"],
                    }
                )
        if events:
            db.execute(insert(TokenEvent), events)
    db.commit()
    return org


def main() -> None:
    with SessionLocal() as db:
        org = reset_demo(db)
        n = db.scalar(
            select(func.count()).select_from(Token).where(Token.organization_id == org.id)
        )
        print(f"Demo organization ready: {org.name} ({n} tokens). Sign in as {DEMO_EMAIL}.")


if __name__ == "__main__":
    main()
