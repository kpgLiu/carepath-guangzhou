from alembic import context

from app.assistance import models as assistance_models  # noqa: F401
from app.auth import models  # noqa: F401 — registers the identity models
from app.bookings import models as booking_models  # noqa: F401
from app.care import models as care_models  # noqa: F401
from app.catalog import models as catalog_models  # noqa: F401
from app.config import get_settings
from app.db import Base, get_engine
from app.passports import models as passport_models  # noqa: F401
from app.payments import models as payment_models  # noqa: F401
from app.plans import models as plan_models  # noqa: F401

target_metadata = Base.metadata
settings = get_settings()


def migrate_offline() -> None:
    url = settings.sqlalchemy_url
    if url is None:
        raise RuntimeError("Set APP_DATABASE_URL to the PostgreSQL migration database.")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        compare_type=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def migrate_online() -> None:
    with get_engine(settings).connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    migrate_offline()
else:
    migrate_online()
