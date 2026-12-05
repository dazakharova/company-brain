"""Cleanup for the isolated integration database, including migration history."""

import os

from app.database import connect_database


def drop_database_tables():
    if not os.environ.get("DB_NAME", "").endswith("_test"):
        raise RuntimeError("Refusing schema cleanup outside a disposable _test database")
    with connect_database() as connection, connection.cursor() as cursor:
        for table in (
            "support_tickets",
            "support_agreements",
            "support_guides",
            "laptops",
            "customers",
            "alembic_version",
        ):
            cursor.execute(f"DROP TABLE IF EXISTS `{table}`")
