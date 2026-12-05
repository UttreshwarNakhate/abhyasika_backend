-- Abhyasika — every database session runs in UTC.
--
-- Why: the Prisma pg driver adapter sends JavaScript Date values as UTC wall-clock text without
-- an offset (and reads timestamptz text back the same way). PostgreSQL interprets offset-less
-- timestamptz input in the session TimeZone, so on a server whose default is not UTC (e.g. a
-- local install set to Asia/Kolkata) every application-written instant was shifted by the UTC
-- offset, and comparisons with now() (hold expiry, OTP expiry, SLA checks) were wrong.
-- With a UTC session the text form and the instant agree. Calendar dates (`date` columns) and
-- local opening times (`time` columns) are unaffected.
--
-- Applies to new connections. Supabase databases already default to UTC; the statement is
-- documented there as allowed for the postgres role. If the role may not alter the database,
-- the migration only warns: the application refuses to run on a non-UTC session anyway.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE WARNING 'Could not set the database time zone to UTC (insufficient privilege). Set it with: ALTER DATABASE % SET timezone TO ''UTC''', current_database();
END
$$;
