"""Versioned schema administration: python -m app.migrate upgrade|current|history|check."""

import argparse
import sys

from alembic import command
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from alembic.util.exc import CommandError
from sqlalchemy.exc import SQLAlchemyError

from app.migration_runtime import MigrationError, migration_config, migration_connection


def upgrade_database(revision: str = "head") -> None:
    config = migration_config()
    with migration_connection() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, revision)


def current_revision(*, require_head: bool = False) -> str:
    config = migration_config()
    with migration_connection() as connection:
        current = MigrationContext.configure(connection).get_current_heads()
        heads = ScriptDirectory.from_config(config).get_heads()
        if require_head and set(current) != set(heads):
            raise MigrationError(
                "Database has pending migrations; run python -m app.migrate upgrade."
            )
        return ", ".join(current) if current else "base (no migrations applied)"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("upgrade", "current", "history", "check"))
    args = parser.parse_args(argv)
    try:
        if args.action == "upgrade":
            upgrade_database()
            print("Database is at the latest revision.")
        elif args.action == "history":
            command.history(migration_config())
        else:
            print(current_revision(require_head=args.action == "check"))
        return 0
    except MigrationError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (SQLAlchemyError, CommandError, OSError, KeyError, ValueError):
        # Driver exceptions can contain SQL values, usernames or host details.
        print(
            "Migration failed. Check database settings, privileges and migration history. "
            "MariaDB DDL may already have applied; inspect the schema before retrying.",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
