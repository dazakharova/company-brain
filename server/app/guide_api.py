"""Read-only search and retrieval of effective support guides."""

from datetime import UTC, date, datetime
from typing import Annotated

import pymysql
from fastapi import APIRouter, Depends, HTTPException, Path, Query

from app.api_models import ErrorResponse
from app.guides import Guide, GuideMetadata, get_guide, get_guide_by_path, list_guides

router = APIRouter(tags=["Guides"])
_ERRORS = {
    404: {"model": ErrorResponse, "description": "No eligible guide effective on this date"},
    503: {"model": ErrorResponse, "description": "Database unavailable"},
}


def applicable_date(
    on_date: Annotated[
        date | None,
        Query(
            description=(
                "Revision selection date (YYYY-MM-DD). Defaults to today's UTC date. "
                "Past UTC dates include effective archived revisions; drafts are always excluded."
            ),
        ),
    ] = None,
) -> date:
    return on_date if on_date is not None else datetime.now(UTC).date()


SelectionDate = Annotated[date, Depends(applicable_date)]


@router.get(
    "/guides",
    response_model=list[GuideMetadata],
    summary="List or search effective guides",
    responses={503: _ERRORS[503]},
)
def guides(
    on_date: SelectionDate,
    query: Annotated[
        str,
        Query(
            description=(
                "Case-insensitive substring of title or Markdown content, treating "
                "hyphens (-) and spaces as equivalent. SQL wildcard characters are literal. "
                "Surrounding whitespace is ignored; omit or leave blank to list all."
            ),
        ),
    ] = "",
) -> list[GuideMetadata]:
    """Return metadata in guide ID order; no matches returns `[]`.

    Published revisions with effective_from <= on_date and no end date or
    effective_until >= on_date are included. Both boundaries are inclusive.
    Past UTC dates also include effective archived revisions. Drafts are always excluded.
    SQL wildcard characters in the search term are literal.
    """
    try:
        return list_guides(on_date, query)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None


# Register the fixed path before the guide ID route.
@router.get(
    "/guides/by-path",
    response_model=Guide,
    summary="Retrieve an effective guide by source path",
    responses=_ERRORS,
)
def guide_by_path(
    source_path: Annotated[
        str,
        Query(
            min_length=1,
            max_length=512,
            description="Exact, case-sensitive stored relative path, resolved by the client.",
            examples=["guides/current/after-hours-support.md"],
        ),
    ],
    on_date: SelectionDate,
) -> Guide:
    """Resolve a Markdown link using the same inclusive publication/date rules as search.

    Resolve the link relative to the referring guide's source_path, then pass the
    normalized path here without its query or fragment. No filesystem is accessed.
    Unknown paths and ineligible revisions return 404; archived paths do not redirect.
    """
    try:
        result = get_guide_by_path(source_path, on_date)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    if result is None:
        raise HTTPException(status_code=404, detail="Guide not found")
    return result


@router.get(
    "/guides/{guide_id}",
    response_model=Guide,
    summary="Retrieve an effective guide and its Markdown",
    responses=_ERRORS,
)
def guide(
    guide_id: Annotated[
        str,
        Path(
            min_length=1,
            max_length=64,
            description="Exact, case-sensitive guide ID. Whitespace is not trimmed.",
            examples=["GUIDE-101"],
        ),
    ],
    on_date: SelectionDate,
) -> Guide:
    """Return metadata and Markdown using the same inclusive publication/date rules as search.

    Revision selection uses status and effective dates, never version ordering or
    updated metadata. Unknown guides and guides without an eligible revision return 404.
    """
    try:
        result = get_guide(guide_id, on_date)
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    if result is None:
        raise HTTPException(status_code=404, detail="Guide not found")
    return result
