"""Shared MariaDB connection settings and bounded readiness check."""

import os

import pymysql


class DatabaseUnavailable(Exception):
    """The configured application connection could not complete a query."""


def connect_database(
    *, autocommit: bool = True, read_timeout: int = 2, write_timeout: int = 2
) -> pymysql.Connection:
    """Connect using the application account; callers must close the connection."""
    return pymysql.connect(
        host=os.environ.get("DB_HOST", "db"),
        port=int(os.environ.get("DB_PORT", "3306")),
        user=os.environ["DB_USER"],
        password=os.environ["DB_PASSWORD"],
        database=os.environ["DB_NAME"],
        charset="utf8mb4",
        connect_timeout=2,
        read_timeout=read_timeout,
        write_timeout=write_timeout,
        autocommit=autocommit,
    )


def check_database() -> None:
    """Open a fresh connection so each check reflects current availability."""
    try:
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            if cursor.fetchone() != (1,):
                raise DatabaseUnavailable("Unexpected database response")
    except (pymysql.MySQLError, OSError, KeyError, ValueError) as exc:
        raise DatabaseUnavailable("Database unavailable") from exc
