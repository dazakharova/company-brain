"""Alembic environment for online MariaDB upgrades using the API's credentials."""

from alembic import context
from app.migration_runtime import MigrationError, migration_connection


def run(connection):
    context.configure(connection=connection, transaction_per_migration=True)
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    raise MigrationError(
        "These initial migrations validate existing tables and require a database."
    )

provided = context.config.attributes.get("connection")
if provided is not None:
    run(provided)
else:
    with migration_connection() as connection:
        run(connection)
