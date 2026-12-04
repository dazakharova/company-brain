"""Validate adoption of pre-migration tables; never silently stamp an unknown schema."""

import re

import sqlalchemy as sa
from sqlalchemy.schema import CreateTable

from app.migration_runtime import MigrationError


def normalise_check(sql: str) -> str:
    value = re.sub(r"\s+", "", sql.replace("`", "").lower())
    # MariaDB may add a pair around the whole expression. Preserve internal
    # grouping: removing every parenthesis could hide a different constraint.
    while value.startswith("(") and value.endswith(")"):
        depth = 0
        for _index, character in enumerate(value):
            depth += (character == "(") - (character == ")")
            if depth == 0:
                break
        if _index != len(value) - 1:
            break
        value = value[1:-1]
    return value


def validate_table(connection, table: sa.Table) -> None:
    inspector = sa.inspect(connection)
    options = (
        connection.execute(
            sa.text(
                "SELECT ENGINE, TABLE_COLLATION FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :name"
            ),
            {"name": table.name},
        )
        .mappings()
        .one()
    )
    if options["ENGINE"] != "InnoDB" or options["TABLE_COLLATION"] != "utf8mb4_unicode_ci":
        raise MigrationError(f"Existing {table.name}: expected InnoDB and utf8mb4_unicode_ci.")
    columns = (
        connection.execute(
            sa.text(
                "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLLATION_NAME, "
                "COLUMN_DEFAULT, EXTRA FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :name"
            ),
            {"name": table.name},
        )
        .mappings()
        .all()
    )
    actual = {column["COLUMN_NAME"]: column for column in columns}
    if set(actual) != set(table.columns.keys()):
        raise MigrationError(f"Existing {table.name}: column names differ from the migration.")
    for column in table.columns:
        stored = actual[column.name]
        expected_type = str(column.type.compile(dialect=connection.dialect)).split(" COLLATE ")[0]
        expected_collation = None
        if isinstance(column.type, (sa.String, sa.Text)):
            expected_collation = column.type.collation or "utf8mb4_unicode_ci"
        if (
            stored["COLUMN_TYPE"].lower() != expected_type.lower()
            or (stored["IS_NULLABLE"] == "YES") != column.nullable
            or stored["COLLATION_NAME"] != expected_collation
            or stored["COLUMN_DEFAULT"] not in (None, "NULL")
            or stored["EXTRA"]
        ):
            raise MigrationError(f"Existing {table.name}.{column.name}: definition differs.")
    if tuple(inspector.get_pk_constraint(table.name)["constrained_columns"]) != tuple(
        table.primary_key.columns.keys()
    ):
        raise MigrationError(f"Existing {table.name}: primary key differs.")
    expected_unique = {
        tuple(constraint.columns.keys())
        for constraint in table.constraints
        if isinstance(constraint, sa.UniqueConstraint)
    }
    actual_unique = {
        tuple(constraint["column_names"])
        for constraint in inspector.get_unique_constraints(table.name)
    }
    if actual_unique != expected_unique:
        raise MigrationError(f"Existing {table.name}: unique constraints differ.")
    expected_foreign = {
        (
            tuple(constraint.column_keys),
            constraint.referred_table.schema or inspector.default_schema_name,
            constraint.referred_table.name,
            tuple(element.column.name for element in constraint.elements),
            "RESTRICT",
            "RESTRICT",
        )
        for constraint in table.foreign_key_constraints
    }
    actual_foreign = {
        (
            tuple(constraint["constrained_columns"]),
            constraint.get("referred_schema") or inspector.default_schema_name,
            constraint["referred_table"],
            tuple(constraint["referred_columns"]),
            constraint.get("options", {}).get("ondelete", "RESTRICT").upper(),
            constraint.get("options", {}).get("onupdate", "RESTRICT").upper(),
        )
        for constraint in inspector.get_foreign_keys(table.name)
    }
    if actual_foreign != expected_foreign:
        raise MigrationError(f"Existing {table.name}: foreign keys differ.")
    expected_checks = {
        normalise_check(str(constraint.sqltext))
        for constraint in table.constraints
        if isinstance(constraint, sa.CheckConstraint)
    }
    actual_checks = {
        normalise_check(constraint["sqltext"])
        for constraint in inspector.get_check_constraints(table.name)
    }
    if actual_checks != expected_checks:
        raise MigrationError(f"Existing {table.name}: check constraints differ.")
    expected_indexes = {tuple(index.columns.keys()) for index in table.indexes}
    actual_indexes = {tuple(index["column_names"]) for index in inspector.get_indexes(table.name)}
    if not expected_indexes <= actual_indexes:
        raise MigrationError(f"Existing {table.name}: required indexes are missing.")


def create_initial_table(connection, table: sa.Table) -> None:
    """Keep the frozen initial indexes inside CREATE TABLE (no INDEX grant needed)."""
    statement = str(CreateTable(table).compile(dialect=connection.dialect))
    quote = connection.dialect.identifier_preparer.quote
    indexes = []
    for index in sorted(table.indexes, key=lambda item: item.name):
        # These initial migrations contain only ordinary column indexes.
        columns = ", ".join(quote(column.name) for column in index.columns)
        indexes.append(f"INDEX {quote(index.name)} ({columns})")
    if indexes:
        end = statement.rfind(")")
        statement = statement[:end] + ",\n\t" + ",\n\t".join(indexes) + statement[end:]
    connection.exec_driver_sql(statement)


def ensure_initial_tables(connection, tables: list[sa.Table]) -> None:
    """Initial revisions alone may adopt matching tables or resume partial DDL."""
    existing = set(sa.inspect(connection).get_table_names())
    # Validate every existing table in this revision before creating any missing
    # ones. An incompatible legacy table needs an explicit corrective migration.
    for table in tables:
        if table.name in existing:
            validate_table(connection, table)
    for table in tables:
        if table.name not in existing:
            create_initial_table(connection, table)
