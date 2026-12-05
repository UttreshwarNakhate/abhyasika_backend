# Abhyasika — Database Schema & Table Mapping (V1)

Status: **Applied** (migrations `20261124105531_init`, `20261125000000_manual_constraints` and `20261205000000_payment_pricing_v1`, verified with no drift on 2026-12-05). Sources: [`/table.md`](../../table.md), [Phase 0 review](phase-0-architecture-review.md).
Files: [`prisma/schema.prisma`](../prisma/schema.prisma) (tables, keys, FKs, indexes) and
[`manual_constraints/migration.sql`](../prisma/migrations/20261125000000_manual_constraints/migration.sql) (CHECK, EXCLUDE, triggers, role seed) and
[`payment_pricing_v1/migration.sql`](../prisma/migrations/20261205000000_payment_pricing_v1/migration.sql) (payment & pricing model, see §8).

## 1. Table ↔ model mapping

| # | Table | Prisma model | Origin | Module | Purpose |
|---|---|---|---|---|---|
| 1 | `roles` | `Role` | table.md | auth | Role master (student, owner, admin) |
| 2 | `users` | `User` | table.md | users | Identity: phone, name, email, active |
| 3 | `user_roles` | `UserRole` | table.md | auth | User ↔ role (many-to-many) |
| 4 | `otp_codes` | `OtpCode` | table.md | auth | Hashed OTPs, expiry, attempts |
| 5 | `auth_sessions` | `AuthSession` | **added** | auth | Refresh-token rotation, revocation |
| 6 | `owner_profiles` | `OwnerProfile` | table.md | owners | Owner approval workflow, commission override |
| 7 | `device_tokens` | `DeviceToken` | table.md | notifications | FCM tokens |
| 8 | `libraries` | `Library` | table.md | libraries | Library details, status, payment settings |
| 9 | `library_prices` | `LibraryPrice` | **added** | libraries | Vendor prices: seat type × plan → standard price + on-site extra charge |
| 10 | `seats` | `Seat` | table.md | seats | Seat grid, type, active/inactive |
| 11 | `seat_blocks` | `SeatBlock` | **added** | seats | Date-ranged seat blocking |
| 12 | `bookings` | `Booking` | table.md | bookings | Reservation, state, frozen financial snapshot |
| 13 | `payments` | `Payment` | table.md | payments | Payment attempts (online QR / on-site): claimed vs received amount, verification |
| 14 | `payouts` | `Payout` | table.md | finance | Append-only owner ↔ platform settlement ledger |
| 15 | `settings` | `Setting` | table.md | admin | Typed key/value platform config |
| 16 | `notifications` | `Notification` | table.md | notifications | In-app notification + push outbox |
| 17 | `audit_logs` | `AuditLog` | **added** | audit | Append-only trail of sensitive actions |

All 13 `table.md` names are kept unchanged. 12 PostgreSQL enums are defined (`booking_status`, `payment_mode`, ...).

## 2. Relationships

`1—N` = one parent, many children. "Restrict" = parent cannot be deleted while referenced.

| Parent | Child | Cardinality | FK column(s) → parent | ON DELETE | Meaning |
|---|---|---|---|---|---|
| `users` | `user_roles` | 1—N | `user_id` → `id` | Restrict | Roles held by a user |
| `roles` | `user_roles` | 1—N | `role_code` → `code` | Restrict | Users holding a role |
| `users` | `auth_sessions` | 1—N | `user_id` → `id` | Cascade | Login sessions |
| `auth_sessions` | `auth_sessions` | 1—1 | `replaced_by_id` → `id` | Set null | Rotation chain (old → new) |
| `users` | `owner_profiles` | 1—0..1 | `user_id` (PK) → `id` | Restrict | Owner profile of a user |
| `users` | `owner_profiles` | 1—N | `reviewed_by` → `id` | Restrict | Admin who reviewed |
| `users` | `device_tokens` | 1—N | `user_id` → `id` | Cascade | Push tokens |
| `owner_profiles` | `libraries` | 1—0..1 (V1) | `owner_id` (unique) → `user_id` | Restrict | Owner's library; becomes 1—N in V2 by dropping the unique |
| `users` | `libraries` | 1—N | `reviewed_by` → `id` | Restrict | Admin who reviewed |
| `libraries` | `library_prices` | 1—N | `library_id` → `id` | Cascade | Price matrix (config only) |
| `libraries` | `seats` | 1—N | `library_id` → `id` | Restrict | Seats in a library |
| `seats` | `seat_blocks` | 1—N | `seat_id` → `id` | Restrict | Blocked date ranges |
| `users` | `seat_blocks` | 1—N | `removed_by` → `id` | Restrict | Who unblocked |
| `users` | `bookings` | 1—N | `student_id` → `id` | Restrict | Student's bookings |
| `libraries` | `bookings` | 1—N | `library_id` → `id` | Restrict | Library's bookings (denormalised) |
| `seats` | `bookings` | 1—N | **(`seat_id`, `library_id`) → (`id`, `library_id`)** | Restrict | Seat must belong to the booking's library |
| `users` | `bookings` | 1—N | `confirmed_by`, `cancelled_by`, `resolved_by` → `id` | Restrict | Owner/admin who acted |
| `bookings` | `payments` | 1—N | **(`booking_id`, `library_id`) → (`id`, `library_id`)** | Restrict | Attempts for a booking; library must match |
| `libraries` | `payments` | 1—N | `library_id` → `id` | Restrict | Owner payment queries, UTR uniqueness |
| `users` | `payments` | 1—N | `verified_by` → `id` | Restrict | Owner who verified |
| `owner_profiles` | `payouts` | 1—N | `owner_id` → `user_id` | Restrict | Owner's ledger |
| `payouts` | `payouts` | 1—0..1 | `reverses_id` (unique) → `id` | Restrict | Reversal cancels exactly one entry |
| `users` | `notifications` | 1—N | `user_id` → `id` | Cascade | Recipient |
| `bookings` | `notifications` | 1—N | `booking_id` → `id` | Restrict | Related booking (optional) |

Cascade is used only for disposable per-user data (sessions, device tokens, notifications) and library config (prices).
Users are deactivated, never deleted, so those cascades are not reachable in normal operation.
Composite FKs use `ON UPDATE RESTRICT`, so moving a seat to another library can never re-point historical bookings.

```mermaid
erDiagram
  roles ||--o{ user_roles : grants
  users ||--o{ user_roles : holds
  users ||--o{ auth_sessions : "logs in"
  auth_sessions |o--o| auth_sessions : "rotated to"
  users ||--o| owner_profiles : "is owner"
  users ||--o{ device_tokens : registers
  users ||--o{ notifications : receives
  owner_profiles ||--o| libraries : "owns (V1 one)"
  libraries ||--o{ library_prices : "priced by"
  libraries ||--o{ seats : contains
  seats ||--o{ seat_blocks : "blocked by"
  users ||--o{ bookings : "student books"
  libraries ||--o{ bookings : has
  seats ||--o{ bookings : "reserved by"
  bookings ||--o{ payments : "paid via"
  libraries ||--o{ payments : receives
  bookings ||--o{ notifications : about
  owner_profiles ||--o{ payouts : "settled by"
  payouts |o--o| payouts : reverses
```

## 3. Audit stamps (every table)

Every table has the same four columns:

| Column | Type | Set by | Rule |
|---|---|---|---|
| `created_by` | uuid, nullable | Application | Acting user. NULL = system job or anonymous (OTP request, self-signup). **NOT NULL** on `seat_blocks` and `payouts`. Immutable (trigger). |
| `updated_by` | uuid, nullable | Application | Last acting user. Defaults to `created_by` on insert (trigger). |
| `created_at` | timestamptz | DB default `now()` | Immutable (trigger). |
| `updated_at` | timestamptz | DB trigger | Equals `created_at` on insert, `now()` on every update, including raw SQL. |

- **No foreign keys on `*_by`.** Users are never deleted, so an FK adds little integrity. It would also need 34 back-relations
  on `User` and couple every module to it. Who did what on sensitive actions is recorded in `audit_logs`.
  Action-specific actors keep their FKs: `reviewed_by`, `confirmed_by`, `cancelled_by`, `resolved_by`, `verified_by`, `removed_by`.
- **Merged columns** (same meaning, so no duplicates): `user_roles.granted_by` → `created_by`;
  `audit_logs.actor_user_id` → `created_by`. `seat_blocks.created_by`, `payouts.created_by` and `settings.updated_by` became stamps.
- **Append-only tables** (`payouts`, `audit_logs`): the trigger runs on INSERT only, so `updated_*` always equal `created_*`.
- **Who sets `*_by`** (Phase 2): a Prisma client extension reads the authenticated actor from request context
  (AsyncLocalStorage) and stamps `createdBy`/`updatedBy` on every create/update. Raw-SQL writes such as the booking hold and
  the sweeper must set them explicitly (NULL for system jobs). Otherwise the previous `updated_by` would silently remain.
- Prisma `@updatedAt` is **not** used: it only applies to Prisma calls, while the trigger covers every write path.

## 4. Integrity rules and where they live

| Rule | Mechanism | Location |
|---|---|---|
| No overlapping active bookings per seat | `EXCLUDE USING gist (seat_id =, daterange &&)` on active statuses | manual migration |
| No overlapping active blocks per seat | Same pattern, `WHERE removed_at IS NULL` | manual migration |
| One unpaid hold per student [PCC B4] | `EXCLUDE USING btree (student_id =) WHERE pending_payment` | manual migration |
| UTR used once per library (live payments) | `EXCLUDE USING btree (library_id =, payer_reference =)` | manual migration |
| One verified / one open payment per booking | `EXCLUDE USING btree (booking_id =)` with status predicates | manual migration |
| Payment amount = booking amount; booking, channel, claimed and received amounts immutable | `payments_guard_amounts` trigger | payment_pricing_v1 |
| `verified` needs verifier, time and received amount; online claim needs claimed amount | CHECK | payment_pricing_v1 |
| Extra charge ≥ 0 and only on on-site bookings; `amount = unit × quantity + extra` | CHECK | payment_pricing_v1 |
| Resolution case: flag + reason together; closing needs actor + time + note, only if flagged | CHECK | payment_pricing_v1 |
| One price row per seat type × plan; extra charge ≥ 0 | Unique index, CHECK | schema.prisma, payment_pricing_v1 |
| Bank reference recorded once per direction | `EXCLUDE USING btree (direction =, reference =)` | manual migration |
| `commission + owner_amount = amount` | CHECK | manual migration |
| Reservation + financial snapshot immutable | `BEFORE UPDATE` trigger | manual migration |
| Bookings/payments never deleted; payouts/audit logs append-only | Triggers | manual migration |
| Reversal exactly cancels one entry of same owner/direction | `BEFORE INSERT` trigger | manual migration |
| Seat belongs to booking's library | Composite FK | schema.prisma |
| One library per owner (V1) | `UNIQUE(owner_id)` | schema.prisma |
| Idempotent booking creation | `UNIQUE(student_id, idempotency_key)` | schema.prisma |
| Idempotent settlement recording | `UNIQUE(idempotency_key)` | schema.prisma |
| Search / hold-sweeper / unread / push-due indexes | Partial indexes (`partialIndexes` preview) | schema.prisma |

**Why some unique rules are EXCLUDE constraints instead of partial unique indexes.** With the `partialIndexes`
preview, Prisma exposes a partial unique index as a `findUnique` key. `findUnique({ where: { studentId } })`
would compile and silently return an arbitrary booking. `EXCLUDE USING btree (... WITH =) WHERE (...)` enforces
exactly the same rule and stays invisible to the client. Violations raise SQLSTATE `23P01` with the constraint
name, and services map that name to a domain error.

**Why there are no expression indexes or generated columns.** Prisma would generate `DROP` statements for them
in later migrations. City/area search uses application-maintained `city_key` / `area_key` (lower-cased, CHECK
enforced). Overlap checks use `daterange(...)` inside the EXCLUDE constraints, which also supply the GiST indexes.

## 5. Changes vs `table.md` and the legacy SQL

| Item | Legacy (`docs/reference/001_init.legacy.sql`) | Now | Reason |
|---|---|---|---|
| Roles | `users.role` enum | `roles` + `user_roles` per table.md | Multiple roles per person |
| Owner status | `approval_status` (3 values) | `owner_status` + `suspended`, `reviewed_by` | Admin suspension, audit |
| Library prices | 2 price columns on `libraries`, overrides on `seats` | `library_prices`: standard price + on-site extra per seat type × plan | Online vs on-site prices, extra charges recorded separately (§8) |
| Library owner FK | → `users` | → `owner_profiles`, unique | Only owners own libraries; V1 one library |
| Seat status | `active / blocked / inactive` | `active / inactive` + `seat_blocks` | Blocking is date-based |
| Booking statuses | `…, refund_pending, refunded` | `pending_payment, payment_submitted, confirmed, rejected, expired, cancelled` | QR verification flow; refunds are V2 |
| Commission | `commission_percent numeric(5,2)` | `commission_bp int` | Integer arithmetic end to end |
| Booking lock | `lock_expires_at` | `hold_expires_at` | Naming consistency |
| Payments | Razorpay ids required | `method`, `payer_reference` (UTR), claimed / received amounts, verification fields; no gateway columns | No gateway in V1 (§8) |
| Payouts | One direction | `direction`, `entry_type`, `reverses_id`, `idempotency_key`; append-only | Owner pays commission in the QR model |
| Settings | `value text` | `value jsonb`, `updated_by` | Typed values, audit |
| Audit stamps | `created_at` on most tables, `updated_at` on some | `created_by`, `updated_by`, `created_at`, `updated_at` on all 17 tables | Traceability; DB-maintained `updated_at` |
| Notifications | `is_read` | `read_at`, `type`, `booking_id`, push outbox columns | Delivery retries |

## 6. Pending decisions that touch the schema

| [PCC] | Affects | Current default in schema |
|---|---|---|
| B1 monthly period | `bookings` | App computes. DB enforces only the daily formula. |
| B2 quantity limits | `bookings.quantity` | App validation only |
| B4 one open hold | `bookings_one_open_hold_per_student` | Enforced |
| B10/B11/G5 pricing model | `library_prices` | seat type × plan; standard price + fixed on-site extra (§8) |
| B12 per-owner commission | `owner_profiles.commission_bp_override` | Nullable column |
| B24 opening hours | `libraries.opening_time/closing_time/closed_weekdays` | Single pair + closed weekdays |
| C10 images / QR / payment proof | `photos`, `payment_qr_path`, `proof_path` | Storage paths, nullable |
| C11 FCM push | `device_tokens`, notification push columns | Present; `push_status` can be `skipped` |

## 6a. Session time zone (migration `20261206000000_database_timezone_utc`)

Every database session must run with `TimeZone = UTC`. The Prisma pg driver adapter exchanges `timestamptz` values
as offset-less UTC text; under any other session time zone PostgreSQL shifts every application-written instant (seen
locally with `Asia/Calcutta`: holds expired on creation). The migration sets the database default; the API checks the
session at startup (`assertUtcSession`). `date` and `time` columns hold local calendar dates / wall-clock times and
are unaffected.

## 7. Changing the schema from now on

1. Edit `schema.prisma`, then run `npm run db:migrate:create -- --name <change>`. Review the generated SQL and add any
   hand-written CHECK/EXCLUDE/trigger SQL for new tables, including the `<table>_stamp_audit` trigger.
2. `npm run db:migrate:dev` applies it locally. Never edit a migration that has already been applied anywhere.
3. Drift check, which must print "No difference detected":
   `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`
4. Production: `npx prisma migrate deploy` using `DIRECT_URL`. Never `db push`.

## 8. Payment & pricing model (migration `20261205000000_payment_pricing_v1`, 2026-12-05)

Settles gaps G1–G5 between the original schema and the UPDATED V1 payment requirements. Each decision follows
the master prompt or the Phase 0 default. Items marked **[PCC]** still need client confirmation, but the schema
already supports the alternative answer, so a different answer changes application code only.

### 8.1 Decisions

| Gap | Decision | Where |
|---|---|---|
| **G5** pricing rule | The vendor sets a **standard price** per seat type × plan (daily/monthly), which is also the online (vendor QR) price, plus an optional **fixed on-site extra charge** (default 0). On-site unit price = standard + extra. No on-site discount. **[PCC]** whether the extra is per day/month (current default, matches the prompt example ₹100 → ₹120 per day) or once per booking; the booking stores the computed total, so either rule fits. | `library_prices.price_paise`, `on_site_extra_paise`; unique `(library_id, seat_type, booking_type)` |
| **G1** price breakdown | Each booking freezes the standard unit price and the **total** extra charge separately: `amount = unit_price × quantity + extra_charge`. Online bookings always have extra = 0. Historical prices (G6) are preserved by this frozen snapshot plus audit logs of price changes; `library_prices` holds current prices only. | `bookings.unit_price_paise`, `extra_charge_paise`, `amount_paise` |
| **G2** amounts | `payments.amount_paise` = final payable (always equal to the booking amount, enforced by trigger). `claimed_amount_paise` = what the student says they paid (required on online claims). `received_amount_paise` = what the vendor/admin confirms was received (required for `verified`). A claim or UTR never proves payment. Recorded amounts are immutable; a new attempt is a new row. **[PCC]** what happens when received ≠ payable: V1 default is that the service confirms a booking only when received = payable; anything else goes to reject or admin correction. | `payments` |
| **G3** statuses | `pending → awaiting_verification → verified \| rejected`; on-site `pending → verified`; `pending → expired` when the hold lapses; `pending \| awaiting_verification → cancelled` when the booking is released or cancelled. Renamed in place from `created / submitted / paid / failed`. `rejection_reason` holds the reason for both `rejected` and `cancelled`. | `payment_status` enum |
| **G4** exceptions | Money received after the hold expired and the seat was taken is never auto-allocated. The booking keeps its status (e.g. `expired`, which does not hold the seat) and is **flagged**: `resolution_required_at` + `resolution_reason`. An admin closes the case (`resolved_at/by` + `resolution_note`) by confirming the booking (only if the seat is free, which the overlap constraint enforces) or cancelling it (refund offline). Replaces `payments.late_conflict`. | `bookings.resolution_*`; partial index `bookings_resolution_open_idx` |

### 8.2 Payment state machine

```mermaid
stateDiagram-v2
  [*] --> pending : booking hold created
  pending --> awaiting_verification : student submits claim (UTR + amount) — online_qr
  pending --> verified : vendor records on-site receipt (received amount)
  awaiting_verification --> verified : vendor/admin confirms receipt (received amount)
  awaiting_verification --> rejected : vendor/admin rejects (reason)
  pending --> expired : hold window passed
  pending --> cancelled : hold released / booking cancelled
  awaiting_verification --> cancelled : booking cancelled by admin
  verified --> [*]
  rejected --> [*]
  expired --> [*]
  cancelled --> [*]
```

Booking status stays separate. `verified` only ever comes from an authorised vendor (own library) or admin.

### 8.3 Data migration (databases that already had rows)

- Payment statuses were renamed in place, so existing rows keep their meaning.
- `verified` rows got `received_amount = amount`; online `awaiting_verification`/`verified` rows got `claimed_amount = amount`.
- Bookings got `extra_charge = 0`. Their `unit_price` already held the full price, so the formula still holds.
- Bookings with a `late_conflict` payment were flagged for resolution before the column was dropped.
- Price pairs were merged: online row = standard price, on-site row → extra = on-site − online, or 0 if on-site was cheaper (the migration raises a WARNING with the count). Rows priced on-site only kept their price as the standard price.

Verified against seeded old-shape data before release (scratch database, all cases above).
