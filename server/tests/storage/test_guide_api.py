"""Effective guide search, retrieval and date selection against disposable MariaDB."""

import json
import os
import posixpath
import socket
import time
import unittest
from datetime import UTC, date, datetime
from threading import Thread
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import quote, unquote, urlencode, urlsplit
from urllib.request import urlopen

import pymysql
import uvicorn
from app.database import connect_database
from app.guides import get_guide, get_guide_by_path, list_guides
from app.importing.files import read_inputs
from app.importing.models import GuideRecord
from app.importing.service import import_batch
from app.init_db import initialise_schema
from app.main import app
from database_test_support import drop_database_tables
from test_import_files import FIXTURES


class GuideAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not os.environ.get("DB_NAME", "").endswith("_test"):
            raise RuntimeError("API tests require a disposable DB_NAME ending in _test")
        cls.listener = socket.socket()
        cls.listener.bind(("127.0.0.1", 0))
        cls.base_url = f"http://127.0.0.1:{cls.listener.getsockname()[1]}"
        cls.server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        cls.thread = Thread(target=cls.server.run, kwargs={"sockets": [cls.listener]}, daemon=True)
        cls.addClassCleanup(cls.stop_server)
        cls.thread.start()
        deadline = time.monotonic() + 10
        while not cls.server.started:
            if not cls.thread.is_alive() or time.monotonic() >= deadline:
                raise RuntimeError("Test API server did not start")
            time.sleep(0.02)

    @classmethod
    def stop_server(cls):
        cls.server.should_exit = True
        cls.thread.join(timeout=10)
        cls.listener.close()

    def setUp(self):
        drop_database_tables()
        initialise_schema()
        clock = patch("app.guide_api.datetime")
        self.clock = clock.start()
        self.clock.now.return_value = datetime(2026, 11, 20, 23, 59, 59, tzinfo=UTC)
        self.addCleanup(clock.stop)
        selection_clock = patch("app.guides.datetime", self.clock)
        selection_clock.start()
        self.addCleanup(selection_clock.stop)

    def get(self, path, **parameters):
        if parameters:
            path += "?" + urlencode(parameters)
        try:
            response = urlopen(self.base_url + path, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            self.assertEqual(response.headers.get_content_type(), "application/json")
            return response.status, json.load(response)

    def details(self, guide_id, **parameters):
        return self.get("/guides/" + quote(guide_id, safe=""), **parameters)

    def by_path(self, source_path, **parameters):
        return self.get("/guides/by-path", source_path=source_path, **parameters)

    def populate(self):
        batch = read_inputs(FIXTURES, FIXTURES, ["guides"])
        import_batch(batch)
        return [GuideRecord(**row.values).model_dump(mode="json") for row in batch.rows["guides"]]

    def insert_guide(self, **updates):
        record = {
            "guide_id": "STORED",
            "version": "1.0",
            "title": "Stored guide Ö 🏝",
            "content_markdown": "# Stored guide\n\nMarkdown **body**.\n",
            "status": "published",
            "effective_from": "2026-01-01",
            "effective_until": None,
            "updated": None,
        } | updates
        record.setdefault("source_path", f"guides/{record['guide_id']}-{record['version']}.md")
        model = GuideRecord(**record)
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute(
                """INSERT INTO support_guides
                   (guide_id, version, title, content_markdown, status, effective_from,
                    effective_until, updated, source_path)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                tuple(model.model_dump().values()),
            )
        return model.model_dump(mode="json")

    @staticmethod
    def metadata(record):
        return {key: value for key, value in record.items() if key != "content_markdown"}

    def assert_visibility(self, record, on_date, visible):
        parameters = {"on_date": on_date}
        expected = (200, record) if visible else (404, {"detail": "Guide not found"})
        self.assertEqual(self.details(record["guide_id"], **parameters), expected)
        self.assertEqual(self.by_path(record["source_path"], **parameters), expected)
        status, rows = self.get("/guides", **parameters)
        self.assertEqual(status, 200)
        matching = [row for row in rows if row["guide_id"] == record["guide_id"]]
        self.assertEqual(matching, [self.metadata(record)] if visible else [])

    def test_imported_guides_return_metadata_and_unmodified_markdown_from_database(self):
        records = self.populate()
        published = sorted(
            (row for row in records if row["status"] == "published"),
            key=lambda row: row["guide_id"],
        )
        self.assertEqual(len(published), 6)
        self.assertEqual(self.get("/guides"), (200, [self.metadata(row) for row in published]))
        for record in published:
            with self.subTest(guide=record["guide_id"]):
                self.assertEqual(self.details(record["guide_id"]), (200, record))
                self.assertEqual(self.by_path(record["source_path"]), (200, record))
                self.assertEqual(
                    get_guide(record["guide_id"], date(2026, 11, 20)).model_dump(mode="json"),
                    record,
                )
        # Reads never need the original source files or a document root.
        with patch.dict(os.environ, COMPANY_BRAIN_DOCUMENT_ROOT="/missing"):
            self.assertEqual(self.details("GUIDE-101")[0], 200)

    def test_keyword_search_matches_title_or_content_case_insensitively(self):
        first = self.insert_guide(guide_id="A", title="Unique title keyword")
        second = self.insert_guide(guide_id="B", content_markdown="Only the body has KEYWORD.")
        self.insert_guide(guide_id="C", title="Other guide")
        expected = [self.metadata(first), self.metadata(second)]
        self.assertEqual(self.get("/guides", query="  KeYwOrD  "), (200, expected))
        self.assertEqual(self.get("/guides", query="unique title"), (200, [expected[0]]))
        self.assertEqual(self.get("/guides", query="only the body"), (200, [expected[1]]))
        self.assertEqual(self.get("/guides", query="not present"), (200, []))
        for query in ("", "   "):
            self.assertEqual(len(self.get("/guides", query=query)[1]), 3)

    def test_search_treats_hyphens_and_spaces_equally_in_titles_and_bodies(self):
        records = [
            self.insert_guide(guide_id="A", title="After-hours support"),
            self.insert_guide(guide_id="B", title="After hours support"),
            self.insert_guide(guide_id="C", content_markdown="Follow the after-hours procedure."),
            self.insert_guide(guide_id="D", content_markdown="Follow the after hours procedure."),
        ]
        self.insert_guide(guide_id="OTHER", title="Afterhours support")
        expected = [self.metadata(record) for record in records]
        for query in ("after hours", "after-hours", "  AfTeR HoUrS  ", "  AfTeR-HoUrS  "):
            with self.subTest(query=query):
                self.assertEqual(self.get("/guides", query=query), (200, expected))
        # Normalization is for matching only; stored titles and bodies remain intact.
        for record in records:
            self.assertEqual(self.details(record["guide_id"]), (200, record))

    def test_after_hours_sample_search_returns_same_guides_for_spaces_and_hyphens(self):
        self.populate()
        for query in ("after hours", "after-hours"):
            with self.subTest(query=query):
                status, rows = self.get("/guides", query=query, on_date="2026-11-20")
                self.assertEqual(status, 200)
                self.assertEqual(
                    [row["guide_id"] for row in rows], ["GUIDE-101", "GUIDE-103", "GUIDE-105"]
                )

    def test_search_treats_wildcards_quotes_unicode_and_injection_as_literal_text(self):
        self.insert_guide(guide_id="OTHER", title="Unrelated title")
        terms = ("100%", "a_b", "a!b", "a\\b", "' OR 1=1 --", "Ö 🏝", "100%-ready_!")
        for index, term in enumerate(terms):
            record = self.insert_guide(guide_id=f"LITERAL-{index}", title=f"Contains {term} here")
            for query in (term.lower(), term.lower().replace("-", " ")):
                with self.subTest(query=query):
                    self.assertEqual(
                        self.get("/guides", query=query), (200, [self.metadata(record)])
                    )

    def test_ineligible_revisions_do_not_leak_into_search(self):
        for index, updates in enumerate(
            (
                {"status": "draft", "effective_from": None},
                {"status": "draft"},
                {"status": "archived"},
                {"effective_from": "2026-11-21"},
                {"effective_until": "2026-11-19"},
            )
        ):
            record = self.insert_guide(guide_id=f"HIDDEN-{index}", **updates)
            self.assert_visibility(record, "2026-11-20", False)
        self.assertEqual(self.get("/guides", query="Stored"), (200, []))
        self.assertEqual(self.get("/guides", query="Markdown"), (200, []))

    def test_start_end_and_one_day_periods_are_inclusive(self):
        record = self.insert_guide(effective_from="2026-11-20", effective_until="2026-11-21")
        single = self.insert_guide(
            guide_id="ONE-DAY", effective_from="2026-11-20", effective_until="2026-11-20"
        )
        for day, visible, single_visible in (
            ("2026-11-19", False, False),
            ("2026-11-20", True, True),
            ("2026-11-21", True, False),
            ("2026-11-22", False, False),
        ):
            with self.subTest(day=day):
                self.assert_visibility(record, day, visible)
                self.assert_visibility(single, day, single_visible)

    def test_open_ended_revision_remains_effective(self):
        record = self.insert_guide()
        self.assert_visibility(record, "9999-12-31", True)
        self.assert_visibility(record, "2025-12-31", False)

    def test_dates_and_status_select_revision_instead_of_version_or_updated_order(self):
        earlier = self.insert_guide(version="99.0", effective_until="2026-11-19")
        current = self.insert_guide(
            version="2.0", effective_from="2026-11-20", effective_until="2026-11-30"
        )
        future = self.insert_guide(version="1.0", effective_from="2026-12-01")
        self.insert_guide(version="999.0", status="draft", updated="2027-01-01")
        for record, day in (
            (earlier, "2026-11-19"),
            (current, "2026-11-20"),
            (current, "2026-11-30"),
            (future, "2026-12-01"),
        ):
            with self.subTest(day=day):
                self.assert_visibility(record, day, True)
                self.assertEqual(
                    self.get("/guides", on_date=day, query="Markdown"),
                    (200, [self.metadata(record)]),
                )
        self.assertEqual(self.by_path(earlier["source_path"])[0], 404)

    def test_historical_sample_policy_search_and_lookup_then_current_policy(self):
        records = self.populate()
        archived = next(row for row in records if row["status"] == "archived")
        current = next(
            row for row in records if row["guide_id"] == "GUIDE-101" and row["version"] == "2.0"
        )
        for day in ("2026-01-01", "2026-11-12", "2026-11-15"):
            with self.subTest(day=day):
                self.assert_visibility(archived, day, True)
                self.assertEqual(
                    self.get("/guides", query="  oFfIcE a  ", on_date=day),
                    (200, [self.metadata(archived)]),
                )
                status, rows = self.get("/guides", query="loan", on_date=day)
                self.assertEqual(status, 200)
                self.assertIn(self.metadata(archived), rows)
        for day in ("2025-12-31", "2026-11-16", "2026-11-20"):
            self.assertEqual(self.by_path(archived["source_path"], on_date=day)[0], 404)
        self.assert_visibility(current, "2026-11-16", True)
        self.assert_visibility(current, "2026-11-20", True)
        self.assertEqual(self.details("GUIDE-101"), (200, current))
        for term in ("Office A", "Office C"):
            self.assertEqual(self.get("/guides", query=term), (200, []))
        self.assertEqual(self.get("/guides", query="Office B")[1][0]["version"], "2.0")

    def test_archives_require_a_past_utc_date_and_drafts_are_always_excluded(self):
        archived = self.insert_guide(status="archived")
        draft = self.insert_guide(guide_id="DRAFT", status="draft")
        undated_draft = self.insert_guide(
            guide_id="UNDATED-DRAFT", status="draft", effective_from=None
        )
        for day in ("2026-01-01", "2026-11-19", "2026-11-20", "2026-11-21"):
            with self.subTest(day=day):
                self.assert_visibility(archived, day, day < "2026-11-20")
                self.assert_visibility(draft, day, False)
                self.assert_visibility(undated_draft, day, False)
        self.assertEqual(self.get("/guides"), (200, []))
        self.assertEqual(self.details(archived["guide_id"])[0], 404)
        self.assertEqual(self.by_path(archived["source_path"])[0], 404)
        self.clock.now.return_value = datetime(2026, 11, 21, 0, 0, tzinfo=UTC)
        self.assert_visibility(archived, "2026-11-20", True)
        self.clock.now.assert_called_with(UTC)

    def test_default_date_is_recomputed_in_utc_and_explicit_date_overrides_it(self):
        previous = self.insert_guide(version="old", effective_until="2026-11-20")
        next_day = self.insert_guide(version="new", effective_from="2026-11-21")
        self.assertEqual(self.details("STORED"), (200, previous))
        self.clock.now.assert_called_with(UTC)
        self.clock.now.return_value = datetime(2026, 11, 21, 0, 0, tzinfo=UTC)
        self.assertEqual(self.details("STORED"), (200, next_day))
        self.assertEqual(self.get("/guides"), (200, [self.metadata(next_day)]))
        self.assertEqual(self.by_path(next_day["source_path"]), (200, next_day))
        self.assert_visibility(previous, "2026-11-20", True)

    def test_relative_links_can_be_resolved_using_source_path_and_same_date(self):
        self.populate()
        referring = self.details("GUIDE-101")[1]
        self.assertIn(
            "[after-hours procedure](after-hours-support.md)", referring["content_markdown"]
        )
        link = urlsplit("after-hours-support.md#after-hours")
        resolved = posixpath.normpath(
            posixpath.join(posixpath.dirname(referring["source_path"]), unquote(link.path))
        )
        target = self.by_path(resolved, on_date="2026-11-20")
        self.assertEqual(target[0], 200)
        self.assertEqual(target[1]["guide_id"], "GUIDE-103")
        self.assertEqual(target, self.details("GUIDE-103", on_date="2026-11-20"))
        self.assertEqual(self.by_path(resolved, on_date="2026-09-30")[0], 404)
        # Unknown or unnormalized paths never trigger filesystem access or redirection.
        for path in ("/etc/passwd", "../secret.md", "guides/current/../missing.md"):
            self.assertEqual(self.by_path(path), (404, {"detail": "Guide not found"}))

    def test_empty_storage_and_unknown_ids_and_paths(self):
        self.assertEqual(self.get("/guides"), (200, []))
        self.assertEqual(self.details("MISSING"), (404, {"detail": "Guide not found"}))
        self.assertEqual(self.by_path("guides/missing.md"), (404, {"detail": "Guide not found"}))
        self.assertIsNone(get_guide("MISSING", date(2026, 11, 20)))
        self.assertIsNone(get_guide_by_path("missing.md", date(2026, 11, 20)))
        self.assertEqual(list_guides(date(2026, 11, 20)), [])

    def test_identifiers_and_paths_are_exact_case_sensitive_and_not_trimmed(self):
        upper = self.insert_guide(guide_id="CASE", source_path="guides/CASE.md")
        lower = self.insert_guide(guide_id="case", source_path="guides/case.md")
        for record in (upper, lower):
            self.assertEqual(self.details(record["guide_id"]), (200, record))
            self.assertEqual(self.by_path(record["source_path"]), (200, record))
        for value in ("Case", " CASE", "CASE ", "' OR 1=1 --"):
            self.assertEqual(self.details(value)[0], 404)
        for value in ("guides/Case.md", " guides/CASE.md", "guides/CASE.md ", "%_!"):
            self.assertEqual(self.by_path(value)[0], 404)

    def test_reads_reflect_stored_content_and_status_changes(self):
        record = self.insert_guide()
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("UPDATE support_guides SET content_markdown = 'New body'")
        self.assertEqual(self.details("STORED"), (200, record | {"content_markdown": "New body"}))
        self.assertEqual(self.get("/guides", query="New body"), (200, [self.metadata(record)]))
        self.assertEqual(self.get("/guides", query="Markdown"), (200, []))
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("UPDATE support_guides SET status = 'archived'")
        self.assert_visibility(record, "2026-11-20", False)

    def test_invalid_parameters_return_422(self):
        for path, parameters in (
            ("/guides", {"on_date": "not-a-date"}),
            ("/guides/STORED", {"on_date": "2026-02-30"}),
            ("/guides/by-path", {"source_path": "guides/a.md", "on_date": "yesterday"}),
            ("/guides/" + "x" * 65, {}),
            ("/guides/by-path", {}),
            ("/guides/by-path", {"source_path": ""}),
            ("/guides/by-path", {"source_path": "x" * 513}),
        ):
            with self.subTest(path=path, parameters=parameters):
                status, body = self.get(path, **parameters)
                self.assertEqual(status, 422)
                self.assertIsInstance(body["detail"], list)

    def test_database_failures_are_sanitized_and_recover(self):
        record = self.insert_guide()
        paths = ("/guides", "/guides/STORED", "/guides/by-path?source_path=guides/STORED-1.0.md")
        for error in (
            pymysql.OperationalError(2003, "private-host secret-password"),
            OSError("private-host secret-password"),
            KeyError("DB_PASSWORD"),
            ValueError("private-port"),
        ):
            with patch("app.guides.connect_database", side_effect=error):
                for path in paths:
                    self.assertEqual(self.get(path), (503, {"detail": "Database unavailable"}))
        self.assertEqual(self.details("STORED"), (200, record))
        with connect_database() as connection, connection.cursor() as cursor:
            cursor.execute("DROP TABLE support_guides")
        for path in paths:
            self.assertEqual(self.get(path), (503, {"detail": "Database unavailable"}))
        drop_database_tables()
        initialise_schema()
        self.assertEqual(self.get("/guides"), (200, []))

    def test_openapi_documents_content_metadata_date_and_errors(self):
        status, schema = self.get("/openapi.json")
        self.assertEqual(status, 200)
        metadata = schema["components"]["schemas"]["GuideMetadata"]["properties"]
        self.assertEqual(
            set(metadata),
            {
                "guide_id",
                "version",
                "title",
                "status",
                "effective_from",
                "effective_until",
                "updated",
                "source_path",
            },
        )
        self.assertEqual(metadata["status"]["enum"], ["published", "archived"])
        self.assertIn("content_markdown", schema["components"]["schemas"]["Guide"]["properties"])
        for path in ("/guides", "/guides/{guide_id}", "/guides/by-path"):
            operation = schema["paths"][path]["get"]
            parameter = next(p for p in operation["parameters"] if p["name"] == "on_date")
            self.assertIn("UTC", parameter["description"])
            self.assertFalse(parameter["required"])
            for code in ("200", "422", "503"):
                self.assertIn("application/json", operation["responses"][code]["content"])
            if path != "/guides":
                self.assertIn("404", operation["responses"])


if __name__ == "__main__":
    unittest.main()
