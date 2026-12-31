# Prevue

Modular monorepo with a Next.js frontend and a NestJS backend.

## Structure

- `apps/web` — Next.js frontend
- `apps/api` — NestJS REST API
- `packages` — reserved for shared code
- `docs` — project documentation

## Requirements

- Node.js 24.15 or newer
- pnpm 12 or newer

## Setup

```bash
pnpm install
```

## Run

From the repository root:

```bash
pnpm dev
```

Independently:

```bash
pnpm dev:web
pnpm dev:api
```

- Web: http://localhost:3100
- API health: http://localhost:3101/health

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm format:check
```
