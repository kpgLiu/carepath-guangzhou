from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError


def postgresql_url(value: str) -> URL:
    try:
        url = make_url(value)
    except ArgumentError:
        raise ValueError("APP_DATABASE_URL must be a PostgreSQL URL.") from None
    if url.drivername not in {"postgres", "postgresql", "postgresql+psycopg"}:
        raise ValueError("APP_DATABASE_URL must use PostgreSQL with psycopg.")
    return url.set(drivername="postgresql+psycopg")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="APP_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    environment: Literal["development", "test", "staging", "production", "local_production"] = "development"
    database_url: SecretStr | None = None
    auth_secret: SecretStr | None = None
    public_origin: str = "http://localhost:5173"
    admin_origin: str = "http://localhost:8001"
    care_provider: Literal["deepseek", "openai", "local"] = "deepseek"
    care_model: str = ""
    care_timeout_seconds: int = Field(default=6, ge=2, le=15)
    # A generic vault secret must be explicitly bound to exactly one provider.
    care_secret_provider: Literal["deepseek", "openai"] | None = None
    care_openai_enabled: bool = False
    care_deepseek_asr_enabled: bool = False
    care_kokoro_dir: Path | None = None
    care_kokoro_en: int = Field(default=1, ge=0, le=2)
    care_kokoro_zh: int = Field(default=30, ge=3, le=102)
    care_secret: SecretStr | None = Field(default=None, validation_alias="HEALTH_CARE", repr=False)
    deepseek_key: SecretStr | None = Field(default=None, validation_alias="DEEPSEEK_API_KEY", repr=False)
    openai_key: SecretStr | None = Field(default=None, validation_alias="OPENAI_API_KEY", repr=False)
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_starttls: bool = True
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str | None = None
    dev_mail_dir: Path | None = None
    payments_simulation_enabled: bool = False
    payments_simulation_secret: SecretStr | None = None
    passport_fields_enabled: bool = False
    passport_field_secret: SecretStr | None = None

    def care_key(self, provider: str) -> SecretStr | None:
        if provider not in ("deepseek", "openai"):
            return None
        key = self.deepseek_key if provider == "deepseek" else self.openai_key
        if not key and self.care_secret_provider == provider:
            key = self.care_secret
        if not key:
            return None
        value = key.get_secret_value()
        if not value.strip() or not value.isascii() or any(c.isspace() for c in value):
            return None
        if provider == "deepseek" and value.startswith(("sk-proj-", "sk-svcacct-")):
            return None
        return key

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None:
            postgresql_url(value.get_secret_value())
        return value

    @model_validator(mode="after")
    def validate_local_production_origins(self):
        if self.environment == "local_production":
            for origin in (self.public_origin, self.admin_origin):
                url = urlsplit(origin)
                if url.scheme != "https" or url.hostname not in {"localhost", "127.0.0.1", "::1"}:
                    raise ValueError("Local production requires HTTPS loopback origins.")
        return self

    @property
    def sqlalchemy_url(self) -> URL | None:
        if self.database_url is None:
            return None
        return postgresql_url(self.database_url.get_secret_value())


@lru_cache
def get_settings() -> Settings:
    return Settings()
