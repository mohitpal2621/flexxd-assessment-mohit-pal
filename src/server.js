import { createApp } from './app.js';

const port = Number(process.env.PORT) || 3000;

// Codes last 10 minutes. Set CODE_TTL_SECONDS (say, 30) to show expiry in a demo.
const ttlSeconds = Number(process.env.CODE_TTL_SECONDS ?? 600);
if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
  throw new Error('CODE_TTL_SECONDS must be a positive number of seconds.');
}

createApp({ codeTtlMs: ttlSeconds * 1000 }).listen(port, (err) => {
  if (err) throw err;
  console.log(`Booking service running on http://localhost:${port} (codes last ${ttlSeconds} seconds)`);
  console.log(`Try it: GET http://localhost:${port}/users/u1`);
});
