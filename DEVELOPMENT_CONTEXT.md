# Abhyasika Backend — Development Context (handover file)

Last reviewed: **2026-12-05** · Scope: Backend V1 only · Read this first when resuming work.

This file captures *where development stands*: what is built, how it was built, what differs from the
latest requirements (the "UPDATED V1" master prompt), and what comes next. Detailed design lives in the
docs linked below; this file does not repeat them.

---

## 1. Source documents

| Document | Location | Notes |
|---|---|---|
| Table inventory | `../table.md` (i.e. `d:\learning\table.md`) | File is named **`table.md`**, not `tables.md`, and sits in the **parent** folder. 13 tables + 13 open decisions. |
| Requirements PDF | `../DOC-20261005-WA0001.pdf` | A requirements *template*; most business rules are "TBD". |
| Phase 0 architecture review | [docs/phase-0-architecture-review.md](docs/phase-0-architecture-review.md) | Requirements, conflicts C1–C13, business questions **B1–B26 [PCC]**, ER diagram, booking concurrency design, payment/commission model, full REST API plan, roadmap. **The master design document.** |
| Database schema & mapping | [docs/database-schema.md](docs/database-schema.md) | 17 tables, relationships, integrity rules, how to change the schema. |
| Legacy SQL (superseded) | [docs/reference/001_init.legacy.sql](docs/reference/001_init.legacy.sql) | Original Razorpay-era draft; reference only. |
| Setup & conventions | [README.md](README.md) | Setup, login flow, scripts, coding conventions. |

`[PCC]` = Pending Client Confirmation. Each has an MVP default so work can continue.

---

## 2. Stack (actual, from `package.json`)

Node 26 · Express 5.3 · TypeScript 6 (strict, NodeNext ESM) · Prisma 7.10 with `@prisma/adapter-pg` (client generated
into `src/generated/`, git-ignored) · PostgreSQL (local; Supabase in prod) · Zod 4 · `jose` (JWT HS256) · pino ·
helmet · express-rate-limit · Swagger via `@asteasolutions/zod-to-openapi` · Vitest 5 + Supertest.

Not a git repository yet. No CI, Dockerfile, or `render.yaml` yet. `prisma_migration_backup/` is empty.

---

## 3. Timeline (reconstructed from file timestamps)

| Date | Work |
|---|---|
| 2026-11-21 | Legacy SQL draft (Razorpay model) |
| 2026-11-23 | Phase 0 architecture review written (switch to vendor QR + on-site, manual verification) |
| 2026-11-24 | **Foundation**: Prisma setup, extensions migration (`btree_gist`), init migration, hand-written constraints migration, logger, health, request id, validation, error translation, rate limit, Swagger, test DB harness |
| 2026-11-25 | **Schema finalised** (17 tables, no drift) + **Admin surface** for all domains (owners, libraries, bookings, payments, finance/settlements, settings, users, dashboard, audit) with integration tests |
| 2026-12-01 | **Auth / JWT (Phase 2)**: OTP request/verify, access + rotating refresh tokens, reuse detection, logout / logout-all, `authenticate` + `requireRole`, `/me`, device tokens, admin provisioning CLI, auth cleanup job. `dist/` built at 11:56. |
| 2026-12-05 | This review. All checks green (see §7). |

---

## 4. Phase status

Roadmap numbering from Phase 0 review §9 (master prompt §8 phase in brackets).

| Phase | Scope | Status |
|---|---|---|
| 0 [1–2] | Requirements, `table.md` review, architecture, DB design | ✅ Done (B-questions still open) |
| 1 [3] | Express + TS + Prisma foundation, migrations, test harness | ✅ Done (CI not set up) |
| 2 [4] | OTP, JWT access/refresh, sessions, RBAC, `/me`, admin CLI | ✅ **Done — JWT work is complete** |
| — | Admin surface (built early, ahead of roadmap) | ✅ Done for existing data; read/approve/cancel/settle |
| 3 [5, 7, 8] | **Vendor surface**: owner registration, library CRUD, pricing, payment settings / business QR, submit for approval | ⏭️ **NEXT** (`routes/vendor.ts` is marked "next" in [src/routes/index.ts](src/routes/index.ts)) |
| 4 [6] | Seats: grid, blocks, availability; public search | ❌ Not started |
| 5 [9] | Booking engine: holds, period calc, idempotency, lazy expiry, sweeper, 20–50 concurrency tests | ❌ Not started (only DB constraints + a smoke test exist) |
| 6 [10–11] | Student payment claim (UTR), vendor verify/reject, on-site collection, late-conflict path | ❌ Not started (admin read-only exists) |
| 7 [12] | Commission snapshot, ledger, settlements | 🟡 Admin ledger/settlements/reversals done; commission calc at hold time pending Phase 5 |
| 8 [13–14] | Owner dashboard, notifications list/read, FCM push worker | 🟡 Admin dashboard + notification *rows* done; owner side + push worker missing |
| 9 [15] | Hardening: IDOR tests on every owner route, security review, load test | ❌ |
| 10 [16] | Render + Supabase deployment, runbook | ❌ |

---

## 5. What is implemented

### 5.1 Architecture (as built)

Modular monolith, feature modules in `src/modules/<domain>/`, layered per module:
`x.<surface>.routes.ts → x.<surface>.controller.ts → x.service.ts → x.repository.ts` + `x.schema.ts` (Zod).
Routes/controllers are per **surface** (admin / vendor / student); services + repositories are shared.
One router per client surface in `src/routes/` (`auth.ts`, `admin.ts`; `vendor.ts`, `student.ts`, `public.ts` to come).
Routes use `DocumentedRouter`, so Express routing and Swagger come from the same Zod schemas.

Note: this differs slightly from the Phase 0 folder plan (`src/routes.ts`, `integrations/`, `shared/money.ts`,
`shared/dates.ts`). `routes/` per surface replaced `routes.ts`; `integrations/`, `money.ts`, `dates.ts` do not exist yet.

### 5.2 Database (applied, verified no drift 2026-11-25)

Migrations: `20261124000000_enable_extensions`, `20261124105531_init`, `20261125000000_manual_constraints`.
17 tables: the 13 from `table.md` (names unchanged) + `auth_sessions`, `library_prices`, `seat_blocks`, `audit_logs`.
Hand-written SQL: booking overlap `EXCLUDE USING gist`, seat-block overlap, one open hold per student,
UTR once per library, one paid/open payment per booking, settlement reference uniqueness, money CHECKs,
immutability triggers on booking snapshot, append-only `payouts`/`audit_logs`, audit-stamp triggers on all tables.
Money = `BigInt` paise; commission = integer basis points.

### 5.3 Auth / JWT (Phase 2 — complete)

| Item | Implementation |
|---|---|
| OTP | 6-digit CSPRNG, stored as HMAC-SHA256(`OTP_HASH_SECRET`, phone:code), 5-min TTL, 5 attempts, 30 s cooldown, 5/phone/h, 30/IP/h — all limits in PostgreSQL, serialised by advisory lock per phone. Same response whether user exists. |
| OTP delivery | `OtpSender` interface; only `ConsoleOtpSender` exists (prints code). **Refused in production** by env validation → a real DLT-registered SMS provider is still needed (risk R1). |
| First login | Creates user with `student` role. Admin role only via `npm run admin:grant` (audited). |
| Access token | JWT HS256 via `jose`, 15 min, claims `sub` (user), `sid` (login = refresh family), `iss`, `aud`. **No roles in token.** |
| Refresh token | Opaque 256-bit, SHA-256 stored in `auth_sessions`, 30 days, **single-use rotation**; reuse of a rotated token revokes the whole family + audit log. |
| Per-request check | `authenticate` verifies JWT, then one DB lookup: live session in the family + user active; roles loaded from `user_roles`. Logout/deactivation take effect immediately. |
| RBAC | `requireRole(role)` applied once per surface router; sets `actor.actingRole`. |
| Endpoints | `POST /api/v1/auth/otp/request`, `/otp/verify`, `/refresh`, `/logout`, `/logout-all`; `GET/PATCH /api/v1/me`, `POST/DELETE /api/v1/me/device-tokens` |
| Jobs | `auth-cleanup` hourly (OTPs > 24 h, sessions ended > 30 days), advisory-locked scheduler. |

### 5.4 Admin surface (`/api/v1/admin`, admin role)

| Area | Endpoints |
|---|---|
| Dashboard | `GET /dashboard` |
| Users | `GET /users`, `GET /users/:userId`, `POST /users/:userId/deactivate` (revokes sessions), `/activate` |
| Owners | `GET /owners`, `GET /owners/:ownerId`, `POST /owners/:ownerId/{approve,reject,suspend,reinstate}` |
| Libraries | `GET /libraries`, `GET /libraries/:libraryId`, `POST /libraries/:libraryId/{approve,reject,suspend,reinstate}` (approve checks readiness via `library.rules.ts`) |
| Bookings | `GET /bookings`, `GET /bookings/:bookingId`, `POST /bookings/:bookingId/cancel` |
| Payments | `GET /payments` (incl. `overdue` SLA filter), `GET /payments/:paymentId` |
| Finance | `GET /finance/owners`, `GET /finance/owners/:ownerId`, `POST /finance/settlements` (Idempotency-Key), `POST /finance/settlements/:payoutId/reverse` |
| Settings | `GET /settings`, `PATCH /settings` (`commissionBp` default **null** = not configured, hold windows, SLA, max advance days) |
| Audit | `GET /audit-logs` |

All state changes: guarded transitions, audit log in the same transaction, notification row for the affected user.

---

## 6. Gaps vs the UPDATED V1 master prompt (payments section §4)

The schema was designed from the Phase 0 review. The updated prompt adds requirements that the current schema
does **not** fully cover. Resolve these before Phase 5/6 (ideally during Phase 3, since pricing is built there).

| # | Updated prompt requirement | Current state | Suggested action |
|---|---|---|---|
| G1 | Payment record keeps **standard price, additional (on-site) charges, final payable** separately (§4.1B, §4.3) | Booking stores one `unit_price_paise` (the on-site price itself when on-site); no breakdown | Add `standard_unit_price_paise` / `extra_charge_paise` (or `standard_amount_paise` + `extra_charges_paise`) to the booking snapshot; update the immutability trigger + CHECKs |
| G2 | **Claimed paid amount** and **verified received amount** (§4.1B, §4.3) | `payments.amount_paise` only | Add `claimed_amount_paise` (student) and `received_amount_paise` (vendor at verification) to `payments` |
| G3 | Payment states incl. **EXPIRED** (§4.3) | `created / submitted / paid / failed` | Document mapping (created=PENDING, submitted=AWAITING_VERIFICATION, paid=VERIFIED, failed=REJECTED) and add `expired`, or rename enum values now while no data exists |
| G4 | Money received after seat released → booking **"requires resolution"** (§4.5) | `payments.late_conflict` flag only | Add a resolution flag/state visible on the booking + admin exceptions list endpoint + admin resolve action |
| G5 | On-site pricing: explicit price **or** fixed extra charge (§4.2) | Explicit on-site price per plan (B10 default) | Confirm rule; either works with G1 (extra = on-site − online) |
| G6 | Preserve historical prices (§4.2) | Booking snapshot is frozen; `library_prices` rows are overwritten; changes audited | Probably sufficient; confirm audit-log history is acceptable or add a price-history table |
| G7 | Vendor QR: register / update / replace / **deactivate**, authorised exposure, secure image (§4.1A, §4.7) | Columns on `libraries` (`upi_vpa`, `upi_payee_name`, `payment_qr_path`, `accepts_online_qr`); no upload | Implement in Phase 3 as payment-settings endpoints; image upload depends on C10 (Supabase Storage) |
| G8 | Commission on on-site extra charges? (§4.6) | B13 default: commission on full amount | Needs client answer; G1 makes either rule computable |
| G9 | Walk-in bookings by owner (§4.1B) | V2 (C9) | Confirm V1 = on-site payment only for app bookings |

Changing the schema: follow [docs/database-schema.md §7](docs/database-schema.md) (`db:migrate:create`, add hand SQL,
drift check). No production data exists yet, so enum renames are still cheap.

---

## 7. Verification status (2026-12-05)

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm run test:unit` | ✅ 8 files, 81 tests |
| `npm run test:int` | ✅ 8 files, 73 tests (fresh `abhyasika_test` DB, all 3 migrations applied). One harmless `pg` deprecation warning ("client.query() while already executing") to clean up before pg 9 |

Windows: run tests from PowerShell / VS Code terminal, not Git Bash (Vitest double-load issue, see README).

---

## 8. Still-open business decisions (blockers by phase)

Full list and defaults: Phase 0 review §1.4. Most relevant now:

- **Before Phase 3:** C10 image/QR storage (Supabase Storage?), B10/B11 + G5 pricing rule, B22 library setup before owner approval, B25 VPA vs QR image, which library fields need re-approval after edits.
- **Before Phase 5:** B1 month definition, B2 quantity limits, B3 advance window, B4 one open hold per student.
- **Before Phase 6:** B7 online hold minutes, B8 verification SLA, B9 on-site hold window, G2–G4.
- **Before Phase 7:** B12 commission rate (setting is null today → bookings cannot snapshot a commission), B13/G8, B14–B17.
- **Now (lead time):** B20 OTP SMS provider + **TRAI DLT registration** (R1) — production login is blocked until done.

---

## 9. Next step — Phase 3: Vendor (owner) surface

Goal: an owner can register, create and configure their library (details, pricing, payment settings / business QR)
and submit it; admin approval (already built) then makes it live.

1. **Decide G1/G2/G3/G5 first** and write one migration for the payment/pricing schema gaps (cheap now, no data).
2. Create `src/routes/vendor.ts`, mount at `/api/v1/owner` in [src/routes/index.ts](src/routes/index.ts):
   `authenticate` for all; `requireRole('owner')` for everything except registration.
3. Owner registration (`owners` module): `POST /owner/register` `{ businessName }` → adds `owner` role + `owner_profiles(pending)`,
   audited; `GET/PATCH /owner/profile`.
4. Library management (`libraries` module, new `library.vendor.routes/controller`): `POST /owner/libraries` (draft, 409 if one exists),
   `GET /owner/libraries`, `GET/PATCH /owner/libraries/:libraryId` (maintain `city_key`/`area_key`),
   `POST …/submit` (requires approved owner + `findReadinessProblems` = [] — reuse `library.rules.ts`), `POST …/pause`, `/resume`.
5. Pricing: `GET/PUT /owner/libraries/:libraryId/prices` (full matrix, validated, positive paise, audited, affects new bookings only),
   `GET …/prices/preview?bookingType&quantity&paymentMode&seatType` (server-side breakdown). Put the pure calculation in a
   `pricing.rules.ts` + add `shared/money.ts` (paise helpers, half-up commission rounding) with unit tests.
6. Payment settings / business QR: `GET/PUT /owner/libraries/:libraryId/payment-settings` (VPA, payee, QR path, accepted modes),
   `POST …/payment-settings/deactivate-qr`; audited.
7. Ownership guard: one service helper that loads the library by `(id, owner_id = actor)` and returns **404** for others (no existence leak).
8. Tests: owner IDOR (owner A cannot read/edit owner B's library, prices, QR), student/admin cannot use `/owner/*`,
   one-library-per-owner race, submit readiness errors, price validation (negative/zero/overflow), audit rows written,
   Swagger lists the vendor routes.

Acceptance: an owner goes register → create draft → prices → payment settings → submit; admin approves via existing API;
all vendor routes return 404/403 across owners; typecheck, lint, unit and integration suites green.

After Phase 3: Phase 4 (seats grid, blocks, availability, public search `/libraries`), then Phase 5 booking engine.

---

## 10. Housekeeping notes

- `.env` / `.env.test` contain local secrets; never commit or print them.
- `dist/` is a build artefact (last built 2026-12-01); rebuild with `npm run build`.
- Consider `git init` + first commit before Phase 3, then a CI workflow (lint, typecheck, unit, integration on PostgreSQL 17, `migrate deploy` on a fresh DB).
