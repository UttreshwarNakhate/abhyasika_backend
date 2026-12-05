import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { libraryIdParams } from '../libraries/library.schema.js';
import { seatVendorController as c } from './seat.vendor.controller.js';
import { blockIdParams, createBlockBody, createGridBody, createSeatBody, listBlocksQuery, seatIdParams, updateSeatBody } from './seat.schema.js';

/**
 * Mounted at /api/v1/owner/libraries (owner role), next to the library routes. Seats of anyone
 * else's library answer 404. Seats are never deleted: deactivate them instead.
 */
export function seatVendorRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Owner · Seats')
    .route(
      { method: 'get', path: '/:libraryId/seats', summary: 'Seat grid with current and upcoming blocks', schemas: { params: libraryIdParams } },
      c.list,
    )
    .route(
      {
        method: 'post',
        path: '/:libraryId/seats/grid',
        summary: 'Create a rows × cols block of seats (labels A1, A2, …, B1, …)',
        description:
          'One transaction. startRow defaults to the row after the current last row. 409 SEAT_LAYOUT_CONFLICT if a label/position exists; 422 SEAT_LIMIT_REACHED above 500 seats; on a live library the seat type must have a price (422 LIBRARY_INCOMPLETE).',
        schemas: { params: libraryIdParams, body: createGridBody },
        successStatus: 201,
      },
      c.createGrid,
    )
    .route(
      {
        method: 'post',
        path: '/:libraryId/seats',
        summary: 'Add one seat',
        schemas: { params: libraryIdParams, body: createSeatBody },
        successStatus: 201,
      },
      c.create,
    )
    .route(
      {
        method: 'patch',
        path: '/:libraryId/seats/:seatId',
        summary: 'Change label, position or seat type',
        description: 'Seat type cannot change while the seat has current or upcoming bookings (409 SEAT_HAS_BOOKINGS).',
        schemas: { params: seatIdParams, body: updateSeatBody },
      },
      c.update,
    )
    .route(
      {
        method: 'post',
        path: '/:libraryId/seats/:seatId/deactivate',
        summary: 'Stop new bookings on a seat (existing bookings are honoured)',
        description: '[PCC B19] Returns liveBookings: bookings that still hold the seat and will be honoured.',
        schemas: { params: seatIdParams },
      },
      c.deactivate,
    )
    .route(
      { method: 'post', path: '/:libraryId/seats/:seatId/activate', summary: 'Make a seat bookable again', schemas: { params: seatIdParams } },
      c.activate,
    )
    .route(
      {
        method: 'get',
        path: '/:libraryId/seats/:seatId/blocks',
        summary: 'Blocks of a seat (upcoming by default, scope=all for history)',
        schemas: { params: seatIdParams, query: listBlocksQuery },
      },
      c.listBlocks,
    )
    .route(
      {
        method: 'post',
        path: '/:libraryId/seats/:seatId/blocks',
        summary: 'Block a seat for a date range (inclusive)',
        description:
          'Cannot start in the past (422 DATE_OUT_OF_RANGE). [PCC B18] Refused if a live booking overlaps (409 SEAT_HAS_BOOKINGS) or another block overlaps (409 SEAT_ALREADY_BLOCKED). Max 366 days.',
        schemas: { params: seatIdParams, body: createBlockBody },
        successStatus: 201,
      },
      c.block,
    )
    .route(
      {
        method: 'delete',
        path: '/:libraryId/seats/:seatId/blocks/:blockId',
        summary: 'Remove a block (kept in history)',
        schemas: { params: blockIdParams },
      },
      c.unblock,
    ).router;
}
