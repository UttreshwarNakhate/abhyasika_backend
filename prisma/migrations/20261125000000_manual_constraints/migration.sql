-- =============================================================================================
-- Abhyasika — manual constraints for the V1 schema.            STATUS: DRAFT — NOT APPLIED
-- =============================================================================================
-- Prisma cannot model these objects. Prisma Migrate leaves CHECK constraints, EXCLUDE
-- constraints and triggers alone, so they survive later generated migrations.
--
-- How this becomes a real migration (when approved):
--   1. npm run db:migrate:create -- --name init_schema     (generates DDL from schema.prisma)
--   2. Append this file's contents to the end of that migration.sql
--   3. npm run test:int                                     (applies it to a fresh _test database)
--
-- Requires btree_gist (migration 20261124000000_enable_extensions).
-- Rules marked [PCC] depend on pending client confirmation (Phase 0 review §1.4).
-- =============================================================================================


-- ---------------------------------------------------------------------------------------------
-- Reference data required by foreign keys
-- ---------------------------------------------------------------------------------------------
INSERT INTO roles (code, name) VALUES
  ('student', 'Student'),
  ('owner',   'Library owner'),
  ('admin',   'Platform admin');


-- ---------------------------------------------------------------------------------------------
-- Shared trigger function: blocks the row operations it is attached to
-- (UPDATE + DELETE for append-only tables, DELETE only for bookings/payments).
-- Row triggers do not fire on TRUNCATE, so test cleanup can still TRUNCATE.
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION forbid_update_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: rows are retained for financial history', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$;


-- ---------------------------------------------------------------------------------------------
-- Shared trigger function: audit stamps (created_by, updated_by, created_at, updated_at)
--   INSERT: updated_at := created_at; updated_by defaults to created_by.
--   UPDATE: created_at / created_by are immutable; updated_at := now().
-- updated_by itself is set by the application (Prisma extension, or explicitly in raw SQL;
-- NULL for system jobs such as the hold sweeper). Attached to every table at the end of this file.
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION stamp_audit_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.updated_at := NEW.created_at;
    NEW.updated_by := COALESCE(NEW.updated_by, NEW.created_by);
  ELSE
    IF NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION '% %: created_at and created_by are immutable', TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;


-- ---------------------------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------------------------
ALTER TABLE users
  ADD CONSTRAINT users_phone_e164_chk      CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT users_email_lowercase_chk CHECK (email IS NULL OR email = lower(btrim(email))),
  ADD CONSTRAINT users_deactivation_chk    CHECK ((is_active AND deactivated_at IS NULL)
                                                  OR (NOT is_active AND deactivated_at IS NOT NULL));


-- ---------------------------------------------------------------------------------------------
-- otp_codes
-- ---------------------------------------------------------------------------------------------
ALTER TABLE otp_codes
  ADD CONSTRAINT otp_codes_phone_e164_chk CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT otp_codes_attempts_chk   CHECK (max_attempts > 0 AND attempts BETWEEN 0 AND max_attempts),
  ADD CONSTRAINT otp_codes_expiry_chk     CHECK (expires_at > created_at);


-- ---------------------------------------------------------------------------------------------
-- auth_sessions
-- ---------------------------------------------------------------------------------------------
ALTER TABLE auth_sessions
  ADD CONSTRAINT auth_sessions_revocation_chk CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  ADD CONSTRAINT auth_sessions_expiry_chk     CHECK (expires_at > created_at),
  ADD CONSTRAINT auth_sessions_not_self_chk   CHECK (replaced_by_id IS NULL OR replaced_by_id <> id);


-- ---------------------------------------------------------------------------------------------
-- owner_profiles
-- ---------------------------------------------------------------------------------------------
ALTER TABLE owner_profiles
  ADD CONSTRAINT owner_profiles_business_name_chk CHECK (length(btrim(business_name)) > 0),
  ADD CONSTRAINT owner_profiles_rejection_chk     CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL),
  ADD CONSTRAINT owner_profiles_commission_chk    CHECK (commission_bp_override IS NULL
                                                         OR commission_bp_override BETWEEN 0 AND 10000);


-- ---------------------------------------------------------------------------------------------
-- libraries
-- ---------------------------------------------------------------------------------------------
ALTER TABLE libraries
  ADD CONSTRAINT libraries_name_chk            CHECK (length(btrim(name)) > 0),
  ADD CONSTRAINT libraries_city_key_chk        CHECK (length(city_key) > 0 AND city_key = lower(city_key)),
  ADD CONSTRAINT libraries_area_key_chk        CHECK ((area IS NULL) = (area_key IS NULL)
                                                      AND (area_key IS NULL OR area_key = lower(area_key))),
  ADD CONSTRAINT libraries_pincode_chk         CHECK (pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$'),
  ADD CONSTRAINT libraries_coordinates_chk     CHECK ((latitude IS NULL) = (longitude IS NULL)
                                                      AND (latitude IS NULL OR latitude BETWEEN -90 AND 90)
                                                      AND (longitude IS NULL OR longitude BETWEEN -180 AND 180)),
  ADD CONSTRAINT libraries_hours_chk           CHECK ((opening_time IS NULL) = (closing_time IS NULL)),
  ADD CONSTRAINT libraries_closed_weekdays_chk CHECK (closed_weekdays <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  ADD CONSTRAINT libraries_payment_mode_chk    CHECK (accepts_online_qr OR accepts_on_site),
  -- An approved library that takes online payments must have somewhere to pay.
  ADD CONSTRAINT libraries_online_payee_chk    CHECK (status <> 'approved' OR NOT accepts_online_qr
                                                      OR upi_vpa IS NOT NULL OR payment_qr_path IS NOT NULL),
  ADD CONSTRAINT libraries_rejection_chk       CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL);


-- ---------------------------------------------------------------------------------------------
-- library_prices / seats  (seat_type is a slug so prices and seats match exactly)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE library_prices
  ADD CONSTRAINT library_prices_price_chk     CHECK (price_paise > 0),
  ADD CONSTRAINT library_prices_seat_type_chk CHECK (seat_type ~ '^[a-z0-9_]{1,30}$');

ALTER TABLE seats
  ADD CONSTRAINT seats_label_chk     CHECK (length(btrim(label)) > 0),
  ADD CONSTRAINT seats_position_chk  CHECK (row_no > 0 AND col_no > 0),
  ADD CONSTRAINT seats_seat_type_chk CHECK (seat_type ~ '^[a-z0-9_]{1,30}$');


-- ---------------------------------------------------------------------------------------------
-- seat_blocks
-- ---------------------------------------------------------------------------------------------
ALTER TABLE seat_blocks
  ADD CONSTRAINT seat_blocks_dates_chk   CHECK (end_date >= start_date),
  ADD CONSTRAINT seat_blocks_removal_chk CHECK ((removed_at IS NULL) = (removed_by IS NULL)),
  -- Active blocks on one seat never overlap (also provides the GiST index for availability).
  ADD CONSTRAINT seat_blocks_no_overlap
    EXCLUDE USING gist (seat_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
    WHERE (removed_at IS NULL);


-- ---------------------------------------------------------------------------------------------
-- bookings
-- ---------------------------------------------------------------------------------------------
ALTER TABLE bookings
  ADD CONSTRAINT bookings_ref_chk           CHECK (booking_ref ~ '^[A-Z0-9-]{6,16}$'),
  ADD CONSTRAINT bookings_idempotency_chk   CHECK (length(idempotency_key) > 0),
  ADD CONSTRAINT bookings_dates_chk         CHECK (end_date >= start_date),
  ADD CONSTRAINT bookings_quantity_chk      CHECK (quantity > 0),
  -- Daily period is fully determined. Monthly period rule is [PCC] B1, enforced by the application.
  ADD CONSTRAINT bookings_daily_period_chk  CHECK (booking_type <> 'daily' OR end_date = start_date + (quantity - 1)),
  ADD CONSTRAINT bookings_amounts_chk       CHECK (unit_price_paise > 0 AND amount_paise > 0
                                                   AND commission_paise >= 0 AND owner_amount_paise >= 0),
  ADD CONSTRAINT bookings_amount_formula_chk CHECK (amount_paise = unit_price_paise * quantity),
  ADD CONSTRAINT bookings_split_chk         CHECK (commission_paise + owner_amount_paise = amount_paise),
  ADD CONSTRAINT bookings_commission_bp_chk CHECK (commission_bp BETWEEN 0 AND 10000),
  ADD CONSTRAINT bookings_hold_chk          CHECK (status <> 'pending_payment' OR hold_expires_at IS NOT NULL),
  ADD CONSTRAINT bookings_confirmed_chk     CHECK (status <> 'confirmed' OR confirmed_at IS NOT NULL),
  ADD CONSTRAINT bookings_cancelled_chk     CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL),

  -- THE double-booking guarantee. Stale (expired-but-unswept) holds are still covered by the
  -- predicate because now() cannot appear in it; the hold transaction expires them first.
  ADD CONSTRAINT bookings_no_overlap
    EXCLUDE USING gist (seat_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
    WHERE (status IN ('pending_payment', 'payment_submitted', 'confirmed')),

  -- [PCC] B4: at most one unpaid hold per student (any library, either payment mode).
  ADD CONSTRAINT bookings_one_open_hold_per_student
    EXCLUDE USING btree (student_id WITH =)
    WHERE (status = 'pending_payment');

-- Reservation and financial snapshot are frozen once created; only state columns may change.
CREATE FUNCTION bookings_freeze_snapshot() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.booking_ref, NEW.student_id, NEW.library_id, NEW.seat_id, NEW.booking_type, NEW.payment_mode,
      NEW.quantity, NEW.start_date, NEW.end_date, NEW.seat_type, NEW.unit_price_paise, NEW.amount_paise,
      NEW.commission_bp, NEW.commission_paise, NEW.owner_amount_paise, NEW.idempotency_key, NEW.created_at)
     IS DISTINCT FROM
     (OLD.booking_ref, OLD.student_id, OLD.library_id, OLD.seat_id, OLD.booking_type, OLD.payment_mode,
      OLD.quantity, OLD.start_date, OLD.end_date, OLD.seat_type, OLD.unit_price_paise, OLD.amount_paise,
      OLD.commission_bp, OLD.commission_paise, OLD.owner_amount_paise, OLD.idempotency_key, OLD.created_at)
  THEN
    RAISE EXCEPTION 'bookings %: reservation and financial snapshot are immutable', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_freeze_snapshot
  BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION bookings_freeze_snapshot();

CREATE TRIGGER bookings_no_delete
  BEFORE DELETE ON bookings
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();


-- ---------------------------------------------------------------------------------------------
-- payments
-- ---------------------------------------------------------------------------------------------
ALTER TABLE payments
  ADD CONSTRAINT payments_amount_chk     CHECK (amount_paise > 0),
  ADD CONSTRAINT payments_reference_chk  CHECK (payer_reference IS NULL OR payer_reference ~ '^[A-Z0-9]{6,30}$'),
  ADD CONSTRAINT payments_submitted_chk  CHECK (status <> 'submitted'
                                                OR (payer_reference IS NOT NULL AND submitted_at IS NOT NULL)),
  ADD CONSTRAINT payments_paid_chk       CHECK (status <> 'paid' OR (verified_at IS NOT NULL AND verified_by IS NOT NULL)),
  ADD CONSTRAINT payments_failed_chk     CHECK (status <> 'failed' OR rejection_reason IS NOT NULL),
  -- An expired online hold may fail with no UTR, but a paid online payment always has one.
  ADD CONSTRAINT payments_online_ref_chk CHECK (method <> 'online_qr' OR status <> 'paid' OR payer_reference IS NOT NULL),

  -- A UTR can back only one live payment per library (fake / reused reference protection).
  ADD CONSTRAINT payments_utr_per_library
    EXCLUDE USING btree (library_id WITH =, payer_reference WITH =)
    WHERE (payer_reference IS NOT NULL AND status IN ('submitted', 'paid')),

  ADD CONSTRAINT payments_one_paid_per_booking
    EXCLUDE USING btree (booking_id WITH =)
    WHERE (status = 'paid'),

  -- Blocks double submission / parallel attempts on the same booking.
  ADD CONSTRAINT payments_one_open_per_booking
    EXCLUDE USING btree (booking_id WITH =)
    WHERE (status IN ('created', 'submitted'));

CREATE TRIGGER payments_no_delete
  BEFORE DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();


-- ---------------------------------------------------------------------------------------------
-- payouts (append-only settlement ledger)
-- ---------------------------------------------------------------------------------------------
ALTER TABLE payouts
  ADD CONSTRAINT payouts_nonzero_chk        CHECK (amount_paise <> 0),
  ADD CONSTRAINT payouts_payment_chk        CHECK (entry_type <> 'payment' OR (amount_paise > 0 AND paid_on IS NOT NULL)),
  ADD CONSTRAINT payouts_adjustment_chk     CHECK (entry_type <> 'adjustment' OR note IS NOT NULL),
  ADD CONSTRAINT payouts_reversal_link_chk  CHECK ((entry_type = 'reversal') = (reverses_id IS NOT NULL)),
  ADD CONSTRAINT payouts_idempotency_chk    CHECK (length(idempotency_key) > 0),

  -- The same bank/UPI reference cannot be recorded twice as a payment in one direction.
  ADD CONSTRAINT payouts_reference_unique
    EXCLUDE USING btree (direction WITH =, reference WITH =)
    WHERE (reference IS NOT NULL AND entry_type = 'payment');

-- A reversal must exactly cancel a non-reversal entry of the same owner and direction.
CREATE FUNCTION payouts_validate_reversal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  original payouts%ROWTYPE;
BEGIN
  IF NEW.entry_type <> 'reversal' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO original FROM payouts WHERE id = NEW.reverses_id;
  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing row
  END IF;

  IF original.entry_type = 'reversal'
     OR original.owner_id <> NEW.owner_id
     OR original.direction <> NEW.direction
     OR NEW.amount_paise <> -original.amount_paise THEN
    RAISE EXCEPTION 'payouts: reversal % does not exactly cancel entry %', NEW.id, NEW.reverses_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payouts_validate_reversal
  BEFORE INSERT ON payouts
  FOR EACH ROW EXECUTE FUNCTION payouts_validate_reversal();

CREATE TRIGGER payouts_append_only
  BEFORE UPDATE OR DELETE ON payouts
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();


-- ---------------------------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------------------------
ALTER TABLE notifications
  ADD CONSTRAINT notifications_push_attempts_chk CHECK (push_attempts >= 0),
  ADD CONSTRAINT notifications_push_due_chk      CHECK (push_status <> 'pending' OR next_push_at IS NOT NULL);


-- ---------------------------------------------------------------------------------------------
-- audit_logs (append-only)
-- ---------------------------------------------------------------------------------------------
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();


-- ---------------------------------------------------------------------------------------------
-- Audit stamp triggers — every table
-- Mutable tables: INSERT OR UPDATE. Append-only tables (payouts, audit_logs): INSERT only,
-- so their updated_* always equal created_*.
-- An integration test must assert that every table with an updated_at column has this trigger.
-- ---------------------------------------------------------------------------------------------
CREATE TRIGGER roles_stamp_audit          BEFORE INSERT OR UPDATE ON roles          FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER users_stamp_audit          BEFORE INSERT OR UPDATE ON users          FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER user_roles_stamp_audit     BEFORE INSERT OR UPDATE ON user_roles     FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER otp_codes_stamp_audit      BEFORE INSERT OR UPDATE ON otp_codes      FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER auth_sessions_stamp_audit  BEFORE INSERT OR UPDATE ON auth_sessions  FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER owner_profiles_stamp_audit BEFORE INSERT OR UPDATE ON owner_profiles FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER device_tokens_stamp_audit  BEFORE INSERT OR UPDATE ON device_tokens  FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER libraries_stamp_audit      BEFORE INSERT OR UPDATE ON libraries      FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER library_prices_stamp_audit BEFORE INSERT OR UPDATE ON library_prices FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER seats_stamp_audit          BEFORE INSERT OR UPDATE ON seats          FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER seat_blocks_stamp_audit    BEFORE INSERT OR UPDATE ON seat_blocks    FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER bookings_stamp_audit       BEFORE INSERT OR UPDATE ON bookings       FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER payments_stamp_audit       BEFORE INSERT OR UPDATE ON payments       FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER settings_stamp_audit       BEFORE INSERT OR UPDATE ON settings       FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER notifications_stamp_audit  BEFORE INSERT OR UPDATE ON notifications  FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER payouts_stamp_audit        BEFORE INSERT           ON payouts        FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
CREATE TRIGGER audit_logs_stamp_audit     BEFORE INSERT           ON audit_logs     FOR EACH ROW EXECUTE FUNCTION stamp_audit_columns();
