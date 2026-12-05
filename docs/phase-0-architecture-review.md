# Abhyasika Backend — Phase 0: Requirements, Database Review & Architecture

Status: **Draft for review** · Date: 2026-11-23 · Scope: Backend V1 only

Sources actually reviewed:

| Source | Location | What it contains |
|---|---|---|
| Table inventory | `./table.md` (note: file is `table.md`, **not** `tables.md`) | 13 table names + purposes, relationships, 13 open decisions, V2 list |
| Requirements PDF | `./DOC-20261005-WA0001.pdf` | A requirements *template*: platforms, user flows, screen list, and business-rule **questions** (mostly unanswered — "TBD") |
| Existing backend | `./backend/` | `package.json`, `tsconfig.json`, `.env.example`, `db/migrations/001_init.sql`. **No `src/` directory, no Prisma, no tests.** |
| Your instruction §7.7 | Prompt | V1 payments via vendor's business QR (online) or pay-at-library (on-site); on-site may carry extra charges; Razorpay deferred |

Legend: **[PCC]** = Pending Client Confirmation. Everything marked **[PCC]** has a recommended MVP default so design can continue, but must not be built as final until confirmed.

---

## Deliverable 1 — Backend Requirement Analysis

### 1.1 V1 backend requirements (consolidated)

| Area | V1 requirement |
|---|---|
| Auth | Phone OTP login for all roles; JWT access + rotating refresh tokens; logout / revoke sessions; RBAC + resource ownership checks; admin never self-registerable |
| Owners | Register as owner, profile, admin approve/reject/suspend; one library per owner |
| Libraries | Create/update draft, submit for approval, admin approve/reject, owner pause/resume, admin suspend; address/city/area, hours, facilities, rules, contact; pricing; payment settings (UPI/QR) |
| Seats | Grid (rows × columns), unique labels, seat type, activate/deactivate, **date-range blocks** |
| Search | Public search by city/area with pagination; library details; prices; seat availability for a period. Only approved + active libraries |
| Bookings | Daily and monthly; server-side period + price calculation; temporary hold; DB-enforced no-overlap; history, details, status tracking |
| Payments (V1 = manual) | **Online QR**: student pays owner's UPI/QR, submits UTR, owner verifies → confirmed. **On-site**: seat reserved, student pays at library, owner records collection → confirmed. Different price allowed for on-site |
| Commission | Configurable rate; per-booking immutable snapshot; platform revenue; owner earnings |
| Settlements | Manual ledger between platform and owner, admin-recorded, double-record protection, reconciliation (direction changes under QR model — see C2) |
| Dashboards | Owner: bookings, active, students, revenue, commission, net, settlement status. Admin: platform stats |
| Admin | Approvals, users, bookings, payments, commission settings, settlements, audit log |
| Notifications | DB-backed in-app notification on confirmation (+ FCM push — **[PCC]**) |

### 1.2 V2 exclusions (will not be built)

Hourly booking · automatic refunds · advanced cancellation · automatic payouts · reviews/ratings (PDF Library Details mentions "Rating/review if applicable" → V2) · QR **check-in** · walk-in/cash booking created by owner · multiple branches · drag-and-drop / floor layouts (PDF §6 → V1 is rows/columns only) · **student document upload (PDF ST-12 → excluded)** · SMS/WhatsApp alerts · Google Maps integration (lat/long stored only) · advanced analytics/reports · renewal reminders · **Razorpay (deferred per §7.7, designed-for)**.

### 1.3 Source conflicts found

| # | Conflict | Sources | Recommended resolution |
|---|---|---|---|
| C1 | **Payment model.** PDF, prompt §10–11, `package.json` (`razorpay`), migration (`razorpay_order_id NOT NULL`) all assume Razorpay. §7.7 says V1 uses vendor QR + on-site payment. | PDF §7, prompt, code vs §7.7 | V1 = manual payments (`online_qr`, `on_site`). `payments` becomes provider-agnostic; Razorpay columns nullable; Razorpay becomes an add-on phase. Remove `razorpay` dependency until needed. |
| C2 | **Money direction reverses.** Commission + "manual owner payouts" assume the platform collects money and pays owners. With the owner's QR / cash, **the owner collects 100%**; the platform must *collect commission from the owner*. | table.md `payouts`, prompt §7.8–7.9 vs §7.7 | Keep `payouts` table name, add `direction` (`owner_to_platform` now, `platform_to_owner` later). Ledger computes commission receivable. **[PCC]** — business must confirm how commission is collected (monthly invoice? prepaid?) and what happens if an owner doesn't pay. |
| C3 | **ORM.** Mandated stack = Prisma. Existing scaffold = raw `pg` + hand-written SQL migration runner. | prompt §5 vs `package.json` | Adopt Prisma (with `@prisma/adapter-pg`); convert `001_init.sql` into the Prisma baseline migration, keeping hand-written SQL for exclusion constraints/partial indexes. Booking core uses `$queryRaw` inside `$transaction`. **Question: has `001_init.sql` already been applied to any Supabase DB?** If yes, we must baseline rather than recreate. |
| C4 | **Roles.** `table.md` has `roles` + `user_roles` (many-to-many); migration has single `users.role` enum. | table.md vs migration | Follow `table.md` (`user_roles`). A person can legitimately be both student and owner. See 2.3. |
| C5 | **Sessions.** `.env.example` uses `JWT_EXPIRES_IN=30d` with no refresh flow; prompt requires refresh rotation + revocation. No sessions table in either source. | env vs prompt | Add `auth_sessions`; access token 15 min, refresh 30 days rotating. |
| C6 | **Admin provisioning** via `ADMIN_PHONES` env list — anyone controlling that SIM becomes admin on next login; changes need redeploys; no audit trail. | env vs prompt §7.1 | Replace with a CLI/seed command that grants `admin` in `user_roles` and writes `audit_logs`. |
| C7 | **Seat blocking.** Migration `seat_status` has `blocked` (undated). Requirement = block seats **for dates**. | migration vs prompt §7.4 | Add `seat_blocks` (date ranges); drop `blocked` from `seat_status` (keep `active`/`inactive`). |
| C8 | **Refund states.** Migration has `refund_pending`/`refunded` booking statuses and `payment_status.refunded`. Refunds are V2; under QR model the platform cannot refund anyway. | migration vs V2 list | Remove from V1 enums. Manual refund (owner returns money) recorded only as a note/audit on admin cancellation **[PCC]**. |
| C9 | **On-site payment vs "walk-in/cash booking" (V2).** | §7.7 vs §8 | Distinguish: *on-site* = student books **in app**, pays at the library; *walk-in* = owner creates a booking for someone **without** the app → stays V2. Confirm. |
| C10 | **Images.** PDF: Cloud Storage "Required: Yes", library photos on details screen. V1 scope doesn't confirm uploads. | PDF §4, §8 vs prompt §7.3 | **[PCC]**. MVP default: Supabase Storage, backend issues signed upload URLs; DB stores paths. Also needed if QR **image** upload is used. |
| C11 | **Firebase.** PDF: "Firebase — Required: Yes". Prompt: confirm. `table.md` already has `device_tokens`. | PDF §8 vs prompt §7.12 | **[PCC]**. MVP default: DB notifications always; FCM push best-effort via outbox. |
| C12 | **Seat pricing.** Migration: library price + per-seat override. §7.7 adds online vs on-site price. Combinations explode as columns. | migration vs §7.7 | Replace with `library_prices` (seat_type × booking_type × payment_mode). See 2.3. |
| C13 | `libraries.owner_id → users(id)` permits a library owned by a non-owner user; no one-library rule enforced. | migration | FK → `owner_profiles(user_id)` + `UNIQUE(owner_id)` for V1. |

### 1.4 Business questions — **Pending Client Confirmation**

| # | Question | Technical impact | Recommended MVP default |
|---|---|---|---|
| B1 | What is "one month"? | Period calc, overlap, pricing | **Calendar anniversary**: start D → end = (D + n months) − 1 day, using PostgreSQL month arithmetic (31 Jan + 1 month → end 27 Feb). Alternative: fixed 30 days × n. |
| B2 | Max quantity? (days per daily booking, months per monthly booking) | Validation, hold duration | Daily 1–30 consecutive days; monthly 1–6 months |
| B3 | How far in advance can students book? | Availability query range | Start date within today … today + 30 days (Asia/Kolkata) |
| B4 | Can a student hold/book multiple seats? | Constraints | Multiple confirmed bookings allowed; **only one unpaid hold at a time** per student |
| B5 | Can students cancel? Refund? | State machine, finance | V1: student can release an **unpaid** hold only. Confirmed booking cancellation = admin-only, refund handled offline by owner, recorded with reason |
| B6 | Does owner approve bookings? | Flow | No separate approval; owner's **payment verification** is the confirmation step |
| B7 | Online-QR hold duration? | Seat lock | 15 min to pay + submit UTR |
| B8 | Owner verification deadline after UTR submitted? | Seat stays reserved while unverified | No auto-expiry (student may have paid). Flag to admin after 24 h |
| B9 | **On-site** reservation window — how long is a seat held for a student who will pay at the library? | Seat availability, abuse | Until the earlier of (hold + 24 h) or the library closing time on the start date; max one on-site hold per student |
| B10 | On-site extra charge: fixed price per plan, or surcharge rule? | Pricing model | Owner sets an explicit on-site price per plan (no formulas) |
| B11 | Pricing level: library, seat type, or per seat? | Schema | Per **seat type** (e.g., AC/Non-AC) via `library_prices`; libraries with one type use `standard` |
| B12 | Commission %, global or per-owner? | Settings / schema | Global % in `settings`, optional per-owner override column; stored as **basis points** |
| B13 | Commission base: full student-paid amount incl. on-site surcharge? Charged on on-site bookings at all? | Finance formula | Commission on full amount paid, both modes |
| B14 | Commission rounding | Finance | Round half-up to the nearest paisa, owner amount = total − commission (never off by a paisa) |
| B15 | GST on commission / on booking? | Invoicing, amounts | Not computed in V1; amounts treated as GST-inclusive; **confirm with CA before go-live** |
| B16 | How does the owner pay commission to the platform, and how often? | Settlement ledger | Monthly; admin records each receipt manually |
| B17 | Consequence of unpaid commission | Admin actions | Admin may suspend library (manual) |
| B18 | Seat block when confirmed bookings exist in that range? | Blocking logic | Reject the block (`SEAT_HAS_BOOKINGS`) — owner must resolve via admin |
| B19 | Seat deactivation with future bookings | Seats | Allowed; existing bookings honoured; seat excluded from new holds |
| B20 | OTP provider | Integration, DLT | See risk R1. MSG91/2Factor (DLT-registered) **or** Firebase Phone Auth |
| B21 | City/area: free text vs master list | Search quality | Free text, normalised (trim, case-fold) + admin-editable later |
| B22 | Can owner set up library before owner approval? | Gate | Yes, draft allowed; **submit** requires approved owner |
| B23 | Student profile fields | `users` columns | Name (required after first login), email (optional) |
| B24 | Opening hours per weekday or single pair? | Schema | Single open/close time + closed weekdays |
| B25 | Is QR given as UPI ID (VPA) or only as an image? | Payment UX, reconciliation | Store **UPI VPA** and generate a `upi://pay` link with exact amount + booking ref; image as fallback |
| B26 | Library images and owner QR image storage | Storage | Supabase Storage (needs C10 confirmation) |

---

## Deliverable 2 — Existing Database Table Review (`table.md`)

### 2.1 Tables exactly as listed

`roles`, `users`, `user_roles`, `otp_codes`, `owner_profiles`, `device_tokens`, `libraries`, `seats`, `bookings`, `payments`, `payouts`, `settings`, `notifications` — **13 tables**.

Relationships declared in `table.md`: users–user_roles–roles; users 1–1 owner_profiles; owner 1–N libraries 1–N seats; student 1–N bookings N–1 seats; bookings 1–N payments; owner 1–N payouts (created by admin); users 1–N notifications, device_tokens.

### 2.2 Requirement mapping

| Existing table | Purpose | Module | V1? | Suggested changes |
|---|---|---|---|---|
| `roles` | Role master | auth | Optional | Low value with 3 fixed roles. Either keep (FK target for `user_roles.role`) or replace with a PG enum. Recommendation: **keep** to respect `table.md`, seed-only, code `text` PK (`student`/`owner`/`admin`). |
| `users` | Identity | users | Yes | Drop migration's `role` column (C4). Add `updated_at`, `deactivated_at`. Partial unique on `lower(email)` where not null. Phone stored E.164. |
| `user_roles` | User↔role | auth | Yes | PK `(user_id, role)`. Add `granted_by`, `created_at`. Not in migration yet. |
| `otp_codes` | OTP storage | auth | Yes | Add `consumed_at` (instead of bool), `request_ip`. Hash = **HMAC-SHA256 with server secret** (6-digit codes are brute-forceable offline under plain SHA-256). Add purge job. |
| `owner_profiles` | Owner approval | owners | Yes | Add `reviewed_by`, `created_at/updated_at`, status `suspended`, optional `commission_bp_override` (B12). Keeps approval here, not on `user_roles` (answers open decision 13). |
| `device_tokens` | FCM tokens | notifications | If FCM confirmed | Add `last_seen_at`. Fine otherwise. |
| `libraries` | Library | libraries | Yes | FK owner → `owner_profiles`, `UNIQUE(owner_id)`; add `is_accepting_bookings`, `closed_weekdays`, `submitted_at`, `reviewed_by/at`, payment settings (`upi_vpa`, `upi_payee_name`, `payment_qr_path`, `accepts_online_qr`, `accepts_on_site`). Move price columns → `library_prices`. `photos text[]` acceptable for V1. |
| `seats` | Seats | seats | Yes | Remove `blocked` status (C7) and per-seat price overrides (C12). FK from libraries → `ON DELETE RESTRICT`. Add timestamps. |
| `bookings` | Bookings | bookings | Yes | See 5.3: `booking_ref`, `payment_mode`, `unit_price_paise`, `commission_bp` (int) instead of `numeric(5,2)` percent, `idempotency_key`, state columns, generated `period` daterange, extended exclusion predicate, amount CHECKs. |
| `payments` | Payment attempts | payments | Yes | Provider-agnostic (C1): `method`, `payer_reference` (UTR), `submitted_at`, `verified_by/at`, `rejection_reason`, `library_id` (for UTR uniqueness); Razorpay IDs nullable. |
| `payouts` | Manual settlements | finance | Yes | Add `direction`, `entry_type` (payment / adjustment / reversal), `reverses_id`, `idempotency_key`, unique reference. Immutable rows. FK owner → `owner_profiles`. |
| `settings` | Config | admin | Yes | `value jsonb`, `updated_by`, `updated_at`; changes audited. Keys: `commission_bp`, `online_hold_minutes`, `onsite_hold_hours`, `verification_sla_hours`, `max_advance_days`. |
| `notifications` | In-app notifications | notifications | Yes | Add `type`, `booking_id`, `read_at` (replaces `is_read`), push outbox columns (`push_status`, `push_attempts`, `next_push_at`). |

### 2.3 Missing tables (justified)

| New table | Why it's needed | Requirement |
|---|---|---|
| `auth_sessions` | Refresh-token rotation, reuse detection, logout, "revoke all sessions" are impossible without server-side session state | §7.1, §13 |
| `seat_blocks` | Date-ranged blocking; must be checked against bookings in availability + hold creation | §7.4 |
| `library_prices` | Online vs on-site prices × daily/monthly × seat type without a column explosion; server-side price lookup | §7.3, §7.7 |
| `audit_logs` | Approvals, price/commission changes, payment verification, settlements, admin cancellations must be traceable | §7.11, §11 |

Not needed in V1: `permissions` / `role_permissions` (open decision 11) — permissions defined in code as a static role→permission map. `cities`/`areas` master (B21). `payment_events` (only when Razorpay webhooks arrive). Separate `idempotency_keys` table — a unique column on `bookings`/`payouts` covers the two write endpoints that need it.

### 2.4 Answers to `table.md` open decisions (recommendations)

| # | Decision | Recommendation |
|---|---|---|
| 1 | OTP provider; custom vs Supabase Auth | Custom OTP (backend-owned). Provider **[PCC]** (B20). Not Supabase Auth. |
| 2 | Monthly semantics | B1 |
| 3 | Seat pricing | `library_prices` by seat type (B11) |
| 4 | Commission global vs per-owner | Global + optional override (B12) |
| 5 | One library per owner | Yes, enforced by `UNIQUE(libraries.owner_id)` |
| 6 | One seat per booking | Yes |
| 7 | Cancellation | B5 |
| 8 | City/area | B21 |
| 9 | Owner approval gate | B22 |
| 10 | Student profile fields | B23 |
| 11 | Permissions tables | Not in V1 |
| 12 | Multiple roles per phone | Yes via `user_roles`; JWT carries `roles[]`; endpoints authorise by required role |
| 13 | Owner approval location | `owner_profiles.status` |

---

## Deliverable 3 — System Architecture

**Recommendation: keep the Modular Monolith, feature-based, layered.** One deployable on Render, one PostgreSQL database. No Redis, queue, or microservices — nothing in V1 needs them. Correctness of booking relies on PostgreSQL, not on application memory.

```mermaid
flowchart LR
  subgraph Clients
    SA[Student mobile app]
    OP[Owner web panel]
    AP[Admin web panel]
  end

  SA & OP & AP -->|HTTPS /api/v1| MW

  subgraph API["Express 5 API — Render web service"]
    MW["Middleware: requestId, helmet, CORS, body limit, rate limit, JWT auth, RBAC, Zod"]
    MW --> MODS
    subgraph MODS[Feature modules]
      AUTH[auth / users]
      OWN[owners]
      LIB[libraries + pricing]
      SEAT[seats + blocks]
      BOOK[bookings]
      PAY[payments]
      FIN[finance: commission + settlements]
      NOTI[notifications]
      ADM[admin / dashboards]
    end
    AUD[audit service]
    JOBS["In-process scheduler: hold sweeper, OTP purge, push retry"]
  end

  MODS --> AUD
  MODS --> DAL["Prisma Client (+ raw SQL for booking core)"]
  JOBS --> DAL
  DAL -->|"pooler (runtime)"| PG[("Supabase PostgreSQL")]
  AUTH --> OTPP["OTP SMS provider (DLT)"]
  NOTI --> FCM["Firebase Cloud Messaging [PCC]"]
  LIB --> STO["Supabase Storage [PCC]"]
  PAY -. "later phase" .-> RZP[Razorpay]
```

Key decisions:

1. **Prisma + raw SQL where needed.** Prisma for 90% of CRUD (you know it, typed). The booking hold/confirm path, availability, and seat locking use `$queryRaw`/`$executeRaw` inside `prisma.$transaction` because Prisma cannot express `FOR SHARE/UPDATE`, `daterange`, or exclusion constraints. Hand-written SQL lives in migrations created with `prisma migrate dev --create-only`. CI must check that later generated migrations don't drop hand-written objects.
2. **Database is the final arbiter** for double booking (exclusion constraint), one-library-per-owner, UTR reuse, settlement duplication, amount arithmetic (CHECKs).
3. **Express 5** (already chosen in `package.json`) forwards rejected promises to error middleware — no `asyncHandler` wrappers.
4. **Transactions are short and never span network calls** (SMS, FCM, storage, future Razorpay).
5. **Notifications use a DB outbox**: the `notifications` row is written in the same transaction as the confirmation; push delivery happens after commit and is retried by the scheduler.
6. **Jobs are housekeeping, not correctness.** Expired holds are treated as free by queries (lazy expiry); the sweeper only tidies status. A missed run therefore never causes a wrong booking. Safe on Render restarts and with >1 instance (idempotent set-based updates + `pg_try_advisory_lock`).
7. **Ownership-scoped routes** (`/owner/libraries/:libraryId/...`) even though V1 has one library — avoids an API break when branches arrive in V2.
8. **Money = integer paise (`bigint`)**; rates = integer basis points. Prisma maps `BigInt` → JS `bigint`; serialise to string or number at the API boundary (paise values fit safely in a JS `number` up to ₹90 trillion, so `number` at the API edge is acceptable; arithmetic uses `bigint`).

---

## Deliverable 4 — Final Folder Structure

```text
backend/
├── prisma/
│   ├── schema.prisma
│   ├── migrations/              # Prisma-generated + hand-edited SQL (exclusion constraints, partial indexes)
│   └── seed.ts                  # roles, default settings, dev fixtures
├── prisma.config.ts
├── src/
│   ├── server.ts                # bootstrap, graceful shutdown, scheduler start
│   ├── app.ts                   # express app: middleware order, /api/v1 router, error handler
│   ├── routes.ts                # mounts module routers under /api/v1
│   ├── config/
│   │   ├── env.ts               # Zod-validated env; process exits on invalid config
│   │   ├── logger.ts            # pino, redaction of secrets/OTP/tokens
│   │   └── swagger.ts
│   ├── db/
│   │   ├── prisma.ts            # PrismaClient singleton (pg adapter)
│   │   └── tx.ts                # transaction helper + PG error-code mapping (23P01, 23505, 40P01)
│   ├── modules/
│   │   ├── auth/                # OTP, tokens, sessions, RBAC policy map
│   │   ├── users/               # /me, profiles, device tokens
│   │   ├── owners/              # registration, owner profile, approval
│   │   ├── libraries/           # owner CRUD, public search/details, pricing, payment settings
│   │   ├── seats/               # seats, grid generation, blocks, availability
│   │   ├── bookings/            # period calc, holds, state machine, history
│   │   ├── payments/            # UTR submission, owner verification, on-site collection
│   │   ├── finance/             # commission calc, ledger, settlements, earnings
│   │   ├── notifications/       # in-app list/read, push dispatch
│   │   ├── admin/               # admin dashboards, user mgmt, settings (thin; calls other services)
│   │   └── audit/               # audit writer + admin query
│   ├── integrations/
│   │   ├── otp/                 # OtpProvider interface: dev-console, msg91/2factor
│   │   ├── push/                # FCM adapter
│   │   └── storage/             # signed upload URLs [PCC]
│   ├── jobs/
│   │   ├── scheduler.ts         # interval runner with advisory locks
│   │   ├── expire-holds.job.ts
│   │   ├── purge-otps.job.ts
│   │   └── push-retry.job.ts
│   └── shared/
│       ├── errors/              # AppError, error codes, http mapping
│       ├── middleware/          # requestId, authenticate, authorize, validate, rateLimit, errorHandler
│       ├── money.ts             # bigint paise helpers, commission rounding
│       ├── dates.ts             # Asia/Kolkata business-date helpers
│       └── http.ts              # response envelope, pagination
├── tests/
│   ├── helpers/                 # test DB reset, factories, auth helper
│   ├── integration/             # supertest against real PG
│   └── concurrency/             # parallel booking tests
├── docs/
├── .env.example
├── Dockerfile
├── docker-compose.yml           # local PostgreSQL 16 for dev + tests
└── package.json
```

Changes vs your proposal and why:
- `commissions/` + `payouts/` → **`finance/`**: commission accrual, settlement ledger, and balances are one consistency boundary.
- `pricing/` folded into `libraries/`: prices belong to a library aggregate; bookings call `pricingService.quote()`.
- Top-level `routes/` → single `routes.ts`: each module owns its router.
- `db/` separated from `config/`: transaction + error-mapping is infrastructure, not config.
- Unit tests colocated (`*.test.ts` in the module); `tests/` holds DB-backed suites. Plain E2E folder dropped — the "E2E" flows are supertest integration scenarios.

Per module (create only what's needed):

| File | Responsibility |
|---|---|
| `x.routes.ts` | Paths, middleware chain (auth, role, validate) → controller |
| `x.controller.ts` | Read validated input, call service, shape HTTP response. No business logic, no Prisma |
| `x.service.ts` | Business rules, state transitions, transaction boundaries, authorization on resources |
| `x.repository.ts` | Prisma / raw SQL queries; accepts a `tx` client; no business decisions |
| `x.schema.ts` | Zod schemas (body/query/params) → also feed OpenAPI |
| `x.types.ts` | DTOs / domain types (only when needed) |

---

## Deliverable 5 — Database Design

### 5.1 ER diagram

```mermaid
erDiagram
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  users ||--o{ auth_sessions : "logs in"
  users ||--o| owner_profiles : "may be owner"
  users ||--o{ device_tokens : registers
  users ||--o{ notifications : receives
  owner_profiles ||--o| libraries : "owns (V1 one)"
  libraries ||--o{ library_prices : "priced by"
  libraries ||--o{ seats : contains
  seats ||--o{ seat_blocks : "blocked by"
  users ||--o{ bookings : "student books"
  seats ||--o{ bookings : reserves
  libraries ||--o{ bookings : "denormalised"
  bookings ||--o{ payments : "paid via"
  owner_profiles ||--o{ payouts : "settled by"
  users ||--o{ audit_logs : performs

  bookings {
    uuid id PK
    text booking_ref UK
    uuid student_id FK
    uuid library_id FK
    uuid seat_id FK
    enum booking_type
    enum payment_mode
    int quantity
    date start_date
    date end_date "inclusive"
    daterange period "generated"
    bigint unit_price_paise
    bigint amount_paise
    int commission_bp
    bigint commission_paise
    bigint owner_amount_paise
    enum status
    timestamptz hold_expires_at
    text idempotency_key
  }
  payments {
    uuid id PK
    uuid booking_id FK
    uuid library_id FK
    enum method
    bigint amount_paise
    enum status
    text payer_reference "UTR"
    uuid verified_by FK
    text razorpay_order_id "nullable, later"
  }
  payouts {
    uuid id PK
    uuid owner_id FK
    enum direction
    enum entry_type
    bigint amount_paise
    text reference
    uuid reverses_id FK
    text idempotency_key UK
    uuid created_by FK
  }
  seat_blocks {
    uuid id PK
    uuid seat_id FK
    date start_date
    date end_date
    text reason
  }
  library_prices {
    uuid id PK
    uuid library_id FK
    text seat_type
    enum booking_type
    enum payment_mode
    bigint price_paise
  }
```

### 5.2 Tables, keys, essential columns, constraints

Conventions: `snake_case` physical names preserved from `table.md` (Prisma models use `@@map`/`@map`), `uuid` PKs via `gen_random_uuid()`, `timestamptz` UTC for instants, `date` for Asia/Kolkata business dates, `bigint` paise, FK deletes **RESTRICT** unless stated.

| Table | PK | Essential columns | Constraints / indexes |
|---|---|---|---|
| `roles` | `code text` | `name` | seeded: student, owner, admin |
| `users` | `id` | `phone`, `name`, `email`, `is_active`, `deactivated_at`, timestamps | `UNIQUE(phone)`; partial `UNIQUE(lower(email)) WHERE email IS NOT NULL`; CHECK phone E.164 pattern |
| `user_roles` | `(user_id, role)` | `granted_by`, `created_at` | FK user CASCADE? **No — RESTRICT** (users are deactivated, not deleted) |
| `otp_codes` | `id` | `phone`, `code_hash`, `expires_at`, `attempts`, `consumed_at`, `request_ip` | idx `(phone, created_at DESC)`; purged after 24 h |
| `auth_sessions` | `id` | `user_id`, `refresh_token_hash`, `family_id`, `expires_at`, `revoked_at`, `revoke_reason`, `replaced_by_id`, `user_agent`, `ip`, `last_used_at` | `UNIQUE(refresh_token_hash)`; idx `(user_id) WHERE revoked_at IS NULL`; idx `(family_id)` |
| `owner_profiles` | `user_id` (FK users) | `business_name`, `status` (pending/approved/rejected/suspended), `rejection_reason`, `reviewed_by`, `reviewed_at`, `commission_bp_override` | CHECK override 0–10000 |
| `device_tokens` | `token` | `user_id` CASCADE, `platform`, `last_seen_at` | idx `(user_id)` |
| `libraries` | `id` | `owner_id`, name, description, address, `city`, `area`, pincode, lat/long, opening/closing time, `closed_weekdays smallint[]`, facilities `text[]`, rules, contact_phone, photos `text[]`, `status` (draft/pending/approved/rejected/suspended), `is_accepting_bookings`, `rejection_reason`, `submitted_at`, `reviewed_by/at`, `upi_vpa`, `upi_payee_name`, `payment_qr_path`, `accepts_online_qr`, `accepts_on_site` | FK owner → `owner_profiles(user_id)`; **`UNIQUE(owner_id)`** (V1); idx `(lower(city), lower(area)) WHERE status='approved' AND is_accepting_bookings`; CHECK at least one payment mode accepted when approved (service-level) |
| `library_prices` | `id` | `library_id`, `seat_type`, `booking_type`, `payment_mode`, `price_paise`, timestamps | `UNIQUE(library_id, seat_type, booking_type, payment_mode)`; CHECK `price_paise > 0` |
| `seats` | `id` | `library_id`, `label`, `row_no`, `col_no`, `seat_type`, `status` (active/inactive), timestamps | `UNIQUE(library_id, label)`, `UNIQUE(library_id, row_no, col_no)`; `UNIQUE(id, library_id)` (supports composite FK from bookings) |
| `seat_blocks` | `id` | `seat_id`, `start_date`, `end_date` (inclusive), `reason`, `created_by`, `removed_at` | CHECK end ≥ start; GiST idx `(seat_id, daterange(start_date,end_date,'[]')) WHERE removed_at IS NULL` |
| `bookings` | `id` | see ER + `confirmed_at`, `confirmed_by`, `cancelled_at`, `cancelled_by`, `cancel_reason`, timestamps | see 5.3 |
| `payments` | `id` | `booking_id`, `library_id`, `method` (online_qr/on_site; razorpay later), `amount_paise`, `status` (created/submitted/paid/failed), `payer_reference`, `proof_path`, `submitted_at`, `verified_by`, `verified_at`, `rejection_reason`, `razorpay_order_id NULL UNIQUE`, `razorpay_payment_id NULL UNIQUE` | partial `UNIQUE(library_id, upper(payer_reference)) WHERE status IN ('submitted','paid')` (no UTR reuse); partial `UNIQUE(booking_id) WHERE status='paid'` (one successful payment per booking); idx `(library_id, status, created_at DESC)` |
| `payouts` | `id` | `owner_id`, `direction` (owner_to_platform / platform_to_owner), `entry_type` (payment / adjustment / reversal), `amount_paise` (signed for adjustments), `reference`, `method`, `paid_on`, `note`, `reverses_id`, `idempotency_key`, `created_by`, `created_at` | `UNIQUE(idempotency_key)`; partial `UNIQUE(direction, reference) WHERE reference IS NOT NULL AND entry_type='payment'`; `UNIQUE(reverses_id)` (a row can be reversed once); CHECK `amount_paise <> 0`; CHECK payment rows `> 0`; adjustments require `note`; **no UPDATE/DELETE** (trigger) |
| `settings` | `key` | `value jsonb`, `updated_by`, `updated_at` | value validated by Zod per key |
| `notifications` | `id` | `user_id` CASCADE, `type`, `title`, `body`, `data jsonb`, `booking_id`, `read_at`, `push_status`, `push_attempts`, `next_push_at` | idx `(user_id, created_at DESC)`; partial idx `(next_push_at) WHERE push_status='pending'` |
| `audit_logs` | `id` | `actor_user_id`, `actor_role`, `action`, `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `reason`, `request_id`, `ip`, `created_at` | idx `(entity_type, entity_id, created_at)`; idx `(actor_user_id, created_at)`; append-only |

### 5.3 Booking model (critical)

```sql
-- illustrative design SQL, not final migration
status booking_status NOT NULL  -- pending_payment | payment_submitted | confirmed | rejected | expired | cancelled
period daterange GENERATED ALWAYS AS (daterange(start_date, end_date, '[]')) STORED,

CHECK (end_date >= start_date),
CHECK (quantity > 0),
CHECK (amount_paise > 0 AND commission_paise >= 0 AND owner_amount_paise >= 0),
CHECK (commission_paise + owner_amount_paise = amount_paise),
CHECK (commission_bp BETWEEN 0 AND 10000),
CHECK (status <> 'pending_payment' OR hold_expires_at IS NOT NULL),
FOREIGN KEY (seat_id, library_id) REFERENCES seats (id, library_id),   -- seat really belongs to library
UNIQUE (student_id, idempotency_key),

CONSTRAINT no_double_booking EXCLUDE USING gist (
  seat_id WITH =, period WITH &&
) WHERE (status IN ('pending_payment', 'payment_submitted', 'confirmed'));

-- one unpaid hold per student (B4)
CREATE UNIQUE INDEX bookings_one_open_hold ON bookings (student_id) WHERE status = 'pending_payment';
CREATE INDEX bookings_library_dates ON bookings (library_id, status, start_date);
CREATE INDEX bookings_student_created ON bookings (student_id, created_at DESC);
CREATE INDEX bookings_holds_due ON bookings (hold_expires_at) WHERE status = 'pending_payment';
```

Notes:
- Existing names kept: `pending_payment`, `confirmed`, `cancelled`, `expired`. Added: `payment_submitted`, `rejected`. Removed: `refund_pending`, `refunded` (C8).
- `end_date` stays inclusive (human-friendly, matches existing design). PostgreSQL canonicalises `daterange(a,b,'[]')` to half-open `[a, b+1)`, so a booking ending 14 Mar and one starting 15 Mar do **not** conflict. A boundary test proves it.
- `commission_percent numeric(5,2)` → `commission_bp int`. PG `numeric` is exact, but Prisma surfaces it as `Decimal` and it invites JS float maths; basis points keep everything integer.
- `now()` can't be in an index predicate, so the constraint includes stale `pending_payment` rows. They are cleared **inside** the hold transaction (6.4).

### 5.4 Financial records

| Fact | Where stored | Mutable? |
|---|---|---|
| Price the student pays | `bookings.unit_price_paise`, `amount_paise` (snapshot) | Never after creation |
| Commission rate + amount | `bookings.commission_bp`, `commission_paise` | Never |
| Owner share | `bookings.owner_amount_paise` | Never |
| Money actually received (by owner) | `payments.amount_paise`, `status='paid'`, `payer_reference` | Status only, forward transitions |
| Commission settled by owner | `payouts` (`owner_to_platform`) | Never — corrections via `reversal`/`adjustment` rows |
| Who changed what | `audit_logs` | Append-only |

### 5.5 Transaction boundaries

| Operation | Single transaction contains |
|---|---|
| Create hold | lock seat FOR SHARE → block check → expire stale holds → price quote → insert booking + payment(created) |
| Submit UTR | lock booking FOR UPDATE → status checks → payment → `submitted`, booking → `payment_submitted` |
| Verify / collect | lock booking FOR UPDATE → booking → `confirmed`, payment → `paid` → insert notification → audit |
| Reject payment | booking → `rejected`, payment → `failed`, notification, audit |
| Seat block / deactivate | lock seat FOR UPDATE → overlap check → insert block / update status → audit |
| Record settlement | lock `owner_profiles` row FOR UPDATE → compute outstanding → insert `payouts` → audit |
| OTP verify | lock latest OTP FOR UPDATE → attempt++ / consume → upsert user + role → create session |
| Refresh | lock session FOR UPDATE → reuse check → revoke old, insert new |

### 5.6 Data retention

OTP rows: delete after 24 h. Sessions: delete 30 days after expiry/revocation. Notifications: 180 days **[PCC]**. Bookings, payments, payouts, audit logs: **never deleted** (financial/legal; Indian tax records generally 8 years — confirm with CA). Users: deactivation only; personal-data erasure requests handled by anonymising `users` fields while keeping financial rows.

---

## Deliverable 6 — Booking Architecture

### 6.1 Business dates

All booking dates are `date` values in **Asia/Kolkata**. "Today" is computed once, in SQL or via a single helper: `(now() AT TIME ZONE 'Asia/Kolkata')::date`. Never use `new Date()` date parts on a UTC server.

| Type | Input | Period |
|---|---|---|
| Daily | `startDate`, `quantity` days | `[start, start + quantity − 1]` |
| Monthly | `startDate`, `quantity` months | `[start, (start + quantity months) − 1 day]` (B1) |

Period calculation is one pure function, unit-tested over month ends, leap years, and Dec→Jan.

### 6.2 Availability (read path)

A seat is available for `[s, e]` when: seat `active`, library `approved` and accepting, **no** overlapping `seat_blocks`, and **no** overlapping booking whose status is `payment_submitted`/`confirmed`, or `pending_payment` with `hold_expires_at > now()`. One SQL query with `NOT EXISTS` subqueries using the GiST indexes — no N+1 queries, no caching. The read is advisory; the write path is authoritative.

### 6.3 Concurrency strategy (chosen)

| Option | Verdict |
|---|---|
| App check-then-insert | Rejected — races |
| SERIALIZABLE everywhere | Works but forces retry loops on every write and spurious failures under load |
| `SELECT … FOR UPDATE` on seat for every booking | Serialises all bookings per seat; works but the exclusion constraint already does this more precisely |
| **Exclusion constraint (GiST, `btree_gist`) + READ COMMITTED + seat `FOR SHARE` lock for cross-table rules** | **Chosen.** Booking-vs-booking overlap is enforced by PG itself (a concurrent overlapping insert waits on the uncommitted row, then fails `23P01`). Booking-vs-block is coordinated by the seat row lock: holds take `FOR SHARE`, block/deactivate take `FOR UPDATE`, so they can't interleave. |

### 6.4 Hold creation transaction

```text
BEGIN  (READ COMMITTED)
 1. SELECT seat + library … FOR SHARE OF seats
      → seat active? library approved & accepting? payment mode accepted?   else 409/422
 2. Period valid (B2, B3)?                                                   else INVALID_BOOKING_PERIOD
 3. EXISTS overlapping active seat_block?                                    → SEAT_BLOCKED
 4. UPDATE bookings SET status='expired'
      WHERE status='pending_payment' AND hold_expires_at <= now()
        AND (seat_id = $seat OR student_id = $student)                       -- lazy expiry
 5. quote = price from library_prices(seat_type, type, mode) × quantity;
    commission_bp from owner override or settings; commission = roundHalfUp(amount × bp / 10000)
 6. INSERT booking (pending_payment, hold_expires_at = now() + window(mode)) + payment(created)
COMMIT
 Errors: 23P01 → SEAT_ALREADY_BOOKED · 23505 on bookings_one_open_hold → ACTIVE_HOLD_EXISTS
         23505 on idempotency → return the existing booking (200) · 40P01 → retry once
```

### 6.5 Expiry without races

- **Correctness**: every read treats `pending_payment AND hold_expires_at <= now()` as free; every write that needs the seat expires stale holds first (step 4). No timer is required for correctness.
- **Housekeeping**: scheduler runs `UPDATE … SET status='expired' WHERE status='pending_payment' AND hold_expires_at <= now()` every minute under `pg_try_advisory_lock`.
- **Race with a payment submission**: submission does `UPDATE … WHERE id=$1 AND status='pending_payment' AND hold_expires_at > now()`. Under READ COMMITTED, PG re-evaluates the WHERE after acquiring the row lock, so exactly one of {sweeper, submission} wins.

### 6.6 Late payment (QR paid after hold expired)

Student submits UTR on an `expired` booking → service attempts `UPDATE … SET status='payment_submitted' WHERE id=$1 AND status='expired'`. The exclusion constraint re-checks on UPDATE:
- seat still free → accepted, normal verification;
- seat re-held/booked by someone else → `23P01` → payment saved as `submitted` with flag `late_conflict`, booking stays `expired`, owner + admin notified to refund offline. **A reassigned seat can never be confirmed.**

### 6.7 State machine

```mermaid
stateDiagram-v2
  [*] --> pending_payment : hold created
  pending_payment --> payment_submitted : student submits UTR (online_qr)
  pending_payment --> confirmed : owner records on-site collection
  pending_payment --> expired : hold window passed
  pending_payment --> cancelled : student releases hold
  expired --> payment_submitted : late UTR and seat still free
  payment_submitted --> confirmed : owner verifies payment
  payment_submitted --> rejected : owner rejects (reason required)
  confirmed --> cancelled : admin only, reason required [PCC]
  confirmed --> [*]
  rejected --> [*]
  cancelled --> [*]
```

Terminal: `confirmed` (except admin cancel), `rejected`, `cancelled`. `expired` is terminal except for the guarded late-payment path. Forbidden examples: `rejected → confirmed`, `cancelled → *`, `confirmed → payment_submitted`, any transition by a role not listed. "Active/completed" is **derived** from dates, not stored.

Payment state (separate): `created → submitted → paid | failed`; on-site: `created → paid`.

> **Superseded 2026-12-05:** payment states are now `pending / awaiting_verification / verified / rejected / expired / cancelled`, late payments flag the booking for resolution instead of `late_conflict`, and pricing is standard price + on-site extra charge. See [database-schema.md §8](database-schema.md).

### 6.8 Booking sequence (online QR)

```mermaid
sequenceDiagram
  autonumber
  participant S as Student app
  participant A as API
  participant D as PostgreSQL
  participant O as Owner panel
  S->>A: GET /libraries/:id/availability?type&start&qty
  A->>D: availability query (no locks)
  A-->>S: seats + server price per mode
  S->>A: POST /bookings (Idempotency-Key, seatId, period, mode=online_qr)
  A->>D: BEGIN, seat FOR SHARE, block check, expire stale, INSERT (exclusion)
  alt overlap
    D-->>A: 23P01
    A-->>S: 409 SEAT_ALREADY_BOOKED
  else ok
    D-->>A: COMMIT
    A-->>S: 201 booking_ref, amount, UPI link/QR, hold_expires_at
  end
  S->>S: pay in UPI app (note = booking_ref)
  S->>A: POST /bookings/:id/payment-submission {utr}
  A->>D: guarded UPDATE pending_payment→payment_submitted, UTR unique
  A-->>S: 200 awaiting verification
  O->>A: POST /owner/libraries/:lid/bookings/:id/verify-payment
  A->>D: BEGIN, booking FOR UPDATE, →confirmed, payment→paid, notification row, audit, COMMIT
  A-->>O: 200
  A--)S: push (after commit, outbox retry)
```

### 6.9 Edge-case coverage

| Case | Handling |
|---|---|
| Two students, same seat, same time | Exclusion constraint; one 201, one 409 |
| Daily inside monthly | Same constraint (date ranges overlap regardless of type) |
| Duplicate POST (retry/double-tap) | `Idempotency-Key` → `UNIQUE(student_id, idempotency_key)` returns original |
| Abandoned payment | Hold expires lazily; seat reusable immediately after `hold_expires_at` |
| Seat deactivated mid-hold | Deactivate waits for FOR SHARE holders; existing hold proceeds (B19); new holds rejected |
| Backend restart mid-flow | All state in PG; no in-memory timers; nothing lost |
| Transaction failure | Full rollback; client retries with same idempotency key |
| Owner never verifies | Stays `payment_submitted`; SLA flag to admin (B8) |
| Fake / reused UTR | Owner verification + partial unique index on `(library_id, UTR)` |

### 6.10 Concurrency tests (planned)

Against a real PostgreSQL 16 (Docker), each request on its own pooled connection:
1. 50 students → same seat, identical period → exactly 1 hold.
2. 50 students → same seat, random overlapping daily/monthly periods → resulting active rows pairwise non-overlapping (verified by SQL self-join = 0 rows).
3. Adjacent periods (ends 14th / starts 15th) → both succeed.
4. Expired hold + 20 concurrent new holds → 1 winner; old row `expired`.
5. Sweeper vs UTR submission at the expiry instant → exactly one outcome.
6. Seat block vs concurrent holds → never both block and booking overlapping.
7. Same Idempotency-Key ×20 → 1 row.

---

## Deliverable 7 — Payment & Commission Architecture

### 7.1 V1 payment modes (§7.7)

| | Online QR (`online_qr`) | On-site (`on_site`) |
|---|---|---|
| Who receives money | Owner's business UPI/QR | Owner, at the library |
| Price | Standard online price | Owner-set on-site price (may be higher) |
| Hold window | Short (B7, 15 min) to pay + submit UTR | Long (B9) until visit |
| Confirmation | Owner verifies UTR in bank/UPI app → `confirmed` | Owner records "collected" → `confirmed` |
| Platform verifies money? | **No** — platform records owner's attestation | **No** |

Implications to accept explicitly:
- The platform **cannot guarantee** a payment happened; the owner's confirmation is the source of truth. Booking status, not payment, is the student's proof.
- **Reconciliation aid**: generate `upi://pay?pa=<vpa>&pn=<payee>&am=<amount>&tn=<booking_ref>` (exact amount, booking ref in note), shown as QR/intent link. Owners match the note/amount in their bank app. Requires the owner's VPA (B25); a static QR image cannot carry amount/reference. Verify behaviour with a real merchant VPA before relying on it.
- On-site holds are an abuse vector (reserve without paying) → one open hold per student + bounded window.

### 7.2 Commission & owner earnings (QR model)

Per booking (snapshot at hold creation, frozen):
```
amount_paise        = unit_price_paise × quantity                 (server-computed)
commission_paise    = (amount_paise × commission_bp + 5000) / 10000   (integer, round half-up, B14)
owner_amount_paise  = amount_paise − commission_paise
```
Because the **owner already holds the full amount**, the platform's position is a **receivable**:
```
commission_accrued(owner)   = Σ commission_paise of confirmed bookings (excl. admin-cancelled, [PCC])
commission_settled(owner)   = Σ payouts where direction='owner_to_platform' (payments ± adjustments − reversals)
commission_outstanding      = accrued − settled
owner_net_earnings          = Σ owner_amount_paise of confirmed bookings
```
Settlement rules:
- Admin records a receipt: `POST /admin/settlements` with `Idempotency-Key`; owner row locked `FOR UPDATE`; amount must be ≤ outstanding unless entry is an explicit `adjustment` with a reason.
- No edits/deletes: mistakes fixed by a `reversal` row (`reverses_id`, unique) — history is always reconstructable.
- `UNIQUE(direction, reference)` prevents recording the same bank transfer twice.

**Forward-compatible with Razorpay**: when the platform collects money (`payments.method='razorpay'`), the same ledger uses `direction='platform_to_owner'`, and owner payable = Σ owner_amount of platform-collected bookings − Σ payouts to owner. A mixed period nets the two. No schema change needed.

### 7.3 Settlement sequence

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner
  participant AD as Admin panel
  participant A as API
  participant D as PostgreSQL
  O->>O: transfers commission to platform bank (outside system)
  AD->>A: GET /admin/finance/owners/:ownerId/balance
  A->>D: accrued − settled (aggregate)
  A-->>AD: outstanding ₹X
  AD->>A: POST /admin/settlements (Idempotency-Key, ownerId, amount, reference)
  A->>D: BEGIN, owner_profiles FOR UPDATE, recompute outstanding, INSERT payouts, audit, COMMIT
  alt duplicate key/reference
    D-->>A: 23505
    A-->>AD: 409 SETTLEMENT_ALREADY_RECORDED (or original on same key)
  else
    A-->>AD: 201 ledger entry + new balance
  end
```

### 7.4 When Razorpay is added (design kept ready, not built)

Order creation **after** committing the hold (no transaction over the network); amount from snapshot; checkout signature verification (HMAC-SHA256 of `order_id|payment_id`); webhook HMAC verification over the **raw** body; `payment_events` table with unique event id for dedup; confirmation via the same guarded UPDATE as 6.5 (out-of-order events are harmless); late capture after reassignment → `late_conflict` → refund flow; reconciliation job polling orders stuck in `created`.

---

## Deliverable 8 — REST API Plan (`/api/v1`)

Response envelope: success `{ "data": …, "meta": { page, limit, total } }`; error `{ "error": { "code", "message", "details", "requestId" } }`. Pagination `?page&limit` (limit ≤ 100). Money in paise (integers). Dates `YYYY-MM-DD`; instants ISO-8601 UTC.

### Auth & users
| Method | Path | Role | Input → Output | Constraints |
|---|---|---|---|---|
| POST | `/auth/otp/request` | public | `{phone}` → `{retryAfterSec}` | +91 E.164; cooldown 30 s; ≤5/h per phone, IP rate limit; same response whether user exists or not |
| POST | `/auth/otp/verify` | public | `{phone, code}` → `{accessToken, refreshToken, user, roles}` | ≤5 attempts; first login creates user + `student` role |
| POST | `/auth/refresh` | public | `{refreshToken}` → new pair | rotation; reuse → revoke family, 401 `SESSION_REVOKED` |
| POST | `/auth/logout` | any | — → 204 | revokes current session |
| POST | `/auth/logout-all` | any | — → 204 | revokes all sessions |
| GET/PATCH | `/me` | any | profile | name/email only |
| POST/DELETE | `/me/device-tokens` | any | `{token, platform}` | [PCC] FCM |

### Owners
| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/owners/register` | authenticated | `{businessName}` → adds `owner` role, profile `pending` |
| GET/PATCH | `/owners/me` | owner | profile; status visible |
| GET | `/admin/owners` | admin | `?status&q` |
| GET | `/admin/owners/:ownerId` | admin | profile + library + balances |
| POST | `/admin/owners/:ownerId/approve` · `/reject` · `/suspend` · `/reinstate` | admin | reason required for reject/suspend; audited |

### Libraries & pricing (owner)
| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/owner/libraries` | owner | create draft; 409 `LIBRARY_ALREADY_EXISTS` (V1) |
| GET | `/owner/libraries` | owner | own libraries (one in V1) |
| GET/PATCH | `/owner/libraries/:libraryId` | owner (owns) | edits to approved library: which fields need re-approval? **[PCC]** — default: name/address changes return it to `pending` |
| PUT | `/owner/libraries/:libraryId/prices` | owner | full price matrix; affects new holds only; audited |
| PUT | `/owner/libraries/:libraryId/payment-settings` | owner | VPA, payee, QR path, modes |
| POST | `/owner/libraries/:libraryId/submit` | owner | needs approved owner, ≥1 active seat, prices for every seat type × accepted mode |
| POST | `/owner/libraries/:libraryId/pause` · `/resume` | owner | toggles `is_accepting_bookings` |
| POST | `/owner/libraries/:libraryId/uploads` | owner | signed upload URL **[PCC]** |
| GET | `/admin/libraries` · `/admin/libraries/:id` | admin | filters by status/city |
| POST | `/admin/libraries/:id/approve` · `/reject` · `/suspend` · `/reinstate` | admin | audited |

### Seats
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/owner/libraries/:libraryId/seats` | owner | grid |
| POST | `/owner/libraries/:libraryId/seats/grid` | owner | `{rows, cols, seatType, labelPrefix}` bulk create; transactional |
| POST | `/owner/libraries/:libraryId/seats` | owner | single seat |
| PATCH | `/owner/libraries/:libraryId/seats/:seatId` | owner | label/type/position; type change with active bookings → 409 |
| POST | `…/seats/:seatId/deactivate` · `/activate` | owner | FOR UPDATE lock |
| GET/POST | `…/seats/:seatId/blocks` | owner | `{startDate, endDate, reason}`; 409 `SEAT_HAS_BOOKINGS` |
| DELETE | `…/seats/:seatId/blocks/:blockId` | owner | soft remove |

### Public catalogue
| Method | Path | Notes |
|---|---|---|
| GET | `/libraries` | `?city&area&q&page&limit` — approved + accepting only; includes from-price |
| GET | `/libraries/:libraryId` | details, facilities, rules, hours, total seats, prices |
| GET | `/libraries/:libraryId/availability` | `?bookingType&startDate&quantity` → computed period + seats with `available` + price per mode |
| GET | `/meta/cities` | distinct cities/areas from approved libraries |

### Bookings & payments
| Method | Path | Role | Notes |
|---|---|---|---|
| POST | `/bookings` | student | `Idempotency-Key` header; `{seatId, bookingType, startDate, quantity, paymentMode}` → 201 booking + payment instructions; never accepts a price from client |
| GET | `/bookings/me` | student | `?status&page` |
| GET | `/bookings/:bookingId` | student (own) | 404 for others (no existence leak) |
| POST | `/bookings/:bookingId/payment-submission` | student (own) | `{utr}`; 409 `PAYMENT_ALREADY_SUBMITTED`, `UTR_ALREADY_USED`, late path 6.6 |
| POST | `/bookings/:bookingId/release` | student (own) | `pending_payment` → `cancelled` |
| GET | `/owner/libraries/:libraryId/bookings` | owner | `?status&from&to&page` |
| GET | `/owner/libraries/:libraryId/bookings/:bookingId` | owner | |
| POST | `…/bookings/:bookingId/verify-payment` | owner | `payment_submitted` → `confirmed` |
| POST | `…/bookings/:bookingId/reject-payment` | owner | `{reason}` |
| POST | `…/bookings/:bookingId/record-onsite-payment` | owner | amount must equal snapshot in V1 |
| GET | `/owner/libraries/:libraryId/students` | owner | students with bookings at this library (min fields: name, phone, active bookings) |
| GET | `/owner/libraries/:libraryId/payments` | owner | |
| GET | `/admin/bookings` · `/admin/bookings/:id` | admin | filters |
| POST | `/admin/bookings/:id/cancel` | admin | `{reason}` **[PCC]** |
| GET | `/admin/payments` | admin | `?status&method&late_conflict` |

### Finance, dashboards, notifications, admin
| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/owner/libraries/:libraryId/dashboard` | owner | totals, active, revenue, commission, net, outstanding |
| GET | `/owner/finance/ledger` | owner | settlements + balance |
| GET | `/admin/dashboard` | admin | platform totals |
| GET | `/admin/finance/owners` | admin | balances per owner (paginated aggregate) |
| GET | `/admin/finance/owners/:ownerId/ledger` | admin | |
| POST | `/admin/settlements` | admin | `Idempotency-Key`; audited |
| POST | `/admin/settlements/:id/reverse` | admin | `{reason}` |
| GET/PATCH | `/admin/settings` | admin | commission_bp, hold windows; audited |
| GET | `/admin/students` · `/admin/users/:id` | admin | |
| POST | `/admin/users/:id/deactivate` · `/activate` | admin | revokes sessions |
| GET | `/admin/audit-logs` | admin | filters |
| GET | `/notifications` · POST `/notifications/:id/read` · `/notifications/read-all` | any | own only |
| GET | `/health/live` · `/health/ready` | public | ready checks DB |

Domain error codes (initial): `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `OTP_INVALID`, `OTP_EXPIRED`, `OTP_ATTEMPTS_EXCEEDED`, `OTP_RATE_LIMITED`, `SESSION_REVOKED`, `OWNER_NOT_APPROVED`, `OWNER_ACCESS_DENIED`, `LIBRARY_ALREADY_EXISTS`, `LIBRARY_NOT_APPROVED`, `LIBRARY_NOT_ACCEPTING`, `LIBRARY_INCOMPLETE`, `SEAT_INACTIVE`, `SEAT_BLOCKED`, `SEAT_HAS_BOOKINGS`, `SEAT_ALREADY_BOOKED`, `INVALID_BOOKING_PERIOD`, `PRICE_NOT_CONFIGURED`, `PAYMENT_MODE_NOT_ACCEPTED`, `ACTIVE_HOLD_EXISTS`, `BOOKING_HOLD_EXPIRED`, `INVALID_BOOKING_TRANSITION`, `PAYMENT_ALREADY_SUBMITTED`, `UTR_ALREADY_USED`, `PAYMENT_VERIFICATION_FAILED`, `SETTLEMENT_ALREADY_RECORDED`, `SETTLEMENT_EXCEEDS_OUTSTANDING`.

---

## Deliverable 9 — Development Roadmap (one developer)

| Phase | Scope | Depends on | Est. dev-days | Acceptance criteria |
|---|---|---|---|---|
| 0 | This review; get B-questions answered; finalise schema | — | 2–3 (+ client wait) | B1–B26 answered or defaults accepted in writing |
| 1 | Foundation: Prisma + baseline migration (incl. hand SQL), env, logger, errors, envelope, validation, Swagger, Docker PG, Vitest + test DB, CI (lint, typecheck, test, `migrate deploy` on fresh DB) | 0 | 4 | `npm test` green in CI against PG; `/health/ready` checks DB |
| 2 | Auth: OTP (dev provider + real adapter), sessions, rotation + reuse detection, RBAC, `/me`, admin CLI | 1 | 5 | Tests: OTP limits, refresh reuse revokes family, role guards |
| 3 | Owners + libraries + pricing + approvals + public search + audit | 2 | 6 | Unapproved libraries never in search; ownership checks tested |
| 4 | Seats, grid, blocks, availability | 3 | 4 | Block vs booking overlap rejected; availability query plan uses indexes |
| 5 | Booking engine: period calc, holds, lazy expiry, state machine, idempotency, sweeper, concurrency suite | 4 | 8 | All 6.10 tests pass repeatedly (run ×20) |
| 6 | Manual payments: UTR submission, owner verify/reject, on-site collection, late-conflict path, notification outbox | 5 | 5 | Reassigned seat cannot be confirmed (test) |
| 7 | Finance: commission snapshot tests, ledger, settlements, reversals, balances | 6 | 5 | Property tests: commission + owner = amount; duplicate settlement impossible |
| 8 | Dashboards, admin APIs, notifications list, FCM push (if confirmed) | 7 | 6 | Aggregates match ledger in fixtures |
| 9 | Hardening: security tests (IDOR on every owner route), rate limits, load test availability, docs | 8 | 5 | OWASP API checklist done |
| 10 | Render + Supabase prod, migrations, webhooks N/A, monitoring, runbook, handover | 9 | 3 | Rollback rehearsed on staging |
| (6b) | Razorpay, when re-enabled | 6 | 6–8 | 7.4 behaviours tested |

**Total ≈ 53–55 dev-days (~11 weeks) + ~15% buffer ≈ 12–13 weeks**, excluding client wait time and Razorpay.

Top risks (address first):
- **R1 OTP in India requires TRAI DLT registration** (entity, sender ID, template) for SMS providers — takes days to weeks and blocks real login. Start now, or use Firebase Phone Auth (backend verifies Firebase ID token; handles SMS delivery) as a fallback — trade-off: another dependency in the auth path.
- **R2 Commission collection under QR model** is unenforceable in software; it's a business/legal problem. Get B16–B17 answered.
- **R3 Prisma vs hand-written SQL drift** — exclusion constraint/partial indexes could be dropped by a careless generated migration. Mitigate with CI test that asserts the constraints exist.
- **R4 Supabase pooling** — runtime via Supavisor pooler with a small connection limit; migrations via direct/session URL. Confirm Prisma pg-adapter settings for transaction-mode pooling during Phase 1.
- **R5 Render free tier sleeps** — production needs an always-on instance (cold starts break OTP UX; the scheduler stops).
- **R6 Owner verification latency** — student waits for a human; set expectations in the app and admin SLA alerts.

---

## Deliverable 10 — Final Recommendations

1. **Architecture**: Modular monolith is right for V1. Merge commissions/payouts into `finance`, fold pricing into `libraries`, keep jobs in-process with DB-enforced correctness. No Redis/queues.
2. **Is `table.md` sufficient?** It's a solid inventory (13 tables, good instincts: paise, exclusion constraint, snapshot fields). Not sufficient on its own: it needs **4 additions** (`auth_sessions`, `seat_blocks`, `library_prices`, `audit_logs`) and has **1 possibly unnecessary** table (`roles` — kept to respect the design).
3. **Necessary DB changes** (beyond adding tables): roles via `user_roles` (drop `users.role`); payments provider-agnostic; `payouts.direction` + immutable ledger; booking statuses `payment_submitted`/`rejected`, remove refund statuses; `commission_bp` int; one-library `UNIQUE(owner_id)`; seat→library composite FK; remove `seats.blocked` and per-seat prices; UTR uniqueness; one open hold per student.
4. **Must be confirmed before the affected phase**: B1–B3 (before Phase 5), B7–B10, B25 (before Phase 6), B12–B17 (before Phase 7), B20 (now — DLT lead time), C10/C11 (before Phase 3/8). And: **has `001_init.sql` been applied anywhere?**
5. **First risks to tackle**: R1 (OTP/DLT), R2 (commission collection), C3 (Prisma baseline with hand SQL proven in CI).
6. **Implement first**: Phase 1 foundation, then **Auth** (everything depends on identity + RBAC). In parallel during Phase 1, write a throwaway SQL spike of the booking exclusion constraint + 50-way concurrency test against Docker PG — it validates the riskiest design decision cheaply before the schema is frozen.
