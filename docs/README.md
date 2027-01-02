# Prevue documentation

This folder holds project documentation. Application source lives in `apps/web` and `apps/api`.

## Foundation

- Frontend: Next.js on `http://localhost:3100`
- Backend: NestJS REST API on `http://localhost:3101`
- Health check: `GET http://localhost:3101/health`
- Metrics: `GET http://localhost:3101/metrics`
- OpenAPI: `GET http://localhost:3101/openapi.json`
- Owner: `GET http://localhost:3101/owner`
- API contract, migrations, backup, retention and tests: `apps/api/README.md`
- Package manager: pnpm workspace
- Product flow: enter a URL, run a scan, review findings and evidence, export a report

Copy `.env.example` to `.env` in each app when local overrides are needed. Do not commit `.env` files.

Public HTTPS demo preparation: `docs/deployment.md`.
