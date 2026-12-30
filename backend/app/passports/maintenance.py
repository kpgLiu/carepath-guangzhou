import asyncio
import logging

from starlette.concurrency import run_in_threadpool

from app.config import Settings
from app.db import AppSession, get_engine
from app.passports.service import enabled, purge_expired

logger = logging.getLogger(__name__)


def clean_passport_fields(settings: Settings) -> None:
    with AppSession(get_engine(settings)) as db:
        purge_expired(db, feature_enabled=enabled(settings))
        db.commit()


async def maintain_passport_fields(settings: Settings) -> None:
    while True:
        try:
            await run_in_threadpool(clean_passport_fields, settings)
        except Exception as error:
            logger.error("passport_cleanup_failed error_type=%s", type(error).__name__)
        await asyncio.sleep(30)
