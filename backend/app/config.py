from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration. Every value can be set through environment variables."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"
    database_url: str = "postgresql+psycopg://queueless:queueless@localhost:5433/queueless"

    # Serverless runtimes must not keep a pool alive between invocations. Neon's pooled
    # endpoint (PgBouncer, transaction mode) does the pooling instead.
    db_use_null_pool: bool = False

    jwt_secret: str = Field(default="dev-only-insecure-secret-change-me-please", min_length=32)
    jwt_ttl_minutes: int = 60 * 12
    cookie_name: str = "ql_session"

    cors_origins: str = ""
    demo_password: str = "demo-queueless-2026"  # noqa: S105 - public demo account

    # Rate limits: requests per window (seconds).
    rate_limit_enabled: bool = True
    # Enable only behind a proxy that overwrites X-Real-IP / X-Forwarded-For (Vercel does).
    trust_proxy_headers: bool = False
    rate_auth_per_min: int = 10
    rate_join_per_min: int = 20
    rate_public_read_per_min: int = 600

    @field_validator("database_url")
    @classmethod
    def _normalise_driver(cls, v: str) -> str:
        # Neon / Vercel hand out postgres:// or postgresql:// URLs; pin the psycopg 3 driver.
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://") :]
        if v.startswith("postgresql://"):
            v = "postgresql+psycopg://" + v[len("postgresql://") :]
        return v

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    if settings.is_production and settings.jwt_secret.startswith("dev-only"):
        raise RuntimeError("JWT_SECRET must be set in production")
    return settings
