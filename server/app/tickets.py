"""Support-ticket model and read-only access to imported MariaDB records."""

from datetime import UTC, datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator
from pymysql.cursors import DictCursor

from app.database import connect_database


class Ticket(BaseModel):
    """The eight agreed ticket fields, with an explicit UTC timestamp."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    ticket_id: str = Field(min_length=1, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    device_id: str | None = Field(min_length=1, max_length=64)
    opened_at: AwareDatetime = Field(description="Ticket opening time in UTC (ISO 8601 with Z).")
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1)
    status: Literal["open", "resolved"]
    resolution: str | None = Field(min_length=1)

    @field_validator("opened_at", mode="before")
    @classmethod
    def restore_utc(cls, value):
        # Imports normalize to UTC before writing timezone-naive DATETIME values.
        # Attach that known timezone, independent of the host/database timezone.
        if isinstance(value, datetime):
            return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
        return value


_SELECT = """
    SELECT ticket_id, customer_id, device_id, opened_at, title, description, status, resolution
    FROM support_tickets
"""


def get_ticket(ticket_id: str) -> Ticket | None:
    """Retrieve one ticket by exact ID, preserving case and whitespace."""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(f"{_SELECT} WHERE ticket_id = %s", (ticket_id,))
        row = cursor.fetchone()
    # MariaDB VARCHAR equality ignores trailing spaces even with a binary collation.
    if row is None or row["ticket_id"] != ticket_id:
        return None
    return Ticket(**row)


def _list_tickets(column: Literal["customer_id", "device_id"], identifier: str) -> list[Ticket]:
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(
            f"{_SELECT} WHERE {column} = %s ORDER BY opened_at DESC, ticket_id",
            (identifier,),
        )
        rows = cursor.fetchall()
    return [Ticket(**row) for row in rows if row[column] == identifier]


def list_customer_tickets(customer_id: str) -> list[Ticket]:
    """Include device-linked and account-only tickets for this exact customer."""
    return _list_tickets("customer_id", customer_id)


def list_laptop_tickets(device_id: str) -> list[Ticket]:
    """Include only tickets explicitly linked to this exact laptop."""
    return _list_tickets("device_id", device_id)
