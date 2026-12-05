-- Baseline: database extensions.
-- gen_random_uuid() is built into PostgreSQL 13+, so pgcrypto is not required.
-- btree_gist lets a GiST exclusion constraint combine `seat_id WITH =` and
-- `period WITH &&`; it is the database-level guarantee against double booking (Phase 5).
-- Installed in a dedicated schema, as Supabase recommends; default operator classes are
-- resolved from the catalog, so they do not need to be on the search_path.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
