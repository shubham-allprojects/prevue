# Prevue documentation

This folder holds project documentation. Application source lives in `apps/web` and `apps/api`.

## Foundation

- Frontend: Next.js on `http://localhost:3100`
- Backend: NestJS REST API on `http://localhost:3101`
- Health check: `GET http://localhost:3101/health`
- Package manager: pnpm workspace

Copy `.env.example` to `.env` in each app when local overrides are needed. Do not commit `.env` files.
