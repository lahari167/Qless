from datetime import UTC, datetime

from fastapi import APIRouter, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.auth_constants import DEMO_EMAIL
from app.config import get_settings
from app.deps import CurrentUser, DbSession
from app.errors import AppError
from app.models import Membership, Organization, User
from app.ratelimit import enforce
from app.schemas import LoginIn, OrganizationOut, RegisterIn, SessionOut, UserOut
from app.security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_cookie(response: Response, token: str, max_age: int) -> None:
    settings = get_settings()
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=max_age,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        path="/",
    )


def session_for(
    db: DbSession, user: User, token: str | None = None, ttl: int | None = None
) -> SessionOut:
    row = db.execute(
        select(Membership, Organization)
        .join(Organization, Organization.id == Membership.organization_id)
        .where(Membership.user_id == user.id)
        .order_by(Membership.created_at)
        .limit(1)
    ).first()
    return SessionOut(
        user=UserOut.model_validate(user),
        organization=OrganizationOut.model_validate(row[1]) if row else None,
        role=row[0].role if row else None,
        access_token=token,
        expires_in=ttl,
    )


def _issue(db: DbSession, user: User, response: Response) -> SessionOut:
    token, ttl = create_access_token(user.id)
    _set_cookie(response, token, ttl)
    user.last_login_at = datetime.now(UTC)
    db.commit()
    return session_for(db, user, token, ttl)


@router.post("/register", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def register(body: RegisterIn, request: Request, response: Response, db: DbSession) -> SessionOut:
    """Create a staff account. The next step is creating an organization (onboarding)."""
    enforce(request, "auth", get_settings().rate_auth_per_min)
    email = body.email.lower()
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise AppError(409, "email_taken", "An account with this email already exists.")
    user = User(email=email, full_name=body.full_name, password_hash=hash_password(body.password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:  # concurrent registration with the same email
        db.rollback()
        raise AppError(409, "email_taken", "An account with this email already exists.") from exc
    return _issue(db, user, response)


@router.post("/login", response_model=SessionOut)
def login(body: LoginIn, request: Request, response: Response, db: DbSession) -> SessionOut:
    enforce(request, "auth", get_settings().rate_auth_per_min)
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    ok = verify_password(body.password, user.password_hash if user else None)
    if not user or not ok or not user.is_active:
        raise AppError(401, "invalid_credentials", "Email or password is incorrect.")
    return _issue(db, user, response)


@router.post("/demo", response_model=SessionOut)
def demo_login(request: Request, response: Response, db: DbSession) -> SessionOut:
    """Sign in to the isolated, seeded demo organization (no password needed)."""
    enforce(request, "auth", get_settings().rate_auth_per_min)
    user = db.scalar(select(User).where(func.lower(User.email) == DEMO_EMAIL))
    if user is None:
        raise AppError(503, "demo_unavailable", "The demo workspace has not been seeded.")
    return _issue(db, user, response)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(response: Response) -> Response:
    settings = get_settings()
    response.delete_cookie(settings.cookie_name, path="/")
    response.status_code = status.HTTP_204_NO_CONTENT
    return response


@router.get("/me", response_model=SessionOut)
def me(user: CurrentUser, db: DbSession) -> SessionOut:
    return session_for(db, user)
