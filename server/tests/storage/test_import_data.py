"""Import behaviour against real MariaDB; use compose.storage-test.yaml."""

import csv
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import pymysql
from app.database import connect_database
from app.import_data import main
from app.importing.files import ImportValidationError, read_inputs
from app.importing.models import DATASETS
from app.importing.service import ImportBusyError, ImportSchemaError, import_batch, write_changes
from app.init_db import initialise_schema
from database_test_support import drop_database_tables
from pymysql.cursors import DictCursor
from test_import_files import FIXTURES


class ImportDatabaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("DB_NAME", "").endswith("_test"):
            raise RuntimeError("Import tests require a disposable _test database")

    def setUp(self):
        drop_database_tables()
        initialise_schema()
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "batch"
        shutil.copytree(FIXTURES, self.root)

    def load(self, selected=None):
        return read_inputs(self.root, self.root, selected or list(DATASETS))

    def apply(self, selected=None, **options):
        return import_batch(self.load(selected), **options)

    def stored(self):
        with connect_database() as connection, connection.cursor(DictCursor) as cursor:
            result = {}
            for name, dataset in DATASETS.items():
                order = ", ".join(f"`{key}`" for key in dataset.key_fields)
                cursor.execute(f"SELECT * FROM `{dataset.table}` ORDER BY {order}")
                result[name] = cursor.fetchall()
            return result

    def rewrite_csv(self, name, mutate):
        path = self.root / DATASETS[name].source
        with path.open(newline="") as stream:
            rows = list(csv.DictReader(stream))
        mutate(rows)
        with path.open("w", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=DATASETS[name].columns)
            writer.writeheader()
            writer.writerows(rows)

    def test_complete_import_is_persistent_and_idempotent(self):
        report = self.apply().as_dict()
        expected = {"customers": 3, "laptops": 12, "agreements": 4, "tickets": 9, "guides": 8}
        self.assertEqual(
            {name: row["inserted"] for name, row in report["summary"].items()}, expected
        )
        stored = self.stored()
        self.assertEqual({name: len(rows) for name, rows in stored.items()}, expected)
        self.assertEqual(stored["tickets"][-1]["opened_at"], datetime(2026, 11, 20, 15, 30))
        self.assertIsNone(
            next(t for t in stored["tickets"] if t["ticket_id"] == "HD-210")["device_id"]
        )
        second = self.apply().as_dict()
        self.assertEqual(
            {name: row["unchanged"] for name, row in second["summary"].items()}, expected
        )
        self.assertEqual(self.stored(), stored)
        initialise_schema()
        self.assertEqual(self.stored(), stored)

    def test_module_command_previews_applies_and_reports_unchanged(self):
        for options, action in ((["--dry-run"], "inserted"), ([], "inserted"), ([], "unchanged")):
            with self.subTest(options=options, action=action):
                result = subprocess.run(
                    [sys.executable, "-m", "app.import_data", str(self.root), "--json", *options],
                    capture_output=True,
                    text=True,
                    timeout=20,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                report = json.loads(result.stdout)
                self.assertEqual(report["summary"]["customers"][action], 3)
                if options:
                    self.assertTrue(all(not rows for rows in self.stored().values()))

    def test_nontransactional_table_is_rejected_before_writing(self):
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("ALTER TABLE support_guides ENGINE = MyISAM")
        with self.assertRaisesRegex(ImportSchemaError, "must use InnoDB"):
            self.apply()
        self.assertTrue(all(not rows for rows in self.stored().values()))

    def test_dry_run_json_preview_never_writes_or_creates_schema(self):
        output = io.StringIO()
        with redirect_stdout(output):
            self.assertEqual(main([str(self.root), "--dry-run", "--json"]), 0)
        result = json.loads(output.getvalue())
        self.assertTrue(result["dry_run"])
        self.assertEqual(result["summary"]["customers"]["inserted"], 3)
        self.assertTrue(all(not rows for rows in self.stored().values()))
        drop_database_tables()
        errors = io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(main([str(self.root), "--dry-run"]), 1)
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("SHOW TABLES")
            self.assertEqual(cursor.fetchall(), ())

    def test_mixed_new_changed_unchanged_and_missing_records(self):
        self.apply()

        def mutate(rows):
            rows[0]["site"] = "New office"
            rows.pop()  # CUST-003 must remain, including all its linked records.
            rows.append(
                {
                    "customer_id": "CUST-004",
                    "organisation_name": "New customer",
                    "support_email": "new@example.test",
                    "site": "New site",
                }
            )

        self.rewrite_csv("customers", mutate)
        before = self.stored()
        preview = self.apply(["customers"], dry_run=True).as_dict()
        self.assertEqual(
            preview["summary"]["customers"],
            {
                "inserted": 1,
                "updated": 1,
                "unchanged": 1,
                "missing_retained": [["CUST-003"]],
            },
        )
        self.assertEqual(
            preview["updates"][0]["fields"]["site"],
            {
                "before": "Studio Office",
                "after": "New office",
            },
        )
        self.assertEqual(self.stored(), before)
        self.apply(["customers"])
        after = self.stored()
        self.assertEqual(len(after["customers"]), 4)
        self.assertEqual(after["customers"][0]["site"], "New office")
        self.assertEqual(after["customers"][2], before["customers"][2])
        self.assertEqual(after["tickets"], before["tickets"])

    def test_partial_import_can_reference_existing_parents(self):
        self.apply(["customers"])
        self.apply(["laptops", "agreements"])
        self.apply(["tickets", "guides"])
        self.assertEqual(len(self.stored()["tickets"]), 9)

    def test_invalid_last_file_prevents_earlier_updates(self):
        self.apply()
        before = self.stored()
        self.rewrite_csv("customers", lambda rows: rows[0].update(site="Do not save"))
        (self.root / "guides/drafts/loan-device-policy-v3.md").write_text("# Missing metadata")
        with self.assertRaises(ImportValidationError):
            self.apply()
        self.assertEqual(self.stored(), before)

    def test_unknown_customer_and_wrong_customer_device_reject_the_whole_batch(self):
        self.rewrite_csv("laptops", lambda rows: rows[0].update(customer_id="MISSING"))
        with self.assertRaisesRegex(ImportValidationError, "unknown customer"):
            self.apply()
        self.assertTrue(all(not rows for rows in self.stored().values()))
        shutil.copyfile(FIXTURES / "data/laptops.csv", self.root / "data/laptops.csv")
        path = self.root / "data/support-tickets.json"
        tickets = json.loads(path.read_text())
        tickets[0]["device_id"] = "LT-1042"
        path.write_text(json.dumps(tickets))
        with self.assertRaisesRegex(ImportValidationError, "must belong"):
            self.apply()
        self.assertTrue(all(not rows for rows in self.stored().values()))

    def test_laptop_ownership_changes_are_rejected(self):
        self.apply()
        before = self.stored()
        self.rewrite_csv("laptops", lambda rows: rows[0].update(customer_id="CUST-002"))
        with self.assertRaisesRegex(ImportValidationError, "ownership transfers"):
            self.apply(["laptops"])
        self.assertEqual(self.stored(), before)

    def test_overlap_with_retained_guide_revision_is_rejected(self):
        self.apply()
        before = self.stored()
        # A guide-only incoming folder need not include previous revisions.
        shutil.rmtree(self.root / "guides")
        directory = self.root / "guides/current"
        directory.mkdir(parents=True)
        (directory / "new-loan-policy.md").write_text(
            '---\nid: GUIDE-101\ntitle: Loan device policy\nversion: "4.0"\n'
            "status: published\neffective_from: 2026-12-01\n---\n# New policy\n"
        )
        with self.assertRaisesRegex(ImportValidationError, "overlapping"):
            self.apply(["guides"])
        self.assertEqual(self.stored(), before)

    def test_source_path_cannot_be_reassigned_to_a_different_revision(self):
        self.apply()
        path = self.root / "guides/drafts/loan-device-policy-v3.md"
        path.write_text(path.read_text().replace('version: "3.0"', 'version: "4.0"'))
        with self.assertRaisesRegex(ImportValidationError, "source_path"):
            self.apply(["guides"])

    def test_updating_guide_dates_and_content_and_ticket_resolution(self):
        self.apply()
        current = self.root / "guides/current/loan-device-policy-v2.md"
        current.write_text(
            current.read_text().replace(
                "effective_from: 2026-11-16",
                "effective_from: 2026-11-16\neffective_until: 2026-11-30",
            )
        )
        draft = self.root / "guides/drafts/loan-device-policy-v3.md"
        draft.write_text(
            draft.read_text()
            .replace("status: draft", "status: published\neffective_from: 2026-12-01")
            .replace("Office C", "Office D")
        )
        path = self.root / "data/support-tickets.json"
        tickets = json.loads(path.read_text())
        tickets[-1].update(status="resolved", resolution="Loan arranged")
        path.write_text(json.dumps(tickets))
        summary = self.apply(["guides", "tickets"]).as_dict()["summary"]
        self.assertEqual(summary["guides"]["updated"], 2)
        self.assertEqual(summary["tickets"]["updated"], 1)

    def test_database_failure_after_writes_rolls_back_inserts_and_updates(self):
        self.apply()
        before = self.stored()
        self.rewrite_csv("customers", lambda rows: rows[0].update(site="Rollback this"))

        def fail_after_writes(cursor, report):
            write_changes(cursor, report)
            # A real database constraint error after otherwise valid writes.
            cursor.execute("INSERT INTO customers (customer_id) VALUES (%s)", ("INCOMPLETE",))

        with (
            patch("app.importing.service.write_changes", side_effect=fail_after_writes),
            self.assertRaises(pymysql.MySQLError),
        ):
            self.apply()
        self.assertEqual(self.stored(), before)
        drop_database_tables()
        initialise_schema()
        with (
            patch("app.importing.service.write_changes", side_effect=fail_after_writes),
            self.assertRaises(pymysql.MySQLError),
        ):
            self.apply()
        self.assertTrue(all(not rows for rows in self.stored().values()))

    def test_database_specific_lock_rejects_another_import_and_is_released(self):
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("SELECT GET_LOCK(CONCAT('company-brain-import:', DATABASE()), 0)")
            self.assertEqual(cursor.fetchone()[0], 1)
            with self.assertRaises(ImportBusyError):
                self.apply()
        # Both successful and rejected imports release their connection's locks.
        self.apply()
        self.apply(dry_run=True)

    def test_cli_database_errors_do_not_expose_driver_messages(self):
        errors = io.StringIO()
        with (
            patch(
                "app.importing.service.connect_database",
                side_effect=pymysql.OperationalError(2003, "private-host secret-password"),
            ),
            redirect_stderr(errors),
        ):
            self.assertEqual(main([str(self.root)]), 1)
        self.assertNotIn("secret-password", errors.getvalue())
        self.assertNotIn("private-host", errors.getvalue())

    def test_import_works_with_server_style_account_without_delete_or_drop(self):
        # Share the limited account provisioned by migration-user.sql in Compose and CI.
        with patch.dict(
            os.environ, {"DB_USER": "migration_test", "DB_PASSWORD": "migration-test-password"}
        ):
            initialise_schema()
            self.apply()
            self.rewrite_csv(
                "customers", lambda rows: rows[0].update(site="Limited account update")
            )
            self.apply(["customers"])
            self.apply(dry_run=True)
        self.assertEqual(self.stored()["customers"][0]["site"], "Limited account update")


if __name__ == "__main__":
    unittest.main()
