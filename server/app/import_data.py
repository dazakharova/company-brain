"""Admin CLI: python -m app.import_data INPUT_ROOT [--dry-run] [--only customers ...]."""

import argparse
import json
import os
import sys
from pathlib import Path

import pymysql

from app.importing.files import ImportValidationError, read_inputs
from app.importing.models import DATASETS
from app.importing.service import ImportBusyError, ImportSchemaError, import_batch


def print_report(report, *, json_output: bool) -> None:
    result = report.as_dict()
    if json_output:
        print(json.dumps(result, indent=2, ensure_ascii=False, default=str))
        return
    print("Dry run; no data saved." if report.dry_run else "Import committed.")
    for name, counts in result["summary"].items():
        print(
            f"{name}: {counts['inserted']} inserted, {counts['updated']} updated, "
            f"{counts['unchanged']} unchanged, {len(counts['missing_retained'])} missing (retained)"
        )
        for key in counts["missing_retained"]:
            print(f"  Retained: {' / '.join(key)}")
    for update in result["updates"]:
        print(f"Updated fields for {update['dataset']} {' / '.join(update['id'])}:")
        for field, values in update["fields"].items():
            # JSON quoting keeps multiline Markdown and terminal control characters readable.
            print(f"  {field}: {json.dumps(values, ensure_ascii=False, default=str)}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input_root", type=Path, help="directory containing data/ and guides/")
    parser.add_argument(
        "--document-root",
        type=Path,
        default=os.environ.get("COMPANY_BRAIN_DOCUMENT_ROOT"),
        help="persistent PDF root; defaults to COMPANY_BRAIN_DOCUMENT_ROOT, then INPUT_ROOT",
    )
    parser.add_argument("--only", nargs="+", choices=DATASETS, help="default: all five datasets")
    parser.add_argument(
        "--dry-run", action="store_true", help="validate and preview without writing"
    )
    parser.add_argument("--json", action="store_true", help="print a machine-readable result")
    args = parser.parse_args(argv)
    # Canonical parent-first order, independent of the order of --only arguments.
    selected = [name for name in DATASETS if args.only is None or name in args.only]
    try:
        batch = read_inputs(args.input_root, args.document_root or args.input_root, selected)
        report = import_batch(batch, dry_run=args.dry_run)
    except ImportValidationError as exc:
        if args.json:
            print(json.dumps({"errors": exc.errors}, ensure_ascii=False), file=sys.stderr)
        else:
            print("Import rejected; validation errors:", file=sys.stderr)
            for error in exc.errors:
                print(f"  {error}", file=sys.stderr)
        return 2
    except (ImportBusyError, ImportSchemaError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (pymysql.MySQLError, OSError, KeyError, ValueError):
        # Do not print driver exceptions: they may expose SQL, hosts or credentials.
        print(
            "Import failed; check database connectivity, "
            "migrations (python -m app.migrate upgrade), "
            "permissions and constraints. No successful commit was confirmed.",
            file=sys.stderr,
        )
        return 1
    print_report(report, json_output=args.json)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
