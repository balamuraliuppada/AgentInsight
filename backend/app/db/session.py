from sqlalchemy import create_engine

from app.core.config import Settings


def database_engine(settings: Settings | None = None):
    return create_engine((settings or Settings()).database_url, pool_pre_ping=True)
