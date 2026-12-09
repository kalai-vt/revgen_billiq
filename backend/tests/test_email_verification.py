from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from datetime import timedelta

from app.core.timeutils import utc_now
from app.models.verification import EmailVerificationToken
from tests.conftest import FakeEmailProvider, register_and_activate, set_tenant_plan


def _register_payload(email: str = "owner@acme.test") -> dict:
    return {
        "company_name": "Acme Retail",
        "legal_name": "Acme Retail Ltd",
        "email": email,
        "phone": "+15551234567",
        "password": "StrongPass!123",
        "first_name": "Ada",
        "last_name": "Lovelace",
        "country": "US",
        "currency": "USD",
        "timezone": "UTC",
        "business_type": "retail",
    }


def test_unverified_user_cannot_login(client: TestClient) -> None:
    client.post("/api/auth/register", json=_register_payload())
    response = client.post("/api/auth/login", json={"email": "owner@acme.test", "password": "StrongPass!123"})
    assert response.status_code == 403
    assert response.json()["detail"] == (
        "Your email address has not been verified. Please verify your email before signing in."
    )


def test_verify_email_activates_account_and_allows_login(client: TestClient, fake_email: FakeEmailProvider) -> None:
    result = register_and_activate(client, fake_email, _register_payload())
    assert result["user"]["status"] == "active"
    assert result["user"]["is_email_verified"] is True


def test_verify_email_rejects_expired_token(client: TestClient, db_session: Session, fake_email: FakeEmailProvider) -> None:
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)
    token = fake_email.last_token_for(payload["email"])

    record = db_session.query(EmailVerificationToken).first()
    record.expires_at = utc_now() - timedelta(minutes=1)
    db_session.add(record)
    db_session.commit()

    response = client.post("/api/auth/verify-email", json={"token": token})
    assert response.status_code == 400
    assert "expired" in response.json()["detail"].lower()


def test_link_opened_again_reports_already_verified(client: TestClient, fake_email: FakeEmailProvider) -> None:
    """Mail scanners (Outlook Safe Links) open links before the person does, people tap twice, or
    open the email on a second device. The second open must say "verified", not "invalid"."""
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)
    token = fake_email.last_token_for(payload["email"])

    first = client.post("/api/auth/verify-email", json={"token": token})
    assert first.status_code == 200
    assert first.json()["data"] == {"email": payload["email"], "already_verified": False}

    second = client.post("/api/auth/verify-email", json={"token": token})
    assert second.status_code == 200
    assert second.json()["data"] == {"email": payload["email"], "already_verified": True}
    assert "already verified" in second.json()["message"]

    login = client.post("/api/auth/login", json={"email": payload["email"], "password": payload["password"]})
    assert login.status_code == 200


def test_verify_email_rejects_invalid_token(client: TestClient) -> None:
    response = client.post("/api/auth/verify-email", json={"token": "not-a-real-token"})
    assert response.status_code == 400


def test_resend_keeps_the_first_email_link_working(client: TestClient, fake_email: FakeEmailProvider) -> None:
    """Someone who tapped "Resend" because the first email was slow must still be able to use it."""
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)
    first_token = fake_email.last_token_for(payload["email"])

    resend = client.post("/api/auth/resend-verification", json={"email": payload["email"]})
    assert resend.status_code == 200
    second_token = fake_email.last_token_for(payload["email"])
    assert second_token != first_token

    first_verify = client.post("/api/auth/verify-email", json={"token": first_token})
    assert first_verify.status_code == 200
    assert first_verify.json()["data"]["already_verified"] is False

    # The newer link now just confirms it — nothing left to verify.
    second_verify = client.post("/api/auth/verify-email", json={"token": second_token})
    assert second_verify.status_code == 200
    assert second_verify.json()["data"]["already_verified"] is True


def test_verifying_marks_every_outstanding_link_used(
    client: TestClient, db_session: Session, fake_email: FakeEmailProvider
) -> None:
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)
    client.post("/api/auth/resend-verification", json={"email": payload["email"]})
    token = fake_email.last_token_for(payload["email"])

    assert client.post("/api/auth/verify-email", json={"token": token}).status_code == 200
    db_session.expire_all()
    assert db_session.query(EmailVerificationToken).filter(EmailVerificationToken.used_at.is_(None)).count() == 0


def test_link_replaced_before_this_fix_explains_itself(
    client: TestClient, db_session: Session, fake_email: FakeEmailProvider
) -> None:
    """Links a resend invalidated under the old behaviour (used, account still unverified)."""
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)
    token = fake_email.last_token_for(payload["email"])
    record = db_session.query(EmailVerificationToken).first()
    record.used_at = utc_now()
    db_session.add(record)
    db_session.commit()

    response = client.post("/api/auth/verify-email", json={"token": token})
    assert response.status_code == 400
    assert "newer verification email" in response.json()["detail"]


def test_expired_link_for_an_already_verified_account_still_reports_verified(
    client: TestClient, db_session: Session, fake_email: FakeEmailProvider
) -> None:
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)
    token = fake_email.last_token_for(payload["email"])
    assert client.post("/api/auth/verify-email", json={"token": token}).status_code == 200

    record = db_session.query(EmailVerificationToken).first()
    record.expires_at = utc_now() - timedelta(days=2)
    db_session.add(record)
    db_session.commit()

    again = client.post("/api/auth/verify-email", json={"token": token})
    assert again.status_code == 200
    assert again.json()["data"]["already_verified"] is True


def test_resend_verification_rate_limited_after_three_per_hour(client: TestClient, fake_email: FakeEmailProvider) -> None:
    payload = _register_payload()
    client.post("/api/auth/register", json=payload)

    for _ in range(3):
        response = client.post("/api/auth/resend-verification", json={"email": payload["email"]})
        assert response.status_code == 200

    fourth = client.post("/api/auth/resend-verification", json={"email": payload["email"]})
    assert fourth.status_code == 429


def test_resend_verification_for_already_verified_account_rejected(
    client: TestClient, fake_email: FakeEmailProvider
) -> None:
    payload = _register_payload()
    register_and_activate(client, fake_email, payload)

    response = client.post("/api/auth/resend-verification", json={"email": payload["email"]})
    assert response.status_code == 400


def test_resend_verification_for_unknown_email_returns_404(client: TestClient) -> None:
    response = client.post("/api/auth/resend-verification", json={"email": "nobody@acme.test"})
    assert response.status_code == 404


def test_team_member_still_auto_active_without_verification(
    client: TestClient, fake_email: FakeEmailProvider, admin_db_session: Session
) -> None:
    owner = register_and_activate(client, fake_email, _register_payload())
    owner_headers = {"Authorization": f"Bearer {owner['access_token']}"}
    set_tenant_plan(client, admin_db_session, owner["tenant"]["id"], "advance")

    create_response = client.post(
        "/api/auth/team",
        json={
            "first_name": "Sam",
            "last_name": "Staff",
            "email": "staff@acme.test",
            "password": "StaffPass!123",
            "role": "staff",
        },
        headers=owner_headers,
    )
    assert create_response.status_code == 200
    assert create_response.json()["data"]["status"] == "active"
    assert create_response.json()["data"]["is_email_verified"] is False

    login = client.post("/api/auth/login", json={"email": "staff@acme.test", "password": "StaffPass!123"})
    assert login.status_code == 200


# --- Where the link in the email points -------------------------------------------------------
# Production's REVGENIQ_APP_URL pointed at the marketing website, so verification links opened
# the website and new customers could never verify. Links now go back to the BillIQ domain the
# customer was on, if it is one of ours.


def _link_in_last_email(fake_email: FakeEmailProvider, to: str) -> str:
    import re

    message = next(m for m in reversed(fake_email.sent) if m.to == to)
    match = re.search(r"https?://[^\s\"<>]+\?token=", message.text_body)
    assert match, message.text_body
    return match.group(0)


def test_link_goes_back_to_the_billiq_domain_the_customer_signed_up_on(
    client: TestClient, fake_email: FakeEmailProvider, monkeypatch
) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "app_url", "https://revgenai.in/billiq")  # the website: wrong
    client.post("/api/auth/register", json=_register_payload(), headers={"Origin": "https://billiq.revgenai.in"})
    assert _link_in_last_email(fake_email, "owner@acme.test") == "https://billiq.revgenai.in/verify-email?token="

    client.post("/api/auth/resend-verification", json={"email": "owner@acme.test"}, headers={"Origin": "https://app.revgenai.in"})
    assert _link_in_last_email(fake_email, "owner@acme.test") == "https://app.revgenai.in/verify-email?token="


def test_link_ignores_a_domain_that_is_not_ours(client: TestClient, fake_email: FakeEmailProvider, monkeypatch) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "app_url", "https://app.revgenai.in/billiq")
    for origin in ("https://evil.example", "http://billiq.revgenai.in", "https://billiq.revgenai.in:8443"):
        fake_email.sent.clear()
        client.post("/api/auth/forgot-password", json={"email": "nobody@acme.test"}, headers={"Origin": origin})
        assert fake_email.sent == []  # unknown email: nothing sent, whatever the origin
    register_and_activate(client, fake_email, _register_payload())
    for origin in ("https://evil.example", "http://billiq.revgenai.in", "https://billiq.revgenai.in:8443", ""):
        client.post("/api/auth/forgot-password", json={"email": "owner@acme.test"}, headers={"Origin": origin} if origin else {})
        # A forged Origin must never receive someone's reset token: the configured URL is used.
        assert _link_in_last_email(fake_email, "owner@acme.test") == "https://app.revgenai.in/billiq/reset-password?token="


def test_link_uses_the_configured_url_when_the_page_is_on_it(client: TestClient, fake_email: FakeEmailProvider, monkeypatch) -> None:
    from app.core.config import settings

    monkeypatch.setattr(settings, "app_url", "https://app.revgenai.in/billiq")
    client.post("/api/auth/register", json=_register_payload(), headers={"Origin": "https://app.revgenai.in"})
    # Same domain as the setting: keep its /billiq path (no redirect hop).
    assert _link_in_last_email(fake_email, "owner@acme.test") == "https://app.revgenai.in/billiq/verify-email?token="
