"""Response models shared by the HTTP interfaces."""

from pydantic import BaseModel


class ErrorResponse(BaseModel):
    detail: str
