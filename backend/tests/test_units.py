"""Pure unit tests: estimates, state machine table, security helpers."""

from datetime import UTC, datetime

import pytest

from app.security import (
    create_access_token,
    decode_access_token,
    hash_password,
    hash_token_secret,
    token_secret_matches,
    verify_password,
)
from app.services.estimates import (
    QueueCapacity,
    blended_service_seconds,
    estimate_wait_seconds,
    is_approaching,
)
from app.services.tokens import TERMINAL, TRANSITIONS, service_day


def cap(avg=300, active=1, busy=0) -> QueueCapacity:
    return QueueCapacity(
        avg_service_seconds=avg, active_counters=active, busy_counters=busy, sample_size=0
    )


class TestEstimates:
    def test_no_history_uses_configured_default(self):
        assert blended_service_seconds(5, None, 0) == 300

    def test_history_blends_towards_observed(self):
        # 20 observations of 600s vs prior 300s with weight 5 -> (12000 + 1500) / 25 = 540
        assert blended_service_seconds(5, 600.0, 20) == 540

    def test_few_samples_stay_close_to_default(self):
        assert blended_service_seconds(5, 1200.0, 1) == 450

    def test_free_counter_and_nobody_ahead_is_zero(self):
        assert estimate_wait_seconds(0, cap(active=2, busy=1)) == 0

    def test_all_counters_busy_nobody_ahead_waits_half_service(self):
        assert estimate_wait_seconds(0, cap(avg=300, active=1, busy=1)) == 150

    def test_work_is_shared_across_counters(self):
        one = estimate_wait_seconds(6, cap(avg=300, active=1))
        three = estimate_wait_seconds(6, cap(avg=300, active=3))
        assert one == 1800
        assert three == 600

    def test_zero_active_counters_does_not_divide_by_zero(self):
        assert estimate_wait_seconds(3, cap(avg=100, active=0)) == 300

    def test_approaching_scales_with_counters(self):
        assert is_approaching(2, cap(active=1))
        assert not is_approaching(3, cap(active=1))
        assert is_approaching(4, cap(active=4))


class TestStateMachine:
    def test_terminal_states_have_no_outgoing_transitions_except_requeue(self):
        for action, (sources, _) in TRANSITIONS.items():
            if action == "requeue":
                assert sources == {"skipped"}
            else:
                assert not (sources & TERMINAL)

    @pytest.mark.parametrize(
        ("action", "source", "target"),
        [
            ("start", "called", "serving"),
            ("complete", "serving", "completed"),
            ("skip", "called", "skipped"),
            ("cancel", "waiting", "cancelled"),
            ("requeue", "skipped", "waiting"),
        ],
    )
    def test_table(self, action, source, target):
        sources, to = TRANSITIONS[action]
        assert source in sources
        assert to == target

    def test_cannot_complete_without_starting(self):
        assert "called" not in TRANSITIONS["complete"][0]

    def test_service_day_uses_org_timezone(self):
        moment = datetime(2026, 3, 1, 23, 30, tzinfo=UTC)
        assert str(service_day("UTC", moment)) == "2026-03-01"
        assert str(service_day("Asia/Kolkata", moment)) == "2026-03-02"


class TestSecurity:
    def test_password_hash_roundtrip(self):
        h = hash_password("s3cret-password")
        assert h.startswith("$argon2id$")
        assert verify_password("s3cret-password", h)
        assert not verify_password("wrong", h)

    def test_verify_against_missing_user_is_false(self):
        assert not verify_password("anything", None)

    def test_jwt_roundtrip_and_tamper(self):
        import uuid

        uid = uuid.uuid4()
        token, ttl = create_access_token(uid)
        assert ttl > 0
        assert decode_access_token(token)["sub"] == str(uid)
        assert decode_access_token(token[:-2] + "xx") is None

    def test_token_secret_compare(self):
        h = hash_token_secret("abc")
        assert token_secret_matches("abc", h)
        assert not token_secret_matches("abd", h)
        assert not token_secret_matches(None, h)
