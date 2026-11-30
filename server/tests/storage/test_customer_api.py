"""Real HTTP/MariaDB tests; run only with compose.storage-test.yaml."""

import json
import os
import socket
from threading import Thread
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import urlopen

import pymysql
import uvicorn

from app.customers import Customer, create_customer, list_customers
from app.database import connect_database
from app.init_db import initialise_schema
from app.main import app
from app.seed import DEVELOPMENT_CUSTOMERS, seed_customers


class CustomerAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("DB_NAME", "").endswith("_test"):
            raise RuntimeError("API tests require a disposable DB_NAME ending in _test")

        # Use the production ASGI app and HTTP stack without extra test packages.
        cls.listener = socket.socket()
        cls.listener.bind(("127.0.0.1", 0))
        cls.base_url = f"http://127.0.0.1:{cls.listener.getsockname()[1]}"
        cls.server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        cls.thread = Thread(
            target=cls.server.run, kwargs={"sockets": [cls.listener]}, daemon=True
        )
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
        with connect_database() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DROP TABLE IF EXISTS customers")
        initialise_schema()

    def get(self, query=None, *, path="/customers"):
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

    def test_listing_returns_persisted_fields_in_id_order(self):
        # Different from seed/mock values, inserted out of order.
        customers = [
            Customer(
                customer_id=f"CUSTOM-{index}",
                organisation_name=f"Stored organisation {index}",
                support_email=f"support{index}@example.test",
                site=f"Stored site {index}",
            )
            for index in (1, 2, 3)
        ]
        for customer in reversed(customers):
            create_customer(customer)
        self.assertEqual(self.get(), (200, [c.model_dump() for c in customers]))

    def test_empty_database_returns_empty_array(self):
        self.assertEqual(self.get(), (200, []))
        self.assertEqual(self.get("missing"), (200, []))

    def test_organisation_search_matches_full_or_partial_names_ignoring_case(self):
        seed_customers()
        expected = [DEVELOPMENT_CUSTOMERS[1].model_dump()]
        for query in ("West Quay Accounting", "  wEsT qUaY  ", "Accounting"):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, expected))

    def test_id_search_matches_full_or_partial_ids_ignoring_case(self):
        seed_customers()
        self.assertEqual(
            self.get("  cust-003  "),
            (200, [DEVELOPMENT_CUSTOMERS[2].model_dump()]),
        )
        self.assertEqual(
            self.get("cUsT-00"),
            (200, [c.model_dump() for c in DEVELOPMENT_CUSTOMERS]),
        )

    def test_blank_search_lists_all_customers(self):
        seed_customers()
        expected = [c.model_dump() for c in DEVELOPMENT_CUSTOMERS]
        for query in (None, "", " \t\n "):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, expected))

    def test_no_matches_and_nonsearchable_fields_return_empty_array(self):
        seed_customers()
        for query in ("Unknown organisation", "CUST-999", "it@westquay.example", "Central Office"):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, []))

    def test_unicode_names_are_searchable(self):
        customer = DEVELOPMENT_CUSTOMERS[0].model_copy(
            update={"organisation_name": "Östergård 🏝 Support"}
        )
        create_customer(customer)
        self.assertEqual(self.get("  öSTERGÅRD 🏝  "), (200, [customer.model_dump()]))

    def test_matching_both_fields_returns_customer_once(self):
        customer = DEVELOPMENT_CUSTOMERS[0].model_copy(
            update={"organisation_name": "CUST-001 Organisation"}
        )
        create_customer(customer)
        self.assertEqual(self.get("cust-001"), (200, [customer.model_dump()]))

    def test_sql_wildcards_and_escape_characters_are_literal_in_both_fields(self):
        seed_customers()
        customer = Customer(
            customer_id="ID-%_!\\-004",
            organisation_name="D'Arcy 100% unit_ Help! Path\\North",
            support_email="help@example.test",
            site="North Office",
        )
        create_customer(customer)
        # Each would match seed data too if % or _ were treated as wildcards.
        for query in ("%", "_", "!", "\\", "%_!\\", "D'Arcy", "100%", "unit_", "Path\\North"):
            with self.subTest(query=query):
                self.assertEqual(self.get(query), (200, [customer.model_dump()]))

    def test_sql_injection_input_is_a_literal_search_term(self):
        seed_customers()
        self.assertEqual(self.get("' OR 1=1 --"), (200, []))
        customer = DEVELOPMENT_CUSTOMERS[0].model_copy(
            update={"customer_id": "CUSTOM-004", "organisation_name": "' OR 1=1 --"}
        )
        create_customer(customer)
        self.assertEqual(self.get("' OR 1=1 --"), (200, [customer.model_dump()]))
        self.assertEqual(len(list_customers()), 4)

    def test_connection_failure_returns_503_without_sensitive_details(self):
        with patch(
            "app.customers.connect_database",
            side_effect=pymysql.OperationalError(2003, "private-host secret-password"),
        ):
            self.assertEqual(self.get(), (503, {"detail": "Database unavailable"}))
        self.assertEqual(self.get(), (200, []))

    def test_query_failure_returns_503_and_recovers(self):
        with connect_database() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DROP TABLE customers")
        self.assertEqual(self.get(), (503, {"detail": "Database unavailable"}))
        initialise_schema()
        self.assertEqual(self.get(), (200, []))

    def test_openapi_documents_the_query_and_response_contract(self):
        status, schema = self.get(path="/openapi.json")
        self.assertEqual(status, 200)
        operation = schema["paths"]["/customers"]["get"]
        query = next(p for p in operation["parameters"] if p["name"] == "query")
        self.assertEqual(query["in"], "query")
        self.assertFalse(query["required"])
        self.assertEqual(query["schema"]["default"], "")
        responses = operation["responses"]
        result = responses["200"]["content"]["application/json"]["schema"]
        self.assertEqual(result["type"], "array")
        self.assertEqual(result["items"]["$ref"], "#/components/schemas/Customer")
        customer = schema["components"]["schemas"]["Customer"]
        self.assertEqual(
            set(customer["required"]),
            {"customer_id", "organisation_name", "support_email", "site"},
        )
        self.assertIn("application/json", responses["503"]["content"])


if __name__ == "__main__":
    unittest.main()
