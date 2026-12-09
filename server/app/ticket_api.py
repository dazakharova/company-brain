"""HTTP interface for ticket details and customer/laptop ticket histories."""

from typing import Annotated

import pymysql
from fastapi import APIRouter, HTTPException, Path

from app.api_models import ErrorResponse
from app.customers import get_customer
from app.laptops import get_laptop
from app.tickets import Ticket, get_ticket, list_customer_tickets, list_laptop_tickets

router = APIRouter(tags=["Tickets"])

ExactID = Annotated[
    str,
    Path(
        min_length=1,
        max_length=64,
        description="Exact, case-sensitive ID. Whitespace is not trimmed.",
    ),
]


@router.get(
    "/tickets/{ticket_id}",
    response_model=Ticket,
    summary="Get support ticket details",
    responses={
        404: {"model": ErrorResponse, "description": "Ticket not found"},
        503: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)
def ticket(ticket_id: ExactID) -> Ticket:
    """Return all eight persisted fields, with opened_at in UTC (ISO 8601 with Z).

    An absent laptop or resolution is JSON null. Unknown IDs return 404;
    IDs longer than 64 characters return 422. Connection, configuration, or query
    failures return 503 without exposing database details.
    """
    try:
        result = get_ticket(ticket_id)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    if result is None:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return result


@router.get(
    "/customers/{customer_id}/tickets",
    response_model=list[Ticket],
    summary="Get customer support ticket history",
    responses={
        404: {"model": ErrorResponse, "description": "Customer not found"},
        503: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)
def customer_tickets(customer_id: ExactID) -> list[Ticket]:
    """Return only this customer's tickets, including those without a laptop.

    All statuses are included, newest opened_at first, then ascending ticket_id
    for ties. Timestamps use UTC (ISO 8601 with Z); absent devices/resolutions are null.
    An existing customer without tickets returns []; an unknown customer returns 404.
    IDs longer than 64 characters return 422. Database failures return 503.
    """
    try:
        if get_customer(customer_id) is None:
            raise HTTPException(status_code=404, detail="Customer not found")
        return list_customer_tickets(customer_id)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None


@router.get(
    "/laptops/{device_id}/tickets",
    response_model=list[Ticket],
    summary="Get laptop support ticket history",
    responses={
        404: {"model": ErrorResponse, "description": "Laptop not found"},
        503: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)
def laptop_tickets(device_id: ExactID) -> list[Ticket]:
    """Return only tickets explicitly linked to this laptop, with all statuses.

    Other laptops' tickets and customer tickets without a laptop are excluded.
    Results use newest opened_at first, then ascending ticket_id for ties, with UTC
    timestamps (ISO 8601 with Z) and null for absent resolutions. An existing laptop
    without tickets returns []; an unknown laptop returns 404. IDs longer than 64
    characters return 422. Database failures return 503.
    """
    try:
        if get_laptop(device_id) is None:
            raise HTTPException(status_code=404, detail="Laptop not found")
        return list_laptop_tickets(device_id)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
