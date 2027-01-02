# Prevue project architecture

Status: approved MVP architecture  
Date: 31 December 2026

Prevue inspects a running web application, executes deterministic browser and API checks, stores evidence, and produces a readiness report. The current repository is a pnpm modular monorepo with a Next.js frontend and a NestJS REST API.

## Current baseline

| Surface     | Location   | Runtime                                                   | Current behavior                                                                                             |
| ----------- | ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Web         | `apps/web` | Next.js 16, React 19, TypeScript, Tailwind CSS, shadcn/ui | URL scan home, scan results, findings, evidence, and report export on `http://localhost:3100`                |
| API         | `apps/api` | NestJS 12, Node.js, TypeScript, REST                      | Scan lifecycle, detection engines, findings, evidence, reports, and `GET /health` on `http://localhost:3101` |
| Shared code | `packages` | reserved                                                  | empty                                                                                                        |
| Docs        | `docs`     | markdown                                                  | architecture and MVP notes                                                                                   |

Development servers bind to localhost. SQLite, Playwright, the scan pipeline, and the product UI are implemented. AI Advanced Scan is optional and runs only when OpenAI is configured. There is no separate finding-analysis API.

## System context

```text
Operator browser
    -> Next.js web (3100)
        -> NestJS REST API (3101)
            -> SQLite via Prisma
            -> local evidence files
            -> Playwright Chromium, Firefox, or WebKit
                -> target application under test
            -> target HTTP APIs
            -> optional AI provider
```

The browser never talks to Playwright, SQLite, or the target application. The NestJS process owns scan execution. Playwright is a library inside that process, not a separate service.

## Runtime topology

- One Next.js app and one NestJS app in the existing monorepo.
- One SQLite database file owned by the API.
- One local evidence directory owned by the API.
- Playwright launched by the API for browser work. New scans from the home form use Chromium. The API can also select Firefox or WebKit.
- No authentication, Redis, Kafka, or Docker requirement.
- AI remains optional and disabled unless configured.

SQLite is the MVP store because Prevue is a local single-operator tool. Evidence binaries stay on disk. The database stores metadata, paths, hashes, and structured results.

## Frontend boundaries

`apps/web` is the operator console. It uses App Router Server Components by default and Client Components only for forms, polling, and interactive review.

| Area         | Responsibility                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| Home         | Accept a URL, start a scan, and show previous scan history                                                    |
| Scan results | Show progress, pause, resume, cancel, findings, evidence, and AI Advanced Scan results when that mode is used |
| Reports      | Download JSON, HTML, and PDF reports for a finished scan                                                      |

The frontend calls only the NestJS REST API. It does not execute checks, write evidence, or open the SQLite file.

## Backend boundaries

`apps/api` is a modular monolith. Each NestJS module owns one responsibility and talks to other modules through exported services, not through extra network hops.

| Module             | Responsibility                                                                      |
| ------------------ | ----------------------------------------------------------------------------------- |
| `health`           | Application, database and storage health, plus local metrics                        |
| `applications`     | Target registration, base URL validation, scan defaults                             |
| `scans`            | Scan lifecycle, configuration snapshot, status, cancellation, re-run                |
| `runner`           | In-process scan orchestration and stage sequencing                                  |
| `discovery`        | Same-origin route crawl and interactive-element inventory                           |
| `browser`          | Playwright session, navigation, UI checks, screenshots, console and network capture |
| `api-verification` | Direct HTTP checks against configured or discovered endpoints                       |
| `cross-layer`      | Correlation of UI actions with observed API calls and outcomes                      |
| `evidence`         | Persist screenshots, logs, request/response captures, and hashes                    |
| `findings`         | Deterministic classification, severity, fingerprinting, and deduplication           |
| `reports`          | Readiness summary generated from stored scan results                                |
| `history`          | Prior scans, re-run comparison, and fix verification                                |
| `ai-scan`          | Optional AI Advanced Scan that explores the target when OpenAI is configured        |

`packages` stays unused until a contract is genuinely shared by web and API.

## Communication

1. The operator uses the Next.js UI.
2. The UI sends REST requests to NestJS for applications, scans, findings, evidence metadata, and reports.
3. NestJS validates input, writes SQLite records, and starts the in-process runner.
4. The runner calls discovery, Playwright, API verification, and cross-layer checks in order.
5. Evidence files are written under the scan evidence directory. Structured results are written through Prisma.
6. The UI polls scan status and reads findings, evidence, and reports from the API.
7. Evidence files are served by the API through controlled download endpoints, not by exposing the filesystem.

Scan progress uses polling for MVP. WebSockets are out of scope.

## Scan execution

A scan is a durable job with a frozen configuration snapshot.

States: `queued` -> `running` -> `paused` | `completed` | `failed` | `cancelled`.

Stage order:

1. Validate the target is reachable.
2. Discover same-origin routes and interactive elements.
3. Execute browser checks on discovered pages.
4. Execute API checks on configured and observed endpoints.
5. Correlate UI actions with API traffic.
6. Classify findings from collected evidence.
7. Generate the readiness report.
8. If this scan is a re-run, compare fingerprints with the parent scan.

The runner executes one scan at a time in MVP. A second launch request is rejected while a scan is `queued`, `running`, or `paused`. Pause waits for a safe checkpoint. Resume continues the same in-process execution. Cancellation stops Playwright work and marks the scan `cancelled` without deleting collected evidence.

There is no external queue. Job state lives in SQLite. After a process restart, Prevue resumes one interrupted scan and marks any other interrupted scans failed. Browser sessions are not restored after a restart.

## Evidence collection

Every finding must point to stored evidence. A finding without evidence is not created.

| Evidence type      | Source                       | Storage                          |
| ------------------ | ---------------------------- | -------------------------------- |
| Screenshot         | Playwright                   | file + DB row                    |
| Console log        | Playwright page events       | file or JSON row                 |
| Network entry      | Playwright request/response  | structured row, bodies truncated |
| Page snapshot      | Discovery and browser stages | structured row                   |
| API exchange       | API verification             | structured row, bodies truncated |
| Correlation record | Cross-layer stage            | structured row                   |

Evidence paths are relative to a configured local directory. Each file stores size, content type, and SHA-256. Secrets, cookies, and authorization headers are redacted before persistence.

## Results storage

Prisma owns schema and migrations. The API reads and writes scan data through Prisma. Public API rate limits use parameterized `node:sqlite` queries against the same database file.

Core entities:

- `AppIdentity`: stored owner name
- `TargetApplication`: name, base URL, optional API base URL, created timestamps
- `Scan`: application, status, config snapshot, parent scan for re-runs, optional AI standard scan, recycle-bin timestamps, `historyAt`, `restoredAt`, started and finished timestamps
- `DiscoveredRoute`: scan, URL, `httpStatus`, title, discovery source
- `DiscoveredElement`: scan, route, role, name, selector hint, interactivity
- `TestResult`: scan, check id, target, outcome (`pass`, `fail`, `error`, `skipped`, `potential_issue`, `untested`)
- `Evidence`: scan, type, path or payload reference, hash, redaction flag
- `Finding`: scan, fingerprint, module, severity, title, status, comparison, evidence links
- `Report`: scan, readiness verdict, payload, generated timestamp
- `AiScanUsage`: optional AI Advanced Scan token and progress counters. Costs are stored as integer USD micros
- `ScanSubmission`: public-demo scan quota rows, kept after scan deletion
- `RateLimitBucket`: public-demo API rate-limit windows that survive restarts
- `FindingFts` and `RouteFts`: SQLite FTS5 tables kept in sync by triggers

SQLite CHECK constraints enforce status, progress, severity, outcome, and related enumerations. Same-scan triggers keep discovered elements, evidence, reruns, and AI standard scans on the matching scan or application. Indexes follow access patterns: scans by application and created time, findings by scan and severity, fingerprints unique per scan for re-run comparison, and quota rows by client IP and created time.

Deletion of an application is blocked while scans exist, or cascades only through an explicit operator action that also removes evidence files. Schema changes go through Prisma migrations. Visible history keeps the newest 30 finished scans by default. Older finished scans move to the recycle bin for 7 days, then Prevue deletes the scan rows and evidence files.

Some API modules stay longer than 400 lines because each file owns one scan stage or detection engine. Splitting those files would scatter the stage sequence without creating a new responsibility. Web source files stay under 250 lines.

## Deterministic checks

MVP findings come from rules, not from model output.

Browser checks:

- unreachable page or non-success document status
- uncaught console error
- failed same-origin request
- broken internal link
- missing document title
- interactive control with no observable result after a safe activation

API checks:

- unreachable endpoint
- unexpected status
- non-JSON response when JSON is required
- missing required field in a configured contract
- response time above the configured timeout

Cross-layer checks:

- UI action that triggers a failed API call
- successful UI confirmation with a failed or missing API mutation
- API success with no corresponding UI update when that update is part of the recorded flow

AI Advanced Scan may add its own findings after reproduction. It does not replace the deterministic checks.

## Security and operating constraints

- No login system. The tool is local and single-operator.
- Target URLs are validated before any request is sent.
- The crawler stays on the registered origin unless an explicit allowlist is added later.
- Destructive actions such as delete, payment, or logout are not auto-activated in MVP.
- Secrets stay in local environment files and are never committed.
- Frontend permission checks are irrelevant because there is no auth; the API still validates every request.

## Out of scope for this architecture

- Authentication and multi-user tenancy
- Microservices, Redis, Kafka, Docker as a runtime requirement
- A browser picker on the home form
- Authenticated target flows
- Visual regression baselines
- CI plugins and hosted execution
- Mandatory AI investigation
