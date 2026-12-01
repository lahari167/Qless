import os
import uuid

os.environ.setdefault(
    "DATABASE_URL", "postgresql+psycopg://queueless:queueless@localhost:5433/queueless_test"
)
os.environ["ENVIRONMENT"] = "test"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["JWT_SECRET"] = "test-secret-0123456789abcdef0123456789abcdef"

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text

from alembic import command
from app.config import get_settings
from app.db import SessionLocal, engine
from app.main import app

TABLES = [
    "token_events",
    "tokens",
    "counters",
    "queues",
    "memberships",
    "users",
    "organizations",
    "rate_limit_buckets",
]


@pytest.fixture(scope="session", autouse=True)
def _migrate() -> None:
    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "alembic"))
    cfg.attributes["database_url"] = os.environ["DATABASE_URL"]
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")


@pytest.fixture(autouse=True)
def _clean() -> None:
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
    get_settings().rate_limit_enabled = False


@pytest.fixture
def db():
    s = SessionLocal()
    try:
        yield s
    finally:
        s.close()


def make_client() -> TestClient:
    return TestClient(app, headers={"X-Requested-With": "queueless"})


@pytest.fixture
def client() -> TestClient:
    return make_client()


def register(c: TestClient, email: str | None = None, org: str | None = "Acme Clinic") -> dict:
    email = email or f"user-{uuid.uuid4().hex[:8]}@example.com"
    r = c.post(
        "/api/auth/register",
        json={"email": email, "password": "correct-horse-battery", "full_name": "Test User"},
    )
    assert r.status_code == 201, r.text
    if org:
        r = c.post("/api/organization", json={"name": org, "kind": "clinic", "timezone": "UTC"})
        assert r.status_code == 201, r.text
    return {"email": email}


def create_queue(
    c: TestClient, counters: list[str] | None = None, open_: bool = True, **kw
) -> dict:
    body = {"name": kw.pop("name", f"Queue {uuid.uuid4().hex[:4]}"), "counters": counters or ["C1"]}
    body.update(kw)
    r = c.post("/api/queues", json=body)
    assert r.status_code == 201, r.text
    q = r.json()
    if open_:
        r = c.post(f"/api/queues/{q['id']}/status", json={"status": "open"})
        assert r.status_code == 200, r.text
        q = r.json()["queue"]
    return q


def join(c: TestClient, slug: str, name: str | None = None, key: str | None = None):
    return c.post(
        f"/api/public/queues/{slug}/join",
        json={"customer_name": name, "idempotency_key": key or uuid.uuid4().hex},
    )


@pytest.fixture
def staff(client: TestClient) -> TestClient:
    register(client)
    return client
