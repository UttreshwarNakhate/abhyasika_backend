# Abhyasika Backend

Express 5 + TypeScript + Prisma 7 (pg driver adapter) + PostgreSQL. Modular monolith.
Design decisions: [docs/phase-0-architecture-review.md](docs/phase-0-architecture-review.md).

## Requirements

- Node.js 26 (see `.node-version`)
- PostgreSQL 15+ locally (production: Supabase, CI: PostgreSQL 17)

## Setup

```bash
npm ci
cp .env.example .env            # set DATABASE_URL / DIRECT_URL
cp .env.test.example .env.test  # a separate database whose name ends in _test
createdb abhyasika              # or via pgAdmin
npm run db:migrate:deploy
npm run dev                     # http://localhost:4000, docs at /docs
```

The Prisma client is generated into `src/generated/` (git-ignored) on `npm install`/`npm ci` and on `npm run build`.
Run `npm run db:generate` after changing `prisma/schema.prisma`.

npm 11 only runs install scripts for packages listed in `allowScripts` in `package.json`
(`prisma`, `@prisma/engines`, `esbuild`). `@scarf/scarf` (swagger-ui install telemetry) is denied on purpose.

## Logging in (development)

1. Create the first admin. This is the only way to get the admin role; no API can assign it:
   `npm run admin:grant -- 9876543210 "Your Name"` (production: `npm run admin:grant:prod -- …` in the Render shell).
2. `POST /api/v1/auth/otp/request` with `{ "phone": "9876543210" }`. With `OTP_PROVIDER=console` the code is printed in the
   server log as `[DEV OTP] code for +919876543210: 123456`. The server refuses to start in production with `console`.
3. `POST /api/v1/auth/otp/verify` with `{ phone, code }` returns `accessToken` (15 min) and `refreshToken` (30 days).
   Use `Authorization: Bearer <accessToken>`, or the Authorize button in Swagger at `/docs`.
4. `POST /api/v1/auth/refresh` with `{ refreshToken }` returns a new pair. **Each refresh token works once.** Reusing one
   revokes the whole login, so clients must never refresh in parallel (queue requests behind one refresh).

OTP limits (env-configurable): 5-minute expiry, 5 wrong attempts per code, 30-second resend cooldown, 5 codes per phone and
30 per IP per hour. All limits are stored in PostgreSQL, so they hold across restarts and instances.

## Scripts

| Script | Purpose |
|---|---|
| `dev` | Watch mode with tsx |
| `build` / `start` | Generate Prisma client, compile to `dist/`, run compiled server |
| `lint`, `typecheck` | Type-aware ESLint, `tsc --noEmit` |
| `test:unit` | No database needed |
| `test:int` | **Drops and recreates** the `_test` database from `.env.test`, applies migrations, runs DB tests |
| `db:migrate:create` | New migration without applying it, so hand-written SQL can be added |
| `db:migrate:dev` | Apply/create migrations in development |
| `db:migrate:deploy` | Apply pending migrations (CI, production). Never use `prisma db push`. |
| `admin:grant` | Grant the admin role to a phone number (creates the account if needed; audited) |

## Conventions

- **Surfaces:** one router per client in `src/routes/`: `auth.ts` (login + `/me`), `admin.ts`, `vendor.ts` (`/owner`), `public.ts` (catalogue, no login), then `student.ts`. The surface
  router applies `authenticate` + `requireRole(...)` once for everything it mounts.
- **Layers per domain module** (`src/modules/<domain>/`):
  `x.<surface>.routes.ts` → `x.<surface>.controller.ts` → `x.service.ts` → `x.repository.ts`, plus `x.schema.ts` (Zod).
  Routes and controllers are per surface (admin/vendor/student). Services and repositories are shared, so business rules exist
  once. Routes use `DocumentedRouter`, which registers each route in Express and Swagger from the same Zod schemas.
- **Services** receive a `RequestContext` (actor, request id, IP) explicitly, set `createdBy`/`updatedBy`, and write
  `audit_logs` in the same transaction as the change.
- **Validation:** `router.post(path, ...validated({ params, query, body }, handler))`. The handler receives a request typed from the schemas.
- **Errors:** throw `new AppError('CODE', { message?, details? })`. Codes and their HTTP status live in
  `src/shared/errors/error-codes.ts`. Any other error becomes a generic 500. Internal messages never reach clients.
- **Responses:** `{ data }`, `{ data, meta }` for pages, `{ error: { code, message, details?, requestId } }`.
- **Money:** BigInt paise in the database, integers in JSON (`bigintJsonReplacer` fails loudly outside the safe range).
- **Migrations:** Prisma cannot express exclusion constraints or partial indexes. Create those with `db:migrate:create`
  and edit the SQL. Every hand-written object gets an integration test asserting it exists.
- **Infra endpoints:** `/health/live` (process up) and `/health/ready` (DB reachable) sit outside `/api/v1`.

## Windows note

Run tests from PowerShell or the VS Code terminal. Under Git Bash, a lowercase drive letter in the working directory makes
Vitest load twice (`Cannot read properties of undefined (reading 'config')`).
