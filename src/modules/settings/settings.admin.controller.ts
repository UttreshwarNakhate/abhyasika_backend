import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { updateSettingsBody } from './settings.schema.js';
import { describeSettings, getSettings, updateSettings } from './settings.service.js';

export const settingsAdminController = {
  get: async (_req: ValidatedRequest<object>, res: Response) => {
    const settings = await getSettings();
    sendData(res, { settings, definitions: describeSettings(settings) });
  },

  update: async (req: ValidatedRequest<{ body: typeof updateSettingsBody }>, res: Response) => {
    const settings = await updateSettings(getRequestContext(req), req.body);
    sendData(res, { settings, definitions: describeSettings(settings) });
  },
};
