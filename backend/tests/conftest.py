import os
from contextlib import contextmanager
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from app.core.config import BACKEND, Settings


@pytest.fixture(scope="session")
def disposable_database():
    if os.environ.get("AGENTINSIGHT_TEST_DB") != "1":
        pytest.skip("Set AGENTINSIGHT_TEST_DB=1 with isolated PostgreSQL credentials to run integration tests")
    url = Settings().database_url
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")

    @contextmanager
    def open_database():
        name = "agentinsight_test_" + uuid4().hex
        with admin.connect() as conn:
            assert conn.scalar(text("SHOW server_version_num")).startswith("16")
            conn.execute(text(f'CREATE DATABASE "{name}"'))
        engine = create_engine(url.set(database=name))
        try:
            yield engine
        finally:
            engine.dispose()
            with admin.connect() as conn:
                conn.execute(text(f'DROP DATABASE "{name}"'))

    yield open_database
    admin.dispose()


def migrate(engine, direction="upgrade"):
    config = Config(str(BACKEND / "alembic.ini"))
    with engine.connect() as conn:
        config.attributes["connection"] = conn
        if direction == "upgrade":
            command.upgrade(config, "head")
        else:
            command.downgrade(config, "base")


@pytest.fixture(scope="module")
def migrated_database(disposable_database):
    with disposable_database() as engine:
        migrate(engine)
        yield engine
