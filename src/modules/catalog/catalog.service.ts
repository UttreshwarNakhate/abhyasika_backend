import type { BookingType, PaymentMode } from '../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { addDays, bookingPeriod, todayLocal } from '../../shared/dates.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta } from '../../shared/http/pagination.js';
import { toTimeOfDay } from '../../shared/utils/format.js';
import { quotePrice, type PriceQuote } from '../libraries/pricing.rules.js';
import { findSeatAvailability } from '../seats/seat.repository.js';
import { getSettings } from '../settings/settings.service.js';
import { countActiveSeatsByType, findPublicLibrary, listPublicCityAreas, searchPublicLibraries, type PublicLibraryRow } from './catalog.repository.js';
import type { AvailabilityQuery, SearchLibrariesQuery } from './catalog.schema.js';

/**
 * Student-facing catalogue (no login): search, library details, cities and seat availability.
 * Prices shown here are computed with the same `quotePrice` the booking engine will use.
 */

const notFound = () => new AppError('NOT_FOUND', { message: 'Library not found' });

const BOOKING_TYPES: readonly BookingType[] = ['daily', 'monthly'];

function acceptedModes(library: { acceptsOnlineQr: boolean; acceptsOnSite: boolean }): PaymentMode[] {
  return [...(library.acceptsOnlineQr ? (['online_qr'] as const) : []), ...(library.acceptsOnSite ? (['on_site'] as const) : [])];
}

/** Lowest standard price per plan among seat types that have active seats; null if not offered. */
function fromPrices(prices: readonly { seatType: string; bookingType: BookingType; pricePaise: bigint }[], seatTypes: ReadonlySet<string>) {
  const result: Record<BookingType, bigint | null> = { daily: null, monthly: null };
  for (const p of prices) {
    if (!seatTypes.has(p.seatType)) continue;
    const current = result[p.bookingType];
    if (current === null || p.pricePaise < current) result[p.bookingType] = p.pricePaise;
  }
  return result;
}

export async function searchLibraries(query: SearchLibrariesQuery) {
  const { page, limit, ...filters } = query;
  const { items, total } = await searchPublicLibraries(prisma, filters, { page, limit });
  const mapped = items.map(({ prices, seats, openingTime, closingTime, ...library }) => {
    const seatTypes = new Set(seats.map((s) => s.seatType));
    return {
      ...library,
      openingTime: toTimeOfDay(openingTime),
      closingTime: toTimeOfDay(closingTime),
      activeSeats: seats.length,
      seatTypes: [...seatTypes].sort(),
      /** "From ₹…" per plan: the lowest standard (online) price per day / per month. */
      fromPricePaise: fromPrices(prices, seatTypes),
    };
  });
  return { items: mapped, meta: pageMeta({ page, limit }, total) };
}

function toPublicDetail(row: PublicLibraryRow, seatCounts: { seatType: string; activeSeats: number }[]) {
  const { prices, latitude, longitude, openingTime, closingTime, ...rest } = row;
  return {
    ...rest,
    latitude: latitude === null ? null : Number(latitude),
    longitude: longitude === null ? null : Number(longitude),
    openingTime: toTimeOfDay(openingTime),
    closingTime: toTimeOfDay(closingTime),
    /** Bookable seat types with their price per plan (on-site = standard + extra charge). */
    seatTypes: seatCounts.map(({ seatType, activeSeats }) => ({
      seatType,
      activeSeats,
      prices: Object.fromEntries(
        BOOKING_TYPES.map((bookingType) => {
          const p = prices.find((x) => x.seatType === seatType && x.bookingType === bookingType);
          return [
            bookingType,
            p === undefined ? null : { pricePaise: p.pricePaise, onSiteExtraPaise: p.onSiteExtraPaise, onSitePricePaise: p.pricePaise + p.onSiteExtraPaise },
          ];
        }),
      ),
    })),
  };
}

/** Approved library details. A paused library is still shown (isAcceptingBookings: false). */
export async function getPublicLibrary(libraryId: string) {
  const row = await findPublicLibrary(prisma, libraryId);
  if (row === null) throw notFound();
  return toPublicDetail(row, await countActiveSeatsByType(prisma, libraryId));
}

/** Cities (and their areas) that have at least one searchable library. */
export async function listCities() {
  const rows = await listPublicCityAreas(prisma);
  const cities = new Map<string, { city: string; cityKey: string; libraryCount: number; areas: { area: string; areaKey: string; libraryCount: number }[] }>();
  for (const r of rows) {
    const count = Number(r.libraryCount);
    let city = cities.get(r.cityKey);
    if (city === undefined) {
      city = { city: r.city, cityKey: r.cityKey, libraryCount: 0, areas: [] };
      cities.set(r.cityKey, city);
    }
    city.libraryCount += count;
    if (r.area !== null && r.areaKey !== null) city.areas.push({ area: r.area, areaKey: r.areaKey, libraryCount: count });
  }
  return [...cities.values()];
}

/**
 * Seat map for a period: every active seat with `available` (free for the whole period and its
 * seat type has a price for the plan), plus the server-side price per seat type and accepted
 * payment mode. Read-only and advisory: the booking (Phase 5) is the authoritative check.
 */
export async function getAvailability(libraryId: string, query: AvailabilityQuery) {
  const library = await findPublicLibrary(prisma, libraryId);
  if (library === null) throw notFound();
  if (!library.isAcceptingBookings) throw new AppError('LIBRARY_NOT_ACCEPTING_BOOKINGS');

  const { maxAdvanceDays } = await getSettings();
  const earliest = todayLocal();
  const latest = addDays(earliest, maxAdvanceDays);
  if (query.startDate < earliest || query.startDate > latest) {
    throw new AppError('DATE_OUT_OF_RANGE', {
      message: `Bookings can start from ${earliest} to ${latest}`,
      details: { field: 'startDate', earliest, latest },
    });
  }

  const period = bookingPeriod(query.bookingType, query.startDate, query.quantity);
  const rows = await findSeatAvailability(prisma, libraryId, period.startDate, period.endDate, query.seatType ?? null);
  const modes = acceptedModes(library);

  const quotes = new Map<string, Partial<Record<PaymentMode, PriceQuote>> | null>();
  for (const seatType of new Set(rows.map((r) => r.seatType))) {
    const price = library.prices.find((p) => p.seatType === seatType && p.bookingType === query.bookingType);
    quotes.set(seatType, price === undefined ? null : Object.fromEntries(modes.map((m) => [m, quotePrice(price, m, query.quantity)])));
  }

  const seats = rows.map(({ free, ...seat }) => ({ ...seat, available: free && quotes.get(seat.seatType) !== null }));
  return {
    libraryId,
    bookingType: query.bookingType,
    quantity: query.quantity,
    period,
    paymentModes: modes,
    seatTypes: [...quotes.entries()].map(([seatType, q]) => ({
      seatType,
      totalSeats: seats.filter((s) => s.seatType === seatType).length,
      availableSeats: seats.filter((s) => s.seatType === seatType && s.available).length,
      /** null: this seat type cannot be booked on this plan (no price). */
      quotes: q,
    })),
    summary: { totalSeats: seats.length, availableSeats: seats.filter((s) => s.available).length },
    seats,
  };
}
