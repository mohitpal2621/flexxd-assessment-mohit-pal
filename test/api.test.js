import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { CODE_TTL_MS } from '../src/bookings.js';
import { createStore } from '../src/store.js';

const SEED = {
  users: [
    { id: 'u1', name: 'Priya', credits: 2 },
    { id: 'u2', name: 'Arjun', credits: 0 },
    { id: 'u3', name: 'Sam', credits: 1 },
  ],
  venues: [
    { id: 'v1', name: 'Northside', pricePerVisitCents: 1500, dailyCapacity: 1 },
    { id: 'v2', name: 'Lotus', pricePerVisitCents: 1200, dailyCapacity: 2 },
  ],
};

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Runs the real app on a random port with its own store, a clock the test can
// move forward, and a logger that records lines instead of printing them.
async function startApp(t) {
  let now = new Date('2026-11-29T09:00:00.000Z');
  const logLines = [];
  const logger = { info: (line) => logLines.push(JSON.parse(line)), error: () => {} };
  const app = createApp({ store: createStore(SEED), clock: () => now, logger });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, { json, raw } = {}) {
    const body = raw ?? (json === undefined ? undefined : JSON.stringify(json));
    const res = await fetch(baseUrl + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body,
    });
    return { status: res.status, body: await res.json() };
  }

  return {
    get: (path) => request('GET', path),
    post: (path, json) => request('POST', path, { json }),
    postRaw: (path, raw) => request('POST', path, { raw }),
    advanceClock: (ms) => {
      now = new Date(now.getTime() + ms);
    },
    now: () => now,
    logLines,
  };
}

describe('POST /bookings', () => {
  test('creates a booking with a redemption code and deducts one credit', async (t) => {
    const api = await startApp(t);

    const { status, body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    assert.equal(status, 201);
    assert.equal(booking.status, 'booked');
    assert.match(booking.code, /^[A-HJ-NP-Z2-9]{8}$/);
    assert.equal(booking.pricePerVisitCents, 1500);
    assert.equal(booking.expiresAt, new Date(api.now().getTime() + CODE_TTL_MS).toISOString());
    const { body: user } = await api.get('/users/u1');
    assert.equal(user.credits, 1);
    assert.deepEqual(user.bookings, [booking]);
  });

  test('rejects a user with no credits and takes nothing', async (t) => {
    const api = await startApp(t);

    const { status, body } = await api.post('/bookings', { userId: 'u2', venueId: 'v1' });

    assert.equal(status, 402);
    assert.equal(body.error.code, 'NO_CREDITS');
    const { body: user } = await api.get('/users/u2');
    assert.equal(user.credits, 0);
    assert.deepEqual(user.bookings, []);
  });

  test('returns 404 when the user or the venue does not exist', async (t) => {
    const api = await startApp(t);

    const unknownUser = await api.post('/bookings', { userId: 'nobody', venueId: 'v1' });
    const unknownVenue = await api.post('/bookings', { userId: 'u1', venueId: 'nowhere' });

    assert.equal(unknownUser.status, 404);
    assert.equal(unknownUser.body.error.code, 'USER_NOT_FOUND');
    assert.equal(unknownVenue.status, 404);
    assert.equal(unknownVenue.body.error.code, 'VENUE_NOT_FOUND');
    assert.equal((await api.get('/users/u1')).body.credits, 2);
  });

  test('returns 400 for a missing field or a body that is not JSON', async (t) => {
    const api = await startApp(t);

    const missingVenue = await api.post('/bookings', { userId: 'u1' });
    const brokenJson = await api.postRaw('/bookings', '{"userId": "u1",');

    assert.equal(missingVenue.status, 400);
    assert.equal(missingVenue.body.error.code, 'VALIDATION_ERROR');
    assert.equal(brokenJson.status, 400);
    assert.equal(brokenJson.body.error.code, 'INVALID_JSON');
  });

  test('refuses bookings once the venue is full for the day, without taking a credit', async (t) => {
    const api = await startApp(t);
    const first = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });
    await api.post('/bookings/redeem', { code: first.body.code });

    const full = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    assert.equal(full.status, 409);
    assert.equal(full.body.error.code, 'VENUE_FULL');
    assert.equal((await api.get('/users/u1')).body.credits, 1);

    api.advanceClock(ONE_DAY_MS);
    const nextDay = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });
    assert.equal(nextDay.status, 201);
  });

  test('fills a venue to exactly its daily capacity', async (t) => {
    const api = await startApp(t);

    const first = await api.post('/bookings', { userId: 'u1', venueId: 'v2' });
    const second = await api.post('/bookings', { userId: 'u1', venueId: 'v2' });
    const third = await api.post('/bookings', { userId: 'u3', venueId: 'v2' });

    assert.deepEqual([first.status, second.status, third.status], [201, 201, 409]);
    assert.equal((await api.get('/users/u3')).body.credits, 1);
  });

  test('lets only one of two simultaneous requests spend the last credit', async (t) => {
    const api = await startApp(t);

    const results = await Promise.all([
      api.post('/bookings', { userId: 'u3', venueId: 'v2' }),
      api.post('/bookings', { userId: 'u3', venueId: 'v2' }),
    ]);

    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 402]);
    assert.equal((await api.get('/users/u3')).body.credits, 0);
  });

  test('returns 400 for ids that are not strings or are too long', async (t) => {
    const api = await startApp(t);

    const numberId = await api.post('/bookings', { userId: 1, venueId: 'v1' });
    const longId = await api.post('/bookings', { userId: 'u1', venueId: 'v'.repeat(65) });

    assert.equal(numberId.status, 400);
    assert.equal(longId.status, 400);
    assert.equal((await api.get('/users/u1')).body.credits, 2);
  });
});

describe('POST /bookings/redeem', () => {
  test('redeems a code once and rejects it after that', async (t) => {
    const api = await startApp(t);
    const { body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    const redeemed = await api.post('/bookings/redeem', { code: booking.code });
    const again = await api.post('/bookings/redeem', { code: booking.code });

    assert.equal(redeemed.status, 200);
    assert.equal(redeemed.body.id, booking.id);
    assert.equal(redeemed.body.status, 'redeemed');
    assert.equal(redeemed.body.redeemedAt, api.now().toISOString());
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'ALREADY_REDEEMED');
    assert.equal(again.body.error.details.redeemedAt, redeemed.body.redeemedAt);
  });

  test('accepts a code typed in lower case with spaces around it', async (t) => {
    const api = await startApp(t);
    const { body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    const { status } = await api.post('/bookings/redeem', { code: `  ${booking.code.toLowerCase()} ` });

    assert.equal(status, 200);
  });

  test('returns 404 for a code that does not exist', async (t) => {
    const api = await startApp(t);

    const { status, body } = await api.post('/bookings/redeem', { code: 'NOPE2345' });

    assert.equal(status, 404);
    assert.equal(body.error.code, 'CODE_NOT_FOUND');
  });

  test('returns 400 when the code is missing or too long', async (t) => {
    const api = await startApp(t);

    const missing = await api.post('/bookings/redeem', {});
    const tooLong = await api.post('/bookings/redeem', { code: 'A'.repeat(65) });

    assert.equal(missing.status, 400);
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.body.error.code, 'VALIDATION_ERROR');
  });

  test('still accepts a code one millisecond before it expires', async (t) => {
    const api = await startApp(t);
    const { body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    api.advanceClock(CODE_TTL_MS - 1);
    const { status } = await api.post('/bookings/redeem', { code: booking.code });

    assert.equal(status, 200);
  });

  test('rejects a code after 10 minutes and gives the credit back', async (t) => {
    const api = await startApp(t);
    const { body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    api.advanceClock(CODE_TTL_MS);
    const { status, body } = await api.post('/bookings/redeem', { code: booking.code });

    assert.equal(status, 410);
    assert.equal(body.error.code, 'CODE_EXPIRED');
    const { body: user } = await api.get('/users/u1');
    assert.equal(user.credits, 2);
    assert.equal(user.bookings[0].status, 'expired');
  });

  test('refunds an expired booking exactly once', async (t) => {
    const api = await startApp(t);
    const { body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    api.advanceClock(CODE_TTL_MS);
    await api.get('/users/u1');
    await api.post('/bookings/redeem', { code: booking.code });
    api.advanceClock(CODE_TTL_MS);

    assert.equal((await api.get('/users/u1')).body.credits, 2);
  });

  test('an expired booking frees its spot at the venue', async (t) => {
    const api = await startApp(t);
    await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    api.advanceClock(CODE_TTL_MS);
    const { status } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    assert.equal(status, 201);
  });

  test('logs every redemption attempt with where it came from', async (t) => {
    const api = await startApp(t);
    const { body: booking } = await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    await api.post('/bookings/redeem', { code: 'WRONG234' });
    await api.post('/bookings/redeem', { code: booking.code });

    const attempts = api.logLines.filter((line) => line.event.startsWith('booking.redeem'));
    assert.deepEqual(
      attempts.map(({ event, code }) => ({ event, code })),
      [
        { event: 'booking.redeem_rejected', code: 'WRONG234' },
        { event: 'booking.redeemed', code: booking.code },
      ],
    );
    assert.ok(attempts.every((line) => line.ip && line.at));
  });
});

describe('GET /users/:id', () => {
  test('returns 404 for a user that does not exist', async (t) => {
    const api = await startApp(t);

    const { status, body } = await api.get('/users/nobody');

    assert.equal(status, 404);
    assert.equal(body.error.code, 'USER_NOT_FOUND');
  });

  test('does not treat object internals as user ids', async (t) => {
    const api = await startApp(t);

    const proto = await api.get('/users/__proto__');
    const constructor = await api.get('/users/constructor');

    assert.equal(proto.status, 404);
    assert.equal(constructor.status, 404);
  });

  test('lists bookings newest first, even within the same millisecond', async (t) => {
    const api = await startApp(t);
    await api.post('/bookings', { userId: 'u1', venueId: 'v1' });
    await api.post('/bookings', { userId: 'u1', venueId: 'v2' });

    const { body: user } = await api.get('/users/u1');

    assert.deepEqual(
      user.bookings.map(({ venueId }) => venueId),
      ['v2', 'v1'],
    );
  });
});

describe('GET /venues', () => {
  test("reports each venue's spots left today", async (t) => {
    const api = await startApp(t);
    await api.post('/bookings', { userId: 'u1', venueId: 'v1' });

    const { status, body } = await api.get('/venues');

    assert.equal(status, 200);
    assert.equal(body[0].bookedToday, 1);
    assert.equal(body[0].spotsLeftToday, 0);
  });
});
