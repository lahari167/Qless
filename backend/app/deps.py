import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Header, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.errors import AppError, forbidden
from app.models import Membership, Organization, User
from app.security import decode_access_token

DbSession = Annotated[Session, Depends(get_db)]

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CSRF_HEADER = "x-requested-with"

ROLE_RANK = {"staff": 1, "admin": 2, "owner": 3}


def _unauthenticated() -> AppError:
    return AppError(401, "unauthenticated", "Please sign in to continue.")


def get_current_user(request: Request, db: DbSession) -> User:
    settings = get_settings()
    raw: str | None = None
    from_cookie = False
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        raw = auth[7:].strip()
    else:
        raw = request.cookies.get(settings.cookie_name)
        from_cookie = raw is not None

    if not raw:
        raise _unauthenticated()

    # Cookie-authenticated writes must carry a custom header. Browsers will not attach custom
    # headers to cross-site form posts, so this blocks CSRF in addition to SameSite=Lax.
    if from_cookie and request.method not in SAFE_METHODS and not request.headers.get(CSRF_HEADER):
        raise AppError(403, "csrf_failed", "Missing X-Requested-With header.")

    payload = decode_access_token(raw)
    if payload is None:
        raise _unauthenticated()
    try:
        user_id = uuid.UUID(payload["sub"])
    except (ValueError, KeyError) as exc:
        raise _unauthenticated() from exc

    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise _unauthenticated()
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


@dataclass(frozen=True)
class OrgContext:
    user: User
    membership: Membership
    organization: Organization

    @property
    def org_id(self) -> uuid.UUID:
        return self.organization.id

    @property
    def role(self) -> str:
        return self.membership.role

    def has_role(self, minimum: str) -> bool:
        return ROLE_RANK[self.role] >= ROLE_RANK[minimum]


def get_org_context(
    user: CurrentUser,
    db: DbSession,
    x_org_id: Annotated[uuid.UUID | None, Header()] = None,
) -> OrgContext:
    stmt = (
        select(Membership, Organization)
        .join(Organization, Organization.id == Membership.organization_id)
        .where(Membership.user_id == user.id)
        .order_by(Membership.created_at)
    )
    if x_org_id is not None:
        stmt = stmt.where(Membership.organization_id == x_org_id)
    row = db.execute(stmt.limit(1)).first()
    if row is None:
        if x_org_id is not None:
            raise forbidden("You are not a member of that organization.")
        raise AppError(409, "no_organization", "Create an organization to continue.")
    membership, organization = row
    return OrgContext(user=user, membership=membership, organization=organization)


Org = Annotated[OrgContext, Depends(get_org_context)]


def require_role(minimum: str) -> Callable[[OrgContext], OrgContext]:
    def checker(ctx: Org) -> OrgContext:
        if not ctx.has_role(minimum):
            raise forbidden(f"This action needs the {minimum} role or higher.")
        return ctx

    return checker


def forbid_demo(ctx: OrgContext) -> None:
    """The demo workspace is shared by every visitor: its team and identity are read-only."""
    if ctx.organization.is_demo:
        raise AppError(403, "demo_read_only", "This can't be changed in the shared demo workspace.")


AdminOrg = Annotated[OrgContext, Depends(require_role("admin"))]
OwnerOrg = Annotated[OrgContext, Depends(require_role("owner"))]
