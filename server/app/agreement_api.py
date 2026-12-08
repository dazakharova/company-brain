"""HTTP access to customer agreement metadata and configured PDF storage."""

import os
from datetime import UTC, datetime
from pathlib import Path as FilePath
from pathlib import PurePosixPath
from typing import Annotated

import pymysql
from fastapi import APIRouter, HTTPException, Path
from fastapi.responses import FileResponse

from app.agreements import get_agreement, list_customer_agreements
from app.api_models import AgreementDetails, ErrorResponse
from app.customers import get_customer
from app.importing.files import safe_file

router = APIRouter(tags=["Agreements"])


@router.get(
    "/customers/{customer_id}/agreements",
    response_model=list[AgreementDetails],
    summary="Retrieve all support agreements for a customer",
    responses={
        404: {"model": ErrorResponse, "description": "Customer not found"},
        503: {"model": ErrorResponse, "description": "Database unavailable"},
    },
)
def customer_agreements(
    customer_id: Annotated[
        str,
        Path(min_length=1, max_length=64, description="Exact, case-sensitive customer ID."),
    ],
) -> list[AgreementDetails]:
    """List all periods in agreement ID order, including expired and future agreements.

    `is_current` uses today's UTC date: valid_from <= today <= valid_until.
    Existing customers without agreements receive an empty array.
    """
    try:
        if get_customer(customer_id) is None:
            raise HTTPException(status_code=404, detail="Customer not found")
        records = list_customer_agreements(customer_id)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    today = datetime.now(UTC).date()
    return [
        AgreementDetails(
            **record.model_dump(exclude={"pdf_path"}), is_current=record.is_current_on(today)
        )
        for record in records
    ]


@router.get(
    "/agreements/{agreement_id}/pdf",
    response_class=FileResponse,
    summary="Open an agreement PDF",
    responses={
        200: {"content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}},
        404: {"model": ErrorResponse, "description": "Agreement or agreement PDF not found"},
        503: {"model": ErrorResponse, "description": "Database or document storage unavailable"},
    },
)
def agreement_pdf(
    agreement_id: Annotated[
        str,
        Path(min_length=1, max_length=64, description="Exact, case-sensitive agreement ID."),
    ],
) -> FileResponse:
    """Serve the stored PDF inline for any agreement, regardless of its validity.

    Only the stored relative path within COMPANY_BRAIN_DOCUMENT_ROOT is used.
    No client-supplied filesystem path is accepted.
    """
    try:
        agreement = get_agreement(agreement_id)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    if agreement is None:
        raise HTTPException(status_code=404, detail="Agreement not found")

    try:
        configured = os.environ.get("COMPANY_BRAIN_DOCUMENT_ROOT", "")
        if not configured or not FilePath(configured).is_absolute():
            raise ValueError("An absolute document root is required")
        root = FilePath(configured).resolve(strict=True)
        if not root.is_dir():
            raise ValueError("Document root must be a directory")
    except (OSError, ValueError, RuntimeError):
        raise HTTPException(status_code=503, detail="Document storage unavailable") from None

    try:
        path = safe_file(root, agreement.pdf_path)
        document_name = PurePosixPath(agreement.pdf_path)
        if document_name.suffix.lower() != ".pdf":
            raise ValueError("Expected a PDF path")
        with path.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                raise ValueError("Expected a PDF signature")
    except (FileNotFoundError, NotADirectoryError, ValueError, RuntimeError):
        raise HTTPException(status_code=404, detail="Agreement PDF not found") from None
    except OSError:
        raise HTTPException(status_code=503, detail="Document storage unavailable") from None

    return FileResponse(
        path,
        media_type="application/pdf",
        filename=document_name.name,
        content_disposition_type="inline",
        headers={"X-Content-Type-Options": "nosniff"},
    )
