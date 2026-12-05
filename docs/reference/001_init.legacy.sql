CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE user_role AS ENUM ('student', 'owner', 'admin');
CREATE TYPE approval_status AS ENUM ('pending', 'approved', 'rejected');
CREATE TYPE library_status AS ENUM ('draft', 'pending', 'approved', 'rejected', 'suspended');
CREATE TYPE seat_status AS ENUM ('active', 'blocked', 'inactive');
CREATE TYPE booking_type AS ENUM ('monthly', 'daily');
CREATE TYPE booking_status AS ENUM ('pending_payment', 'confirmed', 'cancelled', 'expired', 'refund_pending', 'refunded');
CREATE TYPE payment_status AS ENUM ('created', 'paid', 'failed', 'refunded');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE,
  name text,
  email text,
  role user_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  consumed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_phone_idx ON otp_codes (phone, created_at DESC);

CREATE TABLE owner_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  business_name text,
  status approval_status NOT NULL DEFAULT 'pending',
  rejection_reason text,
  reviewed_at timestamptz
);

CREATE TABLE libraries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  description text,
  address text NOT NULL,
  city text NOT NULL,
  area text,
  pincode text,
  latitude numeric(9,6),
  longitude numeric(9,6),
  opening_time time,
  closing_time time,
  facilities text[] NOT NULL DEFAULT '{}',
  rules text,
  contact_phone text,
  photos text[] NOT NULL DEFAULT '{}',
  monthly_price_paise bigint NOT NULL CHECK (monthly_price_paise >= 0),
  daily_price_paise bigint NOT NULL CHECK (daily_price_paise >= 0),
  status library_status NOT NULL DEFAULT 'draft',
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX libraries_search_idx ON libraries (status, lower(city), lower(area));
CREATE INDEX libraries_owner_idx ON libraries (owner_id);

CREATE TABLE seats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  library_id uuid NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  label text NOT NULL,
  row_no int NOT NULL,
  col_no int NOT NULL,
  seat_type text NOT NULL DEFAULT 'standard',
  status seat_status NOT NULL DEFAULT 'active',
  monthly_price_paise bigint CHECK (monthly_price_paise >= 0), -- null = use library price
  daily_price_paise bigint CHECK (daily_price_paise >= 0),
  UNIQUE (library_id, label),
  UNIQUE (library_id, row_no, col_no)
);

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES users(id),
  library_id uuid NOT NULL REFERENCES libraries(id),
  seat_id uuid NOT NULL REFERENCES seats(id),
  booking_type booking_type NOT NULL,
  quantity int NOT NULL CHECK (quantity > 0), -- number of months or days
  start_date date NOT NULL,
  end_date date NOT NULL, -- inclusive
  amount_paise bigint NOT NULL,
  commission_percent numeric(5,2) NOT NULL,
  commission_paise bigint NOT NULL,
  owner_amount_paise bigint NOT NULL,
  status booking_status NOT NULL DEFAULT 'pending_payment',
  lock_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CHECK (end_date >= start_date),
  -- Hard guarantee against double booking, enforced by the database itself.
  CONSTRAINT no_double_booking EXCLUDE USING gist (
    seat_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status IN ('pending_payment', 'confirmed', 'refund_pending'))
);
CREATE INDEX bookings_student_idx ON bookings (student_id, created_at DESC);
CREATE INDEX bookings_library_idx ON bookings (library_id, created_at DESC);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings(id),
  razorpay_order_id text NOT NULL UNIQUE,
  razorpay_payment_id text UNIQUE,
  amount_paise bigint NOT NULL,
  status payment_status NOT NULL DEFAULT 'created',
  refund_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);

-- Owner payouts are made outside the platform; admin records them here.
CREATE TABLE payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reference text,
  note text,
  paid_on date NOT NULL DEFAULT current_date,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  key text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE device_tokens (
  token text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  data jsonb,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
