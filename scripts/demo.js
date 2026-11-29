// A scripted walk through the API: `npm run demo`.
// It starts the app on a free port with fresh seed data, so no server needs to be running.
import { once } from 'node:events';
import { styleText } from 'node:util';
import { createApp } from '../src/app.js';

const auditLines = [];
const app = createApp({ logger: { info: (line) => auditLines.push(line), error: console.error } });
const server = app.listen(0);
await once(server, 'listening');
const baseUrl = `http://localhost:${server.address().port}`;

async function step(title, method, path, body) {
  console.log(`\n${styleText('bold', title)}`);
  console.log(styleText('dim', `${method} ${path}${body ? ` ${JSON.stringify(body)}` : ''}`));
  const res = await fetch(baseUrl + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  console.log(`${styleText(res.ok ? 'green' : 'red', String(res.status))} ${JSON.stringify(json)}`);
  return json;
}

try {
  await step('1. Arjun has one visit credit and no bookings', 'GET', '/users/u2');
  const booking = await step('2. He books a visit at Northside Strength Club', 'POST', '/bookings', {
    userId: 'u2',
    venueId: 'v1',
  });
  await step('3. With no credits left, a second booking is refused', 'POST', '/bookings', { userId: 'u2', venueId: 'v1' });
  await step('4. The front desk redeems his code', 'POST', '/bookings/redeem', { code: booking.code });
  await step('5. The same code cannot be redeemed twice', 'POST', '/bookings/redeem', { code: booking.code });
  await step('6. A code that was never issued is rejected', 'POST', '/bookings/redeem', { code: 'ABCD2345' });
  await step('7. An unknown user gets a clear 404', 'POST', '/bookings', { userId: 'u9', venueId: 'v1' });
  await step('8. Lotus Flow Yoga has 2 spots a day: Priya takes one...', 'POST', '/bookings', { userId: 'u1', venueId: 'v2' });
  await step('9. ...and the second', 'POST', '/bookings', { userId: 'u1', venueId: 'v2' });
  await step('10. A third booking that day is refused, and no credit is taken', 'POST', '/bookings', {
    userId: 'u1',
    venueId: 'v2',
  });
  await step("11. Arjun's history now shows the redeemed visit", 'GET', '/users/u2');

  console.log(`\n${styleText('bold', 'Audit log written by the server during this run')}`);
  for (const line of auditLines) console.log(styleText('dim', line));
} finally {
  server.close();
}
