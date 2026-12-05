"""Compatibility entry point; schema changes are applied through Alembic."""

from app.migrate import main as migration_main
from app.migrate import upgrade_database


def initialise_schema() -> None:
    """Apply pending migrations, preserving existing customer/seed callers."""
    upgrade_database()


def main() -> int:
    return migration_main(["upgrade"])


if __name__ == "__main__":
    raise SystemExit(main())
