import { logger } from '../../config/logger.js';
import { prisma } from '../../db/prisma.js';
import { withTransaction, type DbClient } from '../../db/transaction.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { recordAudit } from '../audit/audit.service.js';
import {
  DEFAULT_SETTINGS,
  SETTING_DEFINITIONS,
  SETTING_NAMES,
  type SettingName,
  type Settings,
} from './settings.definitions.js';
import { findSettingRows, upsertSetting } from './settings.repository.js';
import type { UpdateSettingsBody } from './settings.schema.js';

/** Effective settings: stored value where valid, otherwise the default. Used by all modules. */
export async function getSettings(db: DbClient = prisma): Promise<Settings> {
  const rows = await findSettingRows(db, SETTING_NAMES.map((n) => SETTING_DEFINITIONS[n].key));
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };

  for (const name of SETTING_NAMES) {
    const def = SETTING_DEFINITIONS[name];
    if (!byKey.has(def.key)) continue;
    const parsed = def.schema.safeParse(byKey.get(def.key));
    if (parsed.success) result[name] = parsed.data;
    else logger.error({ key: def.key }, 'Invalid stored setting value; using default');
  }
  return result as Settings;
}

export async function updateSettings(ctx: RequestContext, body: UpdateSettingsBody): Promise<Settings> {
  const { reason, ...changes } = body;

  return withTransaction(async (tx) => {
    const before = await getSettings(tx);

    for (const name of Object.keys(changes) as SettingName[]) {
      const value = changes[name];
      if (value === undefined || value === before[name]) continue;

      await upsertSetting(tx, SETTING_DEFINITIONS[name].key, value, ctx.actor.userId);
      await recordAudit(tx, ctx, {
        action: 'setting.updated',
        entityType: 'setting',
        entityId: SETTING_DEFINITIONS[name].key,
        before: { value: before[name] },
        after: { value },
        reason,
      });
    }
    return getSettings(tx);
  });
}

/** Settings plus their descriptions, for the admin screen. */
export function describeSettings(settings: Settings) {
  return SETTING_NAMES.map((name) => ({
    name,
    value: settings[name],
    default: SETTING_DEFINITIONS[name].default,
    description: SETTING_DEFINITIONS[name].description,
  }));
}
