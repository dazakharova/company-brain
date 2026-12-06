"""Read and validate the input pack without making any database changes."""

import csv
import json
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

import yaml
from pydantic import ValidationError

from app.importing.models import DATASETS


class ImportValidationError(Exception):
    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__("\n".join(errors))


@dataclass(frozen=True)
class SourceRow:
    values: dict
    location: str


@dataclass(frozen=True)
class ImportBatch:
    rows: dict[str, list[SourceRow]]


def safe_file(root: Path, relative: str) -> Path:
    """Resolve only portable relative paths that remain inside the given root."""
    path = PurePosixPath(relative)
    if (
        "\\" in relative
        or ":" in relative
        or path.is_absolute()
        or any(part in {"", ".", ".."} for part in relative.split("/"))
    ):
        raise ValueError("must be a relative path without empty, '.' or '..' components")
    resolved = (root / relative).resolve(strict=True)
    if not resolved.is_relative_to(root.resolve()) or not resolved.is_file():
        raise ValueError("must reference a regular file inside the configured root")
    return resolved


class UniqueSafeLoader(yaml.SafeLoader):
    """Safe YAML with duplicate front-matter keys rejected, never silently replaced."""

    def construct_mapping(self, node, deep=False):
        mapping = {}
        for key_node, value_node in node.value:
            key = self.construct_object(key_node, deep=deep)
            if not isinstance(key, str) or key in mapping:
                raise ValueError("front matter requires unique string keys")
            mapping[key] = self.construct_object(value_node, deep=deep)
        return mapping


def unique_json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON field: {key}")
        result[key] = value
    return result


def csv_rows(root: Path, source: str, expected: tuple[str, ...]) -> list[SourceRow]:
    path = safe_file(root, source)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        headers = reader.fieldnames or []
        if len(headers) != len(set(headers)) or set(headers) != set(expected):
            raise ValueError(f"expected these unique CSV headers: {', '.join(expected)}")
        rows = []
        for row in reader:
            location = f"{source}: line {reader.line_num}"
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"{location}: number of cells does not match the header")
            rows.append(SourceRow(row, location))
        return rows


def json_rows(root: Path, source: str) -> list[SourceRow]:
    contents = safe_file(root, source).read_text(encoding="utf-8-sig")
    values = json.loads(contents, object_pairs_hook=unique_json_object)
    if not isinstance(values, list):
        raise ValueError("expected a JSON array of ticket objects")
    return [SourceRow(value, f"{source}: item {index}") for index, value in enumerate(values, 1)]


def guide_rows(root: Path) -> tuple[list[SourceRow], list[str]]:
    directory = (root / "guides").resolve(strict=True)
    if not directory.is_relative_to(root.resolve()) or not directory.is_dir():
        raise ValueError("guides must be a directory inside the input root")
    rows, errors = [], []
    paths = sorted(directory.rglob("*.md"))
    if not paths:
        raise ValueError("no Markdown files found under guides/")
    for path in paths:
        source = path.relative_to(root.resolve()).as_posix()
        try:
            text = safe_file(root, source).read_text(encoding="utf-8-sig")
            lines = text.splitlines(keepends=True)
            if not lines or lines[0].strip() != "---":
                raise ValueError("expected YAML front matter between '---' lines")
            end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), None)
            if end is None:
                raise ValueError("front matter is missing its closing '---'")
            metadata = yaml.load("".join(lines[1:end]), Loader=UniqueSafeLoader)
            if not isinstance(metadata, dict) or "id" not in metadata:
                raise ValueError("front matter must be a mapping with an id")
            if {"guide_id", "content_markdown", "source_path"} & metadata.keys():
                raise ValueError("guide_id, content_markdown and source_path are reserved fields")
            metadata["guide_id"] = metadata.pop("id")
            metadata["content_markdown"] = "".join(lines[end + 1 :]).strip("\r\n") + "\n"
            metadata["source_path"] = source
            rows.append(SourceRow(metadata, source))
        except (OSError, UnicodeError, ValueError, yaml.YAMLError) as exc:
            errors.append(f"{source}: {exc}")
    return rows, errors


def read_inputs(source_root: Path, document_root: Path, selected: list[str]) -> ImportBatch:
    """Collect file and row errors across every selected dataset before connecting."""
    source_root = source_root.resolve()
    errors, result = [], {}
    for name in selected:
        dataset = DATASETS[name]
        result[name] = []
        try:
            if name == "guides":
                raw, guide_errors = guide_rows(source_root)
                errors.extend(guide_errors)
            elif name == "tickets":
                raw = json_rows(source_root, dataset.source)
            else:
                raw = csv_rows(source_root, dataset.source, dataset.columns)
        except (OSError, UnicodeError, ValueError, csv.Error) as exc:
            errors.append(f"{dataset.source}: {exc}")
            continue

        keys = set()
        for row in raw:
            try:
                values = dataset.model.model_validate(row.values).model_dump()
                key = dataset.key(values)
                if key in keys:
                    errors.append(f"{row.location}: duplicate ID {' / '.join(key)}")
                    continue
                keys.add(key)
                if name == "agreements":
                    relative = values["pdf_path"]
                    if PurePosixPath(relative).suffix.lower() != ".pdf":
                        raise ValueError("pdf_path must end in .pdf")
                    path = safe_file(document_root, relative)
                    with path.open("rb") as pdf:
                        if pdf.read(5) != b"%PDF-":
                            raise ValueError("referenced file does not have a PDF signature")
                result[name].append(SourceRow(values, row.location))
            except ValidationError as exc:
                for error in exc.errors(include_input=False, include_url=False):
                    field = ".".join(str(part) for part in error["loc"]) or "record"
                    errors.append(f"{row.location}: {field}: {error['msg']}")
            except (OSError, ValueError) as exc:
                errors.append(f"{row.location}: pdf_path: {exc}")
    if errors:
        raise ImportValidationError(errors)
    return ImportBatch(result)
