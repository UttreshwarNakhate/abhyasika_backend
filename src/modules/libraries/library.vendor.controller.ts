import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import {
  createMyLibrary,
  getMyLibrary,
  listMyLibraries,
  setAcceptingBookings,
  submitMyLibrary,
  updateMyLibrary,
} from './library.owner.service.js';
import type { libraryIdParams } from './library.schema.js';
import type { createLibraryBody, paymentSettingsBody, pricePreviewQuery, replacePricesBody, updateLibraryBody } from './library.vendor.schema.js';
import { deactivateMyQr, getMyPaymentSettings, updateMyPaymentSettings } from './payment-settings.service.js';
import { getMyPrices, previewMyPrice, replaceMyPrices } from './pricing.service.js';

type ById = ValidatedRequest<{ params: typeof libraryIdParams }>;

export const libraryVendorController = {
  list: async (req: ValidatedRequest<object>, res: Response) => {
    sendData(res, await listMyLibraries(getRequestContext(req).actor.userId));
  },

  create: async (req: ValidatedRequest<{ body: typeof createLibraryBody }>, res: Response) => {
    sendData(res, await createMyLibrary(getRequestContext(req), req.body), 201);
  },

  get: async (req: ById, res: Response) => {
    sendData(res, await getMyLibrary(getRequestContext(req).actor.userId, req.params.libraryId));
  },

  update: async (req: ValidatedRequest<{ params: typeof libraryIdParams; body: typeof updateLibraryBody }>, res: Response) => {
    sendData(res, await updateMyLibrary(getRequestContext(req), req.params.libraryId, req.body));
  },

  submit: async (req: ById, res: Response) => {
    sendData(res, await submitMyLibrary(getRequestContext(req), req.params.libraryId));
  },

  pause: async (req: ById, res: Response) => {
    sendData(res, await setAcceptingBookings(getRequestContext(req), req.params.libraryId, false));
  },

  resume: async (req: ById, res: Response) => {
    sendData(res, await setAcceptingBookings(getRequestContext(req), req.params.libraryId, true));
  },

  getPrices: async (req: ById, res: Response) => {
    sendData(res, await getMyPrices(getRequestContext(req).actor.userId, req.params.libraryId));
  },

  replacePrices: async (req: ValidatedRequest<{ params: typeof libraryIdParams; body: typeof replacePricesBody }>, res: Response) => {
    sendData(res, await replaceMyPrices(getRequestContext(req), req.params.libraryId, req.body));
  },

  previewPrice: async (req: ValidatedRequest<{ params: typeof libraryIdParams; query: typeof pricePreviewQuery }>, res: Response) => {
    sendData(res, await previewMyPrice(getRequestContext(req).actor.userId, req.params.libraryId, req.query));
  },

  getPaymentSettings: async (req: ById, res: Response) => {
    sendData(res, await getMyPaymentSettings(getRequestContext(req).actor.userId, req.params.libraryId));
  },

  updatePaymentSettings: async (
    req: ValidatedRequest<{ params: typeof libraryIdParams; body: typeof paymentSettingsBody }>,
    res: Response,
  ) => {
    sendData(res, await updateMyPaymentSettings(getRequestContext(req), req.params.libraryId, req.body));
  },

  deactivateQr: async (req: ById, res: Response) => {
    sendData(res, await deactivateMyQr(getRequestContext(req), req.params.libraryId));
  },
};
