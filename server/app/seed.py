"""Explicit development fixtures: python -m app.seed. No CSV import is involved."""

from app.customers import Customer, insert_missing_customers
from app.init_db import initialise_schema

DEVELOPMENT_CUSTOMERS = (
    Customer(
        customer_id="CUST-001",
        organisation_name="Birchline Design Studio",
        support_email="it@birchline.example",
        site="Studio Office",
    ),
    Customer(
        customer_id="CUST-002",
        organisation_name="West Quay Accounting",
        support_email="it@westquay.example",
        site="Central Office",
    ),
    Customer(
        customer_id="CUST-003",
        organisation_name="Harbour Room Events",
        support_email="it@harbourroom.example",
        site="Event Office",
    ),
)


def seed_customers() -> int:
    """Ensure the schema exists and add only missing development customers."""
    initialise_schema()
    return insert_missing_customers(DEVELOPMENT_CUSTOMERS)


def main() -> None:
    inserted = seed_customers()
    print(f"Inserted {inserted} development customer(s); existing records preserved.")


if __name__ == "__main__":
    main()
