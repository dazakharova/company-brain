"""File-only import checks; these can also run locally without MariaDB."""

import csv
import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from app.import_data import main
from app.importing.files import ImportValidationError, read_inputs
from app.importing.models import DATASETS

FIXTURES = (
    Path("/fixtures")
    if Path("/fixtures").is_dir()
    else Path(__file__).resolve().parents[3] / "sample-data"
)


class ImportFileTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "batch"
        shutil.copytree(FIXTURES, self.root)

    def load(self, selected=None, *, documents=None):
        return read_inputs(self.root, documents or self.root, selected or list(DATASETS))

    def csv_values(self, name):
        with (self.root / DATASETS[name].source).open(encoding="utf-8-sig", newline="") as stream:
            return list(csv.DictReader(stream))

    def write_csv(self, name, rows, *, headers=None, bom=False):
        with (self.root / DATASETS[name].source).open(
            "w", encoding="utf-8-sig" if bom else "utf-8", newline=""
        ) as stream:
            writer = csv.DictWriter(stream, fieldnames=headers or DATASETS[name].columns)
            writer.writeheader()
            writer.writerows(rows)

    def invalid(self, expected, selected=None, **kwargs):
        with self.assertRaises(ImportValidationError) as caught:
            self.load(selected, **kwargs)
        self.assertIn(expected, str(caught.exception))

    def test_complete_sample_pack_and_guide_revisions(self):
        batch = self.load()
        self.assertEqual(
            {name: len(rows) for name, rows in batch.rows.items()},
            {
                "customers": 3,
                "laptops": 12,
                "agreements": 4,
                "tickets": 9,
                "guides": 8,
            },
        )
        revisions = [
            row.values for row in batch.rows["guides"] if row.values["guide_id"] == "GUIDE-101"
        ]
        self.assertEqual({r["version"] for r in revisions}, {"1.0", "2.0", "3.0"})
        self.assertTrue(all(r["content_markdown"].startswith("# Loan") for r in revisions))
        self.assertEqual(
            batch.rows["tickets"][-1].values["opened_at"], datetime(2026, 11, 20, 15, 30)
        )
        self.assertIsNone(batch.rows["tickets"][1].values["device_id"])

    def test_csv_quotes_newlines_unicode_bom_and_reordered_headers(self):
        rows = self.csv_values("customers")
        rows[0]["organisation_name"] = 'Östergård, "Support"\nSecond line'
        self.write_csv(
            "customers", rows, headers=list(reversed(DATASETS["customers"].columns)), bom=True
        )
        batch = self.load(["customers"])
        self.assertEqual(
            batch.rows["customers"][0].values["organisation_name"], rows[0]["organisation_name"]
        )

    def test_csv_headers_and_row_width_must_match(self):
        path = self.root / "data/customers.csv"
        for contents in (
            "customer_id,customer_id,support_email,site\n",
            "customer_id,organisation_name,support_email\n",
            "customer_id,organisation_name,support_email,site,unknown\n",
            "customer_id,organisation_name,support_email,site\nC1,Name,a@b.test\n",
            "customer_id,organisation_name,support_email,site\nC1,Name,a@b.test,Office,extra\n",
            'customer_id,organisation_name,support_email,site\nC1,"unclosed,a@b.test,Office',
        ):
            with self.subTest(contents=contents):
                path.write_text(contents)
                self.invalid("data/customers.csv", ["customers"])

    def test_bad_values_are_rejected_with_row_and_field(self):
        original = self.csv_values("customers")
        for field, value in (
            ("site", "   "),
            ("support_email", "not-email"),
            ("customer_id", " CUST-001"),
            ("site", "x" * 256),
        ):
            with self.subTest(field=field, value=value):
                rows = [dict(row) for row in original]
                rows[0][field] = value
                self.write_csv("customers", rows)
                self.invalid(f"line 2: {field}", ["customers"])

    def test_duplicate_primary_keys_are_rejected(self):
        rows = self.csv_values("customers")
        self.write_csv("customers", rows + [rows[0]])
        self.invalid("duplicate ID CUST-001", ["customers"])

    def test_all_selected_files_are_validated_before_database_access(self):
        rows = self.csv_values("customers")
        rows[0]["site"] = ""
        self.write_csv("customers", rows)
        (self.root / "data/laptops.csv").unlink()
        errors = io.StringIO()
        with patch("app.importing.service.connect_database") as connect, redirect_stderr(errors):
            self.assertEqual(main([str(self.root), "--json"]), 2)
        connect.assert_not_called()
        report = json.loads(errors.getvalue())
        self.assertTrue(any("customers.csv" in error for error in report["errors"]))
        self.assertTrue(any("laptops.csv" in error for error in report["errors"]))

    def test_missing_input_is_an_error_but_unselected_files_are_not_required(self):
        (self.root / "data/laptops.csv").unlink()
        self.assertEqual(len(self.load(["customers"]).rows["customers"]), 3)
        self.invalid("laptops.csv")

    def test_empty_csv_and_json_are_valid_inputs(self):
        self.write_csv("customers", [])
        (self.root / "data/support-tickets.json").write_text("[]")
        batch = self.load(["customers", "tickets"])
        self.assertEqual(batch.rows, {"customers": [], "tickets": []})

    def test_pdf_paths_must_exist_be_relative_and_stay_inside_document_root(self):
        rows = self.csv_values("agreements")
        for path in (
            "agreements/missing.pdf",
            "../outside.pdf",
            "/tmp/outside.pdf",
            "agreements\\a.pdf",
            "agreements/../agreements/agr-001-2026.pdf",
        ):
            with self.subTest(path=path):
                changed = [dict(row) for row in rows]
                changed[0]["pdf_path"] = path
                self.write_csv("agreements", changed)
                self.invalid("pdf_path", ["agreements"])
        outside = self.root.parent / "outside.pdf"
        outside.write_bytes(b"%PDF-1.7\n")
        link = self.root / "agreements/escape.pdf"
        link.symlink_to(outside)
        rows[0]["pdf_path"] = "agreements/escape.pdf"
        self.write_csv("agreements", rows)
        self.invalid("inside the configured root", ["agreements"])

    def test_pdf_signature_and_separate_persistent_document_root(self):
        documents = self.root.parent / "documents"
        shutil.copytree(self.root / "agreements", documents / "agreements")
        shutil.rmtree(self.root / "agreements")
        self.assertEqual(len(self.load(["agreements"], documents=documents).rows["agreements"]), 4)
        (documents / "agreements/agr-001-2026.pdf").write_bytes(b"not a PDF")
        self.invalid("PDF signature", ["agreements"], documents=documents)

    def test_agreement_dates_and_laptop_status(self):
        rows = self.csv_values("agreements")
        rows[0]["valid_until"] = "2025-01-01"
        self.write_csv("agreements", rows)
        self.invalid("valid_until", ["agreements"])
        rows[0]["valid_until"] = "20261231"
        self.write_csv("agreements", rows)
        self.invalid("YYYY-MM-DD", ["agreements"])
        rows[0].update(valid_from="0001-01-01", valid_until="2026-12-31")
        self.write_csv("agreements", rows)
        self.invalid("MariaDB DATE range", ["agreements"])
        laptops = self.csv_values("laptops")
        laptops[0]["status"] = "unknown"
        self.write_csv("laptops", laptops)
        self.invalid("status", ["laptops"])

    def test_json_requires_unique_fields_objects_and_typed_values(self):
        path = self.root / "data/support-tickets.json"
        original = json.loads(path.read_text())
        for contents in ("{}", "[1]", '[{"ticket_id":"A","ticket_id":"B"}]', "["):
            with self.subTest(contents=contents):
                path.write_text(contents)
                self.invalid("support-tickets.json", ["tickets"])
        for field, value in (
            ("ticket_id", 42),
            ("device_id", ""),
            ("opened_at", "2026-11-20T17:30:00"),
            ("opened_at", "2026-11-20T17:30:00.123+02:00"),
            ("opened_at", "9999-12-31T23:59:59-02:00"),
            ("opened_at", "1000-01-01T00:00:00+02:00"),
            ("resolution", None),
        ):
            with self.subTest(field=field, value=value):
                records = [dict(record) for record in original]
                records[0][field] = value
                path.write_text(json.dumps(records))
                self.invalid("item 1", ["tickets"])

    def test_guide_body_preserves_indentation_and_markdown_hard_breaks(self):
        path = self.root / "guides/current/loan-device-policy-v2.md"
        front_matter = path.read_text().split("---", 2)[1]
        body = "    example code\n\nText with a hard break  \nnext line  \n"
        path.write_text(f"---{front_matter}---\n\n{body}")
        guides = self.load(["guides"]).rows["guides"]
        guide = next(row for row in guides if row.values["source_path"].endswith(path.name))
        self.assertEqual(guide.values["content_markdown"], body)

    def test_guide_metadata_errors_and_duplicate_revisions(self):
        path = self.root / "guides/current/loan-device-policy-v2.md"
        original = path.read_text()
        invalid = (
            original.replace('version: "2.0"', "version: 2.0"),
            original.replace('version: "2.0"', 'version: "2.0"\nversion: "2.1"'),
            original.replace("effective_from: 2026-11-16", "effective_from: null"),
            original.replace("status: published", "status: unknown"),
            '---\nid: !!python/object/apply:os.system ["false"]\n---\n# Guide',
            "# No metadata",
        )
        for contents in invalid:
            with self.subTest(contents=contents):
                path.write_text(contents)
                self.invalid("loan-device-policy-v2.md", ["guides"])
        path.write_text(original)
        (path.parent / "duplicate.md").write_text(original)
        self.invalid("duplicate ID GUIDE-101 / 2.0", ["guides"])


if __name__ == "__main__":
    unittest.main()
