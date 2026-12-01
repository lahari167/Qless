from collections.abc import Awaitable, Callable

from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.config import get_settings
from app.deps import DbSession
from app.errors import install_error_handlers
from app.routers import auth, organizations, public, queues

DESCRIPTION = """
QueueLess replaces physical waiting lines with digital tokens.

**Authentication.** Staff endpoints accept either the `ql_session` HttpOnly cookie set by
`/api/auth/login` or an `Authorization: Bearer <access_token>` header. Cookie-authenticated
writes must also send `X-Requested-With: queueless` (CSRF protection).

**Customer access.** `/api/public/*` needs no account. A token is read or cancelled with the
`X-Token-Secret` header returned once by the join endpoint.

**Errors.** Every error has the shape `{"error": {"code", "message", "details"}}`.

**Rate limits.** Auth: 10/min/IP. Join and cancel: 20/min/IP. Public reads: 600/min/IP.
Exceeding returns
`429 rate_limited` with `Retry-After`.
"""


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="QueueLess API",
        version="1.0.0",
        description=DESCRIPTION,
        docs_url="/api/docs",
        redoc_url="/api/redoc",
        openapi_url="/api/openapi.json",
    )
    install_error_handlers(app)

    if settings.cors_origin_list:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PATCH", "DELETE"],
            allow_headers=[
                "Content-Type",
                "Authorization",
                "X-Requested-With",
                "X-Token-Secret",
                "X-Org-Id",
            ],
        )

    @app.middleware("http")
    async def security_headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("X-Frame-Options", "DENY")
        if request.url.path.startswith("/api/") and not request.url.path.startswith("/api/docs"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response

    api = APIRouter(prefix="/api")

    @api.get("/health", tags=["meta"])
    def health(db: DbSession) -> dict[str, str]:
        db.execute(text("SELECT 1"))
        return {"status": "ok", "database": "ok"}

    api.include_router(auth.router)
    api.include_router(organizations.router)
    api.include_router(queues.router)
    api.include_router(public.router)
    app.include_router(api)
    return app


app = create_app()
