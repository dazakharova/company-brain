"""Response models shared by the HTTP interfaces."""

from pydantic import BaseModel

from app.customers import Customer
from app.laptops import Laptop


class CustomerDetails(Customer):
    """The agreed customer fields and that customer's associated laptops."""

    laptops: list[Laptop]


class ErrorResponse(BaseModel):
    detail: str
