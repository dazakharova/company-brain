"""HTTP interface for listing and searching persisted customers."""

from typing import Annotated

import pymysql
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.customers import Customer, list_customers

router = APIRouter(tags=["Customers"])


class ErrorResponse(BaseModel):
    detail: str


@router.get(
    "/customers",
    response_model=list[Customer],
    summary="List or search customers",
    responses={503: {"model": ErrorResponse, "description": "Database unavailable"}},
)
def customers(
    query: Annotated[
        str,
        Query(
            description=(
                "Case-insensitive, literal substring of organisation name or customer ID. "
                "Surrounding whitespace is ignored. Omit or leave blank to list all customers."
            ),
            examples=["West Quay", "cust-003"],
        ),
    ] = "",
) -> list[Customer]:
    """Return the four customer fields in ascending customer ID order.

    Results come from MariaDB. An empty database or a search with no matches
    returns HTTP 200 with `[]`. SQL wildcard characters are treated literally.
    Database connection or query failures return HTTP 503 without connection details.
    """
    try:
        return list_customers(query)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
