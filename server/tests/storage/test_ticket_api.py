"""Real HTTP/MariaDB ticket retrieval tests in the disposable storage database."""

import json
import os
import socket
import time
import unittest
from datetime import UTC, datetime
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

import pymysql
import uvicorn
from app.customers import create_customer
from app.database import connect_database
from app.importing.files import ImportBatch, SourceRow, read_inputs
from app.importing.models import TicketRecord
from app.importing.service import import_batch
from app.init_db import initialise_schema
from app.main import app
from app.seed import DEVELOPMENT_CUSTOMERS
from app.tickets import get_ticket, list_customer_tickets, list_laptop_tickets
from database_test_support import drop_database_tables
from test_import_files import FIXTURES


class TicketAPITests(unittest.TestCase):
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

    def get(self, path):
        try:
            response = urlopen(self.base_url + path, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            self.assertEqual(response.headers.get_content_type(), "application/json")
            return response.status, json.load(response)

    def details(self, ticket_id):
        return self.get("/tickets/" + quote(ticket_id, safe=""))

    def history(self, kind, identifier):
        return self.get(f"/{kind}/" + quote(identifier, safe="") + "/tickets")

    def populate(self):
        import_batch(read_inputs(FIXTURES, FIXTURES, ["customers", "laptops", "tickets"]))
        with (FIXTURES / "data/support-tickets.json").open(encoding="utf-8") as stream:
            records = json.load(stream)
        for record in records:
            record["opened_at"] = (
                datetime.fromisoformat(record["opened_at"])
                .astimezone(UTC)
                .isoformat()
                .replace("+00:00", "Z")
            )
        return records

    def insert_ticket(self, **updates):
        record = {
            "ticket_id": "STORED-001",
            "customer_id": "CUST-001",
            "device_id": None,
            "opened_at": "2026-12-01T10:00:00Z",
            "title": "Stored title Ö 🏝",
            "description": "Stored description\nSecond line",
            "status": "open",
            "resolution": None,
        } | updates
        values = TicketRecord(**record).model_dump()
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                """INSERT INTO support_tickets
                   (ticket_id, customer_id, device_id, opened_at, title, description,
                    status, resolution) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                tuple(values.values()),
            )
        return record

    def test_imported_ticket_details_return_all_eight_fields_in_utc(self):
        for record in self.populate():
            with self.subTest(ticket=record["ticket_id"]):
                self.assertEqual(self.details(record["ticket_id"]), (200, record))
                stored = get_ticket(record["ticket_id"])
                self.assertEqual(stored.opened_at.tzinfo, UTC)
                self.assertEqual(stored.model_dump(mode="json"), record)

    def test_histories_contain_only_exact_associations_and_all_statuses(self):
        records = self.populate()
        for kind, field, identifiers in (
            ("customers", "customer_id", ("CUST-001", "CUST-002", "CUST-003")),
            ("laptops", "device_id", ("LT-1042", "LT-1043", "LT-1051", "LT-1032")),
        ):
            for identifier in identifiers:
                expected = sorted(
                    (row for row in records if row[field] == identifier),
                    key=lambda row: row["opened_at"],
                    reverse=True,
                )
                with self.subTest(kind=kind, identifier=identifier):
                    self.assertEqual(self.history(kind, identifier), (200, expected))
                    read = list_customer_tickets if kind == "customers" else list_laptop_tickets
                    self.assertEqual(
                        [row.model_dump(mode="json") for row in read(identifier)], expected
                    )

    def test_null_device_and_null_resolution_are_preserved(self):
        self.populate()
        record = self.insert_ticket()
        self.assertEqual(self.details(record["ticket_id"]), (200, record))
        self.assertIn(record, self.history("customers", "CUST-001")[1])
        for device in ("LT-1031", "LT-1032", "LT-1033", "LT-1034"):
            self.assertNotIn(record, self.history("laptops", device)[1])

    def test_order_is_newest_first_then_ticket_id_for_equal_times(self):
        self.populate()
        newest_b = self.insert_ticket(ticket_id="NEW-B", device_id="LT-1032")
        older = self.insert_ticket(
            ticket_id="OLD", device_id="LT-1032", opened_at="2026-01-01T00:00:00Z"
        )
        newest_a = self.insert_ticket(ticket_id="NEW-A", device_id="LT-1032")
        for kind, identifier in (("customers", "CUST-001"), ("laptops", "LT-1032")):
            history = self.history(kind, identifier)[1]
            self.assertEqual(history[:2], [newest_a, newest_b])
            self.assertEqual(history[-1], older)

    def test_existing_parents_without_tickets_return_empty_arrays(self):
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        self.assertEqual(self.history("customers", "CUST-001"), (200, []))
        # Importing only parents must not silently import or seed tickets.
        import_batch(read_inputs(FIXTURES, FIXTURES, ["customers", "laptops"]))
        self.assertEqual(self.history("customers", "CUST-002"), (200, []))
        self.assertEqual(self.history("laptops", "LT-1042"), (200, []))
        self.assertEqual(self.details("HD-230"), (404, {"detail": "Ticket not found"}))

    def test_unknown_records_return_specific_404_errors(self):
        for path, label in (
            ("/tickets/MISSING", "Ticket"),
            ("/customers/MISSING/tickets", "Customer"),
            ("/laptops/MISSING/tickets", "Laptop"),
        ):
            self.assertEqual(self.get(path), (404, {"detail": f"{label} not found"}))
        self.assertIsNone(get_ticket("MISSING"))

    def test_ids_are_exact_case_sensitive_and_not_trimmed(self):
        self.populate()
        for ticket_id in ("hd-230", " HD-230", "HD-230 "):
            self.assertEqual(self.details(ticket_id), (404, {"detail": "Ticket not found"}))
        for kind, identifier, label in (
            ("customers", "CUST-002", "Customer"),
            ("laptops", "LT-1042", "Laptop"),
        ):
            for value in (identifier.lower(), " " + identifier, identifier + " "):
                self.assertEqual(self.history(kind, value), (404, {"detail": f"{label} not found"}))
        self.assertEqual(list_customer_tickets("CUST-002 "), [])
        self.assertEqual(list_laptop_tickets("LT-1042 "), [])

    def test_case_distinct_customers_devices_and_tickets_do_not_mix(self):
        self.populate()
        customer = DEVELOPMENT_CUSTOMERS[0].model_copy(update={"customer_id": "cust-001"})
        create_customer(customer)
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                """INSERT INTO laptops
                   SELECT 'lt-1032', 'cust-001', manufacturer, model, serial_number,
                          operating_system, site, status FROM laptops WHERE device_id = 'LT-1032'"""
            )
        upper = self.insert_ticket(ticket_id="CASE", device_id="LT-1032")
        lower = self.insert_ticket(ticket_id="case", customer_id="cust-001", device_id="lt-1032")
        self.assertEqual(self.details("CASE"), (200, upper))
        self.assertEqual(self.details("case"), (200, lower))
        self.assertEqual(self.history("customers", "cust-001"), (200, [lower]))
        self.assertEqual(self.history("laptops", "lt-1032"), (200, [lower]))
        self.assertNotIn(lower, self.history("customers", "CUST-001")[1])
        self.assertNotIn(lower, self.history("laptops", "LT-1032")[1])

    def test_unicode_quotes_wildcards_and_injection_text_are_literal_ids(self):
        self.populate()
        for ticket_id in ("ÖST-🏝", "ID-%_!\\-'004", "' OR 1=1 --", "x" * 64):
            record = self.insert_ticket(ticket_id=ticket_id)
            self.assertEqual(self.details(ticket_id), (200, record))
        for kind, label in (("customers", "Customer"), ("laptops", "Laptop")):
            self.assertEqual(
                self.history(kind, "' OR 1=1 --"), (404, {"detail": f"{label} not found"})
            )

    def test_overlong_ids_return_validation_errors(self):
        for path in (
            "/tickets/" + "x" * 65,
            "/customers/" + "x" * 65 + "/tickets",
            "/laptops/" + "x" * 65 + "/tickets",
        ):
            status, body = self.get(path)
            self.assertEqual(status, 422)
            self.assertIsInstance(body["detail"], list)

    def test_import_offsets_are_normalized_across_date_and_dst_boundaries(self):
        self.populate()
        for index, (source, expected) in enumerate(
            (
                ("2026-01-01T00:30:00+02:00", "2025-12-31T22:30:00Z"),
                ("2026-07-01T00:30:00+03:00", "2026-06-30T21:30:00Z"),
                ("2026-12-31T23:30:00-03:00", "2027-01-01T02:30:00Z"),
                ("2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z"),
            )
        ):
            record = self.insert_ticket(ticket_id=f"OFFSET-{index}")
            record["opened_at"] = source
            imported = TicketRecord(**record).model_dump()
            import_batch(ImportBatch({"tickets": [SourceRow(imported, "offset test")]}))
            expected_record = record | {"opened_at": expected}
            self.assertEqual(self.details(record["ticket_id"]), (200, expected_record))
            self.assertIn(expected_record, self.history("customers", "CUST-001")[1])

    def test_reads_reflect_stored_changes(self):
        self.populate()
        record = self.insert_ticket(device_id="LT-1032")
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                """UPDATE support_tickets SET title = %s, status = 'resolved', resolution = %s
                   WHERE ticket_id = %s""",
                ("Updated title", "Fixed in storage", record["ticket_id"]),
            )
        expected = record | {
            "title": "Updated title",
            "status": "resolved",
            "resolution": "Fixed in storage",
        }
        self.assertEqual(self.details(record["ticket_id"]), (200, expected))
        self.assertIn(expected, self.history("customers", "CUST-001")[1])
        self.assertIn(expected, self.history("laptops", "LT-1032")[1])

    def test_connection_and_configuration_errors_return_sanitized_503(self):
        self.populate()
        paths = ("/tickets/HD-230", "/customers/CUST-002/tickets", "/laptops/LT-1042/tickets")
        for error in (
            pymysql.OperationalError(2003, "private-host secret-password"),
            OSError("private-host secret-password"),
            KeyError("DB_PASSWORD"),
            ValueError("private-port"),
        ):
            with patch("app.tickets.connect_database", side_effect=error):
                for path in paths:
                    with self.subTest(error=type(error).__name__, path=path):
                        self.assertEqual(self.get(path), (503, {"detail": "Database unavailable"}))
        for module, path in (("customers", paths[1]), ("laptops", paths[2])):
            with patch(f"app.{module}.connect_database", side_effect=OSError("secret")):
                self.assertEqual(self.get(path), (503, {"detail": "Database unavailable"}))
        self.assertEqual(self.details("HD-230")[0], 200)

    def test_query_errors_return_503_and_recover(self):
        self.populate()
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("DROP TABLE support_tickets")
        for path in ("/tickets/MISSING", "/customers/CUST-002/tickets", "/laptops/LT-1042/tickets"):
            self.assertEqual(self.get(path), (503, {"detail": "Database unavailable"}))
        drop_database_tables()
        initialise_schema()
        import_batch(read_inputs(FIXTURES, FIXTURES, ["customers", "laptops"]))
        self.assertEqual(self.details("MISSING"), (404, {"detail": "Ticket not found"}))
        self.assertEqual(self.history("customers", "CUST-002"), (200, []))
        self.assertEqual(self.history("laptops", "LT-1042"), (200, []))

    def test_openapi_documents_fields_nullability_paths_and_errors(self):
        status, schema = self.get("/openapi.json")
        self.assertEqual(status, 200)
        ticket = schema["components"]["schemas"]["Ticket"]
        fields = {
            "ticket_id",
            "customer_id",
            "device_id",
            "opened_at",
            "title",
            "description",
            "status",
            "resolution",
        }
        self.assertEqual(set(ticket["required"]), fields)
        self.assertEqual(set(ticket["properties"]), fields)
        self.assertEqual(ticket["properties"]["status"]["enum"], ["open", "resolved"])
        self.assertEqual(ticket["properties"]["opened_at"]["format"], "date-time")
        self.assertIn("UTC", ticket["properties"]["opened_at"]["description"])
        for field in ("device_id", "resolution"):
            self.assertIn({"type": "null"}, ticket["properties"][field]["anyOf"])
        for path, parameter_name in (
            ("/tickets/{ticket_id}", "ticket_id"),
            ("/customers/{customer_id}/tickets", "customer_id"),
            ("/laptops/{device_id}/tickets", "device_id"),
        ):
            operation = schema["paths"][path]["get"]
            parameter = operation["parameters"][0]
            self.assertEqual(parameter["name"], parameter_name)
            self.assertEqual(parameter["in"], "path")
            self.assertTrue(parameter["required"])
            self.assertEqual(parameter["schema"]["minLength"], 1)
            self.assertEqual(parameter["schema"]["maxLength"], 64)
            result = operation["responses"]["200"]["content"]["application/json"]["schema"]
            if path != "/tickets/{ticket_id}":
                self.assertEqual(result["type"], "array")
                result = result["items"]
            self.assertEqual(result["$ref"], "#/components/schemas/Ticket")
            for code in ("404", "422", "503"):
                self.assertIn("application/json", operation["responses"][code]["content"])


if __name__ == "__main__":
    unittest.main()
