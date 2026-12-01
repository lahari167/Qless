"""Concurrency tests. Each worker uses its own database session/connection and all workers are
released at the same instant by a barrier, so row locks are genuinely contended."""

import threading
import uuid
from collections import Counter as Tally
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import select

from app.db import SessionLocal
from app.errors import AppError
from app.models import Token
from app.services import tokens as tsvc
from tests.conftest import create_queue, join, make_client


def _run_parallel(n: int, fn):
    barrier = threading.Barrier(n)

    def worker(i: int):
        barrier.wait()
        return fn(i)

    with ThreadPoolExecutor(max_workers=n) as pool:
        return list(pool.map(worker, range(n)))


def _setup(staff, counters: int):
    q = create_queue(staff, counters=[f"Desk {i + 1}" for i in range(counters)])
    me = staff.get("/api/auth/me").json()
    return q, uuid.UUID(me["organization"]["id"]), uuid.UUID(me["user"]["id"])


def test_concurrent_joins_get_unique_gapless_numbers(staff):
    q, _, _ = _setup(staff, 1)
    n = 40

    def do_join(i: int):
        with SessionLocal() as db:
            token, _, created = tsvc.join_queue(db, q["public_slug"], f"P{i}", uuid.uuid4().hex)
            return token.number, created

    results = _run_parallel(n, do_join)
    numbers = sorted(num for num, _ in results)
    assert numbers == list(range(1, n + 1))
    assert all(created for _, created in results)


def test_concurrent_duplicate_submissions_create_one_token(staff):
    q, _, _ = _setup(staff, 1)
    key = uuid.uuid4().hex

    def do_join(_: int):
        with SessionLocal() as db:
            token, secret, created = tsvc.join_queue(db, q["public_slug"], "Same", key)
            return token.id, secret, created

    results = _run_parallel(12, do_join)
    assert len({tid for tid, _, _ in results}) == 1
    assert len({s for _, s, _ in results}) == 1
    assert sum(created for _, _, created in results) == 1


def test_parallel_counters_never_receive_the_same_token(staff):
    counters = 8
    q, org_id, user_id = _setup(staff, counters)
    for i in range(30):
        assert join(make_client(), q["public_slug"], f"C{i}").status_code == 201
    counter_ids = [uuid.UUID(c["id"]) for c in q["counters"]]

    def call(i: int):
        with SessionLocal() as db:
            tok = tsvc.call_next(db, counter_ids[i], org_id, user_id)
            return tok.code if tok else None

    codes = _run_parallel(counters, call)
    assert None not in codes
    assert len(set(codes)) == counters  # no double assignment
    # FIFO: exactly the first eight numbers were taken
    assert sorted(codes) == [f"A-{i:03d}" for i in range(1, counters + 1)]

    with SessionLocal() as db:
        active = db.scalars(select(Token).where(Token.status == "called")).all()
        per_counter = Tally(t.counter_id for t in active)
        assert set(per_counter.values()) == {1}


def test_same_counter_double_click_assigns_once(staff):
    q, org_id, user_id = _setup(staff, 1)
    for _ in range(5):
        join(make_client(), q["public_slug"])
    cid = uuid.UUID(q["counters"][0]["id"])

    def call(_: int):
        with SessionLocal() as db:
            try:
                tok = tsvc.call_next(db, cid, org_id, user_id)
                return ("ok", tok.code if tok else None)
            except AppError as e:
                return ("err", e.code)

    results = _run_parallel(10, call)
    oks = [r for r in results if r[0] == "ok"]
    assert len(oks) == 1
    assert oks[0][1] == "A-001"
    assert all(code == "counter_busy" for kind, code in results if kind == "err")


def test_drain_queue_with_many_counters_assigns_each_token_once(staff):
    """Counters repeatedly call/complete in parallel until the queue is empty."""
    counters = 6
    q, org_id, user_id = _setup(staff, counters)
    total = 36
    for _ in range(total):
        join(make_client(), q["public_slug"])
    counter_ids = [uuid.UUID(c["id"]) for c in q["counters"]]
    served: list[list[str]] = [[] for _ in range(counters)]

    def desk(i: int):
        while True:
            with SessionLocal() as db:
                tok = tsvc.call_next(db, counter_ids[i], org_id, user_id)
                if tok is None:
                    return
                served[i].append(tok.code)
                tsvc.apply_transition(db, tok.id, "start", org_id, user_id)
                tsvc.apply_transition(db, tok.id, "complete", org_id, user_id)

    _run_parallel(counters, desk)
    all_codes = [c for s in served for c in s]
    assert len(all_codes) == total
    assert len(set(all_codes)) == total


def test_concurrent_transitions_only_one_wins(staff):
    q, org_id, user_id = _setup(staff, 1)
    join(make_client(), q["public_slug"])
    with SessionLocal() as db:
        tok = tsvc.call_next(db, uuid.UUID(q["counters"][0]["id"]), org_id, user_id)
    assert tok is not None

    def act(i: int):
        action = "start" if i % 2 == 0 else "skip"
        with SessionLocal() as db:
            try:
                return tsvc.apply_transition(db, tok.id, action, org_id, user_id).status
            except AppError as e:
                return e.code

    results = _run_parallel(10, act)
    winners = [r for r in results if r in ("serving", "skipped")]
    assert len(winners) == 1
    assert results.count("invalid_transition") == 9
