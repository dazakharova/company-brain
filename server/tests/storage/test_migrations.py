"""Versioned migrations against disposable MariaDB; never use the live database."""

import io
import os
import subprocess
import sys
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.script import ScriptDirectory
from app.customers import create_customer, get_customer
from app.database import connect_database
from app.migrate import current_revision, main, upgrade_database
from app.migration_runtime import MigrationError, migration_config
from app.migration_schema import create_initial_table
from app.seed import DEVELOPMENT_CUSTOMERS
from database_test_support import drop_database_tables
from sqlalchemy.exc import OperationalError

HEAD = "0002_mvp_tables"
TABLES = {"customers", "laptops", "support_agreements", "support_tickets", "support_guides"}


class MigrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("DB_NAME", "").endswith("_test"):
            raise RuntimeError("Migration tests require a disposable _test database")

    def setUp(self):
        drop_database_tables()

    def execute(self, sql, parameters=()):
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(sql, parameters)
            return cursor.fetchall()

    def tables(self):
        return {row[0] for row in self.execute("SHOW TABLES")}

    def legacy_statements(self):
        sql = (Path(__file__).parent / "fixtures/legacy-mvp.sql").read_text()
        return [statement for statement in sql.split(";") if statement.strip()]

    def test_empty_database_upgrades_through_both_revisions(self):
        self.assertIn("base", current_revision())
        self.assertEqual(self.tables(), set())  # A status check never creates tables.
        upgrade_database()
        self.assertEqual(self.tables(), TABLES | {"alembic_version"})
        self.assertEqual(current_revision(require_head=True), HEAD)
        scripts = ScriptDirectory.from_config(migration_config())
        self.assertEqual(
            [revision.revision for revision in scripts.walk_revisions()], [HEAD, "0001_customers"]
        )

    def test_upgrade_from_customer_revision_preserves_edits(self):
        upgrade_database("0001_customers")
        self.assertEqual(self.tables(), {"customers", "alembic_version"})
        edited = DEVELOPMENT_CUSTOMERS[0].model_copy(update={"site": "Preserve local edit"})
        create_customer(edited)
        upgrade_database()
        upgrade_database()
        self.assertEqual(get_customer(edited.customer_id), edited)
        self.assertEqual(current_revision(), HEAD)

    def test_existing_unversioned_customer_table_is_adopted(self):
        self.execute(self.legacy_statements()[0])
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        upgrade_database()
        self.assertEqual(current_revision(), HEAD)
        self.assertEqual(get_customer("CUST-001"), DEVELOPMENT_CUSTOMERS[0])

    def test_existing_full_import_schema_and_data_are_adopted(self):
        for statement in self.legacy_statements():
            self.execute(statement)
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        self.execute(
            "INSERT INTO laptops VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
            ("EXISTING", "CUST-001", "Dell", "Test", "SERIAL", "Windows", "Office", "active"),
        )
        self.execute(
            "INSERT INTO support_agreements VALUES (%s,%s,%s,%s,%s,%s,%s)",
            (
                "AGR-OLD",
                "CUST-001",
                "Existing agreement",
                "Standard",
                "2026-01-01",
                "2026-12-31",
                "agreements/existing.pdf",
            ),
        )
        self.execute(
            "INSERT INTO support_tickets VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
            (
                "TICKET-OLD",
                "CUST-001",
                "EXISTING",
                "2026-11-20 15:30:00",
                "Existing ticket",
                "Original description",
                "open",
                None,
            ),
        )
        self.execute(
            "INSERT INTO support_guides VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (
                "GUIDE-OLD",
                "1.0",
                "Existing guide",
                "# Preserve Markdown",
                "published",
                "2026-01-01",
                None,
                None,
                "guides/current/existing.md",
            ),
        )
        before = {table: self.execute(f"SELECT * FROM `{table}`") for table in TABLES}
        upgrade_database()
        self.assertEqual(current_revision(), HEAD)
        self.assertEqual(
            {table: self.execute(f"SELECT * FROM `{table}`") for table in TABLES}, before
        )

    def test_incompatible_legacy_columns_are_not_stamped_or_changed(self):
        self.execute(
            self.legacy_statements()[0].replace(
                "organisation_name VARCHAR(255)", "organisation_name VARCHAR(100)"
            )
        )
        with self.assertRaisesRegex(MigrationError, "organisation_name"):
            upgrade_database()
        self.assertIn("base", current_revision())
        self.assertNotIn("laptops", self.tables())
        column = self.execute("SHOW COLUMNS FROM customers LIKE 'organisation_name'")[0]
        self.assertEqual(column[1], "varchar(100)")

    def test_missing_legacy_foreign_keys_are_rejected_before_other_creates(self):
        upgrade_database("0001_customers")
        self.execute(self.legacy_statements()[1])
        self.execute("ALTER TABLE laptops DROP FOREIGN KEY laptop_customer")
        with self.assertRaisesRegex(MigrationError, "foreign keys"):
            upgrade_database()
        self.assertEqual(current_revision(), "0001_customers")
        self.assertNotIn("support_tickets", self.tables())

    def test_partial_ddl_failure_can_be_retried_without_clearing_data(self):
        def interrupted(connection, table):
            if table.name == "support_agreements":
                raise RuntimeError("Simulated DDL interruption")
            return create_initial_table(connection, table)

        with (
            patch("app.migration_schema.create_initial_table", interrupted),
            self.assertRaisesRegex(RuntimeError, "DDL interruption"),
        ):
            upgrade_database()
        self.assertEqual(current_revision(), "0001_customers")
        self.assertIn("laptops", self.tables())
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        upgrade_database()
        self.assertEqual(current_revision(), HEAD)
        self.assertEqual(get_customer("CUST-001"), DEVELOPMENT_CUSTOMERS[0])

    def test_schema_enforces_customer_device_ownership_and_status(self):
        upgrade_database()
        for customer in DEVELOPMENT_CUSTOMERS[:2]:
            create_customer(customer)
        self.execute(
            "INSERT INTO laptops VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
            ("L1", "CUST-001", "Dell", "Test", "SERIAL", "Windows", "Office", "active"),
        )
        import pymysql

        with self.assertRaises(pymysql.IntegrityError):
            self.execute(
                "INSERT INTO support_tickets VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                ("T1", "CUST-002", "L1", "2026-11-20 15:30:00", "Title", "Body", "open", None),
            )
        with self.assertRaises(pymysql.MySQLError):
            self.execute("UPDATE laptops SET status = 'unknown' WHERE device_id = 'L1'")

    def test_cli_status_check_history_and_upgrade(self):
        for action, expected in (
            ("check", 1),
            ("history", 0),
            ("upgrade", 0),
            ("current", 0),
            ("check", 0),
        ):
            with self.subTest(action=action):
                result = subprocess.run(
                    [sys.executable, "-m", "app.migrate", action],
                    capture_output=True,
                    text=True,
                    timeout=30,
                )
                self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
                if action == "current":
                    self.assertIn(HEAD, result.stdout)

    def test_history_does_not_need_database_credentials(self):
        env = os.environ.copy()
        env.pop("DB_USER", None)
        env.pop("DB_PASSWORD", None)
        result = subprocess.run(
            [sys.executable, "-m", "app.migrate", "history"],
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(HEAD, result.stdout)

    def test_initial_migrations_do_not_offer_destructive_downgrades(self):
        upgrade_database()
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        with self.assertRaisesRegex(RuntimeError, "Forward-only"):
            command.downgrade(migration_config(), "base")
        self.assertEqual(get_customer("CUST-001"), DEVELOPMENT_CUSTOMERS[0])
        self.assertEqual(current_revision(), HEAD)

    def test_migrations_work_with_existing_application_privileges(self):
        with patch.dict(
            os.environ, {"DB_USER": "migration_test", "DB_PASSWORD": "migration-test-password"}
        ):
            upgrade_database()
            upgrade_database()
            self.assertEqual(current_revision(require_head=True), HEAD)

    def test_database_errors_do_not_expose_credentials(self):
        errors = io.StringIO()
        with (
            patch(
                "app.migration_runtime.connect_database",
                side_effect=OperationalError(
                    "private-host secret-password", {}, Exception("private details")
                ),
            ),
            redirect_stderr(errors),
        ):
            self.assertEqual(main(["upgrade"]), 1)
        self.assertNotIn("secret-password", errors.getvalue())
        self.assertNotIn("private-host", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
