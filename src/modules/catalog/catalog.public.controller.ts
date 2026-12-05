import type { Response } from 'express';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { libraryIdParams } from '../libraries/library.schema.js';
import type { availabilityQuery, searchLibrariesQuery } from './catalog.schema.js';
import { getAvailability, getPublicLibrary, listCities, searchLibraries } from './catalog.service.js';

export const catalogPublicController = {
  search: async (req: ValidatedRequest<{ query: typeof searchLibrariesQuery }>, res: Response) => {
    const { items, meta } = await searchLibraries(req.query);
    sendPage(res, items, meta);
  },

  get: async (req: ValidatedRequest<{ params: typeof libraryIdParams }>, res: Response) => {
    sendData(res, await getPublicLibrary(req.params.libraryId));
  },

  availability: async (req: ValidatedRequest<{ params: typeof libraryIdParams; query: typeof availabilityQuery }>, res: Response) => {
    sendData(res, await getAvailability(req.params.libraryId, req.query));
  },

  cities: async (_req: ValidatedRequest<object>, res: Response) => {
    sendData(res, await listCities());
  },
};
