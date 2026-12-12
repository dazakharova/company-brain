"""Effective guide metadata, Markdown and date-filtered MariaDB reads."""

from datetime import UTC, date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pymysql.cursors import DictCursor

from app.database import connect_database


class GuideMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    guide_id: str = Field(min_length=1, max_length=64)
    version: str = Field(min_length=1, max_length=32)
    title: str = Field(min_length=1, max_length=255)
    status: Literal["published", "archived"]
    effective_from: date
    effective_until: date | None
    updated: date | None
    source_path: str = Field(
        min_length=1,
        max_length=512,
        description="Stored relative source path; base for resolving Markdown guide links.",
    )


class Guide(GuideMetadata):
    content_markdown: str = Field(description="Stored Markdown body, without YAML front matter.")


_METADATA = (
    "guide_id, version, title, status, effective_from, effective_until, updated, source_path"
)
_EFFECTIVE = """
    (status = 'published' OR (status = 'archived' AND %s)) AND effective_from <= %s
    AND (effective_until IS NULL OR effective_until >= %s)
"""


def _selection_parameters(on_date: date) -> tuple[bool, date, date]:
    return on_date < datetime.now(UTC).date(), on_date, on_date


def list_guides(on_date: date, query: str = "") -> list[GuideMetadata]:
    """Search effective revisions, including archives only for past UTC dates.

    Imports reject overlapping effective periods for the same guide, so the
    status/date predicate selects at most one revision without ordering versions.
    """
    sql = f"SELECT {_METADATA} FROM support_guides WHERE {_EFFECTIVE}"
    parameters = list(_selection_parameters(on_date))
    term = query.strip().lower().replace("-", " ")
    if term:
        pattern = "%" + term.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
        sql += " AND (LOWER(REPLACE(title, '-', ' ')) LIKE %s ESCAPE '!'"
        sql += " OR LOWER(REPLACE(content_markdown, '-', ' ')) LIKE %s ESCAPE '!')"
        parameters.extend([pattern, pattern])
    sql += " ORDER BY guide_id"
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(sql, parameters)
        rows = cursor.fetchall()
    return [GuideMetadata(**row) for row in rows]


def _get_guide(
    field: Literal["guide_id", "source_path"], value: str, on_date: date
) -> Guide | None:
    # Only application-owned column names are interpolated; values remain bound parameters.
    sql = f"""SELECT {_METADATA}, content_markdown FROM support_guides
              WHERE {field} = %s AND {_EFFECTIVE}"""
    with connect_database() as connection, connection.cursor(DictCursor) as cursor:
        cursor.execute(sql, (value, *_selection_parameters(on_date)))
        row = cursor.fetchone()
    # VARCHAR comparisons can ignore trailing spaces even with a binary collation.
    if row is None or row[field] != value:
        return None
    return Guide(**row)


def get_guide(guide_id: str, on_date: date) -> Guide | None:
    """Retrieve the revision effective on this date for an exact, case-sensitive ID."""
    return _get_guide("guide_id", guide_id, on_date)


def get_guide_by_path(source_path: str, on_date: date) -> Guide | None:
    """Resolve an exact source path only when its revision is eligible on the selected date."""
    return _get_guide("source_path", source_path, on_date)
