import { randomInt, randomUUID } from 'node:crypto';
import { ApiError } from './errors.js';

// No 0/O or 1/I, so a code can be read out or typed at a front desk without mix-ups.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
export const CODE_TTL_MS = 10 * 60 * 1000;

export function createBooking(store, { userId, venueId }, now, { codeTtlMs = CODE_TTL_MS } = {}) {
  expireStaleBookings(store, now);
  const user = findUser(store, userId);
  const venue = store.venues.get(venueId);
  if (!venue) {
    throw new ApiError(404, 'VENUE_NOT_FOUND', `There is no venue with id "${venueId}".`);
  }
  if (user.credits < 1) {
    throw new ApiError(402, 'NO_CREDITS', `${user.name} has no visit credits left.`);
  }
  if (countBookingsOnDay(store, venue.id, now) >= venue.dailyCapacity) {
    throw new ApiError(409, 'VENUE_FULL', `${venue.name} is fully booked for today.`);
  }

  const booking = {
    id: randomUUID(),
    userId: user.id,
    venueId: venue.id,
    code: newUniqueCode(store),
    status: 'booked',
    pricePerVisitCents: venue.pricePerVisitCents,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + codeTtlMs).toISOString(),
    redeemedAt: null,
  };
  // The checks above and these writes run in one synchronous block, so two
  // requests arriving together can't both spend the user's last credit.
  user.credits -= 1;
  store.bookings.set(booking.id, booking);
  store.bookingIdByCode.set(booking.code, booking.id);
  return booking;
}

export function redeemBooking(store, rawCode, now) {
  expireStaleBookings(store, now);
  const code = normalizeCode(rawCode);
  const booking = store.bookings.get(store.bookingIdByCode.get(code));
  if (!booking) {
    throw new ApiError(404, 'CODE_NOT_FOUND', `No booking has the code "${code}".`);
  }
  if (booking.status === 'redeemed') {
    throw new ApiError(409, 'ALREADY_REDEEMED', `This code was already redeemed at ${booking.redeemedAt}.`, {
      redeemedAt: booking.redeemedAt,
    });
  }
  if (booking.status === 'expired') {
    throw new ApiError(410, 'CODE_EXPIRED', `This code expired at ${booking.expiresAt}.`, {
      expiresAt: booking.expiresAt,
    });
  }
  booking.status = 'redeemed';
  booking.redeemedAt = now.toISOString();
  return booking;
}

export function getUserWithBookings(store, userId, now) {
  expireStaleBookings(store, now);
  const user = findUser(store, userId);
  // A Map keeps insertion order, which is creation order, so reversing gives newest
  // first even when two bookings share a millisecond.
  const bookings = [...store.bookings.values()].filter((booking) => booking.userId === user.id).reverse();
  return { ...user, bookings };
}

export function listUsers(store, now) {
  expireStaleBookings(store, now);
  return [...store.users.values()];
}

export function listVenues(store, now) {
  expireStaleBookings(store, now);
  return [...store.venues.values()].map((venue) => {
    const bookedToday = countBookingsOnDay(store, venue.id, now);
    return { ...venue, bookedToday, spotsLeftToday: Math.max(venue.dailyCapacity - bookedToday, 0) };
  });
}

// A code nobody redeemed within 10 minutes means nobody visited, so the booking
// lapses, the member gets the credit back and the spot frees up. This runs at
// the start of every operation instead of on a timer: state is always current
// when it's read, and tests can control time through the injected clock.
function expireStaleBookings(store, now) {
  for (const booking of store.bookings.values()) {
    if (booking.status === 'booked' && now.getTime() >= Date.parse(booking.expiresAt)) {
      booking.status = 'expired';
      store.users.get(booking.userId).credits += 1;
    }
  }
}

function findUser(store, userId) {
  const user = store.users.get(userId);
  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', `There is no user with id "${userId}".`);
  }
  return user;
}

function countBookingsOnDay(store, venueId, now) {
  const day = utcDay(now);
  let count = 0;
  for (const booking of store.bookings.values()) {
    if (booking.venueId === venueId && booking.status !== 'expired' && utcDay(booking.createdAt) === day) count += 1;
  }
  return count;
}

function utcDay(date) {
  return new Date(date).toISOString().slice(0, 10);
}

// Front-desk staff may type a code in lower case or with a space or dash in it.
function normalizeCode(code) {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

function newUniqueCode(store) {
  let code;
  do {
    code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  } while (store.bookingIdByCode.has(code));
  return code;
}
