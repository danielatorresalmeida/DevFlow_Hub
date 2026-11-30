# DevFlow Hub

A collaborative workspace for managing projects, tasks, teams and tracked work time.

[Português](docs/README.pt.md) · [Local demo](docs/DEMO.md) · [Development history](LOG.md)

## Application preview

| Dashboard | Project | Tasks |
|---|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Project management](docs/screenshots/project.png) | ![Task management](docs/screenshots/task.png) |

Real screenshots from the September 2026 local PostgreSQL demonstration; not a live deployment.

## Features

- JWT authentication and protected routes.
- Project and task management with team memberships, role-based permissions and ownership transfer.
- Personal task timers and tracked work time.
- PostgreSQL persistence and an authenticated dashboard.
- On the workspace candidate, project/task document panels support text notes, search, permission-aware CRUD and attachment metadata. The latest development candidate adds bounded local file upload and authenticated downloads. The latest revision adds authorised attachment deletion, PostgreSQL-backed deferred cleanup (including cascades) and managed-storage quotas. Managed-file reconciliation and process-local request limits are implemented on the latest candidate. File transfers are disabled by default; local trusted testing or a loopback ClamAV daemon must be configured explicitly. Real antivirus validation, temporary-file recovery, reverse-proxy limits and public-deployment review remain outstanding.

## Architecture

```text
React + TypeScript + Vite
          | HTTP / JSON / JWT
Spring Boot REST API (Java 21)
          |                 |
     PostgreSQL       Local object storage
```

The backend enforces access control; frontend visibility is not an authorization boundary. System roles and project memberships are distinct. See [architecture and access rules](docs/architecture/project-access-control.md), [permissions](docs/architecture/project-access-permission-matrix.md), [document policy](docs/architecture/document-authorization.md) and [API endpoint inventory](docs/architecture/project-access-endpoint-inventory.md).

Exact frontend dependency versions are recorded in [package-lock.json](frontend/package-lock.json).

## Quick start

### Prerequisites

- Java 21
- PostgreSQL
- Node.js `>=22.22.0`
- npm

For the reproducible interview setup, follow **[Local demo and walkthrough](docs/DEMO.md)**. The steps below describe a normal schema-only installation.

### 1. Create the database

Create a PostgreSQL database named:

```text
devflow_hub
```

Run the installation script from the repository root:

```powershell
psql -U postgres -d devflow_hub -v ON_ERROR_STOP=1 -f database/devflow_hub.sql
```

The same script can be opened and executed through pgAdmin Query Tool.

Database documentation:

- [`database/README.md`](database/README.md)

### 2. Configure the backend

Example PowerShell configuration:

```powershell
$env:DB_URL = "jdbc:postgresql://localhost:5432/devflow_hub"
$env:DB_USERNAME = "postgres"
$env:DB_PASSWORD = "<local-postgresql-password>"
$env:SHOW_SQL = "false"
$env:JWT_SECRET = "<valid-base64-secret-containing-at-least-32-decoded-bytes>"
$env:JWT_ISSUER = "https://devflow-hub.local"
$env:JWT_EXPIRATION = "PT15M"
$env:OBJECT_STORAGE_PROVIDER = "local"
$env:OBJECT_STORAGE_LOCAL_ROOT_DIRECTORY = ".\data\object-storage"
$env:PORT = "8080"
```

`JWT_SECRET` must be valid Base64 and contain at least 32 bytes after decoding.

#### One-time initial administrator bootstrap

A professional environment should use a dedicated system administrator account rather than promoting a demonstration user or project owner. Before the first start, provide the account through process-level environment variables:

```powershell
$env:DEVFLOW_BOOTSTRAP_ADMIN_ENABLED = "true"
$env:DEVFLOW_BOOTSTRAP_ADMIN_NAME = "DevFlow Administrator"
$env:DEVFLOW_BOOTSTRAP_ADMIN_EMAIL = "admin@example.com"
$env:DEVFLOW_BOOTSTRAP_ADMIN_PASSWORD = "<unique-strong-password>"
```

The password must contain 12 to 64 characters, including uppercase, lowercase, numeric and special characters. The bootstrap refuses to run when an administrator already exists or when the email is already assigned. After the account is created, stop the application and remove the four bootstrap variables before starting it again. Do not commit administrator credentials or production secrets.

Start the backend:

```powershell
Set-Location ".\backend"
.\mvnw.cmd spring-boot:run
```

The API is available at:

```text
http://localhost:8080/api
```

### 3. Install and start the frontend

```powershell
Set-Location ".\frontend" # in a new terminal at the repository root
npm ci
npm run dev
```

The application is available by default at:

```text
http://localhost:5173
```

During local development, requests beginning with `/api` are proxied to `http://localhost:8080`.

For another backend origin, create `frontend/.env.local`:

```text
VITE_API_BASE_URL=https://api.example.com
```

Do not commit `.env.local`.


## Validation

From the repository root, in separate terminals:

```powershell
cd backend
.\mvnw.cmd clean verify
```

```powershell
cd frontend
npm ci
npm run lint
npm run test
npm run build
npm audit
npm audit --omit=dev
```

Verified baseline on 30 November 2026: [GitHub Actions run 191](https://github.com/danielatorresalmeida/DevFlow_Hub/actions/runs/46490028564) at commit `c004318` passed 297 backend tests, 86 frontend tests across 21 files, lint, production build, PostgreSQL integration and Browser QA (Chromium). The browser job captured 22 screens with zero recorded findings and zero page errors. npm audit reported zero known vulnerabilities at the time. This is not a comprehensive security audit or WCAG certification. Subsequent changes, human review and protected-branch integration require their own validation.

For the PostgreSQL walkthrough and scripts see [local demo](docs/DEMO.md). Historical Phase 2 evidence: [validation notes](docs/phase2-validation.md).

## Repository layout

| Directory | Purpose |
|---|---|
| `backend/` | REST API, business logic and automated tests |
| `frontend/` | React application and tests |
| `database/` | PostgreSQL schema, migrations and demo seed |
| `docs/` | Architecture, demo and technical evidence |
| `scripts/` | Local validation and migration scripts |
| `.github/` | Build validation workflows |

Generated build output, installed dependencies and private local configuration are excluded from Git.

## Status and roadmap

The academic submission is preserved by tag `submission-2026-07-30`. Phase 2 ([#53](https://github.com/danielatorresalmeida/DevFlow_Hub/pull/53)) and attachment metadata authorization ([#60](https://github.com/danielatorresalmeida/DevFlow_Hub/pull/60)) are development work pending integration.

Workspace navigation, dashboard, projects, Kanban, documents and attachment lifecycle are implemented in [PR #61](https://github.com/danielatorresalmeida/DevFlow_Hub/pull/61). The latest candidate adds optional planned start and due dates, month/week calendar, project and assignee filters, overdue/unscheduled lists and task creation from a selected day. Reapply database/devflow_hub.sql before starting this revision against an existing PostgreSQL database. Appearance now supports light, dark and system preferences stored locally in the browser, including on the sign-in page. The latest candidate adds a central English (en-GB) / Portuguese (pt-PT) catalogue and a persistent language selector, translated navigation, forms, calendar, documents and membership controls. Unknown API messages fall back to their original text. Next: translation and visual review, isolated public demo. See [release readiness](https://github.com/danielatorresalmeida/DevFlow_Hub/issues/59).

No public deployment is currently claimed.

## Author

Daniela Torres Almeida
