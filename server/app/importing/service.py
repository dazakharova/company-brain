"""Compare and import a validated batch using one MariaDB transaction."""

from collections import defaultdict
from contextlib import suppress
from dataclasses import dataclass
from datetime import date

import pymysql
from pymysql.cursors import DictCursor

from app.database import connect_database
from app.importing.files import ImportBatch, ImportValidationError
from app.importing.models import DATASETS


class ImportBusyError(Exception):
    """Another importer holds the database-specific advisory lock."""


class ImportSchemaError(Exception):
    """The schema cannot provide transactional imports."""


def check_storage(cursor) -> None:
    cursor.execute(
        "SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()"
    )
    engines = {row["TABLE_NAME"]: row["ENGINE"] for row in cursor.fetchall()}
    for dataset in DATASETS.values():
        if dataset.table not in engines:
            raise ImportSchemaError(
                "Missing import tables; run python -m app.migrate upgrade first."
            )
        if engines[dataset.table] != "InnoDB":
            raise ImportSchemaError(
                f"{dataset.table} must use InnoDB for rollback; "
                "ask the database admin to migrate it."
            )


@dataclass(frozen=True)
class Change:
    dataset: str
    key: tuple
    action: str
    before: dict | None
    after: dict


@dataclass(frozen=True)
class ImportReport:
    dry_run: bool
    changes: list[Change]
    missing: dict[str, list[tuple]]

    def as_dict(self) -> dict:
        summary = {}
        for name, missing in self.missing.items():
            changes = [change for change in self.changes if change.dataset == name]
            summary[name] = {
                action: sum(change.action == action for change in changes)
                for action in ("inserted", "updated", "unchanged")
            }
            summary[name]["missing_retained"] = [list(key) for key in missing]
        return {
            "dry_run": self.dry_run,
            "summary": summary,
            "updates": [
                {
                    "dataset": change.dataset,
                    "id": list(change.key),
                    "fields": {
                        field: {"before": change.before[field], "after": value}
                        for field, value in change.after.items()
                        if change.before[field] != value
                    },
                }
                for change in self.changes
                if change.action == "updated"
            ],
        }


def validate_relationships(batch: ImportBatch, stored: dict, merged: dict) -> None:
    errors = []
    for row in batch.rows.get("laptops", []):
        key = DATASETS["laptops"].key(row.values)
        previous = stored["laptops"].get(key)
        if previous and previous["customer_id"] != row.values["customer_id"]:
            errors.append(f"{row.location}: laptop ownership transfers are outside this MVP")

    customers = merged["customers"]
    laptops = merged["laptops"]
    for name in ("laptops", "agreements", "tickets"):
        for key, record in merged[name].items():
            label = f"{name} {' / '.join(key)}"
            if (record["customer_id"],) not in customers:
                errors.append(f"{label}: unknown customer_id {record['customer_id']}")
            if name == "tickets" and record["device_id"] is not None:
                device = laptops.get((record["device_id"],))
                if device is None or device["customer_id"] != record["customer_id"]:
                    errors.append(f"{label}: device_id must belong to this ticket's customer")

    paths = {}
    periods = defaultdict(list)
    for key, guide in merged["guides"].items():
        path = guide["source_path"]
        if path in paths:
            errors.append(f"guides: source_path {path} is shared by {paths[path]} and {key}")
        paths[path] = key
        if guide["status"] != "draft":
            periods[guide["guide_id"]].append(guide)
    for guide_id, revisions in periods.items():
        revisions.sort(key=lambda guide: guide["effective_from"])
        for previous, current in zip(revisions, revisions[1:], strict=False):
            if (previous["effective_until"] or date.max) >= current["effective_from"]:
                errors.append(
                    f"guides {guide_id}: overlapping effective periods for versions "
                    f"{previous['version']} and {current['version']} (end dates are inclusive)"
                )
    if errors:
        raise ImportValidationError(errors)


def make_plan(batch: ImportBatch, stored: dict, *, dry_run: bool) -> ImportReport:
    merged = {name: records.copy() for name, records in stored.items()}
    changes, missing = [], {}
    for name, rows in batch.rows.items():
        dataset = DATASETS[name]
        seen = set()
        for row in rows:
            key = dataset.key(row.values)
            seen.add(key)
            previous = stored[name].get(key)
            if previous is None:
                action = "inserted"
            else:
                action = "unchanged" if previous == row.values else "updated"
            changes.append(Change(name, key, action, previous, row.values))
            merged[name][key] = row.values
        missing[name] = sorted(stored[name].keys() - seen)
    validate_relationships(batch, stored, merged)
    return ImportReport(dry_run, changes, missing)


def write_changes(cursor, report: ImportReport) -> None:
    """Use explicit inserts/updates so a secondary unique key never changes identity."""
    for change in report.changes:
        if change.action == "unchanged":
            continue
        dataset = DATASETS[change.dataset]
        if change.action == "inserted":
            columns = ", ".join(f"`{column}`" for column in dataset.columns)
            placeholders = ", ".join("%s" for _ in dataset.columns)
            cursor.execute(
                f"INSERT INTO `{dataset.table}` ({columns}) VALUES ({placeholders})",
                tuple(change.after[column] for column in dataset.columns),
            )
        else:
            fields = [field for field in dataset.columns if field not in dataset.key_fields]
            assignments = ", ".join(f"`{field}` = %s" for field in fields)
            predicate = " AND ".join(f"`{field}` = %s" for field in dataset.key_fields)
            cursor.execute(
                f"UPDATE `{dataset.table}` SET {assignments} WHERE {predicate}",
                tuple(change.after[field] for field in fields) + change.key,
            )


def import_batch(batch: ImportBatch, *, dry_run: bool = False) -> ImportReport:
    """No schema/file writes. Closing this connection also releases the advisory lock."""
    with connect_database(autocommit=False) as connection:
        try:
            with connection.cursor(DictCursor) as cursor:
                cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                cursor.execute(
                    "SET SESSION sql_mode = CONCAT_WS(',', @@sql_mode, 'STRICT_ALL_TABLES')"
                )
                cursor.execute(
                    "SELECT GET_LOCK(CONCAT('company-brain-import:', DATABASE()), 0) AS acquired"
                )
                if cursor.fetchone()["acquired"] != 1:
                    raise ImportBusyError("Another import is running; retry after it finishes.")
                check_storage(cursor)
                stored = {}
                for name, dataset in DATASETS.items():
                    columns = ", ".join(f"`{column}`" for column in dataset.columns)
                    # The MVP is small. A full locking read protects existing rows
                    # and insertion gaps while we validate the complete final state.
                    suffix = "" if dry_run else " FOR UPDATE"
                    cursor.execute(f"SELECT {columns} FROM `{dataset.table}`{suffix}")
                    stored[name] = {dataset.key(row): row for row in cursor.fetchall()}
                report = make_plan(batch, stored, dry_run=dry_run)
                if not dry_run:
                    write_changes(cursor, report)
            if dry_run:
                connection.rollback()
            else:
                connection.commit()
            return report
        except BaseException:
            with suppress(pymysql.MySQLError, OSError):
                connection.rollback()
            raise
