"""Shared, serialised Alembic connections; credentials stay in the API environment."""

from contextlib import contextmanager
from pathlib import Path

from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from app.database import connect_database


class MigrationError(Exception):
    """An actionable migration or existing-schema validation failure."""


def migration_config() -> Config:
    # Works from any cwd, both in the API image and a native server checkout.
    return Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))


@contextmanager
def migration_connection():
    engine = create_engine(
        "mysql+pymysql://",
        creator=lambda: connect_database(autocommit=False, read_timeout=30, write_timeout=30),
        poolclass=NullPool,
    )
    try:
        with engine.connect() as connection:
            acquired = connection.exec_driver_sql(
                "SELECT GET_LOCK(CONCAT('company-brain-migrations:', DATABASE()), 5)"
            ).scalar_one()
            if acquired != 1:
                raise MigrationError("Another migration is running; retry after it finishes.")
            connection.commit()
            yield connection
            connection.commit()
            # NullPool physically closes the connection, releasing its advisory
            # lock on success, failure, and interrupted commands.
    finally:
        engine.dispose()
