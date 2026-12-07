"""HTTP interface for listing, searching, and retrieving persisted laptops."""

from typing import Annotated

import pymysql
from fastapi import APIRouter, HTTPException, Path, Query

from app.api_models import ErrorResponse
from app.laptops import Laptop, get_laptop, list_laptops

router = APIRouter(tags=["Laptops"])


@router.get(
    "/laptops",
    response_model=list[Laptop],
    summary="List or search laptops",
    responses={503: {"model": ErrorResponse, "description": "Database unavailable"}},
)
def laptops(
    query: Annotated[
        str,
        Query(
            description=(
                "Case-insensitive, literal substring of device ID. Surrounding whitespace "
                "is ignored. Omit or leave blank to list all laptops."
            ),
            examples=["LT-1042", "lt-104"],
        ),
    ] = "",
) -> list[Laptop]:
    """Return all eight laptop fields in ascending device ID order.

    Results come from MariaDB and include the owning customer's `customer_id`.
    An empty database or a search with no matches returns HTTP 200 with `[]`.
    Only device IDs are searched; SQL wildcard characters are treated literally.
    Database connection or query failures return HTTP 503 without connection details.
    """
    try:
        return list_laptops(query)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None


@router.get(
    "/laptops/{device_id}",
    response_model=Laptop,
    summary="Get laptop details",
    responses={
        404: {"model": ErrorResponse, "description": "Laptop not found"},
        503: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)
def laptop(
    device_id: Annotated[
        str,
        Path(
            min_length=1,
            max_length=64,
            description="Exact, case-sensitive device ID. Whitespace is not trimmed.",
            examples=["LT-1042"],
        ),
    ],
) -> Laptop:
    """Return the eight device fields, including its owning customer reference.

    An unknown device ID returns HTTP 404 with `{"detail": "Laptop not found"}`.
    IDs longer than 64 characters return HTTP 422. Database connection or query
    failures return HTTP 503 with `{"detail": "Database unavailable"}`.
    """
    try:
        result = get_laptop(device_id)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    if result is None:
        raise HTTPException(status_code=404, detail="Laptop not found")
    return result
