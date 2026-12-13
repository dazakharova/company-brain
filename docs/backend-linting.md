# Python linting and formatting

[Ruff](https://docs.astral.sh/ruff/) checks and formats the backend. Run from the
repository root:

```sh
make backend-install
make backend-check
```

The install target creates `.venv` and installs pinned backend/development
requirements. Make selects its interpreter on macOS, Linux, and Windows;
activation is unnecessary.

| Command | Action |
| --- | --- |
| `make backend-lint` | Check lint rules |
| `make backend-format-check` | Check formatting |
| `make backend-fix` | Apply supported safe lint fixes |
| `make backend-format` | Format Python files |

Review fixes before committing, then run `make backend-check` again. Fix
violations in the source; agree with the team before disabling a rule.

## Without Make

With Python 3.11+, create a virtual environment and use its interpreter:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r server/requirements.txt -r server/requirements-dev.txt
.venv/bin/python -m ruff check .
.venv/bin/python -m ruff format --check .
```

On Windows, create the environment with `py -3 -m venv .venv` and use
`.venv/Scripts/python.exe` for subsequent commands. Add `--fix` to `ruff check`
to apply safe fixes; remove `--check` from `ruff format` to format files. Format
after lint fixes.

Configuration lives in [`pyproject.toml`](../pyproject.toml): Python 3.11 target,
100-character lines, and pycodestyle, Pyflakes, isort, bugbear, pyupgrade, and
simplify rules. It uses double quotes, spaces, and automatic line-ending detection.
