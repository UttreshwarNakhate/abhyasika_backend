import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/db/prisma.js';

afterAll(async () => {
  await disconnectDatabase();
});

describe('database baseline', () => {
  it('applied every migration through prisma migrate deploy', async () => {
    const rows = await prisma.$queryRaw<{ migration_name: string; finished_at: Date | null }[]>`
      SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY migration_name`;
    expect(rows.map((r) => r.migration_name)).toContain('20261124000000_enable_extensions');
    expect(rows.every((r) => r.finished_at !== null)).toBe(true);
  });

  it('installs btree_gist in the extensions schema', async () => {
    const rows = await prisma.$queryRaw<{ schema: string }[]>`
      SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
      WHERE e.extname = 'btree_gist'`;
    expect(rows).toEqual([{ schema: 'extensions' }]);
  });

  it('supports a uuid + daterange exclusion constraint without extensions on the search_path', async () => {
    // Proves the Phase 5 double-booking design works with the extension installed outside `public`.
    // Runs in a transaction that is always rolled back.
    const outcome = await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`
          CREATE TEMP TABLE overlap_probe (
            seat_id uuid NOT NULL,
            start_date date NOT NULL,
            end_date date NOT NULL,
            EXCLUDE USING gist (seat_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
          ) ON COMMIT DROP`);
        await tx.$executeRawUnsafe(`
          INSERT INTO overlap_probe VALUES
            ('00000000-0000-0000-0000-000000000001', '2027-01-01', '2027-01-14'),
            ('00000000-0000-0000-0000-000000000001', '2027-01-15', '2027-01-31')`);
        let overlapRejected = false;
        try {
          await tx.$executeRawUnsafe(`SAVEPOINT probe`);
          await tx.$executeRawUnsafe(`
            INSERT INTO overlap_probe VALUES ('00000000-0000-0000-0000-000000000001', '2027-01-10', '2027-01-20')`);
        } catch {
          overlapRejected = true;
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT probe`);
        }
        throw new RollbackSignal({ adjacentAccepted: true, overlapRejected });
      })
      .catch((err: unknown) => {
        if (err instanceof RollbackSignal) return err.result;
        throw err;
      });

    expect(outcome).toEqual({ adjacentAccepted: true, overlapRejected: true });
  });
});

describe('readiness with a real database', () => {
  it('GET /health/ready reports the database as reachable', async () => {
    const res = await request(createApp()).get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok', checks: { database: 'ok' } } });
  });
});

class RollbackSignal extends Error {
  constructor(readonly result: { adjacentAccepted: boolean; overlapRejected: boolean }) {
    super('rollback');
  }
}
