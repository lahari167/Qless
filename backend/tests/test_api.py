"""Integration tests through the HTTP API against a real PostgreSQL database."""

import uuid

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.seed import reset_demo
from tests.conftest import create_queue, join, make_client, register

# ---------- auth ----------


class TestAuth:
    def test_register_login_me_logout(self, client: TestClient):
        info = register(client, org=None)
        me = client.get("/api/auth/me").json()
        assert me["user"]["email"] == info["email"]
        assert me["organization"] is None

        client.post("/api/auth/logout")
        assert client.get("/api/auth/me").status_code == 401

        r = client.post(
            "/api/auth/login",
            json={"email": info["email"].upper(), "password": "correct-horse-battery"},
        )
        assert r.status_code == 200
        assert r.json()["access_token"]

    def test_wrong_password_is_generic_401(self, client: TestClient):
        info = register(client, org=None)
        r = make_client().post(
            "/api/auth/login", json={"email": info["email"], "password": "nope-nope-nope"}
        )
        assert r.status_code == 401
        assert r.json()["error"]["code"] == "invalid_credentials"
        r = make_client().post(
            "/api/auth/login", json={"email": "ghost@example.com", "password": "nope-nope-nope"}
        )
        assert r.json()["error"]["code"] == "invalid_credentials"

    def test_duplicate_email_rejected_case_insensitively(self, client: TestClient):
        register(client, email="dup@example.com", org=None)
        r = make_client().post(
            "/api/auth/register",
            json={
                "email": "DUP@example.com",
                "password": "correct-horse-battery",
                "full_name": "X",
            },
        )
        assert r.status_code == 409

    def test_short_password_validation_error_shape(self, client: TestClient):
        r = client.post(
            "/api/auth/register",
            json={"email": "a@example.com", "password": "short", "full_name": "A"},
        )
        assert r.status_code == 422
        body = r.json()["error"]
        assert body["code"] == "validation_error"
        assert body["details"][0]["field"] == "password"

    def test_cookie_writes_require_csrf_header(self, staff: TestClient):
        bare = TestClient(staff.app, cookies=staff.cookies)
        r = bare.post("/api/queues", json={"name": "No header"})
        assert r.status_code == 403
        assert r.json()["error"]["code"] == "csrf_failed"

    def test_bearer_token_works_without_cookie(self, client: TestClient):
        register(client)
        token = client.post(
            "/api/auth/login",
            json={
                "email": client.get("/api/auth/me").json()["user"]["email"],
                "password": "correct-horse-battery",
            },
        ).json()["access_token"]
        api = TestClient(client.app, headers={"Authorization": f"Bearer {token}"})
        assert api.post("/api/queues", json={"name": "Via bearer"}).status_code == 201

    def test_onboarding_only_once(self, staff: TestClient):
        r = staff.post("/api/organization", json={"name": "Second org"})
        assert r.status_code == 409

    def test_rate_limit_on_login(self, client: TestClient):
        settings = get_settings()
        settings.rate_limit_enabled = True
        settings.rate_auth_per_min = 3
        try:
            responses = [
                client.post(
                    "/api/auth/login", json={"email": "x@example.com", "password": "whatever"}
                )
                for _ in range(8)
            ]
        finally:
            settings.rate_auth_per_min = 10
        codes = [r.status_code for r in responses]
        # Fixed windows: even if the run straddles a minute boundary, at most 3 + 3 pass.
        assert codes[:3] == [401, 401, 401]
        assert 429 in codes
        limited = responses[codes.index(429)]
        assert limited.json()["error"]["code"] == "rate_limited"
        assert int(limited.headers["Retry-After"]) > 0


# ---------- isolation & roles ----------


class TestIsolation:
    def test_other_org_cannot_see_or_touch_resources(self, staff: TestClient):
        q = create_queue(staff, counters=["Desk"])
        tok = join(make_client(), q["public_slug"]).json()["token"]

        other = make_client()
        register(other, org="Other Org")
        assert other.get(f"/api/queues/{q['id']}").status_code == 404
        assert other.get(f"/api/queues/{q['id']}/board").status_code == 404
        assert other.post(f"/api/counters/{q['counters'][0]['id']}/call-next").status_code == 404
        assert (
            other.post(f"/api/tokens/{tok['id']}/transition", json={"action": "cancel"}).status_code
            == 404
        )
        assert other.get("/api/queues").json() == []
        assert other.get(f"/api/analytics?queue_id={q['id']}").status_code == 404

    def test_staff_role_cannot_configure(self, staff: TestClient):
        q = create_queue(staff)
        r = staff.post(
            "/api/organization/members",
            json={
                "email": "s@example.com",
                "full_name": "S",
                "password": "staff-password-1",
                "role": "staff",
            },
        )
        assert r.status_code == 201
        s = make_client()
        s.post("/api/auth/login", json={"email": "s@example.com", "password": "staff-password-1"})
        assert s.post("/api/queues", json={"name": "Nope"}).status_code == 403
        assert s.patch(f"/api/queues/{q['id']}", json={"name": "Renamed"}).status_code == 403
        assert s.patch("/api/organization", json={"name": "Hijack"}).status_code == 403
        # ...but can operate the queue
        assert s.post(f"/api/counters/{q['counters'][0]['id']}/call-next").status_code == 200

    def test_unauthenticated(self, client: TestClient):
        r = client.get("/api/queues")
        assert r.status_code == 401
        assert r.json()["error"]["code"] == "unauthenticated"


# ---------- full queue lifecycle ----------


class TestQueueLifecycle:
    def test_customer_and_staff_journey(self, staff: TestClient):
        q = create_queue(
            staff, counters=["Desk 1", "Desk 2"], token_prefix="B", default_service_minutes=4
        )
        slug = q["public_slug"]
        customer = make_client()

        pub = customer.get(f"/api/public/queues/{slug}").json()
        assert pub["accepting"] is True
        assert pub["waiting"] == 0

        joined = [join(customer, slug, f"Guest {i}").json() for i in range(3)]
        codes = [j["token"]["code"] for j in joined]
        assert codes == ["B-001", "B-002", "B-003"]
        third = joined[2]
        assert third["token"]["position"] == 3
        assert third["token"]["ahead"] == 2
        # 2 ahead, 2 counters, 240s each -> 240s
        assert third["token"]["estimated_wait_seconds"] == 240

        # token page requires the secret
        tid, secret = third["token"]["id"], third["secret"]
        assert customer.get(f"/api/public/tokens/{tid}").status_code == 404
        assert (
            customer.get(
                f"/api/public/tokens/{tid}", headers={"X-Token-Secret": "wrong"}
            ).status_code
            == 404
        )
        assert (
            customer.get(
                f"/api/public/tokens/{tid}", headers={"X-Token-Secret": secret}
            ).status_code
            == 200
        )

        d1, d2 = (c["id"] for c in q["counters"])
        a = staff.post(f"/api/counters/{d1}/call-next").json()["token"]
        b = staff.post(f"/api/counters/{d2}/call-next").json()["token"]
        assert (a["code"], b["code"]) == ("B-001", "B-002")  # FIFO

        # counter cannot call twice
        r = staff.post(f"/api/counters/{d1}/call-next")
        assert r.status_code == 409
        assert r.json()["error"]["code"] == "counter_busy"

        # customer 3 is now first and approaching
        t3 = customer.get(f"/api/public/tokens/{tid}", headers={"X-Token-Secret": secret}).json()
        assert t3["position"] == 1
        assert t3["approaching"] is True
        assert {n["code"] for n in t3["now_serving"]} == {"B-001", "B-002"}

        # invalid transition: complete before start
        r = staff.post(f"/api/tokens/{a['id']}/transition", json={"action": "complete"})
        assert r.status_code == 409
        assert r.json()["error"]["code"] == "invalid_transition"

        assert (
            staff.post(f"/api/tokens/{a['id']}/transition", json={"action": "start"}).json()[
                "status"
            ]
            == "serving"
        )
        done = staff.post(f"/api/tokens/{a['id']}/transition", json={"action": "complete"}).json()
        assert done["status"] == "completed"
        assert done["finished_at"]

        # skip B-002 (no-show) and requeue it
        assert (
            staff.post(f"/api/tokens/{b['id']}/transition", json={"action": "skip"}).json()[
                "status"
            ]
            == "skipped"
        )
        assert (
            staff.post(f"/api/tokens/{b['id']}/transition", json={"action": "requeue"}).json()[
                "status"
            ]
            == "waiting"
        )

        # desk 1 calls next: B-002 is back at the front (lower number)
        nxt = staff.post(f"/api/counters/{d1}/call-next").json()["token"]
        assert nxt["code"] == "B-002"

        # customer 3 is called by desk 2
        staff.post(f"/api/counters/{d2}/call-next")
        t3 = customer.get(f"/api/public/tokens/{tid}", headers={"X-Token-Secret": secret}).json()
        assert t3["status"] == "called"
        assert t3["counter_name"] == "Desk 2"
        assert t3["position"] is None

        board = staff.get(f"/api/queues/{q['id']}/board").json()
        assert board["waiting"] == []
        assert board["queue"]["stats"]["completed_today"] == 1

        analytics = staff.get("/api/analytics?days=1").json()
        assert analytics["totals"]["joined"] == 3
        assert analytics["totals"]["completed"] == 1
        assert analytics["totals"]["peak_hour"] is not None
        assert len(analytics["hourly"]) == 24

        activity = staff.get("/api/organization/activity").json()
        assert activity[0]["to_status"] == "called"

    def test_empty_queue_call_next(self, staff: TestClient):
        q = create_queue(staff)
        r = staff.post(f"/api/counters/{q['counters'][0]['id']}/call-next")
        assert r.status_code == 200
        assert r.json()["token"] is None

    def test_paused_queue_rejects_joins_but_serves(self, staff: TestClient):
        q = create_queue(staff)
        join(make_client(), q["public_slug"])
        staff.post(f"/api/queues/{q['id']}/status", json={"status": "paused"})
        r = join(make_client(), q["public_slug"])
        assert r.status_code == 409
        assert r.json()["error"]["code"] == "queue_not_accepting"
        assert staff.post(f"/api/counters/{q['counters'][0]['id']}/call-next").json()["token"]

    def test_close_cancels_waiting_and_blocks_calls(self, staff: TestClient):
        q = create_queue(staff)
        tok = join(make_client(), q["public_slug"]).json()
        join(make_client(), q["public_slug"])
        r = staff.post(f"/api/queues/{q['id']}/status", json={"status": "closed"}).json()
        assert r["cancelled_tokens"] == 2
        t = (
            make_client()
            .get(
                f"/api/public/tokens/{tok['token']['id']}",
                headers={"X-Token-Secret": tok["secret"]},
            )
            .json()
        )
        assert t["status"] == "cancelled"
        assert t["cancel_reason"] == "queue_closed"
        assert t["poll_after_ms"] == 0
        r = staff.post(f"/api/counters/{q['counters'][0]['id']}/call-next")
        assert r.json()["error"]["code"] == "queue_closed"
        # closed -> paused is not a valid transition
        r = staff.post(f"/api/queues/{q['id']}/status", json={"status": "paused"})
        assert r.status_code == 409

    def test_idempotent_join_returns_same_token_and_secret(self, staff: TestClient):
        q = create_queue(staff)
        key = uuid.uuid4().hex
        c = make_client()
        first = join(c, q["public_slug"], key=key)
        second = join(c, q["public_slug"], key=key)
        assert first.status_code == 201
        assert second.status_code == 200
        assert first.json()["token"]["id"] == second.json()["token"]["id"]
        assert first.json()["secret"] == second.json()["secret"]
        assert staff.get(f"/api/queues/{q['id']}").json()["stats"]["waiting"] == 1

    def test_capacity_limit(self, staff: TestClient):
        q = create_queue(staff, max_waiting=1)
        assert join(make_client(), q["public_slug"]).status_code == 201
        r = join(make_client(), q["public_slug"])
        assert r.json()["error"]["code"] == "queue_full"

    def test_customer_cancel(self, staff: TestClient):
        q = create_queue(staff)
        j = join(make_client(), q["public_slug"]).json()
        c = make_client()
        assert (
            c.post(
                f"/api/public/tokens/{j['token']['id']}/cancel", headers={"X-Token-Secret": "bad"}
            ).status_code
            == 404
        )
        r = c.post(
            f"/api/public/tokens/{j['token']['id']}/cancel", headers={"X-Token-Secret": j["secret"]}
        )
        assert r.json()["status"] == "cancelled"
        r = c.post(
            f"/api/public/tokens/{j['token']['id']}/cancel", headers={"X-Token-Secret": j["secret"]}
        )
        assert r.status_code == 409

    def test_walk_in_and_counter_desk(self, staff: TestClient):
        q = create_queue(staff, counters=["Front"])
        r = staff.post(f"/api/queues/{q['id']}/tokens", json={"customer_name": "Walk-in"})
        assert r.status_code == 201
        assert r.json()["tracking_path"].startswith("/t/")
        desk = staff.get(f"/api/counters/{q['counters'][0]['id']}/desk").json()
        assert desk["up_next"][0]["customer_name"] == "Walk-in"
        assert desk["counter"]["current_token"] is None

    def test_counter_cannot_be_disabled_while_busy(self, staff: TestClient):
        q = create_queue(staff)
        cid = q["counters"][0]["id"]
        join(make_client(), q["public_slug"])
        staff.post(f"/api/counters/{cid}/call-next")
        r = staff.patch(f"/api/counters/{cid}", json={"is_active": False})
        assert r.json()["error"]["code"] == "counter_busy"

    def test_delete_queue_requires_closed(self, staff: TestClient):
        q = create_queue(staff)
        assert staff.delete(f"/api/queues/{q['id']}").status_code == 409
        staff.post(f"/api/queues/{q['id']}/status", json={"status": "closed"})
        assert staff.delete(f"/api/queues/{q['id']}").status_code == 204

    def test_duplicate_queue_name(self, staff: TestClient):
        create_queue(staff, name="Front desk")
        r = staff.post("/api/queues", json={"name": "Front desk"})
        assert r.status_code == 409

    def test_openapi_documents_every_route(self, client: TestClient):
        spec = client.get("/api/openapi.json").json()
        assert "/api/counters/{counter_id}/call-next" in spec["paths"]
        assert "/api/public/queues/{slug}/join" in spec["paths"]


class TestGuards:
    def test_cannot_requeue_into_closed_queue(self, staff: TestClient):
        q = create_queue(staff)
        join(make_client(), q["public_slug"])
        tok = staff.post(f"/api/counters/{q['counters'][0]['id']}/call-next").json()["token"]
        staff.post(f"/api/tokens/{tok['id']}/transition", json={"action": "skip"})
        staff.post(f"/api/queues/{q['id']}/status", json={"status": "closed"})
        r = staff.post(f"/api/tokens/{tok['id']}/transition", json={"action": "requeue"})
        assert r.json()["error"]["code"] == "queue_closed"

    def test_busy_counter_cannot_be_deleted(self, staff: TestClient):
        q = create_queue(staff)
        cid = q["counters"][0]["id"]
        join(make_client(), q["public_slug"])
        staff.post(f"/api/counters/{cid}/call-next")
        assert staff.delete(f"/api/counters/{cid}").json()["error"]["code"] == "counter_busy"

    def test_demo_workspace_identity_and_team_are_read_only(self, client: TestClient, db):
        reset_demo(db)
        assert client.post("/api/auth/demo").status_code == 200
        r = client.patch("/api/organization", json={"name": "Defaced"})
        assert r.json()["error"]["code"] == "demo_read_only"
        r = client.post(
            "/api/organization/members",
            json={"email": "x@example.com", "full_name": "X", "password": "long-password-1"},
        )
        assert r.json()["error"]["code"] == "demo_read_only"
        # queue operations still work in the demo
        assert client.get("/api/queues").status_code == 200


@pytest.mark.parametrize("tz", ["Asia/Calcutta", "Asia/Kolkata", "Europe/Kiev", "Asia/Saigon"])
def test_browser_legacy_time_zone_names_are_accepted(client: TestClient, tz: str):
    register(client, org=None)
    r = client.post("/api/organization", json={"name": "Zone Org", "timezone": tz})
    assert r.status_code == 201, r.text
    # analytics runs `AT TIME ZONE` in Postgres, so the database must know the name too
    assert client.get("/api/analytics?days=1").status_code == 200
