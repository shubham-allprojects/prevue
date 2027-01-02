# Prevue web

Next.js frontend for Prevue.

```bash
pnpm --filter @prevue/web dev
```

The development server listens on http://localhost:3100.

## Environment

Copy `.env.example` to `.env` if `.env` is missing. The start script does this for you.

| Variable              | Default                 | Meaning                                      |
| --------------------- | ----------------------- | -------------------------------------------- |
| `PORT`                | `3100`                  | Port for the Next.js server.                 |
| `HOSTNAME`            | `localhost`             | Address the Next.js server binds to.         |
| `NEXT_PUBLIC_API_URL` | `http://localhost:3101` | API origin the server uses. No secrets here. |

The browser calls `/backend`, which Next.js forwards to that API origin.

The AI Advanced Scan card follows `GET /owner`. When the API reports `aiScanEnabled: false`, the card stays visible, the button is disabled, and hovering the card shows why. Scan again and Retry Scan on an AI scan are disabled the same way.

New scans run in every Playwright browser that can actually launch. The home form does not offer a browser choice.

## Supported browsers

Prevue only answers requests from the computer it runs on. Desktop browsers are the supported set. The main journeys are also checked in mobile Chrome and mobile Safari.

| Browser       | Minimum version | Playwright project |
| ------------- | --------------- | ------------------ |
| Chrome        | 116             | `chromium`         |
| Edge          | 116             | `chromium`         |
| Firefox       | 128             | `firefox`          |
| Safari        | 17.4            | `webkit`           |
| Mobile Chrome | 116             | `mobile-chrome`    |
| Mobile Safari | 17.4            | `mobile-safari`    |

The minimums come from `AbortSignal.any` (Chrome, Edge and Safari) and Tailwind CSS 4 (Firefox).
`browserslist` in `package.json` holds the same versions. Playwright tests the current version of
each engine, not the minimum versions.

## Tests

Run these from `apps/web`. None of them use the real API, the database or OpenAI.

| What                     | Command                | Notes                                                                                             |
| ------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------- |
| Unit and component tests | `pnpm test`            | Vitest. Files named `*.test.*` next to the code.                                                  |
| One test file            | `pnpm test lib/api`    | Any part of the path.                                                                             |
| E2E tests                | `pnpm test:e2e`        | Chromium, with the mock API in `e2e/mock-api.ts`.                                                 |
| One E2E file             | `pnpm test:e2e export` | Any part of the file name.                                                                        |
| E2E in all browsers      | `pnpm test:e2e:all`    | Desktop Chromium, Firefox and WebKit, plus mobile Chrome and mobile Safari for the main journeys. |
| Accessibility checks     | `pnpm test:a11y`       | axe, WCAG 2.2 AA, light and dark theme.                                                           |
| Visual layout checks     | `pnpm test:visual`     | Chromium screenshots of the main pages and dialogs.                                               |
| Core Web Vitals          | `pnpm test:vitals`     | Needs `pnpm build` first. See below.                                                              |
| First-load JavaScript    | `pnpm check:bundle`    | Needs `pnpm build` first. Limit: 200 KB gzip each. Compares with the last saved release.          |

Install the browsers once:

```bash
pnpm exec playwright install chromium firefox webkit
```

The E2E tests use ports 3110 and 3111.

### Visual layout checks

`pnpm test:visual` compares Chromium screenshots of the home page, the recycle bin, and the shared
confirmation dialogs. The first run writes the expected images next to `e2e/visual.spec.ts`. After an
intentional layout change, update them with `pnpm exec playwright test --project=chromium visual --update-snapshots`.

### Accessibility checks

`e2e/accessibility.spec.ts` checks the main pages, the URL error, the filters, the export menu, the
finding panel and the AI scan confirmation. `e2e/keyboard-journeys.spec.ts` walks the home page,
scan, filters, finding panel, export menu, recycle bin and theme controls with the keyboard.
Automated checks find only some accessibility problems. Screen reader names are also checked from
the accessibility tree of those same journeys.

### Core Web Vitals

Prevue records LCP, CLS and INP from real visits in this browser and keeps the last 200 visits in
`localStorage` under `prevue-web-vitals`. After each visit it writes the 75th percentile of those
visits, grouped by page and by mobile or desktop, to `prevue-web-vitals-p75`. Nothing is sent off
this computer.

`pnpm test:vitals` opens the production build with the mock API. For each page it repeats the visit
five times and prints the 75th percentile of LCP, CLS, INP and first-load scripts. It does that on
desktop, on a phone viewport, and on a phone with 4x CPU slowdown and Slow 4G. Desktop and phone
runs fail above Google's "good" limits: LCP 2.5 s, CLS 0.1 and INP 200 ms. The slowed run is
measured and printed. INP is the slowest interaction in each visit. The same command also records
long tasks and checks that heap size does not keep growing across the main journeys.

Stop Prevue first. The mock API needs port 3101, and the command stops with an error if the port is
in use.

### Bundle comparison

`pnpm check:bundle` prints shared JavaScript and each page, then compares those sizes with
`bundle-baseline.json`. A rise of 10 KB gzip or 5% fails the check so the increase can be
investigated. After an accepted release build, save the new sizes with
`pnpm check:bundle:save`.

## Formatting

`pnpm format` formats the source files and `pnpm format:check` only checks them. Generated files,
such as `lib/cn-tables.ts`, are listed in `.prettierignore`.
