// In-memory data. Everything here resets when the process restarts.
//
// Maps rather than plain objects: lookups use ids that come straight from the
// request, and a plain object would answer for keys like "__proto__".

const DEFAULT_USERS = [
  { id: 'u1', name: 'Priya Shah', credits: 5 },
  { id: 'u2', name: 'Arjun Rao', credits: 1 },
];

const DEFAULT_VENUES = [
  { id: 'v1', name: 'Northside Strength Club', pricePerVisitCents: 1500, dailyCapacity: 20 },
  { id: 'v2', name: 'Lotus Flow Yoga', pricePerVisitCents: 1200, dailyCapacity: 2 },
];

export function createStore({ users = DEFAULT_USERS, venues = DEFAULT_VENUES } = {}) {
  return {
    users: new Map(users.map((user) => [user.id, { ...user }])),
    venues: new Map(venues.map((venue) => [venue.id, { ...venue }])),
    bookings: new Map(), // booking id -> booking
    bookingIdByCode: new Map(), // redemption code -> booking id
  };
}
