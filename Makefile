# Run from the repository root. Machine-specific settings belong in Makefile.local.
.DEFAULT_GOAL := help
.PHONY: help env config up stop down status logs db-init db-migrate db-status db-check db-history \
	seed import-preview import \
	backend-install backend-lint backend-fix backend-format backend-format-check \
	backend-check backend-test backend-test-clean smoke client-install client client-dev \
	client-lint client-fix client-test client-ui client-integration check test

-include Makefile.local

API_RUNTIME ?= docker
DOCKER ?= docker
ONLY ?=
DOCUMENT_ROOT ?=
IMPORT_JSON ?= 0

# GNU Make uses Windows PowerShell for recipes on Windows, even when started
# from Command Prompt. macOS/Linux keep their normal POSIX shell.
ifeq ($(OS),Windows_NT)
SHELL := powershell.exe
.SHELLFLAGS := -NoProfile -NonInteractive -Command
VENV_PYTHON := .venv/Scripts/python.exe
PYTHON ?= $(if $(wildcard $(VENV_PYTHON)),$(VENV_PYTHON),py)
PYTHON_BOOTSTRAP ?= py
PYTHON_ARGS ?= $(if $(filter py py.exe,$(PYTHON)),-3,)
PYTHON_BOOTSTRAP_ARGS ?= $(if $(filter py py.exe,$(PYTHON_BOOTSTRAP)),-3,)
NPM ?= npm.cmd
quote = '$(subst ','',$(1))'
RUN = $$ErrorActionPreference = 'Stop'; &
EXIT_STATUS = ; exit $$LASTEXITCODE
else
VENV_PYTHON := .venv/bin/python
PYTHON ?= $(if $(wildcard $(VENV_PYTHON)),$(VENV_PYTHON),python3)
PYTHON_BOOTSTRAP ?= python3
PYTHON_ARGS ?=
PYTHON_BOOTSTRAP_ARGS ?=
NPM ?= npm
quote = '$(subst ','"'"',$(1))'
RUN =
EXIT_STATUS =
endif

PYTHON_COMMAND = $(RUN) $(call quote,$(PYTHON)) $(PYTHON_ARGS)
BOOTSTRAP_COMMAND = $(RUN) $(call quote,$(PYTHON_BOOTSTRAP)) $(PYTHON_BOOTSTRAP_ARGS)
COMPOSE = $(RUN) $(call quote,$(DOCKER)) compose
STORAGE_COMPOSE = $(COMPOSE) -f compose.storage-test.yaml
NPM_CLIENT = $(RUN) $(call quote,$(NPM)) --prefix client

ifeq ($(API_RUNTIME),docker)
BATCH ?= /imports
API_RUN = $(COMPOSE) exec -T api python
else ifeq ($(API_RUNTIME),native)
BATCH ?= sample-data
ifeq ($(OS),Windows_NT)
API_RUN = $$env:PYTHONPATH = $(call quote,$(CURDIR)/server); $(PYTHON_COMMAND)
else
API_RUN = PYTHONPATH=$(call quote,$(CURDIR)/server) $(PYTHON_COMMAND)
endif
else
$(error API_RUNTIME must be docker or native)
endif

IMPORT_ARGS = $(call quote,$(BATCH)) \
	$(if $(strip $(DOCUMENT_ROOT)),--document-root $(call quote,$(DOCUMENT_ROOT))) \
	$(if $(strip $(ONLY)),--only $(foreach dataset,$(ONLY),$(call quote,$(dataset)))) \
	$(if $(filter 1 true,$(IMPORT_JSON)),--json)

help: ## Show commands and configurable import options (default target)
ifeq ($(OS),Windows_NT)
	@Write-Output ''; Write-Output 'Company Brain commands (run from the repository root)'; Write-Output ''; Select-String -Path Makefile -Pattern '^[a-z][a-z-]*:.*## ' | ForEach-Object { $$parts = $$_.Line -split ':.*## ', 2; '{0,-23} {1}' -f $$parts[0], $$parts[1] }; Write-Output ''; Write-Output 'Import options: BATCH, ONLY, DOCUMENT_ROOT, IMPORT_JSON'; Write-Output 'API_RUNTIME: docker (default) or native; PYTHON: interpreter path'; Write-Output 'Use Makefile.local for defaults. See docs/data-import.md.'
else
	@printf '\nCompany Brain commands (run from the repository root)\n\n'
	@awk 'BEGIN { FS = ":.*## " } /^[a-z][a-z-]*:.*## / { printf "  %-23s %s\n", $$1, $$2 }' Makefile
	@printf '\nImport options: BATCH=path ONLY="customers laptops" DOCUMENT_ROOT=path IMPORT_JSON=1\n'
	@printf 'API_RUNTIME=docker (default) or native; PYTHON=path/to/python\n'
	@printf 'Use Makefile.local for defaults. See docs/data-import.md.\n\n'
endif

env: ## Create .env from the template only if it does not exist
ifeq ($(OS),Windows_NT)
	@if (Test-Path -LiteralPath '.env') { Write-Output '.env already exists; kept unchanged.' } else { Copy-Item -LiteralPath '.env.example' -Destination '.env' -ErrorAction Stop; Write-Output 'Created .env; configure it before starting services.' }
else
	@if [ -e .env ] || [ -L .env ]; then \
		printf '.env already exists; kept unchanged.\n'; \
	else \
		cp .env.example .env && printf 'Created .env; configure it before starting services.\n'; \
	fi
endif

config: ## Validate Compose settings without printing credentials
	$(COMPOSE) config --quiet$(EXIT_STATUS)

up: ## Build/start the local API and database, then wait for health checks
	$(COMPOSE) up --build --wait --wait-timeout 180$(EXIT_STATUS)

stop: ## Stop local services, keeping containers and data
	$(COMPOSE) stop$(EXIT_STATUS)

down: ## Remove local containers/network, keeping the database volume
	$(COMPOSE) down$(EXIT_STATUS)

status: ## Show local service status
	$(COMPOSE) ps$(EXIT_STATUS)

logs: ## Follow local API and database logs (Ctrl+C to leave)
	$(COMPOSE) logs -f api db$(EXIT_STATUS)

db-init: db-migrate ## Compatibility alias for db-migrate

db-migrate: ## Apply pending Alembic migrations using the selected API runtime
	$(API_RUN) -m app.migrate upgrade$(EXIT_STATUS)

db-status: ## Show the current database revision
	$(API_RUN) -m app.migrate current$(EXIT_STATUS)

db-check: ## Fail if the database has pending migrations
	$(API_RUN) -m app.migrate check$(EXIT_STATUS)

db-history: ## Show the available migration revisions
	$(API_RUN) -m app.migrate history$(EXIT_STATUS)

seed: ## Insert missing fictional development customers
	$(API_RUN) -m app.seed$(EXIT_STATUS)

import-preview: ## Validate and preview the batch without saving
	$(API_RUN) -m app.import_data $(IMPORT_ARGS) --dry-run$(EXIT_STATUS)

import: ## Validate and save the batch in one transaction
	$(API_RUN) -m app.import_data $(IMPORT_ARGS)$(EXIT_STATUS)

backend-install: ## Create .venv if needed and install backend/development dependencies
ifeq ($(OS),Windows_NT)
	@if (-not (Test-Path -LiteralPath '$(VENV_PYTHON)' -PathType Leaf)) { $(BOOTSTRAP_COMMAND) -m venv .venv; if ($$LASTEXITCODE -ne 0) { exit $$LASTEXITCODE } }; $(RUN) $(call quote,$(VENV_PYTHON)) -m pip install -r server/requirements.txt -r server/requirements-dev.txt$(EXIT_STATUS)
else
	@test -x $(call quote,$(VENV_PYTHON)) || $(BOOTSTRAP_COMMAND) -m venv .venv
	$(call quote,$(VENV_PYTHON)) -m pip install -r server/requirements.txt -r server/requirements-dev.txt
endif

backend-lint: ## Check Python lint rules
	$(PYTHON_COMMAND) -m ruff check .$(EXIT_STATUS)

backend-fix: ## Apply safe Python lint fixes
	$(PYTHON_COMMAND) -m ruff check --fix .$(EXIT_STATUS)

backend-format: ## Format Python code
	$(PYTHON_COMMAND) -m ruff format .$(EXIT_STATUS)

backend-format-check: ## Check Python formatting without changing files
	$(PYTHON_COMMAND) -m ruff format --check .$(EXIT_STATUS)

backend-check: backend-lint backend-format-check ## Check Python lint and formatting

backend-test: ## Run isolated MariaDB/API/import tests and clean up their stack
ifeq ($(OS),Windows_NT)
	@$$ErrorActionPreference = 'Stop'; $$testExit = 1; $$cleanupExit = 1; try { $(STORAGE_COMPOSE) up --build --abort-on-container-exit --exit-code-from test; $$testExit = $$LASTEXITCODE } finally { $(STORAGE_COMPOSE) down; $$cleanupExit = $$LASTEXITCODE }; if ($$testExit -ne 0) { exit $$testExit }; exit $$cleanupExit
else
	@status=0; \
	$(STORAGE_COMPOSE) up --build --abort-on-container-exit --exit-code-from test || status=$$?; \
	$(STORAGE_COMPOSE) down || exit $$?; \
	exit $$status
endif

backend-test-clean: ## Remove the isolated test stack after an interrupted test run
	$(STORAGE_COMPOSE) down$(EXIT_STATUS)

smoke: ## Check the running development API/database without changing data
	$(PYTHON_COMMAND) -m unittest discover -s server/tests -v$(EXIT_STATUS)

client-install: ## Install pinned Electron/client dependencies
	$(NPM_CLIENT) ci$(EXIT_STATUS)

client: ## Open the Electron app (requires a graphical desktop)
	$(NPM_CLIENT) start$(EXIT_STATUS)

client-dev: ## Open Electron with Developer Tools
	$(NPM_CLIENT) run dev$(EXIT_STATUS)

client-lint: ## Check client JavaScript lint rules
	$(NPM_CLIENT) run lint$(EXIT_STATUS)

client-fix: ## Apply client JavaScript lint fixes
	$(NPM_CLIENT) run lint:fix$(EXIT_STATUS)

client-test: ## Run client configuration and HTTP transport tests
	$(NPM_CLIENT) test$(EXIT_STATUS)

client-ui: ## Check Electron against the running, seeded development API
	$(NPM_CLIENT) run test:ui$(EXIT_STATUS)

client-integration: ## Run Electron/API/database tests in their disposable stack
	$(NPM_CLIENT) run test:integration$(EXIT_STATUS)

check: backend-check client-lint client-test ## Run lint, formatting and client unit checks

test: backend-test client-test ## Run backend integration and client unit tests
