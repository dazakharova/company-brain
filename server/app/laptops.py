"""Laptop model and read-only persistent storage; independent of the HTTP API."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pymysql.cursors import DictCursor

from app.database import connect_database


class Laptop(BaseModel):
    """The eight agreed laptop fields, including the owning customer reference."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    device_id: str = Field(min_length=1, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    manufacturer: str = Field(min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=255)
    serial_number: str = Field(min_length=1, max_length=255)
    operating_system: str = Field(min_length=1, max_length=255)
    site: str = Field(min_length=1, max_length=255)
    status: Literal["active", "in_repair", "retired"]


_SELECT = """
    SELECT device_id, customer_id, manufacturer, model, serial_number,
           operating_system, site, status
    FROM laptops
"""


def list_laptops(query: str = "") -> list[Laptop]:
    """List laptops by ID, optionally matching a literal device ID substring."""
    term = query.strip().lower()
    sql = _SELECT
    parameters = ()
    if term:
        # Escape LIKE wildcards separately from binding the SQL parameter.
        pattern = "%" + term.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
        sql += " WHERE LOWER(device_id) LIKE %s ESCAPE '!'"
        parameters = (pattern,)
    sql += " ORDER BY device_id"

    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(sql, parameters)
        rows = cursor.fetchall()
    return [Laptop(**row) for row in rows]


def list_customer_laptops(customer_id: str) -> list[Laptop]:
    """List only laptops with this exact customer ID, in device ID order."""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(f"{_SELECT} WHERE customer_id = %s ORDER BY device_id", (customer_id,))
        rows = cursor.fetchall()
    # Keep ownership exact despite MariaDB's trailing-space-insensitive equality.
    return [Laptop(**row) for row in rows if row["customer_id"] == customer_id]


def get_laptop(device_id: str) -> Laptop | None:
    """Retrieve one laptop by its exact, case-sensitive ID, or return None."""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(f"{_SELECT} WHERE device_id = %s", (device_id,))
        row = cursor.fetchone()
    # MariaDB VARCHAR equality can ignore trailing spaces even with a binary
    # collation. Keep detail lookups exact without losing the primary-key lookup.
    if row is None or row["device_id"] != device_id:
        return None
    return Laptop(**row)
