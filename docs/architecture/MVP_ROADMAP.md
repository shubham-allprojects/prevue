# Prevue MVP roadmap

Status: approved MVP scope  
Window: 31 December 2026 to 11 January 2027

This roadmap implements the architecture in `docs/architecture/PROJECT_ARCHITECTURE.md`. It sequences work so later modules consume earlier stored results. AI stays optional. Authentication, Redis, Kafka, and Docker are not required.

## MVP outcome

By 11 January 2027 an operator can:

1. Enter a URL and start a scan.
2. Watch scan progress, including pause, resume, and cancel.
3. Discover routes and interactive elements.
4. Run supported browser, API, accessibility, performance, security, and cross-layer checks.
5. Review evidence-backed findings.
6. Export a JSON or HTML report.
7. Re-run the scan to verify fixes.

The product is usable without an AI provider.

## Core workflows

### 1. Register a target application

The operator enters a name and base URL, and optionally an API base URL. The API validates the URL, stores the application, and shows it in the application list. Unreachable URLs may be saved, but a scan cannot start until the target responds.

### 2. Configure and launch a scan

The operator sets crawl limits, timeouts, and enabled check groups. Launch creates a scan with a frozen config snapshot and status `queued`, then `running`. The UI shows stage progress. A second scan cannot start while one is running.

### 3. Discover routes and interactive elements

Playwright opens the base URL, records same-origin links, and inventories visible interactive elements. Discovery stops at configured page and depth limits. Results are stored before checks begin.

### 4. Execute supported checks

The runner executes browser checks, then direct API checks, then cross-layer correlation. Each check writes a `TestResult`. Failures and errors continue the scan unless the target becomes unreachable.

### 5. Collect evidence and classify findings

Failed or error checks attach screenshots, console output, network entries, or API exchanges. Findings are classified by rule, severity, and fingerprint. Duplicate fingerprints in the same scan collapse to one finding with multiple evidence links.

### 6. Review results and generate a readiness report

The operator reviews findings by severity and module, opens evidence, and reads a generated report with pass/fail counts, blocking findings, and a readiness verdict: `ready`, `ready_with_warnings`, or `not_ready`.

### 7. Re-run scans to verify fixes

A re-run copies the parent configuration, executes the same pipeline, and compares fingerprints. Findings are marked `resolved`, `unchanged`, or `new`. The report includes that comparison.

## Essential MVP versus optional work

### Essential by 11 January 2027

- Application registration and list/detail views
- Scan configuration, launch, status, cancel, and re-run
- Same-origin route and element discovery with hard limits
- Playwright Chromium execution from the API
- Browser checks: page status, console errors, failed requests, broken internal links, missing title, inert safe controls
- API checks: reachability, status, JSON parse, timeout, configured required fields
- Cross-layer checks for failed API calls during recorded UI navigation
- Evidence storage and retrieval
- Deterministic finding classification and severity
- Scan history, finding review, readiness report, and re-run comparison
- SQLite schema, Prisma migrations, and local evidence directory
- Loading, empty, error, and success states on the operator screens

### Optional after the essential path works

- AI investigation notes
- Extra browsers
- Authenticated target sessions
- Visual screenshot comparison
- Accessibility scoring beyond the deterministic checks above
- OpenAPI import beyond a small configured contract
- PDF export
- CI execution
- Concurrent scans

If time remains before 11 January, add optional work only after the essential workflows pass end to end.

## Dependency order

Implementation follows this order. A later item does not start until the earlier stored contract exists.

1. Prisma, SQLite, and application CRUD
2. Scan records, config snapshot, and status API
3. Evidence directory, redaction, and file metadata
4. In-process runner with stage status and cancellation
5. Playwright session and discovery persistence
6. Browser checks and browser evidence
7. API verification against configured and observed endpoints
8. Cross-layer correlation
9. Finding classification, fingerprinting, and review UI
10. Readiness report and scan history
11. Re-run comparison
12. Optional AI investigation behind a disabled-by-default flag

Frontend screens can be built against each completed API contract, but the UI cannot claim a workflow is done until the backend stage stores real results.

## Calendar

| Dates   | Focus                              | Exit criterion                                                                              |
| ------- | ---------------------------------- | ------------------------------------------------------------------------------------------- |
| 31 Dec  | Architecture only                  | These two documents exist; no product code yet                                              |
| 1-2 Jan | Persistence and applications       | Create, list, and open a target from UI and API                                             |
| 3 Jan   | Scan lifecycle and runner skeleton | Launch, poll, cancel, and persist stage status                                              |
| 4-5 Jan | Playwright discovery               | Stored routes and elements for a local target                                               |
| 6 Jan   | Browser checks and evidence        | Failed page checks produce screenshots and findings                                         |
| 7 Jan   | API verification                   | Direct endpoint checks store request/response evidence                                      |
| 8 Jan   | Cross-layer and classification     | UI/API mismatches become fingerprinted findings                                             |
| 9 Jan   | Reports, history, re-run           | Report verdict and resolved/unchanged/new comparison                                        |
| 10 Jan  | Operator UI completeness           | Empty, loading, error, and review flows work in the browser                                 |
| 11 Jan  | Verification and freeze            | End-to-end scan of a sample target; optional AI only if the essential path is already green |

## Check catalog frozen for MVP

Browser:

- `page.unreachable`
- `page.http_error`
- `page.missing_title`
- `console.error`
- `network.request_failed`
- `link.internal_broken`
- `control.no_observable_result`

API:

- `api.unreachable`
- `api.unexpected_status`
- `api.invalid_json`
- `api.missing_required_field`
- `api.timeout`

Cross-layer:

- `flow.ui_action_api_failed`
- `flow.ui_success_api_failed`
- `flow.api_success_ui_unchanged`

New check IDs are not added during MVP unless a listed workflow cannot be completed without them.

## Readiness verdict rules

- `not_ready`: any `critical` or `high` finding remains open
- `ready_with_warnings`: no `critical` or `high` findings, but `medium` or `low` findings remain
- `ready`: no open findings from the MVP check catalog

A scan that fails before checks run does not produce a `ready` verdict.

## Verification required before calling MVP complete

- Register a target and launch a scan from the UI
- Discovery stores at least one route for a reachable sample app
- A forced browser failure creates a finding with screenshot evidence
- A forced API failure creates a finding with request/response evidence
- The report verdict matches stored findings
- A re-run after a fix marks the previous fingerprint `resolved`
- Typecheck, lint, and production builds succeed for web and API
- AI remains unused unless explicitly configured

## Non-goals for this window

- User accounts, roles, or hosted multi-tenant operation
- Distributed workers or an external job broker
- Claiming full WCAG, performance, or security certification of the target application
- Replacing deterministic findings with model-generated bugs
