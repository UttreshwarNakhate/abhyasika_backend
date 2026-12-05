import { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';

export async function findSettingRows(db: DbClient, keys: readonly string[]) {
  return db.setting.findMany({ where: { key: { in: [...keys] } } });
}

export async function upsertSetting(db: DbClient, key: string, value: number | null, actorId: string): Promise<void> {
  // A JSON null must be written as Prisma.JsonNull (plain null means "SQL NULL", invalid here).
  const json = value === null ? Prisma.JsonNull : value;
  await db.setting.upsert({
    where: { key },
    create: { key, value: json, createdBy: actorId, updatedBy: actorId },
    update: { value: json, updatedBy: actorId },
  });
}
