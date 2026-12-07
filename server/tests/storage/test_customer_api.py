"""Real HTTP/MariaDB tests; run only with compose.storage-test.yaml."""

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
from app.customers import Customer, create_customer, get_customer, list_customers
from app.database import connect_database
from app.importing.files import read_inputs
from app.importing.service import import_batch
from app.init_db import initialise_schema
from app.laptops import Laptop
from app.main import app
from app.seed import DEVELOPMENT_CUSTOMERS, seed_customers
from database_test_support import drop_database_tables
from test_import_files import FIXTURES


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

    def details(self, customer_id):
        return self.get(path="/customers/" + quote(customer_id, safe=""))

    def insert_laptop(self, device_id, customer_id, status="active"):
        laptop = Laptop(
            device_id=device_id,
            customer_id=customer_id,
            manufacturer="Stored manufacturer",
            model="Stored model",
            serial_number=f"Serial {device_id}",
            operating_system="Stored OS",
            site="Separate laptop site",
            status=status,
        )
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                """INSERT INTO laptops
                   (device_id, customer_id, manufacturer, model, serial_number,
                    operating_system, site, status)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                tuple(laptop.model_dump().values()),
            )
        return laptop.model_dump()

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
        drop_database_tables()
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

    def test_details_returns_stored_customer_and_only_its_laptops_in_device_id_order(self):
        # All customers share names, contact details and sites: only ID defines ownership.
        owner = Customer(
            customer_id="CUSTOM-1",
            organisation_name="Stored organisation",
            support_email="stored@example.test",
            site="Stored customer site",
        )
        for customer_id in ("CUSTOM-1", "CUSTOM-10", "custom-1", "OTHER"):
            create_customer(owner.model_copy(update={"customer_id": customer_id}))
        laptops = [
            self.insert_laptop(f"DEVICE-{index}", owner.customer_id, status)
            for index, status in ((3, "retired"), (1, "active"), (2, "in_repair"))
        ]
        for index, customer_id in enumerate(("CUSTOM-10", "custom-1", "OTHER")):
            self.insert_laptop(f"OTHER-{index}", customer_id)
        self.assertEqual(
            self.details(owner.customer_id),
            (200, owner.model_dump() | {"laptops": sorted(laptops, key=lambda x: x["device_id"])}),
        )
        # The existing listing contract still has exactly the four customer fields.
        self.assertEqual(self.get("CUSTOM-1")[1][0], owner.model_dump())

    def test_details_for_customer_without_laptops_returns_empty_laptops(self):
        seed_customers()
        self.insert_laptop("OTHER-DEVICE", "CUST-001")
        self.assertEqual(
            self.details("CUST-002"),
            (200, DEVELOPMENT_CUSTOMERS[1].model_dump() | {"laptops": []}),
        )

    def test_unknown_customer_returns_404_in_empty_and_populated_database(self):
        expected = (404, {"detail": "Customer not found"})
        self.assertEqual(self.details("MISSING"), expected)
        seed_customers()
        self.insert_laptop("DEVICE-1", "CUST-001")
        self.assertEqual(self.details("CUST-999"), expected)

    def test_details_requires_exact_case_sensitive_customer_id_without_trimming(self):
        seed_customers()
        for customer_id in ("cust-001", "CUST-00", " CUST-001", "CUST-001 "):
            with self.subTest(customer_id=customer_id):
                self.assertEqual(self.details(customer_id), (404, {"detail": "Customer not found"}))
                self.assertIsNone(get_customer(customer_id))

    def test_case_distinct_customers_have_separate_laptop_associations(self):
        seed_customers()
        lowercase = DEVELOPMENT_CUSTOMERS[0].model_copy(update={"customer_id": "cust-001"})
        create_customer(lowercase)
        upper_laptop = self.insert_laptop("UPPER", "CUST-001")
        lower_laptop = self.insert_laptop("LOWER", "cust-001")
        self.assertEqual(
            self.details("CUST-001"),
            (200, DEVELOPMENT_CUSTOMERS[0].model_dump() | {"laptops": [upper_laptop]}),
        )
        self.assertEqual(
            self.details("cust-001"), (200, lowercase.model_dump() | {"laptops": [lower_laptop]})
        )

    def test_laptop_ownership_requires_exact_customer_id_including_trailing_spaces(self):
        seed_customers()
        # MariaDB's VARCHAR FK comparison permits a trailing space. It must not
        # silently broaden the exact ID association returned by the API.
        self.insert_laptop("TRAILING-SPACE", "CUST-001 ")
        self.assertEqual(
            self.details("CUST-001"),
            (200, DEVELOPMENT_CUSTOMERS[0].model_dump() | {"laptops": []}),
        )

    def test_details_handles_unicode_and_literal_sql_characters_in_customer_ids(self):
        seed_customers()
        for index, customer_id in enumerate(("ÖST-🏝", "ID-%_!\\-'004", "' OR 1=1 --")):
            with self.subTest(customer_id=customer_id):
                self.assertEqual(self.details(customer_id), (404, {"detail": "Customer not found"}))
                customer = DEVELOPMENT_CUSTOMERS[0].model_copy(update={"customer_id": customer_id})
                create_customer(customer)
                laptop = self.insert_laptop(f"LITERAL-{index}", customer_id)
                self.assertEqual(
                    self.details(customer_id), (200, customer.model_dump() | {"laptops": [laptop]})
                )
        self.assertEqual(len(list_customers()), 6)

    def test_customer_id_length_matches_database_limit(self):
        customer = DEVELOPMENT_CUSTOMERS[0].model_copy(update={"customer_id": "X" * 64})
        create_customer(customer)
        laptop = self.insert_laptop("LONG-ID-DEVICE", customer.customer_id)
        self.assertEqual(
            self.details(customer.customer_id), (200, customer.model_dump() | {"laptops": [laptop]})
        )
        status, result = self.details("X" * 65)
        self.assertEqual(status, 422)
        self.assertEqual(result["detail"][0]["loc"], ["path", "customer_id"])

    def test_details_reflect_customer_updates_and_new_laptops(self):
        seed_customers()
        self.details("CUST-001")
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE customers SET organisation_name = %s, support_email = %s, site = %s "
                "WHERE customer_id = %s",
                ("Updated organisation", "updated@example.test", "Updated site", "CUST-001"),
            )
        laptop = self.insert_laptop("NEW-DEVICE", "CUST-001")
        self.assertEqual(
            self.details("CUST-001"),
            (
                200,
                {
                    "customer_id": "CUST-001",
                    "organisation_name": "Updated organisation",
                    "support_email": "updated@example.test",
                    "site": "Updated site",
                    "laptops": [laptop],
                },
            ),
        )

    def test_imported_sample_customers_have_only_their_associated_laptops(self):
        batch = read_inputs(FIXTURES, FIXTURES, ["customers", "laptops"])
        import_batch(batch)
        for row in batch.rows["customers"]:
            customer = row.values
            with self.subTest(customer_id=customer["customer_id"]):
                expected = sorted(
                    [
                        laptop.values
                        for laptop in batch.rows["laptops"]
                        if laptop.values["customer_id"] == customer["customer_id"]
                    ],
                    key=lambda x: x["device_id"],
                )
                self.assertTrue(expected)
                self.assertEqual(
                    self.details(customer["customer_id"]),
                    (200, customer | {"laptops": expected}),
                )

    def test_details_failures_in_either_lookup_return_503_without_partial_data_and_recover(self):
        seed_customers()
        expected = DEVELOPMENT_CUSTOMERS[0].model_dump() | {"laptops": []}
        for module in ("customers", "laptops"):
            for error in (
                pymysql.OperationalError(2003, "private-host secret-password"),
                OSError("private-host secret-password"),
                KeyError("DB_PASSWORD"),
                ValueError("private-port"),
            ):
                with (
                    self.subTest(module=module, error=type(error).__name__),
                    patch(f"app.{module}.connect_database", side_effect=error),
                ):
                    self.assertEqual(
                        self.details("CUST-001"), (503, {"detail": "Database unavailable"})
                    )
                self.assertEqual(self.details("CUST-001"), (200, expected))

    def test_details_missing_laptops_table_is_503_and_does_not_create_it(self):
        seed_customers()
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("DROP TABLE support_tickets")
            cursor.execute("DROP TABLE laptops")
        for _ in range(2):
            self.assertEqual(self.details("CUST-001"), (503, {"detail": "Database unavailable"}))
        # A known absent customer is still 404 without reading the laptops table.
        self.assertEqual(self.details("MISSING"), (404, {"detail": "Customer not found"}))

    def test_openapi_documents_customer_details_and_nested_laptop_contract(self):
        status, schema = self.get(path="/openapi.json")
        self.assertEqual(status, 200)
        operation = schema["paths"]["/customers/{customer_id}"]["get"]
        self.assertEqual(operation["tags"], ["Customers"])
        parameter = next(p for p in operation["parameters"] if p["name"] == "customer_id")
        self.assertEqual(parameter["in"], "path")
        self.assertTrue(parameter["required"])
        self.assertEqual(parameter["schema"]["minLength"], 1)
        self.assertEqual(parameter["schema"]["maxLength"], 64)
        responses = operation["responses"]
        self.assertEqual(
            responses["200"]["content"]["application/json"]["schema"]["$ref"],
            "#/components/schemas/CustomerDetails",
        )
        details = schema["components"]["schemas"]["CustomerDetails"]
        fields = {"customer_id", "organisation_name", "support_email", "site", "laptops"}
        self.assertEqual(set(details["required"]), fields)
        self.assertEqual(set(details["properties"]), fields)
        laptops = details["properties"]["laptops"]
        self.assertEqual(laptops["type"], "array")
        self.assertEqual(laptops["items"]["$ref"], "#/components/schemas/Laptop")
        for code in ("404", "422", "503"):
            with self.subTest(code=code):
                self.assertIn("application/json", responses[code]["content"])


if __name__ == "__main__":
    unittest.main()
