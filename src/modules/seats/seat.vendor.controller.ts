import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { libraryIdParams } from '../libraries/library.schema.js';
import type { blockIdParams, createBlockBody, createGridBody, createSeatBody, listBlocksQuery, seatIdParams, updateSeatBody } from './seat.schema.js';
import {
  blockSeat,
  createSeat,
  createSeatGrid,
  getMySeats,
  listMySeatBlocks,
  setSeatActive,
  unblockSeat,
  updateMySeat,
} from './seat.vendor.service.js';

type BySeat = ValidatedRequest<{ params: typeof seatIdParams }>;

export const seatVendorController = {
  list: async (req: ValidatedRequest<{ params: typeof libraryIdParams }>, res: Response) => {
    sendData(res, await getMySeats(getRequestContext(req).actor.userId, req.params.libraryId));
  },

  createGrid: async (req: ValidatedRequest<{ params: typeof libraryIdParams; body: typeof createGridBody }>, res: Response) => {
    sendData(res, await createSeatGrid(getRequestContext(req), req.params.libraryId, req.body), 201);
  },

  create: async (req: ValidatedRequest<{ params: typeof libraryIdParams; body: typeof createSeatBody }>, res: Response) => {
    sendData(res, await createSeat(getRequestContext(req), req.params.libraryId, req.body), 201);
  },

  update: async (req: ValidatedRequest<{ params: typeof seatIdParams; body: typeof updateSeatBody }>, res: Response) => {
    sendData(res, await updateMySeat(getRequestContext(req), req.params.libraryId, req.params.seatId, req.body));
  },

  deactivate: async (req: BySeat, res: Response) => {
    sendData(res, await setSeatActive(getRequestContext(req), req.params.libraryId, req.params.seatId, false));
  },

  activate: async (req: BySeat, res: Response) => {
    sendData(res, await setSeatActive(getRequestContext(req), req.params.libraryId, req.params.seatId, true));
  },

  listBlocks: async (req: ValidatedRequest<{ params: typeof seatIdParams; query: typeof listBlocksQuery }>, res: Response) => {
    const { libraryId, seatId } = req.params;
    sendData(res, await listMySeatBlocks(getRequestContext(req).actor.userId, libraryId, seatId, req.query));
  },

  block: async (req: ValidatedRequest<{ params: typeof seatIdParams; body: typeof createBlockBody }>, res: Response) => {
    sendData(res, await blockSeat(getRequestContext(req), req.params.libraryId, req.params.seatId, req.body), 201);
  },

  unblock: async (req: ValidatedRequest<{ params: typeof blockIdParams }>, res: Response) => {
    const { libraryId, seatId, blockId } = req.params;
    sendData(res, await unblockSeat(getRequestContext(req), libraryId, seatId, blockId));
  },
};
