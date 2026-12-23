from __future__ import annotations

import logging
from datetime import timedelta

from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import (
    EMAIL_VERIFIED,
    EXPIRED_PASSWORD_RESET_TOKEN,
    EXPIRED_VERIFICATION_TOKEN,
    FAILED_LOGIN,
    LOGIN_SUCCESS,
    LOGOUT,
    PASSWORD_CHANGED,
    PASSWORD_RESET_REQUESTED,
    USER_REGISTERED,
    VERIFICATION_EMAIL_RESENT,
    VERIFICATION_EMAIL_SENT,
    count_recent_events,
    log_event,
)
from app.core.blob import UploadValidationError, upload_file
from app.core.business_types import default_billing_layout
from app.core.config import settings
from app.core.email.protocol import EmailSendError
from app.core.email.service import send_password_reset_email, send_verification_email
from app.core.limits import assert_feature, assert_under_limit
from app.core.timeutils import as_aware_utc, utc_now
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    needs_rehash,
    refresh_token_expiry,
    verify_password,
)
from app.models.auth_audit import AuthAuditLog
from app.models.tenant import Tenant
from app.models.token import RefreshToken
from app.core.waiter_access import WAITER_DISABLED, waiter_flags
from app.models.user import User
from app.models.verification import EmailVerificationToken, PasswordResetToken
from app.modules.settings.service import create_default_settings
from app.schemas.auth import RegisterRequest, TeamMemberCreate, TenantUpdate, UpdateProfileRequest

MAX_FAILED_LOGIN_ATTEMPTS = 5
LOCKOUT_DURATION = timedelta(minutes=15)
RESEND_VERIFICATION_MAX_PER_HOUR = 3
ALLOWED_AVATAR_CONTENT_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024
PASSWORD_RESET_MAX_PER_HOUR = 5

logger = logging.getLogger(__name__)


class AuthError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        self.status_code = status_code
        self.message = message


def get_user_by_email(db: Session, email: str) -> User | None:
    return db.query(User).filter(User.email == email).first()


def get_user_by_mobile(db: Session, mobile: str) -> User | None:
    return db.query(User).filter(User.mobile == mobile).first()


def get_tenant_by_phone(db: Session, phone: str) -> Tenant | None:
    return db.query(Tenant).filter(Tenant.phone == phone, Tenant.is_deleted.is_(False)).first()


def _issue_and_send_verification(
    db: Session, user: User, *, resent: bool = False, link_base: str | None = None
) -> None:
    # Earlier links stay valid until they expire or the email is verified. Resending used to
    # invalidate them, so anyone who tapped "Resend" (because the first email was slow or in spam)
    # and then opened the FIRST email got "invalid link". Every link goes to the same inbox, so
    # several live ones prove nothing less; verify_email marks them all used on success.
    now = utc_now()
    plaintext = generate_refresh_token()
    db.add(
        EmailVerificationToken(
            user_id=user.id,
            token_hash=hash_refresh_token(plaintext),
            expires_at=now + timedelta(hours=settings.verification_token_expiry_hours),
        )
    )
    log_event(
        db,
        event_type=VERIFICATION_EMAIL_RESENT if resent else VERIFICATION_EMAIL_SENT,
        email=user.email,
        user_id=user.id,
        tenant_id=user.tenant_id,
    )
    db.commit()
    try:
        send_verification_email(to=user.email, first_name=user.first_name, token=plaintext, link_base=link_base)
    except EmailSendError:
        logger.exception("Failed to send verification email to %s", user.email)
        raise AuthError(
            502,
            "Your account was created, but we couldn't send the verification email right now. "
            "Please use 'Resend verification email' in a moment.",
        ) from None


def register_tenant(db: Session, payload: RegisterRequest, *, link_base: str | None = None) -> tuple[Tenant, User]:
    if get_user_by_email(db, payload.email):
        raise AuthError(400, "Email already registered")
    if get_tenant_by_phone(db, payload.phone) or get_user_by_mobile(db, payload.phone):
        raise AuthError(400, "This mobile number is already registered to another account")

    tenant = Tenant(
        company_name=payload.company_name,
        legal_name=payload.legal_name,
        email=payload.email,
        phone=payload.phone,
        phone_type=payload.phone_type,
        country=payload.country,
        timezone=payload.timezone,
        industry=payload.business_type,
    )
    db.add(tenant)
    db.flush()

    tenant_settings = create_default_settings(db, tenant.id, currency=payload.currency)
    # A shop selling goods at several GST rates starts on Multiple GST billing; a restaurant on
    # Simple. RevGenAI can change it in the admin portal; the shop can't.
    tenant_settings.billing_layout = default_billing_layout(tenant.industry)

    user = User(
        tenant_id=tenant.id,
        first_name=payload.first_name,
        last_name=payload.last_name,
        email=payload.email,
        mobile=payload.phone,
        password_hash=hash_password(payload.password),
        role="owner",
        status="pending_verification",
        is_email_verified=False,
    )
    db.add(user)
    db.flush()
    log_event(db, event_type=USER_REGISTERED, email=user.email, user_id=user.id, tenant_id=tenant.id)
    try:
        db.commit()
    except IntegrityError:
        # Defense-in-depth against a race between the pre-checks above and this commit —
        # the pre-checks catch the overwhelming majority of cases already.
        db.rollback()
        raise AuthError(400, "This email or mobile number is already registered.") from None
    db.refresh(tenant)
    db.refresh(user)

    _issue_and_send_verification(db, user, link_base=link_base)
    return tenant, user


def verify_email(db: Session, token: str) -> tuple[User, bool]:
    """Verifies the email the link was sent to. Returns (user, already_verified).

    Opening a link again after it worked is reported as success ("already verified"), not as an
    error. Links are routinely opened more than once: corporate mail scanners (e.g. Outlook Safe
    Links) open them before the person does, people tap twice, or open the email on a second
    device. Each of those used to end on "This verification link is invalid" even though the
    account had just been verified.
    """
    token_hash = hash_refresh_token(token)
    record = db.query(EmailVerificationToken).filter(EmailVerificationToken.token_hash == token_hash).first()
    user = db.get(User, record.user_id) if record else None
    if not record or not user:
        raise AuthError(400, "This verification link is invalid. Check that you opened the whole link from the email.")

    if user.is_email_verified:
        return user, True

    if record.used_at is not None:
        # Only links invalidated by a resend before resends stopped doing that can reach here.
        raise AuthError(
            400,
            "This link was replaced by a newer verification email. Open the link in the latest email, "
            "or sign in to get a new one.",
        )

    if as_aware_utc(record.expires_at) < utc_now():
        log_event(db, event_type=EXPIRED_VERIFICATION_TOKEN, email=user.email, user_id=record.user_id)
        db.commit()
        raise AuthError(400, "This verification link has expired. Request a new one.")

    now = utc_now()
    db.query(EmailVerificationToken).filter(
        EmailVerificationToken.user_id == user.id, EmailVerificationToken.used_at.is_(None)
    ).update({"used_at": now})
    user.is_email_verified = True
    user.email_verified_at = now
    if user.status == "pending_verification":
        user.status = "active"
    db.add(user)
    log_event(db, event_type=EMAIL_VERIFIED, email=user.email, user_id=user.id, tenant_id=user.tenant_id)
    db.commit()
    return user, False


def resend_verification(db: Session, email: str, *, link_base: str | None = None) -> None:
    user = get_user_by_email(db, email)
    if not user:
        raise AuthError(404, "No account found for this email address.")
    if user.status != "pending_verification":
        raise AuthError(400, "This account is already verified.")
    if (
        count_recent_events(db, email=email, event_type=VERIFICATION_EMAIL_RESENT, within=timedelta(hours=1))
        >= RESEND_VERIFICATION_MAX_PER_HOUR
    ):
        raise AuthError(429, "Too many resend requests. Please try again later.")
    _issue_and_send_verification(db, user, resent=True, link_base=link_base)


def request_password_reset(db: Session, email: str, *, link_base: str | None = None) -> None:
    """Never raises — the caller always returns the same generic response regardless of
    whether the email exists or the request was silently rate-limited (email-enumeration
    protection)."""
    user = get_user_by_email(db, email)
    if not user:
        return
    if (
        count_recent_events(db, email=email, event_type=PASSWORD_RESET_REQUESTED, within=timedelta(hours=1))
        >= PASSWORD_RESET_MAX_PER_HOUR
    ):
        return

    now = utc_now()
    db.query(PasswordResetToken).filter(
        PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None)
    ).update({"used_at": now})

    plaintext = generate_refresh_token()
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=hash_refresh_token(plaintext),
            expires_at=now + timedelta(minutes=settings.password_reset_expiry_minutes),
        )
    )
    log_event(db, event_type=PASSWORD_RESET_REQUESTED, email=user.email, user_id=user.id, tenant_id=user.tenant_id)
    db.commit()
    try:
        send_password_reset_email(to=user.email, first_name=user.first_name, token=plaintext, link_base=link_base)
    except EmailSendError:
        # Never raise here — the caller always returns the same generic response regardless of
        # whether the email exists, was rate-limited, or genuinely failed to send (enumeration
        # protection). The failure is still logged so delivery problems are visible in ops.
        logger.exception("Failed to send password reset email to %s", user.email)


def reset_password(db: Session, token: str, new_password: str) -> None:
    token_hash = hash_refresh_token(token)
    record = db.query(PasswordResetToken).filter(PasswordResetToken.token_hash == token_hash).first()
    if not record or record.used_at is not None:
        raise AuthError(400, "This password reset link is invalid or has already been used.")

    user = db.get(User, record.user_id)
    if as_aware_utc(record.expires_at) < utc_now():
        log_event(db, event_type=EXPIRED_PASSWORD_RESET_TOKEN, email=user.email if user else "", user_id=record.user_id)
        db.commit()
        raise AuthError(400, "This password reset link has expired. Request a new one.")
    if not user:
        raise AuthError(400, "This password reset link is invalid.")

    if verify_password(new_password, user.password_hash):
        raise AuthError(400, "New password must be different from your current password.")

    record.used_at = utc_now()
    user.password_hash = hash_password(new_password)
    user.failed_attempts = 0
    user.locked_until = None
    user.session_invalidated_at = utc_now()
    db.add(record)
    db.add(user)

    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked.is_(False)).update(
        {"revoked": True, "revoked_at": utc_now()}
    )
    log_event(db, event_type=PASSWORD_CHANGED, email=user.email, user_id=user.id, tenant_id=user.tenant_id)
    db.commit()


def update_profile(db: Session, user: User, payload: UpdateProfileRequest) -> User:
    if payload.mobile and payload.mobile != user.mobile:
        existing = get_user_by_mobile(db, payload.mobile)
        if existing and existing.id != user.id:
            raise AuthError(400, "This mobile number is already registered to another account")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(user, field, value)
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise AuthError(400, "This mobile number is already registered to another account") from None
    db.refresh(user)
    return user


def change_password(db: Session, user: User, current_password: str, new_password: str, *, platform: str = "web") -> tuple[str, str]:
    """Unlike forgot-password reset (where the user isn't authenticated anywhere), an in-session
    change keeps THIS session alive: all refresh tokens are revoked and session_invalidated_at
    is set (logging out every other session), then a fresh token pair is issued immediately so
    the caller can swap tokens without being kicked out themselves."""
    if not verify_password(current_password, user.password_hash):
        raise AuthError(401, "Current password is incorrect")
    if verify_password(new_password, user.password_hash):
        raise AuthError(400, "New password must be different from your current password.")

    user.password_hash = hash_password(new_password)
    user.session_invalidated_at = utc_now()
    db.add(user)

    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked.is_(False)).update(
        {"revoked": True, "revoked_at": utc_now()}
    )
    log_event(db, event_type=PASSWORD_CHANGED, email=user.email, user_id=user.id, tenant_id=user.tenant_id)
    db.commit()

    return issue_tokens(db, user, platform=platform)


def save_avatar(db: Session, user: User, content: bytes, content_type: str) -> User:
    ext = ALLOWED_AVATAR_CONTENT_TYPES.get(content_type, "")
    try:
        url = upload_file(
            f"avatars/{user.id}.{ext}",
            content,
            content_type,
            allowed_content_types=ALLOWED_AVATAR_CONTENT_TYPES,
            max_size_bytes=MAX_AVATAR_SIZE_BYTES,
        )
    except UploadValidationError as exc:
        raise AuthError(400, exc.message) from exc

    user.avatar_url = f"{url}?v={int(utc_now().timestamp())}"
    user.avatar_size_bytes = len(content)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def get_login_history(db: Session, user: User, page: int = 1, page_size: int = 20) -> tuple[list[AuthAuditLog], int]:
    query = db.query(AuthAuditLog).filter(
        AuthAuditLog.user_id == user.id,
        AuthAuditLog.event_type.in_([LOGIN_SUCCESS, LOGOUT, FAILED_LOGIN]),
    )
    total = query.with_entities(func.count(AuthAuditLog.id)).scalar() or 0
    items = query.order_by(AuthAuditLog.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return items, total


def authenticate(db: Session, email: str, password: str) -> tuple[User, Tenant]:
    user = get_user_by_email(db, email)
    if not user:
        raise AuthError(401, "Invalid credentials")

    if user.locked_until and as_aware_utc(user.locked_until) > utc_now():
        raise AuthError(401, "Account temporarily locked due to repeated failed login attempts. Try again later.")

    if not verify_password(password, user.password_hash):
        user.failed_attempts += 1
        if user.failed_attempts >= MAX_FAILED_LOGIN_ATTEMPTS:
            user.locked_until = utc_now() + LOCKOUT_DURATION
        db.add(user)
        log_event(db, event_type=FAILED_LOGIN, email=email, user_id=user.id, tenant_id=user.tenant_id)
        db.commit()
        raise AuthError(401, "Invalid credentials")

    if user.status == "pending_verification":
        raise AuthError(403, "Your email address has not been verified. Please verify your email before signing in.")
    if user.status != "active":
        raise AuthError(401, "Account is not active")

    tenant = db.get(Tenant, user.tenant_id)
    if not tenant or tenant.status != "active":
        raise AuthError(403, "This account has been suspended. Please contact support.")

    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    user.failed_attempts = 0
    user.locked_until = None
    user.last_login = utc_now()
    db.add(user)
    log_event(db, event_type=LOGIN_SUCCESS, email=user.email, user_id=user.id, tenant_id=user.tenant_id)
    # No commit here on the success path — the caller (POST /auth/login) immediately calls
    # issue_tokens(), whose own commit flushes this user update *and* the new refresh token
    # together. Saves a full extra round trip to Postgres on every login; safe because this is
    # the only caller of authenticate(), so nothing depends on the user row being durable before
    # issue_tokens() runs.
    return user, tenant


def issue_tokens(db: Session, user: User, remember_me: bool = False, *, platform: str = "web") -> tuple[str, str]:
    waiter_platform = platform if user.role == "waiter" else None
    if waiter_platform and not waiter_flags(db, user.tenant_id).get(waiter_platform):
        raise AuthError(403, WAITER_DISABLED)
    access_token = create_access_token(user.id, user.tenant_id, waiter_platform=waiter_platform, waiter_version=user.waiter_session_version)
    refresh_token = generate_refresh_token()
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_refresh_token(refresh_token),
            expires_at=refresh_token_expiry(remember_me),
            remembered=remember_me,
            waiter_platform=waiter_platform,
        )
    )
    db.commit()
    return access_token, refresh_token


def rotate_refresh_token(db: Session, refresh_token: str) -> tuple[User, str, str]:
    token_hash = hash_refresh_token(refresh_token)
    record = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()

    if record and record.revoked:
        # A refresh token is only ever marked revoked by being rotated away from (below) or by an
        # explicit logout/password-change — a legitimate client never presents one a second time.
        # Seeing it again means either the token leaked and the thief is racing the real owner, or
        # the owner's own request retried after a dropped response; either way the safe response is
        # the same one `change_password` already uses: kill every other session for this user, not
        # just reject this one request.
        user = db.get(User, record.user_id)
        if user:
            # Dated to when THIS token was revoked, not to now. change_password revokes the old
            # refresh token and immediately issues a fresh session; replaying that dead token
            # afterwards must not kill the session that replaced it, or changing your password
            # signs you out. Anything issued before the revocation — including whatever a thief
            # holds — is still invalidated.
            cutoff = as_aware_utc(record.revoked_at) if record.revoked_at else utc_now()
            existing = as_aware_utc(user.session_invalidated_at) if user.session_invalidated_at else None
            if existing is None or cutoff > existing:
                user.session_invalidated_at = cutoff
            db.add(user)
            db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked.is_(False)).update(
                {"revoked": True, "revoked_at": utc_now()}
            )
            db.commit()
        raise AuthError(401, "This session was already used elsewhere and has been signed out for safety. Please sign in again.")

    if not record or as_aware_utc(record.expires_at) < utc_now():
        raise AuthError(401, "Invalid or expired refresh token")

    user = db.get(User, record.user_id)
    if not user or user.status != "active":
        raise AuthError(401, "User not found")

    tenant = db.get(Tenant, user.tenant_id)
    if not tenant or tenant.status != "active":
        raise AuthError(403, "This account has been suspended. Please contact support.")

    if user.role == "waiter" and not record.waiter_platform:
        raise AuthError(401, WAITER_DISABLED)
    record.revoked = True
    record.revoked_at = utc_now()
    db.add(record)
    # Carry the original "remember me" choice forward so a remembered session doesn't quietly
    # downgrade to the short-lived expiry on its first token refresh.
    access_token, new_refresh_token = issue_tokens(db, user, remember_me=record.remembered, platform=record.waiter_platform or "web")
    return user, access_token, new_refresh_token


def revoke_refresh_token(db: Session, refresh_token: str) -> None:
    token_hash = hash_refresh_token(refresh_token)
    record = db.query(RefreshToken).filter(RefreshToken.token_hash == token_hash).first()
    if record and not record.revoked:
        record.revoked = True
        record.revoked_at = utc_now()
        db.add(record)
        # /logout takes no auth header, so the user is resolved from the refresh token itself
        # (which is what proves who's logging out) purely to attribute the audit event.
        user = db.get(User, record.user_id)
        if user:
            log_event(db, event_type=LOGOUT, email=user.email, user_id=user.id, tenant_id=user.tenant_id)
        db.commit()


def get_tenant(db: Session, tenant_id: str) -> Tenant | None:
    return db.get(Tenant, tenant_id)


def update_tenant_profile(db: Session, tenant: Tenant, payload: TenantUpdate) -> Tenant:
    if payload.phone and payload.phone != tenant.phone:
        existing = get_tenant_by_phone(db, payload.phone)
        if existing and existing.id != tenant.id:
            raise AuthError(400, "This mobile number is already registered to another account")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(tenant, field, value)
    db.add(tenant)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise AuthError(400, "This mobile number is already registered to another account") from None
    db.refresh(tenant)
    return tenant


def list_team_members(db: Session, tenant_id: str) -> list[User]:
    return db.query(User).filter(User.tenant_id == tenant_id).order_by(User.first_name).all()


def create_team_member(db: Session, tenant_id: str, payload: TeamMemberCreate) -> User:
    if get_user_by_email(db, payload.email):
        raise AuthError(400, "Email already registered")
    if payload.mobile and get_user_by_mobile(db, payload.mobile):
        raise AuthError(400, "This mobile number is already registered to another account")

    if payload.role == "waiter":
        if not any(waiter_flags(db, tenant_id).values()):
            raise AuthError(403, "Enable waiter access for this cafe before adding a waiter.")
    else:
        assert_feature(db, tenant_id, "user_management")
        user_count = db.query(func.count(User.id)).filter(User.tenant_id == tenant_id, User.role != "waiter").scalar() or 0
        assert_under_limit(db, tenant_id, "max_users", user_count)

    user = User(
        tenant_id=tenant_id,
        first_name=payload.first_name,
        last_name=payload.last_name,
        email=payload.email,
        mobile=payload.mobile,
        password_hash=hash_password(payload.password),
        role=payload.role,
        status="active",
        is_email_verified=False,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise AuthError(400, "This email or mobile number is already registered to another account") from None
    db.refresh(user)
    return user
