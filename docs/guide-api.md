# Guide API

| Request | Response |
| --- | --- |
| `GET /guides?query=loan` | Search titles and Markdown bodies; return metadata in guide ID order |
| `GET /guides/GUIDE-101` | Retrieve metadata and `content_markdown` |
| `GET /guides/by-path?source_path=guides/current/after-hours-support.md` | Retrieve by exact stored source path |

All endpoints read MariaDB. Search is a case-insensitive substring match in titles
and Markdown bodies. Each hyphen (`-`) is treated as a space in both the query and
the searched text, so `after hours` and `after-hours` return the same results.
Stored titles and bodies are returned unchanged. Surrounding query whitespace is
ignored; other characters, including `%`, `_` and SQL syntax, are matched literally.
An omitted or blank query lists all eligible guides; no matches returns `[]`.
IDs and source paths are case-sensitive and are not trimmed. URL-encode parameters.

Every endpoint accepts optional **`on_date=YYYY-MM-DD`**, defaulting to **today's UTC
date**. Published revisions are eligible when
`effective_from <= on_date <= effective_until`; a null end date is unbounded.
Both boundaries are inclusive, including one-day periods. When `on_date` is before
today in UTC, archived revisions effective on that date are also eligible; no separate
history flag is needed. Today and future dates exclude archives. Drafts are always
excluded. Version strings and `updated` never determine selection. Imports reject
overlapping effective periods per guide.

Metadata contains `guide_id`, `version`, `title`, `status`, `effective_from`,
`effective_until`, `updated` and `source_path`. Nullable dates remain JSON `null`.
Status is `published` or `archived`. Individual retrieval adds the stored Markdown
body without YAML front matter.

To follow a relative Markdown link, resolve its URL path against the referring
guide's `source_path`, decode URL escapes and normalize `.`/`..`. For example,
`after-hours-support.md` from `guides/current/loan-device-policy-v2.md` becomes
`guides/current/after-hours-support.md`. Send that path to `/guides/by-path` with the
same `on_date`; retain any heading fragment for client navigation. Fragment-only
links stay within the current guide; external URLs are handled by the client.
The API looks up paths in MariaDB, never the filesystem, and does not redirect
archived paths to newer revisions. Only an eligible target revision can be opened.

| Condition | HTTP response |
| --- | --- |
| Unknown ID/path or no eligible revision | 404, `{"detail":"Guide not found"}` |
| Invalid date, ID over 64 characters, missing/empty path or path over 512 characters | 422, validation `detail` array |
| Database connection, configuration or query failure | 503, `{"detail":"Database unavailable"}` |

Swagger UI at `/docs` also describes these endpoints. To load the sample guides:

```sh
make db-migrate
make import ONLY=guides
curl 'http://localhost:8000/guides?query=Office%20A&on_date=2026-11-12'
curl 'http://localhost:8000/guides/GUIDE-101?on_date=2026-11-20'
# Both searches return GUIDE-101, GUIDE-103 and GUIDE-105 (which links to the procedure).
curl 'http://localhost:8000/guides?query=after%20hours&on_date=2026-11-20'
curl 'http://localhost:8000/guides?query=after-hours&on_date=2026-11-20'
```

Run `make backend-check` and `make backend-test`. The isolated MariaDB/API suite
includes `server/tests/storage/test_guide_api.py`, covering search, Markdown and
metadata, link lookup, status/date selection, inclusive boundaries, UTC defaults,
validation, unknown guides and database failures/recovery.
