"""Latency and concurrency benchmark against a running API.

    RATE_LIMIT_ENABLED=false uvicorn app.main:app --port 8002
    python scripts/benchmark.py http://127.0.0.1:8002

Creates its own throwaway organization; the demo workspace is only read.
"""

import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

import httpx

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8002") + "/api"
HEADERS = {"X-Requested-With": "queueless"}


def pct(values: list[float], p: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(p * (len(ordered) - 1)))]


def timed(fn) -> tuple[float, httpx.Response]:
    t = time.perf_counter()
    r = fn()
    return (time.perf_counter() - t) * 1000, r


def report(name: str, ms: list[float], extra: str = "") -> None:
    p50, p95 = pct(ms, 0.5), pct(ms, 0.95)
    print(f"| {name} | {len(ms)} | {p50:.0f} ms | {p95:.0f} ms | {extra} |")


def main() -> None:
    demo = httpx.Client(base_url=BASE, headers=HEADERS, timeout=30)
    demo.post("/auth/demo").raise_for_status()
    staff = httpx.Client(base_url=BASE, headers=HEADERS, timeout=30)
    staff.post(
        "/auth/register",
        json={
            "email": f"bench-{uuid.uuid4().hex[:8]}@example.com",
            "password": "benchmark-password",
            "full_name": "Bench",
        },
    ).raise_for_status()
    staff.post("/organization", json={"name": "Benchmark"}).raise_for_status()
    q = staff.post(
        "/queues", json={"name": "Load", "counters": [f"C{i}" for i in range(10)]}
    ).json()
    staff.post(f"/queues/{q['id']}/status", json={"status": "open"}).raise_for_status()
    public = httpx.Client(base_url=BASE, timeout=30)

    print("| Operation | Requests | p50 | p95 | Notes |")
    print("|---|---|---|---|---|")

    for name, fn in [
        ("GET public queue", lambda: public.get("/public/queues/demo-gp")),
        ("GET queue list (demo)", lambda: demo.get("/queues")),
        ("GET analytics, 30 days (demo)", lambda: demo.get("/analytics?days=30")),
    ]:
        results = [timed(fn) for _ in range(50)]
        assert all(r.status_code == 200 for _, r in results)
        report(name, [m for m, _ in results], "sequential")

    n = 200

    def join(_: int):
        return timed(
            lambda: public.post(
                f"/public/queues/{q['public_slug']}/join",
                json={"idempotency_key": uuid.uuid4().hex},
            )
        )

    start = time.perf_counter()
    with ThreadPoolExecutor(20) as pool:
        joins = list(pool.map(join, range(n)))
    elapsed = time.perf_counter() - start
    codes = {r.json()["token"]["code"] for _, r in joins if r.status_code == 201}
    assert len(codes) == n, f"expected {n} unique tokens, got {len(codes)}"
    report(
        "POST join, 20 concurrent",
        [m for m, _ in joins],
        f"{n / elapsed:.0f} joins/s, {len(codes)} unique codes",
    )

    def call(counter_id: str):
        out = []
        while True:
            ms, r = timed(lambda: staff.post(f"/counters/{counter_id}/call-next"))
            r.raise_for_status()
            token = r.json()["token"]
            if token is None:
                return out
            out.append((ms, token["code"]))
            for action in ("start", "complete"):
                staff.post(
                    f"/tokens/{token['id']}/transition", json={"action": action}
                ).raise_for_status()

    with ThreadPoolExecutor(10) as pool:
        served = [x for batch in pool.map(call, [c["id"] for c in q["counters"]]) for x in batch]
    unique = {code for _, code in served}
    assert len(served) == len(unique) == n, f"served {len(served)}, unique {len(unique)}"
    report("POST call-next, 10 counters", [m for m, _ in served], "0 double assignments")


if __name__ == "__main__":
    main()
