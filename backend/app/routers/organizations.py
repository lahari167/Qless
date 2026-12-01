import uuid

from fastapi import APIRouter, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.deps import AdminOrg, CurrentUser, DbSession, Org, OwnerOrg, forbid_demo
from app.errors import AppError, conflict, forbidden, not_found
from app.models import Counter, Membership, Organization, Queue, Token, TokenEvent, User
from app.schemas import (
    ActivityOut,
    MemberCreate,
    MemberOut,
    MemberUpdate,
    OrganizationOut,
    OrgCreate,
    OrgUpdate,
)
from app.security import hash_password
from app.services.queues import slugify

router = APIRouter(prefix="/organization", tags=["organization"])


@router.post("", response_model=OrganizationOut, status_code=status.HTTP_201_CREATED)
def create_organization(body: OrgCreate, user: CurrentUser, db: DbSession) -> Organization:
    """Onboarding: create the caller's organization. The caller becomes its owner."""
    if db.scalar(select(Membership.id).where(Membership.user_id == user.id)):
        raise conflict("already_member", "You already belong to an organization.")
    base = slugify(body.name)
    for attempt in range(10):
        slug = base if attempt == 0 else f"{base}-{uuid.uuid4().hex[:4]}"
        org = Organization(name=body.name, slug=slug, kind=body.kind, timezone=body.timezone)
        db.add(org)
        try:
            db.flush()
            break
        except IntegrityError:
            db.rollback()
    else:  # pragma: no cover
        raise conflict("slug_exhausted", "Could not create organization, please retry.")
    db.add(Membership(user_id=user.id, organization_id=org.id, role="owner"))
    db.commit()
    return org


@router.get("", response_model=OrganizationOut)
def get_organization(ctx: Org) -> Organization:
    return ctx.organization


@router.patch("", response_model=OrganizationOut)
def update_organization(body: OrgUpdate, ctx: OwnerOrg, db: DbSession) -> Organization:
    forbid_demo(ctx)
    org = db.get(Organization, ctx.org_id)
    assert org is not None
    for field, value in body.model_dump(exclude_unset=True, exclude_none=True).items():
        setattr(org, field, value)
    db.commit()
    return org


def _member_out(m: Membership, u: User, me: uuid.UUID) -> MemberOut:
    return MemberOut(
        id=m.id,
        user_id=u.id,
        email=u.email,
        full_name=u.full_name,
        role=m.role,
        created_at=m.created_at,
        is_you=u.id == me,
    )


@router.get("/members", response_model=list[MemberOut])
def list_members(ctx: Org, db: DbSession) -> list[MemberOut]:
    rows = db.execute(
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(Membership.organization_id == ctx.org_id)
        .order_by(Membership.created_at)
    ).all()
    return [_member_out(m, u, ctx.user.id) for m, u in rows]


@router.post("/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
def add_member(body: MemberCreate, ctx: AdminOrg, db: DbSession) -> MemberOut:
    """Create a staff account inside this organization with an initial password."""
    forbid_demo(ctx)
    if body.role == "admin" and not ctx.has_role("owner"):
        raise forbidden("Only the owner can add admins.")
    email = body.email.lower()
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise conflict("email_taken", "An account with this email already exists.")
    user = User(email=email, full_name=body.full_name, password_hash=hash_password(body.password))
    db.add(user)
    db.flush()
    m = Membership(user_id=user.id, organization_id=ctx.org_id, role=body.role)
    db.add(m)
    db.commit()
    return _member_out(m, user, ctx.user.id)


def _get_member(db: DbSession, member_id: uuid.UUID, org_id: uuid.UUID) -> tuple[Membership, User]:
    row = db.execute(
        select(Membership, User)
        .join(User, User.id == Membership.user_id)
        .where(Membership.id == member_id, Membership.organization_id == org_id)
    ).first()
    if row is None:
        raise not_found("Member")
    return row[0], row[1]


@router.patch("/members/{member_id}", response_model=MemberOut)
def update_member(
    member_id: uuid.UUID, body: MemberUpdate, ctx: OwnerOrg, db: DbSession
) -> MemberOut:
    forbid_demo(ctx)
    m, u = _get_member(db, member_id, ctx.org_id)
    if m.role == "owner":
        raise AppError(409, "owner_immutable", "The owner's role cannot be changed.")
    m.role = body.role
    db.commit()
    return _member_out(m, u, ctx.user.id)


@router.delete("/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(member_id: uuid.UUID, ctx: AdminOrg, db: DbSession) -> None:
    forbid_demo(ctx)
    m, _ = _get_member(db, member_id, ctx.org_id)
    if m.role == "owner":
        raise AppError(409, "owner_immutable", "The owner cannot be removed.")
    if m.role == "admin" and not ctx.has_role("owner"):
        raise forbidden("Only the owner can remove admins.")
    if m.user_id == ctx.user.id:
        raise AppError(409, "cannot_remove_self", "You cannot remove yourself.")
    db.delete(m)
    db.commit()


@router.get("/activity", response_model=list[ActivityOut])
def recent_activity(
    ctx: Org, db: DbSession, limit: int = Query(20, ge=1, le=100)
) -> list[ActivityOut]:
    """Latest token state changes across the organization."""
    rows = db.execute(
        select(TokenEvent, Token.code, Queue.name, Counter.name, User.full_name)
        .join(Token, Token.id == TokenEvent.token_id)
        .join(Queue, Queue.id == Token.queue_id)
        .outerjoin(Counter, Counter.id == TokenEvent.counter_id)
        .outerjoin(User, User.id == TokenEvent.actor_user_id)
        .where(TokenEvent.organization_id == ctx.org_id)
        .order_by(TokenEvent.created_at.desc(), TokenEvent.id.desc())
        .limit(limit)
    ).all()
    return [
        ActivityOut(
            id=e.id,
            token_id=e.token_id,
            code=code,
            queue_name=qname,
            from_status=e.from_status,
            to_status=e.to_status,
            counter_name=cname,
            actor_name=actor,
            created_at=e.created_at,
        )
        for e, code, qname, cname, actor in rows
    ]
