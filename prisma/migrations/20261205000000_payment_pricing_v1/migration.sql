-- =============================================================================================
-- Abhyasika — payment & pricing model for vendor-QR / on-site payments (gaps G1–G5, 2026-12-05)
-- =============================================================================================
-- Decisions and rationale: docs/database-schema.md §8.
--
--   G1  bookings.extra_charge_paise   standard price and on-site extra charge stored separately
--   G2  payments.claimed_amount_paise / received_amount_paise   student claim vs confirmed receipt
--   G3  payment_status                pending / awaiting_verification / verified / rejected /
--                                     expired / cancelled
--   G4  bookings.resolution_*         "requires resolution" marker; replaces payments.late_conflict
--   G5  library_prices                one row per seat type × plan: standard price + on-site extra
--
-- Hand-written on purpose. Prisma's generated SQL would recreate payment_status (breaking the
-- CHECK / EXCLUDE predicates that reference it), drop on-site prices and late-conflict flags
-- without migrating them, and fail to add a NOT NULL column to a non-empty table.
-- Index / FK names match what Prisma generates, so `prisma migrate diff` reports no drift.
--
-- Safe on databases that already contain data: every structural change carries its data along.
-- Values added to an enum cannot be used inside the transaction that adds them, so nothing below
-- refers to 'expired' or 'cancelled'.
-- =============================================================================================

BEGIN;

-- ---------------------------------------------------------------------------------------------
-- G3  payment_status: rename in place
-- ---------------------------------------------------------------------------------------------
-- Enum values keep their identity when renamed, so existing rows, CHECK constraints and EXCLUDE
-- predicates keep working and simply read with the new names.
ALTER TYPE payment_status RENAME VALUE 'created'   TO 'pending';
ALTER TYPE payment_status RENAME VALUE 'submitted' TO 'awaiting_verification';
ALTER TYPE payment_status RENAME VALUE 'paid'      TO 'verified';
ALTER TYPE payment_status RENAME VALUE 'failed'    TO 'rejected';
ALTER TYPE payment_status ADD VALUE 'expired';     -- hold expired before payment was verified
ALTER TYPE payment_status ADD VALUE 'cancelled';   -- booking released / cancelled while unpaid

ALTER TABLE payments ALTER COLUMN status SET DEFAULT 'pending';

-- Constraint names follow the new vocabulary (definitions are unchanged by the rename).
ALTER TABLE payments RENAME CONSTRAINT payments_submitted_chk        TO payments_awaiting_verification_chk;
ALTER TABLE payments RENAME CONSTRAINT payments_failed_chk           TO payments_rejected_chk;
ALTER TABLE payments RENAME CONSTRAINT payments_one_paid_per_booking TO payments_one_verified_per_booking;


-- ---------------------------------------------------------------------------------------------
-- G2  payments: claimed amount (student) vs received amount (vendor/admin)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE payments
  ADD COLUMN claimed_amount_paise  BIGINT,
  ADD COLUMN received_amount_paise BIGINT;

-- Existing rows: a verified payment was confirmed for the payable amount, and an online claim
-- was made for the payable amount (the only amount the old model knew).
UPDATE payments SET received_amount_paise = amount_paise WHERE status = 'verified';
UPDATE payments SET claimed_amount_paise  = amount_paise
 WHERE method = 'online_qr' AND status IN ('awaiting_verification', 'verified');

ALTER TABLE payments DROP CONSTRAINT payments_paid_chk;
ALTER TABLE payments
  ADD CONSTRAINT payments_claimed_amount_chk  CHECK (claimed_amount_paise IS NULL OR claimed_amount_paise > 0),
  ADD CONSTRAINT payments_received_amount_chk CHECK (received_amount_paise IS NULL OR received_amount_paise > 0),
  -- VERIFIED means an authorised person confirmed receipt of a stated amount.
  ADD CONSTRAINT payments_verified_chk        CHECK (status <> 'verified'
                                                     OR (verified_at IS NOT NULL AND verified_by IS NOT NULL
                                                         AND received_amount_paise IS NOT NULL)),
  -- An online claim always states what the student says they paid.
  ADD CONSTRAINT payments_online_claim_chk    CHECK (method <> 'online_qr'
                                                     OR status NOT IN ('awaiting_verification', 'verified')
                                                     OR claimed_amount_paise IS NOT NULL);

-- Server-side pricing guard: a payment is always for exactly the booking's payable amount, and
-- the booking, channel and recorded amounts never change afterwards (a new attempt = new row).
CREATE FUNCTION payments_guard_amounts() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  booking_amount bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT amount_paise INTO booking_amount FROM bookings WHERE id = NEW.booking_id;
    IF FOUND AND NEW.amount_paise <> booking_amount THEN
      RAISE EXCEPTION 'payments: amount_paise % does not match booking % amount_paise %',
        NEW.amount_paise, NEW.booking_id, booking_amount
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.booking_id, NEW.library_id, NEW.method, NEW.amount_paise)
       IS DISTINCT FROM (OLD.booking_id, OLD.library_id, OLD.method, OLD.amount_paise)
     OR (OLD.claimed_amount_paise  IS NOT NULL AND NEW.claimed_amount_paise  IS DISTINCT FROM OLD.claimed_amount_paise)
     OR (OLD.received_amount_paise IS NOT NULL AND NEW.received_amount_paise IS DISTINCT FROM OLD.received_amount_paise)
  THEN
    RAISE EXCEPTION 'payments %: booking, method and recorded amounts are immutable', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_guard_amounts
  BEFORE INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_guard_amounts();


-- ---------------------------------------------------------------------------------------------
-- G1  bookings: on-site extra charge stored separately from the standard price
-- ---------------------------------------------------------------------------------------------
-- Existing rows get 0: their unit_price_paise already holds the full price they were sold at,
-- so the amount formula still holds. The default is dropped immediately so the booking engine
-- must always set the value explicitly.
ALTER TABLE bookings ADD COLUMN extra_charge_paise BIGINT NOT NULL DEFAULT 0;
ALTER TABLE bookings ALTER COLUMN extra_charge_paise DROP DEFAULT;

ALTER TABLE bookings DROP CONSTRAINT bookings_amount_formula_chk;
ALTER TABLE bookings
  ADD CONSTRAINT bookings_extra_charge_chk   CHECK (extra_charge_paise >= 0
                                                    AND (payment_mode = 'on_site' OR extra_charge_paise = 0)),
  ADD CONSTRAINT bookings_amount_formula_chk CHECK (amount_paise = unit_price_paise * quantity + extra_charge_paise);

-- The extra charge joins the frozen financial snapshot.
CREATE OR REPLACE FUNCTION bookings_freeze_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.booking_ref, NEW.student_id, NEW.library_id, NEW.seat_id, NEW.booking_type, NEW.payment_mode,
      NEW.quantity, NEW.start_date, NEW.end_date, NEW.seat_type, NEW.unit_price_paise, NEW.extra_charge_paise,
      NEW.amount_paise, NEW.commission_bp, NEW.commission_paise, NEW.owner_amount_paise, NEW.idempotency_key,
      NEW.created_at)
     IS DISTINCT FROM
     (OLD.booking_ref, OLD.student_id, OLD.library_id, OLD.seat_id, OLD.booking_type, OLD.payment_mode,
      OLD.quantity, OLD.start_date, OLD.end_date, OLD.seat_type, OLD.unit_price_paise, OLD.extra_charge_paise,
      OLD.amount_paise, OLD.commission_bp, OLD.commission_paise, OLD.owner_amount_paise, OLD.idempotency_key,
      OLD.created_at)
  THEN
    RAISE EXCEPTION 'bookings %: reservation and financial snapshot are immutable', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;


-- ---------------------------------------------------------------------------------------------
-- G4  bookings: "requires resolution" marker (replaces payments.late_conflict)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE bookings
  ADD COLUMN resolution_required_at TIMESTAMPTZ(6),
  ADD COLUMN resolution_reason      VARCHAR(500),
  ADD COLUMN resolved_at            TIMESTAMPTZ(6),
  ADD COLUMN resolved_by            UUID,
  ADD COLUMN resolution_note        VARCHAR(500);

ALTER TABLE bookings ADD CONSTRAINT bookings_resolved_by_fkey
  FOREIGN KEY (resolved_by) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Carry existing late-conflict flags over before the column is dropped.
UPDATE bookings b
   SET resolution_required_at = now(),
       resolution_reason      = 'Payment received after the hold expired and the seat was taken (migrated from payments.late_conflict)'
 WHERE EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.late_conflict);

ALTER TABLE payments DROP COLUMN late_conflict;

ALTER TABLE bookings
  ADD CONSTRAINT bookings_resolution_flag_chk  CHECK ((resolution_required_at IS NULL) = (resolution_reason IS NULL)),
  -- Closing a case records who, when and why, all together, and only for a flagged booking.
  ADD CONSTRAINT bookings_resolution_close_chk CHECK ((resolved_at IS NULL) = (resolved_by IS NULL)
                                                     AND (resolved_at IS NULL) = (resolution_note IS NULL)
                                                     AND (resolved_at IS NULL OR resolution_required_at IS NOT NULL));

CREATE INDEX "bookings_resolution_open_idx" ON "bookings"("resolution_required_at")
  WHERE (resolution_required_at IS NOT NULL AND resolved_at IS NULL);


-- ---------------------------------------------------------------------------------------------
-- G5  library_prices: one row per seat type × plan, standard price + on-site extra charge
-- ---------------------------------------------------------------------------------------------
ALTER TABLE library_prices ADD COLUMN on_site_extra_paise BIGINT NOT NULL DEFAULT 0;

-- The new model has no on-site discount. Report rows where on-site was cheaper (they become 0).
DO $$
DECLARE
  discounted integer;
BEGIN
  SELECT count(*) INTO discounted
    FROM library_prices o
    JOIN library_prices s
      ON s.library_id = o.library_id AND s.seat_type = o.seat_type AND s.booking_type = o.booking_type
   WHERE o.payment_mode = 'online_qr' AND s.payment_mode = 'on_site' AND s.price_paise < o.price_paise;
  IF discounted > 0 THEN
    RAISE WARNING 'library_prices: % on-site price(s) were below the online price; extra charge set to 0', discounted;
  END IF;
END;
$$;

-- Where both channels were priced, the online row becomes the standard price and the on-site
-- difference becomes the extra charge; the on-site row is then redundant.
UPDATE library_prices o
   SET on_site_extra_paise = GREATEST(s.price_paise - o.price_paise, 0)
  FROM library_prices s
 WHERE o.payment_mode = 'online_qr' AND s.payment_mode = 'on_site'
   AND s.library_id = o.library_id AND s.seat_type = o.seat_type AND s.booking_type = o.booking_type;

DELETE FROM library_prices s
 USING library_prices o
 WHERE s.payment_mode = 'on_site' AND o.payment_mode = 'online_qr'
   AND s.library_id = o.library_id AND s.seat_type = o.seat_type AND s.booking_type = o.booking_type;

-- Rows priced on-site only keep their price as the standard price (extra 0).
DROP INDEX "library_prices_library_id_seat_type_booking_type_payment_mo_key";
ALTER TABLE library_prices DROP COLUMN payment_mode;
CREATE UNIQUE INDEX "library_prices_library_id_seat_type_booking_type_key"
  ON "library_prices"("library_id", "seat_type", "booking_type");

ALTER TABLE library_prices
  ADD CONSTRAINT library_prices_on_site_extra_chk CHECK (on_site_extra_paise >= 0);

COMMIT;
