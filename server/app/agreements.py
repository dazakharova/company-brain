"""Agreement metadata and read-only persistent storage."""

from datetime import date

from pydantic import BaseModel, ConfigDict, Field
from pymysql.cursors import DictCursor

from app.database import connect_database


class AgreementMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    agreement_id: str = Field(min_length=1, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=255)
    support_plan: str = Field(min_length=1, max_length=64)
    valid_from: date
    valid_until: date

    def is_current_on(self, day: date) -> bool:
        """Both boundaries are inclusive, including a one-day agreement."""
        return self.valid_from <= day <= self.valid_until


class Agreement(AgreementMetadata):
    """Stored metadata, including the private document-root-relative PDF path."""

    pdf_path: str = Field(min_length=1, max_length=1024)


_SELECT = """
    SELECT agreement_id, customer_id, title, support_plan, valid_from, valid_until, pdf_path
    FROM support_agreements
"""


def list_customer_agreements(customer_id: str) -> list[Agreement]:
    """Return every period for this exact customer, in agreement ID order."""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(f"{_SELECT} WHERE customer_id = %s ORDER BY agreement_id", (customer_id,))
        rows = cursor.fetchall()
    # MariaDB VARCHAR equality can ignore trailing spaces even with a binary collation.
    return [Agreement(**row) for row in rows if row["customer_id"] == customer_id]


def get_agreement(agreement_id: str) -> Agreement | None:
    """Retrieve one agreement by its exact, case-sensitive ID."""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(f"{_SELECT} WHERE agreement_id = %s", (agreement_id,))
        row = cursor.fetchone()
    if row is None or row["agreement_id"] != agreement_id:
        return None
    return Agreement(**row)
