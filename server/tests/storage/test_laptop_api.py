"""Real HTTP/MariaDB laptop tests; run only with compose.storage-test.yaml."""

import json
import os
import socket
import time
import unittest
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import urlopen

import pymysql
import uvicorn
from app.customers import create_customer, get_customer
from app.database import connect_database
from app.importing.files import read_inputs
from app.importing.service import import_batch
from app.init_db import initialise_schema
from app.laptops import Laptop, get_laptop, list_laptops
from app.main import app
from app.seed import DEVELOPMENT_CUSTOMERS, seed_customers
from database_test_support import drop_database_tables
from test_import_files import FIXTURES


class LaptopAPITests(unittest.TestCase):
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
        # Deliberately different from the sample data, with all allowed statuses
        # and a laptop site that differs from its customer's site.
        self.laptops = [
            Laptop(
                device_id=f"STORED-{index}",
                customer_id=f"CUST-00{index}",
                manufacturer=f"Stored manufacturer {index}",
                model=f"Stored model {index}",
                serial_number=f"Stored serial {index}",
                operating_system=f"Stored OS {index}",
                site=f"Stored laptop site {index}",
                status=status,
            )
            for index, status in enumerate(("active", "in_repair", "retired"), start=1)
        ]

    def insert_laptops(self, *laptops):
        with connect_database() as connection, connection.cursor() as cursor:
            for laptop in laptops:
                cursor.execute(
                    """INSERT INTO laptops
                       (device_id, customer_id, manufacturer, model, serial_number,
                        operating_system, site, status)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    tuple(laptop.model_dump().values()),
                )

    def populate(self):
        seed_customers()
        self.insert_laptops(*reversed(self.laptops))
        return [laptop.model_dump() for laptop in self.laptops]

    def get(self, query=None, *, path="/laptops"):
        url = self.base_url + path
        if query is not None:
            url += "?" + urlencode({"query": query})
        try:
            response = urlopen(url, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            self.assertEqual(response.headers.get_content_type(), "application/json")
            return response.status, json.load(response)

    def details(self, device_id):
        return self.get(path="/laptops/" + quote(device_id, safe=""))

    def test_listing_returns_all_persisted_fields_in_device_id_order(self):
        expected = self.populate()
        self.assertEqual(self.get(), (200, expected))
        self.assertEqual(list_laptops(), self.laptops)

    def test_empty_database_returns_empty_array_and_unknown_device_returns_404(self):
        self.assertEqual(self.get(), (200, []))
        self.assertEqual(self.get("missing"), (200, []))
        self.assertEqual(self.details("MISSING"), (404, {"detail": "Laptop not found"}))
        self.assertIsNone(get_laptop("MISSING"))

    def test_device_id_search_matches_full_and_partial_ids_ignoring_case_and_whitespace(self):
        expected = self.populate()
        for query in ("STORED-2", "  sToReD-2  ", "RED-2"):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, [expected[1]]))
        self.assertEqual(self.get("stored-"), (200, expected))

    def test_blank_search_lists_all_laptops(self):
        expected = self.populate()
        for query in (None, "", " \t\n "):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, expected))

    def test_no_matches_and_non_device_fields_return_empty_array(self):
        self.populate()
        for query in (
            "UNKNOWN-999",
            "CUST-001",
            "Stored manufacturer",
            "Stored model",
            "Stored serial",
            "Stored OS",
            "Stored laptop site",
            "active",
        ):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, []))

    def test_unicode_device_ids_can_be_searched_and_retrieved(self):
        seed_customers()
        laptop = self.laptops[0].model_copy(update={"device_id": "ÖST-🏝-1"})
        self.insert_laptops(laptop)
        self.assertEqual(self.get("  öST-🏝  "), (200, [laptop.model_dump()]))
        self.assertEqual(self.details(laptop.device_id), (200, laptop.model_dump()))

    def test_sql_wildcards_escape_characters_and_quotes_are_literal(self):
        self.populate()
        laptop = self.laptops[0].model_copy(update={"device_id": "ID-%_!\\-'004"})
        self.insert_laptops(laptop)
        for query in ("%", "_", "!", "\\", "'", "%_!\\"):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, [laptop.model_dump()]))
        self.assertEqual(self.details(laptop.device_id), (200, laptop.model_dump()))

    def test_sql_injection_input_is_literal_in_search_and_details(self):
        self.populate()
        device_id = "' OR 1=1 --"
        self.assertEqual(self.get(device_id), (200, []))
        self.assertEqual(self.details(device_id), (404, {"detail": "Laptop not found"}))
        laptop = self.laptops[0].model_copy(update={"device_id": device_id})
        self.insert_laptops(laptop)
        self.assertEqual(self.get(device_id), (200, [laptop.model_dump()]))
        self.assertEqual(self.details(device_id), (200, laptop.model_dump()))
        self.assertEqual(len(list_laptops()), 4)

    def test_details_returns_device_information_and_correct_customer_reference(self):
        self.populate()
        for laptop in self.laptops:
            with self.subTest(device_id=laptop.device_id):
                status, result = self.details(laptop.device_id)
                self.assertEqual((status, result), (200, laptop.model_dump()))
                customer = get_customer(result["customer_id"])
                self.assertEqual(customer.customer_id, laptop.customer_id)
                self.assertNotEqual(result["site"], customer.site)
                self.assertEqual(get_laptop(laptop.device_id), laptop)

    def test_details_requires_an_exact_case_sensitive_id_without_trimming(self):
        self.populate()
        for device_id in ("STORED-999", "stored-1", "STORED-", " STORED-1", "STORED-1 "):
            with self.subTest(device_id=device_id):
                self.assertEqual(self.details(device_id), (404, {"detail": "Laptop not found"}))

    def test_case_distinct_device_ids_have_distinct_details(self):
        self.populate()
        laptop = self.laptops[1].model_copy(update={"device_id": "stored-1"})
        self.insert_laptops(laptop)
        self.assertEqual(self.details("STORED-1"), (200, self.laptops[0].model_dump()))
        self.assertEqual(self.details("stored-1"), (200, laptop.model_dump()))
        self.assertEqual(
            self.get("stored-1"),
            (200, [self.laptops[0].model_dump(), laptop.model_dump()]),
        )

    def test_device_id_length_matches_database_limit(self):
        seed_customers()
        laptop = self.laptops[0].model_copy(update={"device_id": "X" * 64})
        self.insert_laptops(laptop)
        self.assertEqual(self.details(laptop.device_id), (200, laptop.model_dump()))
        status, result = self.details("X" * 65)
        self.assertEqual(status, 422)
        self.assertEqual(result["detail"][0]["loc"], ["path", "device_id"])

    def test_imported_sample_laptops_are_listed_searchable_and_linked_to_customer(self):
        import_batch(read_inputs(FIXTURES, FIXTURES, ["customers", "laptops"]))
        status, records = self.get()
        self.assertEqual(status, 200)
        self.assertEqual(len(records), 12)
        self.assertEqual(
            [row["device_id"] for row in records],
            sorted(row["device_id"] for row in records),
        )
        status, laptop = self.details("LT-1042")
        self.assertEqual(status, 200)
        self.assertEqual(
            laptop,
            {
                "device_id": "LT-1042",
                "customer_id": "CUST-002",
                "manufacturer": "Dell",
                "model": "Latitude 5450",
                "serial_number": "EI-SAMPLE-1042",
                "operating_system": "Windows 11 Pro",
                "site": "Central Office",
                "status": "in_repair",
            },
        )
        self.assertEqual(self.get("lt-1042"), (200, [laptop]))
        self.assertEqual(
            get_customer(laptop["customer_id"]).organisation_name, "West Quay Accounting"
        )

    def test_reads_reflect_stored_updates_and_do_not_seed_customers(self):
        self.populate()
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE laptops SET operating_system = %s, status = %s WHERE device_id = %s",
                ("Updated OS", "in_repair", "STORED-1"),
            )
        expected = self.laptops[0].model_dump()
        expected.update(operating_system="Updated OS", status="in_repair")
        self.assertEqual(self.details("STORED-1"), (200, expected))
        self.assertEqual(self.get("STORED-1"), (200, [expected]))
        drop_database_tables()
        initialise_schema()
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        self.assertEqual(self.get(), (200, []))
        self.assertIsNone(get_customer("CUST-002"))

    def test_connection_and_configuration_failures_return_503_without_sensitive_details(self):
        for error in (
            pymysql.OperationalError(2003, "private-host secret-password"),
            OSError("private-host secret-password"),
            KeyError("DB_PASSWORD"),
            ValueError("private-port"),
        ):
            with (
                self.subTest(error=type(error).__name__),
                patch("app.laptops.connect_database", side_effect=error),
            ):
                for path in ("/laptops", "/laptops?query=stored", "/laptops/STORED-1"):
                    self.assertEqual(self.get(path=path), (503, {"detail": "Database unavailable"}))
        self.assertEqual(self.get(), (200, []))
        self.assertEqual(self.details("STORED-1"), (404, {"detail": "Laptop not found"}))

    def test_query_failures_return_503_and_recover(self):
        drop_database_tables()
        for path in ("/laptops", "/laptops?query=missing", "/laptops/MISSING"):
            with self.subTest(path=path):
                self.assertEqual(self.get(path=path), (503, {"detail": "Database unavailable"}))
        initialise_schema()
        self.assertEqual(self.get(), (200, []))
        self.assertEqual(self.details("MISSING"), (404, {"detail": "Laptop not found"}))

    def test_openapi_documents_search_details_fields_and_errors(self):
        status, schema = self.get(path="/openapi.json")
        self.assertEqual(status, 200)
        listing = schema["paths"]["/laptops"]["get"]
        query = next(p for p in listing["parameters"] if p["name"] == "query")
        self.assertEqual(query["in"], "query")
        self.assertFalse(query["required"])
        self.assertEqual(query["schema"]["default"], "")
        result = listing["responses"]["200"]["content"]["application/json"]["schema"]
        self.assertEqual(result["type"], "array")
        self.assertEqual(result["items"]["$ref"], "#/components/schemas/Laptop")
        details = schema["paths"]["/laptops/{device_id}"]["get"]
        parameter = next(p for p in details["parameters"] if p["name"] == "device_id")
        self.assertEqual(parameter["in"], "path")
        self.assertTrue(parameter["required"])
        self.assertEqual(parameter["schema"]["minLength"], 1)
        self.assertEqual(parameter["schema"]["maxLength"], 64)
        result = details["responses"]["200"]["content"]["application/json"]["schema"]
        self.assertEqual(result["$ref"], "#/components/schemas/Laptop")
        laptop = schema["components"]["schemas"]["Laptop"]
        fields = {
            "device_id",
            "customer_id",
            "manufacturer",
            "model",
            "serial_number",
            "operating_system",
            "site",
            "status",
        }
        self.assertEqual(set(laptop["required"]), fields)
        self.assertEqual(set(laptop["properties"]), fields)
        self.assertEqual(laptop["properties"]["status"]["enum"], ["active", "in_repair", "retired"])
        for operation, codes in ((listing, ("503",)), (details, ("404", "422", "503"))):
            for code in codes:
                with self.subTest(code=code):
                    self.assertIn("application/json", operation["responses"][code]["content"])


if __name__ == "__main__":
    unittest.main()
