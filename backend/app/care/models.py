from sqlalchemy import CheckConstraint, SmallInteger, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class CarePreference(Base):
    """A null override follows the deployment settings without resetting the revision."""

    __tablename__ = "care_preferences"
    __table_args__ = (
        CheckConstraint("id = 1", name="singleton"),
        CheckConstraint("revision >= 0", name="nonnegative_revision"),
        CheckConstraint("num_nonnulls(provider, model, timeout_seconds) IN (0, 3)", name="complete_override"),
        CheckConstraint("provider IN ('local', 'deepseek', 'openai')", name="known_provider"),
        CheckConstraint("timeout_seconds BETWEEN 2 AND 15", name="bounded_timeout"),
    )

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    provider: Mapped[str | None] = mapped_column(String(16))
    model: Mapped[str | None] = mapped_column(String(32))
    timeout_seconds: Mapped[int | None] = mapped_column(SmallInteger)
    revision: Mapped[int] = mapped_column(server_default=text("0"))
