# Pay-per-visit booking service

Flexxd technical assessment. Members have visit credits. They spend one to book a visit at a venue and get a redemption code, and the venue's front desk redeems the code when they walk in. Node.js and Express with an in-memory store, plus a small demo page.

## Run it

Needs Node 20.12 or newer.

```bash
npm install
npm start       # API and demo page on http://localhost:3000
npm test        # API tests, Node's built-in test runner
npm run demo    # scripted run through every endpoint; starts its own server
```

Codes expire after 10 minutes. To show expiry without waiting, start the server with a shorter window:

```bash
CODE_TTL_SECONDS=30 npm start            # bash
$env:CODE_TTL_SECONDS=30; npm start      # PowerShell
```

## Assumptions

Written before any code, in [ASSUMPTIONS.md](ASSUMPTIONS.md). In short: one booking costs one credit whatever the venue's price (the price is what the venue is owed per redeemed visit), a booking is for today, there is no login yet, codes are single-use and expire after 10 minutes with the credit refunded, and everything lives in memory.

## API

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `POST` | `/bookings` | `{ "userId", "venueId" }` | `201` and the booking. Takes one credit. |
| `POST` | `/bookings/redeem` | `{ "code" }` | `200` and the booking, now `redeemed`. |
| `GET` | `/users/:id` | | The user with current credits and all their bookings, newest first. |
| `GET` | `/users`, `/venues` | | Lists for the demo page. Venues include `bookedToday` and `spotsLeftToday`. |

A booking looks like this:

```json
{
  "id": "f0ef402f-ab8f-4760-98c7-87b5e9688251",
  "userId": "u2",
  "venueId": "v1",
  "code": "VELT8LYC",
  "status": "booked",
  "pricePerVisitCents": 1500,
  "createdAt": "2026-11-29T10:32:00.963Z",
  "expiresAt": "2026-11-29T10:42:00.963Z",
  "redeemedAt": null
}
```

`status` is `booked`, `redeemed` or `expired`. Codes are matched without regard to case, spaces or dashes, since staff type them in by hand.

Every error has the same shape, `{ "error": { "code", "message", "details"? } }`:

| Status | `error.code` | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR`, `INVALID_JSON` | A field is missing, empty, not a string or over 64 characters, or the body isn't JSON. |
| 402 | `NO_CREDITS` | The user has no credits left. Nothing is taken. |
| 404 | `USER_NOT_FOUND`, `VENUE_NOT_FOUND`, `CODE_NOT_FOUND` | Unknown user, venue or code. |
| 409 | `VENUE_FULL` | The venue has reached today's capacity. Nothing is taken. |
| 409 | `ALREADY_REDEEMED` | The code was used before. `details.redeemedAt` says when. |
| 410 | `CODE_EXPIRED` | The code is past its 10 minutes. `details.expiresAt` says when. |

402 is "Payment Required": the fix is to buy credits, and a client can show that prompt on this status alone. 410 "Gone" separates a code that existed but has lapsed from one that never existed (404).

### Seed data

| id | User | Credits |
| --- | --- | --- |
| `u1` | Priya Shah | 5 |
| `u2` | Arjun Rao | 1 (shows the "no credits" path after one booking) |

| id | Venue | Paid per visit | Daily capacity |
| --- | --- | --- | --- |
| `v1` | Northside Strength Club | $15.00 | 20 |
| `v2` | Lotus Flow Yoga | $12.00 | 2 (shows the "venue full" path) |

### With curl

```bash
curl localhost:3000/users/u2

curl -X POST localhost:3000/bookings \
  -H 'content-type: application/json' -d '{"userId": "u2", "venueId": "v1"}'

curl -X POST localhost:3000/bookings/redeem \
  -H 'content-type: application/json' -d '{"code": "PASTE-THE-CODE"}'
```

## How it works

- `src/bookings.js` holds the rules (credits, capacity, codes, expiry) as plain functions over the store. `src/app.js` is the HTTP layer: validation, routes and error responses. Keeping them apart means the rules don't know about Express.
- The credit check and the deduction run in one synchronous block, so two requests arriving at once can't both spend a user's last credit. Node only switches between requests at an `await`, and there is none in between. With a database this becomes a conditional update inside a transaction.
- Codes are 8 characters from a 32-character alphabet with no 0/O or 1/I, generated with `crypto.randomInt`. That's about a trillion combinations, so they can't be guessed in practice, and each new code is checked against the existing ones.
- Expiry is applied lazily: every operation first marks bookings past `expiresAt` as expired, refunds the credit and frees the spot. State is always current when read, and the tests control time through an injected clock instead of waiting.
- The server writes one JSON line per booking created, redeemed, or redemption rejected, with the time, IP and user agent. That's the trail for disputes like the one below.
- Data is kept in `Map`s rather than plain objects, so an id like `__proto__` from the URL can't reach object internals.

## The 6pm question

A gym owner says a code was redeemed at 6pm but nobody walked in.

**Working it out with what's here.** The owner gives us the code, or the member's name. The server log line `booking.redeemed` for that code shows the booking, the exact redemption time, and the IP address and device the request came from, and `GET /users/{id}` shows when the booking was made. From there:

1. Did the request come from the gym's front-desk device? Compare it with the gym's other redemptions that day. If it didn't, someone else redeemed it: the member, or anyone who saw the code.
2. Were there `booking.redeem_rejected` lines just before 6pm? A run of wrong codes from one address means someone was guessing.
3. When was it booked? Codes last 10 minutes, so a 6pm redemption means a booking between 5:50 and 6:00. A booking and a redemption seconds apart from the same device points to the member redeeming their own code.

**The gap.** Today anyone who has a code can redeem it, from anywhere, for any venue. The API never learns who is redeeming. And with no login, `GET /users/{id}` shows a member's live codes to anyone who asks, so nobody even has to guess one.

**What I'd add so it can't happen again.**

- Venues sign in (a staff login or an API key per venue), and redeem only accepts codes booked at the caller's venue. Every redemption is then tied to a venue and a staff member. Members sign in too, and only they see their own codes.
- The member proves they're there: the desk scans a QR code from the member's app, or the member confirms in the app while near the venue.
- Rate-limit redemption attempts per device and lock out after repeated misses.
- Keep the audit log in durable storage, let members dispute a visit, and hold the venue's payout for a disputed visit until it's resolved.

## Skipped, and what I'd do next

- A real database. Postgres with `UPDATE users SET credits = credits - 1 WHERE id = $1 AND credits > 0`, a unique index on the code, and the capacity check in the same transaction.
- Authentication for members and venues, as above.
- An idempotency key on `POST /bookings`, so a retried request can't spend two credits.
- Cancelling a booking, with a refund policy.
- A timezone per venue for "today". Days are counted in UTC for now.
- Expiry as a background job rather than a sweep on each request, once the data is too big to scan.

## Layout

```
src/
  app.js        routes, validation, error responses, audit log
  bookings.js   booking rules: credits, capacity, codes, expiry
  store.js      in-memory data and seed users and venues
  errors.js     ApiError
  server.js     starts the server
public/         demo page: plain HTML, CSS and JavaScript, no build step
scripts/demo.js scripted run through the API
test/           API tests
```
