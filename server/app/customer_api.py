"""HTTP interface for listing, searching, and retrieving persisted customers."""

from typing import Annotated

import pymysql
from fastapi import APIRouter, HTTPException, Path, Query

from app.api_models import CustomerDetails, ErrorResponse
from app.customers import Customer, get_customer, list_customers
from app.laptops import list_customer_laptops

router = APIRouter(tags=["Customers"])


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


@router.get(
    "/customers/{customer_id}",
    response_model=CustomerDetails,
    summary="Get customer details and associated laptops",
    responses={
        404: {"model": ErrorResponse, "description": "Customer not found"},
        503: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)
def customer(
    customer_id: Annotated[
        str,
        Path(
            min_length=1,
            max_length=64,
            description="Exact, case-sensitive customer ID. Whitespace is not trimmed.",
            examples=["CUST-002"],
        ),
    ],
) -> CustomerDetails:
    """Return the four customer fields and only that customer's laptops.

    Laptops include all eight device fields and are ordered by device ID, with
    all statuses included. A customer without laptops has `laptops: []`.
    Unknown IDs return HTTP 404 with `{"detail": "Customer not found"}`; IDs
    longer than 64 characters return HTTP 422. Database connection or query
    failures return HTTP 503 with `{"detail": "Database unavailable"}`.
    """
    try:
        result = get_customer(customer_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Customer not found")
        return CustomerDetails(
            **result.model_dump(), laptops=list_customer_laptops(result.customer_id)
        )
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
