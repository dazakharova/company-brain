"""Agreement HTTP, metadata and PDF tests against the isolated MariaDB database."""

import json
import os
import shutil
import socket
import tempfile
import time
import unittest
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

import pymysql
import uvicorn
from app.agreements import Agreement, get_agreement, list_customer_agreements
from app.database import connect_database
from app.importing.files import read_inputs
from app.importing.service import import_batch
from app.init_db import initialise_schema
from app.main import app
from app.seed import seed_customers
from database_test_support import drop_database_tables
from test_import_files import FIXTURES


class AgreementAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("DB_NAME", "").endswith("_test"):
            raise RuntimeError("API tests require a disposable DB_NAME ending in _test")
        cls.listener = socket.socket()
        cls.listener.bind(("127.0.0.1", 0))
        cls.base_url = f"http://127.0.0.1:{cls.listener.getsockname()[1]}"
        cls.server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        cls.thread = Thread(target=cls.server.run, kwargs={"sockets": [cls.listener]}, daemon=True)
        cls.addClassCleanup(cls.stop_server)
        cls.thread.start()
        deadline = time.monotonic() + 10
        while not cls.server.started:
            if not cls.thread.is_alive() or time.monotonic() >= deadline:
                raise RuntimeError("Test API server did not start")
            time.sleep(0.02)

    @classmethod
    def stop_server(cls):
        cls.server.should_exit = True
        cls.thread.join(timeout=10)
        cls.listener.close()

    def setUp(self):
        drop_database_tables()
        initialise_schema()
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.documents = self.root / "documents"
        shutil.copytree(FIXTURES / "agreements", self.documents / "agreements")
        environment = patch.dict(os.environ, COMPANY_BRAIN_DOCUMENT_ROOT=str(self.documents))
        environment.start()
        self.addCleanup(environment.stop)
        clock = patch("app.agreement_api.datetime")
        self.clock = clock.start()
        self.clock.now.return_value = datetime(2026, 9, 30, 23, 59, 59, tzinfo=UTC)
        self.addCleanup(clock.stop)

    def populate(self):
        import_batch(read_inputs(FIXTURES, self.documents, ["customers", "agreements"]))

    def get(self, path):
        try:
            response = urlopen(self.base_url + path, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            contents = response.read()
            if response.headers.get_content_type() == "application/json":
                contents = json.loads(contents)
            return response.status, contents, response.headers

    def listing(self, customer_id="CUST-002"):
        return self.get("/customers/" + quote(customer_id, safe="") + "/agreements")[:2]

    def pdf(self, agreement_id="AGR-002-2026A"):
        return self.get("/agreements/" + quote(agreement_id, safe="") + "/pdf")

    def update(self, field, value, agreement_id="AGR-002-2026A"):
        # Field identifiers are restricted to test-owned constants.
        self.assertIn(field, {"pdf_path", "valid_from", "valid_until", "title"})
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                f"UPDATE support_agreements SET {field} = %s WHERE agreement_id = %s",
                (value, agreement_id),
            )

    def test_imported_metadata_contains_all_periods_only_for_requested_customer(self):
        self.populate()
        self.assertEqual(
            self.listing(),
            (
                200,
                [
                    {
                        "agreement_id": "AGR-002-2026A",
                        "customer_id": "CUST-002",
                        "title": "Business IT support",
                        "support_plan": "Business",
                        "valid_from": "2026-01-01",
                        "valid_until": "2026-09-30",
                        "is_current": True,
                    },
                    {
                        "agreement_id": "AGR-002-2026B",
                        "customer_id": "CUST-002",
                        "title": "Premium IT support",
                        "support_plan": "Premium",
                        "valid_from": "2026-10-01",
                        "valid_until": "2027-09-30",
                        "is_current": False,
                    },
                ],
            ),
        )
        records = list_customer_agreements("CUST-002")
        self.assertEqual([r.agreement_id for r in records], ["AGR-002-2026A", "AGR-002-2026B"])
        self.assertEqual(get_agreement("AGR-002-2026A"), records[0])
        self.clock.now.assert_called_with(UTC)

    def test_validity_uses_inclusive_start_end_and_utc_date_at_request_time(self):
        self.populate()
        for day, expected in (
            (date(2025, 12, 31), [False, False]),
            (date(2026, 1, 1), [True, False]),
            (date(2026, 9, 30), [True, False]),
            (date(2026, 10, 1), [False, True]),
            (date(2027, 9, 30), [False, True]),
            (date(2027, 10, 1), [False, False]),
        ):
            with self.subTest(day=day):
                self.clock.now.return_value = datetime.combine(day, datetime.min.time(), UTC)
                status, records = self.listing()
                self.assertEqual(status, 200)
                self.assertEqual([r["is_current"] for r in records], expected)
                self.assertEqual(len(records), 2)

    def test_one_day_agreement_is_current_only_on_that_day(self):
        record = Agreement(
            agreement_id="ONE-DAY",
            customer_id="CUST-001",
            title="One day",
            support_plan="Standard",
            valid_from=date(2028, 2, 29),
            valid_until=date(2028, 2, 29),
            pdf_path="agreements/one-day.pdf",
        )
        for offset, expected in ((-1, False), (0, True), (1, False)):
            self.assertEqual(
                record.is_current_on(record.valid_from + timedelta(days=offset)), expected
            )
        self.populate()
        self.update("valid_from", "2026-09-30")
        self.assertTrue(self.listing()[1][0]["is_current"])

    def test_existing_customer_without_agreements_returns_empty_list(self):
        seed_customers()
        self.assertEqual(self.listing(), (200, []))
        self.assertEqual(list_customer_agreements("CUST-002"), [])

    def test_unknown_customer_returns_404_with_no_implicit_seeding(self):
        self.assertEqual(self.listing(), (404, {"detail": "Customer not found"}))
        self.populate()
        for customer_id in ("MISSING", "cust-002", "CUST-002 ", " CUST-002", "' OR 1=1 --"):
            with self.subTest(customer_id=customer_id):
                self.assertEqual(self.listing(customer_id), (404, {"detail": "Customer not found"}))
                self.assertEqual(list_customer_agreements(customer_id), [])

    def test_pdf_returns_exact_imported_bytes_inline_for_every_validity_period(self):
        self.populate()
        for agreement_id in ("AGR-002-2026A", "AGR-002-2026B"):
            for day in (datetime(2026, 9, 30, tzinfo=UTC), datetime(2028, 1, 1, tzinfo=UTC)):
                with self.subTest(agreement_id=agreement_id, day=day):
                    self.clock.now.return_value = day
                    status, contents, headers = self.pdf(agreement_id)
                    record = get_agreement(agreement_id)
                    self.assertEqual(status, 200)
                    self.assertEqual(contents, (self.documents / record.pdf_path).read_bytes())
                    self.assertEqual(headers.get_content_type(), "application/pdf")
                    self.assertEqual(
                        headers["Content-Disposition"],
                        f'inline; filename="{Path(record.pdf_path).name}"',
                    )
                    self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_unknown_and_inexact_agreement_ids_return_404(self):
        self.populate()
        for agreement_id in ("MISSING", "agr-002-2026a", "AGR-002-2026A ", "' OR 1=1 --"):
            with self.subTest(agreement_id=agreement_id):
                self.assertEqual(
                    self.pdf(agreement_id)[:2], (404, {"detail": "Agreement not found"})
                )
                self.assertIsNone(get_agreement(agreement_id))

    def test_missing_pdf_does_not_hide_metadata(self):
        self.populate()
        (self.documents / "agreements/agr-002-2026a.pdf").unlink()
        self.assertEqual(self.pdf()[:2], (404, {"detail": "Agreement PDF not found"}))
        self.assertEqual(len(self.listing()[1]), 2)

    def test_pdf_paths_cannot_escape_configured_storage(self):
        self.populate()
        outside = self.root / "outside.pdf"
        outside.write_bytes(b"%PDF-1.4\nprivate outside document")
        (self.documents / "agreements/escape.pdf").symlink_to(outside)
        (self.documents / "linked").symlink_to(self.root, target_is_directory=True)
        for path in (
            str(outside),
            "../outside.pdf",
            "agreements/../../outside.pdf",
            "agreements/../agreements/agr-002-2026a.pdf",
            "agreements//agr-002-2026a.pdf",
            "./agreements/agr-002-2026a.pdf",
            "agreements\\agr-002-2026a.pdf",
            "C:/outside.pdf",
            "agreements/escape.pdf",
            "linked/outside.pdf",
            "agreements",
            "agreements/missing.pdf",
            "agreements/agr-002-2026a.pdf/child.pdf",
        ):
            with self.subTest(path=path):
                self.update("pdf_path", path)
                self.assertEqual(self.pdf()[:2], (404, {"detail": "Agreement PDF not found"}))

    def test_symlink_within_storage_is_allowed(self):
        self.populate()
        target = self.documents / "agreements/agr-002-2026a.pdf"
        (self.documents / "agreements/alias.pdf").symlink_to(target)
        self.update("pdf_path", "agreements/alias.pdf")
        self.assertEqual(self.pdf()[:2], (200, target.read_bytes()))

    def test_invalid_pdf_content_and_non_pdf_extensions_are_not_served(self):
        self.populate()
        for name, contents in (("invalid.pdf", b"not a PDF"), ("other.txt", b"%PDF-1.4\n")):
            with self.subTest(name=name):
                (self.documents / name).write_bytes(contents)
                self.update("pdf_path", name)
                self.assertEqual(self.pdf()[:2], (404, {"detail": "Agreement PDF not found"}))

    def test_imported_pdf_symlink_uses_stored_pdf_name(self):
        # The importer validates the stored path's extension, not its target's name.
        original = self.documents / "agreements/agr-002-2026a.pdf"
        target = self.documents / "agreements/document.bin"
        original.rename(target)
        original.symlink_to(target)
        self.populate()
        status, contents, headers = self.pdf()
        self.assertEqual((status, contents), (200, target.read_bytes()))
        self.assertEqual(headers["Content-Disposition"], f'inline; filename="{original.name}"')

    def test_unavailable_or_unconfigured_storage_returns_503_without_paths(self):
        self.populate()
        for root in (
            "",
            "relative/documents",
            str(self.root / "missing"),
            str(self.documents / "agreements/agr-002-2026a.pdf"),
        ):
            with self.subTest(root=root), patch.dict(os.environ, COMPANY_BRAIN_DOCUMENT_ROOT=root):
                self.assertEqual(self.pdf()[:2], (503, {"detail": "Document storage unavailable"}))
                self.assertEqual(self.listing()[0], 200)
                self.assertEqual(self.pdf("MISSING")[:2], (404, {"detail": "Agreement not found"}))
        with patch.dict(os.environ):
            os.environ.pop("COMPANY_BRAIN_DOCUMENT_ROOT", None)
            self.assertEqual(self.pdf()[:2], (503, {"detail": "Document storage unavailable"}))
        self.assertEqual(self.pdf()[0], 200)

    def test_unreadable_pdf_returns_503(self):
        self.populate()
        with patch("pathlib.Path.open", side_effect=PermissionError("private path")):
            self.assertEqual(self.pdf()[:2], (503, {"detail": "Document storage unavailable"}))

    def test_metadata_reads_reflect_stored_changes(self):
        self.populate()
        self.update("title", "Updated support agreement")
        self.assertEqual(self.listing()[1][0]["title"], "Updated support agreement")

    def test_database_failures_are_distinct_from_unknown_ids_and_do_not_leak_details(self):
        self.populate()
        for error in (
            pymysql.OperationalError(2003, "private-host secret-password"),
            OSError("private-path"),
            KeyError("DB_PASSWORD"),
            ValueError("private-port"),
        ):
            with self.subTest(error=type(error).__name__):
                with patch("app.agreements.connect_database", side_effect=error):
                    self.assertEqual(self.listing(), (503, {"detail": "Database unavailable"}))
                    self.assertEqual(self.pdf()[:2], (503, {"detail": "Database unavailable"}))
                with patch("app.agreement_api.get_customer", side_effect=error):
                    self.assertEqual(self.listing(), (503, {"detail": "Database unavailable"}))
        self.assertEqual(self.pdf()[0], 200)

    def test_missing_tables_return_503_and_recover_after_migrations(self):
        drop_database_tables()
        self.assertEqual(self.listing(), (503, {"detail": "Database unavailable"}))
        self.assertEqual(self.pdf()[:2], (503, {"detail": "Database unavailable"}))
        initialise_schema()
        self.assertEqual(self.listing(), (404, {"detail": "Customer not found"}))
        self.assertEqual(self.pdf()[:2], (404, {"detail": "Agreement not found"}))

    def test_path_id_length_validation(self):
        for path, field in (
            ("/customers/" + "X" * 65 + "/agreements", "customer_id"),
            ("/agreements/" + "X" * 65 + "/pdf", "agreement_id"),
        ):
            status, body, _ = self.get(path)
            self.assertEqual(status, 422)
            self.assertEqual(body["detail"][0]["loc"], ["path", field])

    def test_openapi_documents_metadata_pdf_and_errors_without_storage_paths(self):
        status, schema, _ = self.get("/openapi.json")
        self.assertEqual(status, 200)
        listing = schema["paths"]["/customers/{customer_id}/agreements"]["get"]
        pdf = schema["paths"]["/agreements/{agreement_id}/pdf"]["get"]
        fields = schema["components"]["schemas"]["AgreementDetails"]
        self.assertEqual(
            set(fields["required"]),
            {
                "agreement_id",
                "customer_id",
                "title",
                "support_plan",
                "valid_from",
                "valid_until",
                "is_current",
            },
        )
        self.assertNotIn("pdf_path", fields["properties"])
        result = listing["responses"]["200"]["content"]["application/json"]["schema"]
        self.assertEqual(result["type"], "array")
        self.assertEqual(result["items"]["$ref"], "#/components/schemas/AgreementDetails")
        self.assertEqual(set(pdf["responses"]["200"]["content"]), {"application/pdf"})
        for operation, name in ((listing, "customer_id"), (pdf, "agreement_id")):
            parameter = operation["parameters"][0]
            self.assertEqual(parameter["name"], name)
            self.assertEqual(parameter["schema"]["maxLength"], 64)
            for code in ("404", "422", "503"):
                self.assertIn("application/json", operation["responses"][code]["content"])


if __name__ == "__main__":
    unittest.main()
