"""Repeatable schema setup: python -m app.init_db."""

from importlib.resources import files

from app.database import connect_database


def initialise_schema() -> None:
    """Create missing tables without dropping or changing existing records."""
    schema = files("app").joinpath("schema.sql").read_text(encoding="utf-8")
    with connect_database() as connection:
        with connection.cursor() as cursor:
            cursor.execute(schema)


def main() -> None:
    initialise_schema()
    print("Customer database structure is ready.")


if __name__ == "__main__":
    main()
