import express from 'express';
import { fileURLToPath } from 'node:url';
import { CODE_TTL_MS, createBooking, getUserWithBookings, listUsers, listVenues, redeemBooking } from './bookings.js';
import { ApiError } from './errors.js';
import { createStore } from './store.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

// `clock` and `logger` are injectable so tests can move time forward and keep
// their output quiet. `codeTtlMs` lets a demo show expiry without a 10 minute wait.
export function createApp({
  store = createStore(),
  clock = () => new Date(),
  logger = console,
  codeTtlMs = CODE_TTL_MS,
} = {}) {
  const app = express();
  app.use(express.json());

  // One JSON line per booking event, with where the request came from. This is
  // the trail to follow when a venue or a member disputes a visit. `now` is the
  // same timestamp the booking records, so log lines and bookings match exactly.
  function audit(req, now, event, fields) {
    logger.info(
      JSON.stringify({ at: now.toISOString(), event, ...fields, ip: req.ip, userAgent: req.get('user-agent') ?? null }),
    );
  }

  app.post('/bookings', (req, res) => {
    const userId = requireString(req.body, 'userId');
    const venueId = requireString(req.body, 'venueId');
    const now = clock();
    const booking = createBooking(store, { userId, venueId }, now, { codeTtlMs });
    audit(req, now, 'booking.created', { bookingId: booking.id, userId, venueId });
    res.status(201).json(booking);
  });

  app.post('/bookings/redeem', (req, res) => {
    const code = requireString(req.body, 'code');
    const now = clock();
    try {
      const booking = redeemBooking(store, code, now);
      audit(req, now, 'booking.redeemed', { bookingId: booking.id, code: booking.code, venueId: booking.venueId });
      res.json(booking);
    } catch (err) {
      if (err instanceof ApiError) audit(req, now, 'booking.redeem_rejected', { code, reason: err.code });
      throw err;
    }
  });

  app.get('/users/:id', (req, res) => {
    res.json(getUserWithBookings(store, req.params.id, clock()));
  });

  // Read-only lists for the demo page in public/.
  app.get('/users', (req, res) => {
    res.json(listUsers(store, clock()));
  });

  app.get('/venues', (req, res) => {
    res.json(listVenues(store, clock()));
  });

  app.use(express.static(PUBLIC_DIR));

  app.use((req, res) => {
    sendError(res, 404, 'ROUTE_NOT_FOUND', `${req.method} ${req.path} does not exist.`);
  });

  // Express recognises an error handler by its four parameters, so `next` stays.
  app.use((err, req, res, next) => {
    if (err instanceof ApiError) {
      return sendError(res, err.status, err.code, err.message, err.details);
    }
    if (err.type === 'entity.parse.failed') {
      return sendError(res, 400, 'INVALID_JSON', 'The request body is not valid JSON.');
    }
    if (err.expose && err.status) {
      return sendError(res, err.status, 'BAD_REQUEST', err.message);
    }
    logger.error(err);
    return sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side.');
  });

  return app;
}

// Ids and codes are short. The cap keeps a 100 KB "code" out of error messages and the audit log.
const MAX_FIELD_LENGTH = 64;

function requireString(body, field) {
  if (body === null || typeof body !== 'object') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Send a JSON body with Content-Type: application/json.');
  }
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ApiError(400, 'VALIDATION_ERROR', `"${field}" is required and must be a non-empty string.`);
  }
  if (value.length > MAX_FIELD_LENGTH) {
    throw new ApiError(400, 'VALIDATION_ERROR', `"${field}" must be at most ${MAX_FIELD_LENGTH} characters.`);
  }
  return value.trim();
}

function sendError(res, status, code, message, details) {
  res.status(status).json({ error: { code, message, ...(details && { details }) } });
}
