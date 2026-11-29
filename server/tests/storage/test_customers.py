"""MariaDB integration tests. Run with compose.storage-test.yaml, not the dev DB."""

from concurrent.futures import ThreadPoolExecutor
import os
import subprocess
import sys
import unittest

from pydantic import ValidationError

from app.customers import (
    Customer,
    CustomerAlreadyExists,
    create_customer,
    get_customer,
    insert_missing_customers,
    list_customers,
)
from app.database import connect_database
from app.init_db import initialise_schema
from app.seed import DEVELOPMENT_CUSTOMERS, seed_customers


class CustomerStorageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # These tests recreate the customer table. Refuse ordinary dev databases.
        if not os.environ.get("DB_NAME", "").endswith("_test"):
            raise RuntimeError("Storage tests require a disposable DB_NAME ending in _test")

    def setUp(self):
        with connect_database() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DROP TABLE IF EXISTS customers")
        initialise_schema()

    def test_round_trip_persists_all_fields_across_connections(self):
        customer = Customer(
            customer_id="CUSTOM-001",
            organisation_name="Östergård's Design 🏝",
            support_email="help@example.test",
            site="Vaasa / Office 2",
        )
        self.assertEqual(create_customer(customer), customer)
        self.assertEqual(get_customer(customer.customer_id), customer)
        self.assertEqual(list_customers(), [customer])

    def test_empty_store_and_missing_customer(self):
        self.assertEqual(list_customers(), [])
        self.assertIsNone(get_customer("missing"))

    def test_duplicate_id_rejected_without_overwriting(self):
        original = DEVELOPMENT_CUSTOMERS[0]
        create_customer(original)
        changed = original.model_copy(update={"organisation_name": "Different name"})
        with self.assertRaises(CustomerAlreadyExists):
            create_customer(changed)
        self.assertEqual(list_customers(), [original])

    def test_ids_are_exact_and_queries_are_parameterised(self):
        customer = DEVELOPMENT_CUSTOMERS[0].model_copy(
            update={"customer_id": "CUST-' OR 1=1 --"}
        )
        create_customer(customer)
        self.assertEqual(get_customer(customer.customer_id), customer)
        self.assertIsNone(get_customer(customer.customer_id.lower()))
        self.assertIsNone(get_customer("' OR 1=1 --"))

    def test_schema_setup_is_repeatable_and_preserves_rows(self):
        create_customer(DEVELOPMENT_CUSTOMERS[0])
        initialise_schema()
        initialise_schema()
        self.assertEqual(list_customers(), [DEVELOPMENT_CUSTOMERS[0]])

    def test_seed_populates_expected_records_and_is_repeatable(self):
        self.assertEqual(seed_customers(), 3)
        self.assertEqual(seed_customers(), 0)
        self.assertEqual(list_customers(), list(DEVELOPMENT_CUSTOMERS))

    def test_seed_preserves_edited_and_unrelated_records(self):
        edited = Customer(
            customer_id="CUST-001",
            organisation_name="Edited organisation",
            support_email="edited@example.test",
            site="Edited site",
        )
        unrelated = edited.model_copy(update={"customer_id": "CUSTOM-999"})
        create_customer(edited)
        create_customer(unrelated)
        self.assertEqual(seed_customers(), 2)
        self.assertEqual(seed_customers(), 0)
        self.assertEqual(get_customer(edited.customer_id), edited)
        self.assertEqual(get_customer(unrelated.customer_id), unrelated)
        self.assertEqual(len(list_customers()), 4)

    def test_seed_commands_work_on_an_empty_database(self):
        with connect_database() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DROP TABLE customers")
        for module in ("app.init_db", "app.init_db", "app.seed", "app.seed"):
            result = subprocess.run(
                [sys.executable, "-m", module],
                capture_output=True,
                text=True,
                timeout=20,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Inserted 0", result.stdout)
        self.assertEqual(list_customers(), list(DEVELOPMENT_CUSTOMERS))

    def test_seed_initialises_missing_schema(self):
        with connect_database() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DROP TABLE customers")
        self.assertEqual(seed_customers(), 3)
        self.assertEqual(list_customers(), list(DEVELOPMENT_CUSTOMERS))

    def test_concurrent_seeds_do_not_duplicate_records(self):
        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: seed_customers(), range(2)))
        self.assertEqual(sum(results), 3)
        self.assertEqual(list_customers(), list(DEVELOPMENT_CUSTOMERS))

    def test_failed_batch_rolls_back_all_inserts(self):
        def interrupted_batch():
            yield DEVELOPMENT_CUSTOMERS[0]
            raise RuntimeError("Interrupted fixture loading")

        with self.assertRaisesRegex(RuntimeError, "Interrupted fixture loading"):
            insert_missing_customers(interrupted_batch())
        self.assertEqual(list_customers(), [])

    def test_model_requires_the_agreed_fields_and_database_lengths(self):
        valid = DEVELOPMENT_CUSTOMERS[0].model_dump()
        limits = {
            "customer_id": 64,
            "organisation_name": 255,
            "support_email": 254,
            "site": 255,
        }
        for field, limit in limits.items():
            for value in (None, "", "x" * (limit + 1)):
                with self.subTest(field=field, value=value):
                    with self.assertRaises(ValidationError):
                        Customer(**(valid | {field: value}))
            missing = valid.copy()
            del missing[field]
            with self.assertRaises(ValidationError):
                Customer(**missing)
        with self.assertRaises(ValidationError):
            Customer(**valid, unknown="not a customer field")


if __name__ == "__main__":
    unittest.main()
