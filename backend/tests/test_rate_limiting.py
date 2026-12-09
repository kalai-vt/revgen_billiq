from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.rate_limit import limiter
from tests.conftest import register_and_activate_standalone


@pytest.fixture()
def rate_limiting_enabled():
    """conftest.py disables the limiter globally so the rest of the suite isn't affected by a
    process-global in-memory store — this fixture re-enables it just for tests that need to
    verify the limiting behavior itself, and resets storage before and after so it can't leak
    into other tests."""
    limiter.enabled = True
    limiter._storage.reset()
    yield
    limiter._storage.reset()
    limiter.enabled = False


def test_admin_login_rate_limited_after_20_per_minute(client: TestClient, rate_limiting_enabled) -> None:
    for _ in range(20):
        response = client.post("/api/admin/auth/login", json={"email": "nobody@example.test", "password": "wrong"})
        assert response.status_code != 429

    blocked = client.post("/api/admin/auth/login", json={"email": "nobody@example.test", "password": "wrong"})
    assert blocked.status_code == 429


def test_register_rate_limited_after_10_per_hour(client: TestClient, rate_limiting_enabled) -> None:
    payload = {
        "company_name": "Rate Limit Co",
        "legal_name": "Rate Limit Co Ltd",
        "email": "owner@ratelimit.test",
        "phone": "+15559998888",
        "password": "StrongPass!123",
        "first_name": "Rae",
        "last_name": "Limit",
        "country": "US",
        "currency": "USD",
        "timezone": "UTC",
        "business_type": "retail",
    }
    for _ in range(10):
        client.post("/api/auth/register", json=payload)

    blocked = client.post("/api/auth/register", json=payload)
    assert blocked.status_code == 429


def test_qz_certificate_rate_limited_after_30_per_minute(client: TestClient, rate_limiting_enabled) -> None:
    # A compromised/misbehaving till repeatedly hitting the signing/certificate endpoints is the
    # scenario this guards against — see app/modules/printing/router.py.
    owner = register_and_activate_standalone(
        client,
        {
            "company_name": "Rate Limit Print Co", "legal_name": "Rate Limit Print Co Ltd",
            "email": "printer-owner@ratelimit.test", "phone": "+15557778888", "password": "StrongPass!123",
            "first_name": "Rae", "last_name": "Limit", "country": "US", "currency": "USD", "timezone": "UTC",
        },
    )
    headers = {"Authorization": f"Bearer {owner['access_token']}"}
    for _ in range(30):
        response = client.get("/api/printing/qz-certificate", headers=headers)
        assert response.status_code != 429

    blocked = client.get("/api/printing/qz-certificate", headers=headers)
    assert blocked.status_code == 429


def _pair_attempt(client: TestClient, ip: str):
    return client.post(
        "/api/printing/agent/pair",
        json={"pairing_code": "000000", "platform": "windows", "agent_version": "0.2.0", "device_fingerprint": "fp"},
        headers={"x-real-ip": ip},
    )


def test_on_vercel_each_client_ip_gets_its_own_bucket(
    client: TestClient, rate_limiting_enabled, monkeypatch: pytest.MonkeyPatch
) -> None:
    # On Vercel every request arrives via Vercel's proxy, so the socket address is the same for
    # every customer. Keying on it would let one shop's pairing attempts (10/hour) lock out every
    # other shop — the limiter must key on the client IP Vercel reports instead.
    monkeypatch.setenv("VERCEL", "1")
    for _ in range(10):
        assert _pair_attempt(client, "203.0.113.10").status_code == 400  # unknown code, not throttled
    assert _pair_attempt(client, "203.0.113.10").status_code == 429
    assert _pair_attempt(client, "198.51.100.20").status_code == 400  # a different customer is unaffected


def test_off_vercel_forwarding_headers_are_ignored(
    client: TestClient, rate_limiting_enabled, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Outside Vercel those headers are client-controlled; honoring them would let anyone dodge
    # the limit by inventing a new IP per request.
    monkeypatch.delenv("VERCEL", raising=False)
    for i in range(10):
        _pair_attempt(client, f"203.0.113.{i}")
    assert _pair_attempt(client, "203.0.113.99").status_code == 429


def test_client_ip_prefers_x_real_ip_then_x_forwarded_for_on_vercel(monkeypatch: pytest.MonkeyPatch) -> None:
    from starlette.requests import Request

    from app.core.rate_limit import client_ip

    def make(headers: dict[str, str]) -> Request:
        return Request(
            {
                "type": "http",
                "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
                "client": ("10.0.0.1", 1234),
            }
        )

    monkeypatch.setenv("VERCEL", "1")
    assert client_ip(make({"x-real-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8"})) == "1.2.3.4"
    assert client_ip(make({"x-forwarded-for": "5.6.7.8, 10.0.0.9"})) == "5.6.7.8"
    assert client_ip(make({})) == "10.0.0.1"
    monkeypatch.delenv("VERCEL")
    assert client_ip(make({"x-real-ip": "1.2.3.4"})) == "10.0.0.1"
