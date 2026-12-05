# Abhyasika Backend — Development Context (handover file)

Last updated: **2026-12-05** (Phase 4 seats, availability and public catalogue complete) · Scope: Backend V1 only · Read this first when resuming work.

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
| 2026-12-05 | Repository review + this file. **Payment & pricing migration** `20261205000000_payment_pricing_v1` settles gaps G1–G5 (see §6). **Phase 3 vendor surface** (`/api/v1/owner`): owner registration/profile, library CRUD + submit + pause, pricing + preview, business QR settings (see §5.5). **Phase 4**: seat grid + blocks (owner), availability query, public catalogue `/api/v1/libraries`, `shared/dates.ts`; **time-zone bug fixed** (migration `20261206000000_database_timezone_utc`, see §5.2). All checks green (see §7). |

---

## 4. Phase status

Roadmap numbering from Phase 0 review §9 (master prompt §8 phase in brackets).

| Phase | Scope | Status |
|---|---|---|
| 0 [1–2] | Requirements, `table.md` review, architecture, DB design | ✅ Done (B-questions still open) |
| 1 [3] | Express + TS + Prisma foundation, migrations, test harness | ✅ Done (CI not set up) |
| 2 [4] | OTP, JWT access/refresh, sessions, RBAC, `/me`, admin CLI | ✅ **Done — JWT work is complete** |
| — | Admin surface (built early, ahead of roadmap) | ✅ Done for existing data; read/approve/cancel/settle |
| 3 [5, 7, 8] | **Vendor surface**: owner registration, library CRUD, pricing, payment settings / business QR, submit for approval | ✅ **Done 2026-12-05** |
| 4 [6] | Seats: grid, blocks, availability; public search | ✅ **Done 2026-12-05** (§5.6, §5.7). Owner onboarding works end to end through the API |
| 5 [9] | Booking engine: holds, period calc, idempotency, lazy expiry, sweeper, 20–50 concurrency tests | ⏭️ **NEXT** (see §9). Period calc (`bookingPeriod`), pricing (`quotePrice`), commission split and the availability query already exist |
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
One router per client surface in `src/routes/` (`auth.ts`, `admin.ts`, `vendor.ts`, `public.ts`; `student.ts` comes with Phase 5).
Routes use `DocumentedRouter`, so Express routing and Swagger come from the same Zod schemas.

Note: this differs slightly from the Phase 0 folder plan. `routes/` per surface replaced `routes.ts`;
`shared/money.ts` (Phase 3) and `shared/dates.ts` (Phase 4) exist; `integrations/` does not exist yet.
Larger modules split their services by sub-domain, e.g. `libraries/`: `library.service.ts` (admin status changes),
`library.owner.service.ts`, `pricing.service.ts` + `pricing.rules.ts`, `payment-settings.service.ts`.
Phase 4 modules: `seats/` (owner seats + blocks, availability SQL) and `catalog/` (public read model; depends on
`libraries` and `seats`, never the other way round).

### 5.2 Database (applied, verified no drift 2026-11-25)

Migrations: `20261124000000_enable_extensions`, `20261124105531_init`, `20261125000000_manual_constraints`,
`20261205000000_payment_pricing_v1` (hand-written; settles G1–G5, migrates existing data),
`20261206000000_database_timezone_utc` (sets the database default `timezone` to UTC).

**Time zone (fixed 2026-12-05):** the Prisma pg adapter writes and reads `timestamptz` as offset-less UTC text. A
session whose TimeZone is not UTC (local PostgreSQL defaulted to `Asia/Calcutta`) shifted every application-written
instant by −5:30, so holds looked expired immediately and `now()` comparisons were wrong. The migration sets the
database default to UTC; `assertUtcSession()` ([src/db/prisma.ts](src/db/prisma.ts)) runs at startup and stops the
server if a session is not UTC; `tests/integration/database-timezone.test.ts` guards it. Dates (`date`) and opening
times (`time`) are unaffected. Rows written into `abhyasika_db` before the fix carry shifted timestamps (dev data only).
17 tables: the 13 from `table.md` (names unchanged) + `auth_sessions`, `library_prices`, `seat_blocks`, `audit_logs`.
Hand-written SQL: booking overlap `EXCLUDE USING gist`, seat-block overlap, one open hold per student,
UTR once per library, one paid/open payment per booking, settlement reference uniqueness, money CHECKs,
immutability triggers on booking snapshot, append-only `payouts`/`audit_logs`, audit-stamp triggers on all tables.
Money = `BigInt` paise; commission = integer basis points.
Payment & pricing model (2026-12-05): `library_prices` = standard price + on-site extra per seat type × plan;
bookings freeze `unit_price_paise` + `extra_charge_paise`; payments carry `claimed_amount_paise` / `received_amount_paise`;
payment states `pending / awaiting_verification / verified / rejected / expired / cancelled`; bookings carry a
`resolution_*` exception marker. Full decisions: [docs/database-schema.md §8](docs/database-schema.md).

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
| Dashboard | `GET /dashboard` (`attention.bookingsNeedingResolution` replaces `lateConflicts`) |
| Users | `GET /users`, `GET /users/:userId`, `POST /users/:userId/deactivate` (revokes sessions), `/activate` |
| Owners | `GET /owners`, `GET /owners/:ownerId`, `POST /owners/:ownerId/{approve,reject,suspend,reinstate}` |
| Libraries | `GET /libraries`, `GET /libraries/:libraryId`, `POST /libraries/:libraryId/{approve,reject,suspend,reinstate}` (approve checks readiness via `library.rules.ts`) |
| Bookings | `GET /bookings` (incl. `needsResolution=true` exceptions queue), `GET /bookings/:bookingId`, `POST /bookings/:bookingId/cancel` (cancels open payments) |
| Payments | `GET /payments` (incl. `overdue` SLA filter, new statuses), `GET /payments/:paymentId` (claimed / received amounts) |
| Finance | `GET /finance/owners`, `GET /finance/owners/:ownerId`, `POST /finance/settlements` (Idempotency-Key), `POST /finance/settlements/:payoutId/reverse` |
| Settings | `GET /settings`, `PATCH /settings` (`commissionBp` default **null** = not configured, hold windows, SLA, max advance days) |
| Audit | `GET /audit-logs` |

All state changes: guarded transitions, audit log in the same transaction, notification row for the affected user.

### 5.5 Owner (vendor) surface (`/api/v1/owner`) — Phase 3

[src/routes/vendor.ts](src/routes/vendor.ts): `authenticate` for everything; `requireRole('owner')` for everything except registration.

| Area | Endpoints |
|---|---|
| Account | `POST /register` (any logged-in user → `owner` role + `pending` profile; rejected owners may re-apply), `GET /profile`, `PATCH /profile` |
| Library | `GET /libraries`, `POST /libraries` (draft; 409 `LIBRARY_ALREADY_EXISTS`), `GET /libraries/:libraryId` (+ `seatSummary`, `readinessProblems`), `PATCH /libraries/:libraryId`, `POST …/submit`, `POST …/pause`, `POST …/resume` |
| Pricing | `GET …/prices`, `PUT …/prices` (full matrix replace), `GET …/prices/preview?seatType&bookingType&paymentMode&quantity` |
| Business QR | `GET …/payment-settings`, `PUT …/payment-settings`, `POST …/payment-settings/deactivate-qr` |

Rules applied (Phase 0 defaults, all [PCC] unless noted):

| Rule | Behaviour |
|---|---|
| Ownership | Every owner write starts with `lockForOwnerWrite` ([library.owner.service.ts](src/modules/libraries/library.owner.service.ts)): `SELECT … FOR UPDATE` filtered by `owner_id`. Someone else's library answers **404** on every route (tested for all 11 library routes). |
| Draft before approval (B22) | Pending/rejected owners may create and edit a draft; **submit** needs an approved owner + zero readiness problems. |
| Re-approval | On an approved library, changing `name`, `address`, `city`, `area` or `pincode` moves it back to `pending` (audit reason names the fields). Other edits apply immediately. |
| Suspension | Suspended owner → 403 `OWNER_SUSPENDED` on writes; suspended library → 409 `LIBRARY_SUSPENDED` on writes. Reads still work. |
| Pricing | Full matrix replace; prices > 0 and ≤ ₹1,00,000 per unit; extra ≥ 0; unique seat type × plan; a **live** library must keep a price for every active seat type (422). Before/after matrix audited (this is the price history). No-op updates write nothing. |
| Preview | `quotePrice` in [pricing.rules.ts](src/modules/libraries/pricing.rules.ts) is the single calculation the booking engine must reuse. Quantity limits B2: daily 1–30, monthly 1–6. Commission is not shown to owners. |
| Business QR | UPI ID normalised to lower case; QR image must be a storage path inside `libraries/<ownLibraryId>/` (no URLs, no traversal). Online needs a UPI ID or QR; at least one mode stays on. Every change is audited and **notifies the owner** (protects against payment-redirect via a hijacked account). Deactivate clears UPI/QR and requires on-site enabled. |
| Mass assignment | All vendor bodies are `.strict()`: unknown fields (`status`, `ownerId`, …) → 400. |

### 5.6 Seats and seat blocks (owner, `/api/v1/owner/libraries/:libraryId/seats`) — Phase 4

| Endpoint | Behaviour |
|---|---|
| `GET /seats` | Grid in row/column order, each seat with its current and upcoming blocks, plus a summary |
| `POST /seats/grid` | `{ rows, cols, seatType?, startRow?, labelPrefix? }` → labels A1…, B1… (AA after Z); `startRow` defaults to the row after the last, so grids append. One transaction |
| `POST /seats` | One seat `{ label, rowNo, colNo, seatType? }` (labels stored upper-case) |
| `PATCH /seats/:seatId` | Label / position / type; type change refused while the seat has live bookings (409 `SEAT_HAS_BOOKINGS`) |
| `POST /seats/:seatId/deactivate`, `/activate` | Idempotent; deactivation returns `liveBookings`, which are honoured [PCC B19] |
| `GET/POST /seats/:seatId/blocks`, `DELETE …/blocks/:blockId` | Inclusive date range, max 366 days, not in the past (422 `DATE_OUT_OF_RANGE`); refused over a live booking (409 `SEAT_HAS_BOOKINGS`, [PCC B18]) or another block (409 `SEAT_ALREADY_BLOCKED`, EXCLUDE constraint as backstop). Delete = soft removal (history kept, `?scope=all`) |

Rules: every write locks the library row (`lockForOwnerWrite`: ownership 404, suspensions), so label/position
pre-checks (409 `SEAT_LAYOUT_CONFLICT`) cannot race; max 500 seats per library (422 `SEAT_LIMIT_REACHED`); on an
approved library a seat can only become active with a priced seat type (422 `LIBRARY_INCOMPLETE`); seats are never
deleted. Writes that depend on bookings (blocks, type change) also lock the seat row `FOR UPDATE`, which conflicts with
the `FOR KEY SHARE` lock a booking insert takes through its seat FK. "Live booking" = `payment_submitted | confirmed`,
or `pending_payment` with `hold_expires_at > now()` (lazy expiry). Everything is audited (`seat.*`).

### 5.7 Public catalogue (`/api/v1`, no login) — Phase 4

[src/routes/public.ts](src/routes/public.ts) → [src/modules/catalog/](src/modules/catalog/). Global per-IP rate limit.

| Endpoint | Behaviour |
|---|---|
| `GET /libraries?city&area&q&page&limit` | Approved library + approved owner + accepting bookings. City/area match the normalised keys; `q` matches name or area. Items carry `activeSeats`, `seatTypes`, `fromPricePaise { daily, monthly }` (lowest standard price among active seat types) |
| `GET /libraries/:libraryId` | 404 unless approved (and owner approved). Paused libraries are shown with `isAcceptingBookings: false`. Seat types with active seat counts and prices per plan (incl. on-site total) |
| `GET /libraries/:libraryId/availability?bookingType&startDate&quantity&seatType?` | `startDate` from today to today + `maxAdvanceDays` (Asia/Kolkata; 422 `DATE_OUT_OF_RANGE`); paused → 409 `LIBRARY_NOT_ACCEPTING_BOOKINGS`. Returns `period` (from `bookingPeriod`), accepted `paymentModes`, per seat type the `quotePrice` result for each accepted mode (`null` if the plan has no price), and every active seat with `available` |
| `GET /meta/cities` | Cities and their areas with searchable library counts |

Selects are allow-lists: UPI ID, payee name, QR path, owner identity and review data never appear (tested).
Availability is one SQL statement with two `NOT EXISTS` probes over the no-overlap GiST indexes; it is advisory, the
booking insert stays authoritative.

---

## 6. Gaps vs the UPDATED V1 master prompt (payments section §4)

G1–G5 were **settled on 2026-12-05** by migration `20261205000000_payment_pricing_v1`. Decisions, payment state
machine and data-migration notes: [docs/database-schema.md §8](docs/database-schema.md). The schema supports the
alternative answer to every remaining [PCC], so a different client answer changes application code only.

| # | Updated prompt requirement | Status |
|---|---|---|
| G1 | Standard price, additional (on-site) charges, final payable kept separately | ✅ `bookings.extra_charge_paise`; `amount = unit × qty + extra` (CHECK); frozen |
| G2 | Claimed paid amount vs verified received amount | ✅ `payments.claimed_amount_paise` / `received_amount_paise`; payment amount must equal booking amount (trigger); recorded amounts immutable. [PCC] behaviour when received ≠ payable (default: confirm only when equal) |
| G3 | Payment states incl. EXPIRED | ✅ `pending / awaiting_verification / verified / rejected / expired / cancelled` (renamed in place) |
| G4 | Late money → booking "requires resolution" | ✅ `bookings.resolution_required_at/_reason/resolved_at/_by/resolution_note`; admin queue `GET /admin/bookings?needsResolution=true`; `payments.late_conflict` removed. Admin **resolve** endpoint comes with Phase 6 |
| G5 | On-site pricing rule | ✅ Standard price + fixed on-site extra charge per seat type × plan (`library_prices.on_site_extra_paise`). [PCC] per-day/month (default) vs once per booking |
| G6 | Preserve historical prices | ✅ Decided: frozen booking snapshot + audit logs of price changes; no price-history table |
| G7 | Vendor QR register / update / deactivate | ✅ Phase 3 payment-settings endpoints (audited + owner alert). Image **upload** still depends on C10; the API accepts a storage path today |
| G8 | Commission on on-site extra charges? | Open [PCC] B13: default commission on full amount; both rules computable from the snapshot |
| G9 | Walk-in bookings by owner | Open: confirm V1 = on-site payment only for app bookings (C9) |

The hand-written header of `20261125000000_manual_constraints/migration.sql` still says "DRAFT — NOT APPLIED". That
comment is stale, but applied migrations must not be edited (Prisma checksums them).

## 7. Verification status (2026-12-05)

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm run test:unit` | ✅ 11 files, 107 tests (incl. `pricing.unit.test.ts`, `shared/dates.unit.test.ts`, `seats/seat.unit.test.ts`) |
| `npm run test:int` | ✅ 16 files, 148 tests (fresh `abhyasika_test` DB, all 5 migrations applied via `prisma migrate deploy`; Phase 4: `vendor/vendor-seats`, `vendor/owner-onboarding-flow` (acceptance), `public/catalog`, `database-timezone`). One harmless `pg` deprecation warning ("client.query() while already executing") to clean up before pg 9 |
| Drift check (`prisma migrate diff --exit-code`) | ✅ No difference detected |
| Data migration on pre-existing rows | ✅ Verified on a scratch DB seeded with old-shape data (price pairs, cheaper on-site price, all old payment states, late conflict) |
| Local dev DB `abhyasika_db` | ⚠️ Not migrated yet (2 migrations pending): run `npm run db:migrate:deploy`, then restart the API |

Windows: run tests from PowerShell / VS Code terminal, not Git Bash (Vitest double-load issue, see README).

---

## 8. Still-open business decisions (blockers by phase)

Full list and defaults: Phase 0 review §1.4. Most relevant now:

- **Applied as defaults in Phase 3 (confirm):** B22 drafts before approval; re-approval fields (name, address, city, area, pincode); G5 extra per day/month; B25 both VPA and QR path accepted. **Still open:** C10 image/QR upload storage (Supabase Storage?) — needed for real QR images and library photos.
- **Applied as defaults in Phase 4 (confirm):** B1 month = calendar anniversary (15 Jan → 14 Feb; a missing day such as 31 Feb rolls to 1 Mar, so 31 Jan × 1 month = 31 Jan – 28 Feb); B18 blocks may not overlap live bookings; B19 deactivated seats keep their bookings; B21 city/area free text with normalised keys; B3 start window today … today + `maxAdvanceDays` (setting, default 30); max 500 seats per library.
- **Before Phase 5:** B2 quantity limits (daily 1–30, monthly 1–6 used today), B4 one open hold per student (DB constraint exists), B12 commission rate (setting is null → decide whether holds are refused or snapshot 0).
- **Before Phase 6:** B7 online hold minutes, B8 verification SLA, B9 on-site hold window, G2 received ≠ payable handling.
- **Before Phase 7:** B12 commission rate (setting is null today → bookings cannot snapshot a commission), B13/G8, B14–B17.
- **Now (lead time):** B20 OTP SMS provider + **TRAI DLT registration** (R1) — production login is blocked until done.

---

## 9. Next step — Phase 5: Booking engine (student holds)

Phase 4 is complete (§5.6, §5.7). The pieces the engine reuses already exist: `bookingPeriod` (dates), `quotePrice`
(price snapshot), `splitCommission` (money), `findSeatAvailability`, settings (`onlineHoldMinutes`, `onsiteHoldHours`,
`maxAdvanceDays`, `commissionBp`), and the DB guarantees (`bookings_no_overlap`, `bookings_one_open_hold_per_student`,
snapshot freeze trigger, amount formula CHECK, `payments_guard_amounts`).

1. **Student surface** `src/routes/student.ts` (`authenticate` + `requireRole('student')`), module `src/modules/bookings/`
   (`booking.student.*`, shared `booking.service.ts` grows a hold service).
2. **`POST /bookings`** (mandatory `Idempotency-Key`): `{ libraryId, seatId, bookingType, startDate, quantity, paymentMode }`.
   One transaction:
   - library public + accepting, mode accepted, start date in window, quantity limits;
   - `SELECT … FROM seats … FOR SHARE` **before** checking blocks (conflicts with the owner's `FOR UPDATE` in
     `blockSeat`, otherwise a block could commit between the block check and the insert); seat active, type priced;
   - lazy expiry: `UPDATE bookings SET status='expired'` for stale `pending_payment` rows overlapping this seat/period
     and the student's own stale hold (with their open payments → `expired`);
   - snapshot: `quotePrice` + `splitCommission(commissionBp)` [PCC B12 when null]; `hold_expires_at` = now +
     `onlineHoldMinutes` (online_qr) or `onsiteHoldHours` (on_site); booking ref generator (`^[A-Z0-9-]{6,16}$`);
   - insert booking + `pending` payment row; map 23P01 `bookings_no_overlap` → 409 `SEAT_UNAVAILABLE`,
     `bookings_one_open_hold_per_student` → 409 `HOLD_ALREADY_OPEN`; audit + notification to the student.
   - Idempotency: same key + same payload → return the existing booking (200); different payload → 422 `IDEMPOTENCY_KEY_REUSED`.
3. **Student reads/cancel**: `GET /bookings` (mine, paginated), `GET /bookings/:id` (404 if not mine) with payment
   instructions for online QR (UPI ID, payee, exact amount, booking ref as note, `upi://pay?…` link; QR path),
   `POST /bookings/:id/cancel` while `pending_payment` (payment → `cancelled`).
4. **Hold sweeper** job (scheduler exists in `src/jobs/`): every minute expire due holds in batches
   (`bookings_holds_due_idx`), expire their pending payments, notify. Must be safe to run twice concurrently (`FOR UPDATE SKIP LOCKED`).
5. **Tests**: 20–50 parallel holds on one seat → exactly one wins, the rest 409; parallel requests with one
   Idempotency-Key → one booking; block-vs-hold race; expired hold is reusable without the sweeper; snapshot equals the
   availability quote; commission split adds up; student IDOR (404); unaccepted mode / paused library / unpriced type refused.

Acceptance: a student can see availability, hold a seat and get exact payment instructions; no double booking under
concurrency; all suites green. After Phase 5: Phase 6 (UTR claim, owner verify/reject, on-site collection, late money → resolution).

---

## 10. Housekeeping notes

- `.env` / `.env.test` contain local secrets; never commit or print them.
- `dist/` is a build artefact (last built 2026-12-01, stale); rebuild with `npm run build`.
- Any new environment (Render, CI, a teammate's machine) must run `prisma migrate deploy` before the API starts: the API refuses to run on a non-UTC database session.
- Consider `git init` + first commit now, then a CI workflow (lint, typecheck, unit, integration on PostgreSQL 17, `migrate deploy` on a fresh DB).
