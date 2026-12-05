import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { libraryIdParams } from '../libraries/library.schema.js';
import { catalogPublicController as c } from './catalog.public.controller.js';
import { availabilityQuery, searchLibrariesQuery } from './catalog.schema.js';

/** Public catalogue, no login (global per-IP rate limit applies). Never exposes payment details. */
export function catalogPublicRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Public · Catalogue')
    .route(
      {
        method: 'get',
        path: '/libraries',
        summary: 'Search libraries accepting bookings (city, area, name)',
        description: 'Only approved libraries of approved owners that are accepting bookings. fromPricePaise = lowest standard price per day / per month.',
        schemas: { query: searchLibrariesQuery },
        public: true,
      },
      c.search,
    )
    .route(
      {
        method: 'get',
        path: '/libraries/:libraryId',
        summary: 'Library details, seat types and prices',
        description: '404 unless the library is approved. A paused library is shown with isAcceptingBookings: false.',
        schemas: { params: libraryIdParams },
        public: true,
      },
      c.get,
    )
    .route(
      {
        method: 'get',
        path: '/libraries/:libraryId/availability',
        summary: 'Seat map and prices for a period',
        description:
          'Period from bookingType, startDate and quantity (monthly: up to the day before the anniversary [PCC B1]). startDate from today to today + maxAdvanceDays (422 DATE_OUT_OF_RANGE). 409 LIBRARY_NOT_ACCEPTING_BOOKINGS when paused. Advisory: the booking itself is the authoritative check.',
        schemas: { params: libraryIdParams, query: availabilityQuery },
        public: true,
      },
      c.availability,
    )
    .route(
      { method: 'get', path: '/meta/cities', summary: 'Cities and areas with searchable libraries', schemas: {}, public: true },
      c.cities,
    ).router;
}
