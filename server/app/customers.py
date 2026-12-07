"""Customer model and persistent storage; independent of the HTTP API."""

from collections.abc import Iterable

import pymysql
from pydantic import BaseModel, ConfigDict, Field
from pymysql.cursors import DictCursor

from app.database import connect_database


class Customer(BaseModel):
    """The four agreed customer fields, with limits matching MariaDB."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    customer_id: str = Field(min_length=1, max_length=64)
    organisation_name: str = Field(min_length=1, max_length=255)
    support_email: str = Field(min_length=1, max_length=254)
    site: str = Field(min_length=1, max_length=255)


class CustomerAlreadyExists(Exception):
    """A customer with the same customer_id is already stored."""


_SELECT = "SELECT customer_id, organisation_name, support_email, site FROM customers"
_INSERT = """
    INSERT INTO customers (customer_id, organisation_name, support_email, site)
    VALUES (%s, %s, %s, %s)
"""


def _values(customer: Customer) -> tuple[str, str, str, str]:
    return (
        customer.customer_id,
        customer.organisation_name,
        customer.support_email,
        customer.site,
    )


def create_customer(customer: Customer) -> Customer:
    """Persist a customer; duplicate IDs never overwrite an existing record."""
    try:
        with connect_database(autocommit=False) as connection:
            with connection.cursor() as cursor:
                cursor.execute(_INSERT, _values(customer))
            connection.commit()
    except pymysql.IntegrityError as exc:
        if exc.args[0] == 1062:
            raise CustomerAlreadyExists(customer.customer_id) from exc
        raise
    return customer


def get_customer(customer_id: str) -> Customer | None:
    """Retrieve a customer by its exact, case-sensitive ID."""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(f"{_SELECT} WHERE customer_id = %s", (customer_id,))
        row = cursor.fetchone()
    # VARCHAR equality can ignore trailing spaces even with a binary collation.
    if row is None or row["customer_id"] != customer_id:
        return None
    return Customer(**row)


def list_customers(query: str = "") -> list[Customer]:
    """List customers by ID, optionally matching a literal name/ID substring."""
    term = query.strip().lower()
    sql = _SELECT
    parameters = ()
    if term:
        # LIKE has its own wildcards in addition to SQL parameter binding.
        # Use an explicit escape character so user input stays a literal term.
        pattern = "%" + term.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
        sql += " WHERE LOWER(organisation_name) LIKE %s ESCAPE '!'"
        sql += " OR LOWER(customer_id) LIKE %s ESCAPE '!'"
        parameters = (pattern, pattern)
    sql += " ORDER BY customer_id"

    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(sql, parameters)
        rows = cursor.fetchall()
    return [Customer(**row) for row in rows]


def insert_missing_customers(customers: Iterable[Customer]) -> int:
    """Insert missing IDs atomically, leaving every existing field unchanged."""
    inserted = 0
    with connect_database(autocommit=False) as connection:
        with connection.cursor() as cursor:
            for customer in customers:
                cursor.execute(
                    _INSERT + " ON DUPLICATE KEY UPDATE customer_id = customer_id",
                    _values(customer),
                )
                inserted += cursor.rowcount
        connection.commit()
    return inserted
