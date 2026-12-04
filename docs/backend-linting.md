# Python linting and formatting

The backend is checked and formatted with [Ruff](https://docs.astral.sh/ruff/).
From the repository root, `make backend-install` installs the development tools
in `.venv`, and `make backend-check` runs lint and formatting checks. Use
`make backend-fix` or `make backend-format` to apply changes. Run `make help`
for other shortcuts. The equivalent direct Ruff commands are documented below.
The Makefile selects `.venv/Scripts/python.exe` on Windows and `.venv/bin/python`
on macOS/Linux, so activating the virtual environment is not required for these targets.

Ruff reads the project configuration from `pyproject.toml`. It targets Python
3.11, uses a 100-character line length, and enables pycodestyle, Pyflakes,
isort, flake8-bugbear, pyupgrade, and flake8-simplify rules. Formatting uses
double quotes, spaces for indentation, and Unix-style line endings when the
platform allows.

## Install Ruff

Use Python 3.11 or newer. Run these commands from the repository root to install
the Ruff version pinned in `server/requirements-dev.txt`.

On macOS or Linux:

```sh
python3 -m pip install -r server/requirements-dev.txt
```

On Windows:

```powershell
py -3 -m pip install -r server/requirements-dev.txt
```

Installing Ruff in a virtual environment is recommended.

## Check the Python code

On macOS or Linux:

```sh
python3 -m ruff check .
```

On Windows:

```powershell
py -3 -m ruff check .
```

The check reports lint violations from the rules selected in `pyproject.toml`.
An empty result means no violations were found.

To check only the backend:

```sh
python3 -m ruff check server
```

Use `py -3 -m ruff check server` in PowerShell.

## Apply safe automatic fixes

On macOS or Linux:

```sh
python3 -m ruff check --fix .
```

On Windows:

```powershell
py -3 -m ruff check --fix .
```

Ruff fixes supported violations, such as unused imports and import ordering.
Review the resulting diff before committing.

## Format Python code

Check formatting without changing files:

```sh
python3 -m ruff format --check .
```

Apply formatting:

```sh
python3 -m ruff format .
```

On Windows, replace `python3 -m` with `py -3 -m`.

Formatting should be run after lint fixes. Before committing Python changes,
run both checks:

```sh
python3 -m ruff check .
python3 -m ruff format --check .
```

## Fixing violations

- Fix a reported violation in the source file or run
  `python3 -m ruff check --fix .` for supported fixes.
- Use `python3 -m ruff format .` to normalize code layout.
- Do not add a Ruff rule to the ignore list just to silence a new violation
  unless the team agrees the rule is inappropriate for this codebase.
