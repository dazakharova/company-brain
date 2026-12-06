"""Import records and their database mapping. IDs are always case-sensitive."""

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.customers import Customer


class ImportModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    @field_validator("*")
    @classmethod
    def check_strings(cls, value, info):
        if isinstance(value, str):
            if not value.strip() or "\x00" in value:
                raise ValueError("must be nonblank text without NUL characters")
            value.encode("utf-8")  # Reject escaped, unpaired JSON surrogates before SQL.
            if (
                info.field_name.endswith("_id") or info.field_name in {"version", "source_path"}
            ) and value != value.strip():
                raise ValueError("must not have leading or trailing whitespace")
        return value


class CustomerRecord(ImportModel, Customer):
    @field_validator("support_email")
    @classmethod
    def check_email(cls, value: str) -> str:
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            raise ValueError("must be a single email address, for example support@example.com")
        return value


class LaptopRecord(ImportModel):
    device_id: str = Field(min_length=1, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    manufacturer: str = Field(min_length=1, max_length=100)
    model: str = Field(min_length=1, max_length=255)
    serial_number: str = Field(min_length=1, max_length=255)
    operating_system: str = Field(min_length=1, max_length=255)
    site: str = Field(min_length=1, max_length=255)
    status: Literal["active", "in_repair", "retired"]


def parse_date(value):
    if value is None:
        return value
    if type(value) is date:
        parsed = value
    elif isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        parsed = date.fromisoformat(value)
    else:
        raise ValueError("must be an ISO date YYYY-MM-DD")
    if parsed.year < 1000:
        raise ValueError("must be on or after 1000-01-01 (MariaDB DATE range)")
    return parsed


class AgreementRecord(ImportModel):
    agreement_id: str = Field(min_length=1, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=255)
    support_plan: str = Field(min_length=1, max_length=64)
    valid_from: date
    valid_until: date
    pdf_path: str = Field(min_length=1, max_length=1024)

    _dates = field_validator("valid_from", "valid_until", mode="before")(parse_date)

    @model_validator(mode="after")
    def check_period(self) -> Self:
        if self.valid_until < self.valid_from:
            raise ValueError("valid_until must be on or after valid_from")
        return self


class TicketRecord(ImportModel):
    ticket_id: str = Field(min_length=1, max_length=64)
    customer_id: str = Field(min_length=1, max_length=64)
    device_id: str | None = Field(min_length=1, max_length=64)
    opened_at: datetime
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1)
    status: Literal["open", "resolved"]
    resolution: str | None = Field(min_length=1)

    @field_validator("opened_at", mode="before")
    @classmethod
    def timestamp_to_utc(cls, value):
        if not isinstance(value, str) or not re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})", value
        ):
            raise ValueError("must be an ISO timestamp using whole seconds and a UTC offset")
        parsed = datetime.fromisoformat(value)
        if parsed.utcoffset() is None:
            raise ValueError("must include a UTC offset")
        try:
            utc = parsed.astimezone(UTC).replace(tzinfo=None)
        except OverflowError as exc:
            raise ValueError("UTC timestamp is outside the MariaDB DATETIME range") from exc
        if utc.year < 1000:
            raise ValueError("UTC timestamp must be on or after 1000-01-01")
        return utc

    @field_validator("description", "resolution")
    @classmethod
    def check_text_size(cls, value):
        if value is not None and len(value.encode("utf-8")) > 65535:
            raise ValueError("must fit the database TEXT limit of 65535 UTF-8 bytes")
        return value

    @model_validator(mode="after")
    def check_resolution(self) -> Self:
        if self.status == "resolved" and self.resolution is None:
            raise ValueError("resolved tickets require a resolution")
        return self


class GuideRecord(ImportModel):
    guide_id: str = Field(min_length=1, max_length=64)
    version: str = Field(min_length=1, max_length=32)
    title: str = Field(min_length=1, max_length=255)
    content_markdown: str = Field(min_length=1)
    status: Literal["published", "archived", "draft"]
    effective_from: date | None = None
    effective_until: date | None = None
    updated: date | None = None
    source_path: str = Field(min_length=1, max_length=512)

    _dates = field_validator("effective_from", "effective_until", "updated", mode="before")(
        parse_date
    )

    @model_validator(mode="after")
    def check_period(self) -> Self:
        if self.status != "draft" and self.effective_from is None:
            raise ValueError("published and archived guides require effective_from")
        if self.effective_until is not None and (
            self.effective_from is None or self.effective_until < self.effective_from
        ):
            raise ValueError("effective_until requires effective_from and must be on or after it")
        return self


@dataclass(frozen=True)
class Dataset:
    table: str
    model: type[BaseModel]
    key_fields: tuple[str, ...]
    source: str

    @property
    def columns(self) -> tuple[str, ...]:
        return tuple(self.model.model_fields)

    def key(self, record: dict) -> tuple:
        return tuple(record[field] for field in self.key_fields)


# Only these application-owned identifiers may appear in generated SQL.
# This order also ensures that parents exist before their children are written.
DATASETS = {
    "customers": Dataset("customers", CustomerRecord, ("customer_id",), "data/customers.csv"),
    "laptops": Dataset("laptops", LaptopRecord, ("device_id",), "data/laptops.csv"),
    "agreements": Dataset(
        "support_agreements", AgreementRecord, ("agreement_id",), "data/agreement-index.csv"
    ),
    "tickets": Dataset(
        "support_tickets", TicketRecord, ("ticket_id",), "data/support-tickets.json"
    ),
    "guides": Dataset("support_guides", GuideRecord, ("guide_id", "version"), "guides"),
}
