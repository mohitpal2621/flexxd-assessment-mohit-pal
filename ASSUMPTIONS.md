# Assumptions

Written before any code (Part 1). The brief leaves these points open, so this is what I'm assuming and why.

1. **A visit costs one credit, whatever the venue charges.** The brief says a booking deducts one credit, so `pricePerVisit` is not what the member pays. I read it as what Flexxd owes the venue for each redeemed visit, and copy it onto the booking so a later price change doesn't change what is owed. Prices are whole cents (USD) to keep floating point out of money.
2. **A booking is for a visit today, made on the way in.** The brief has no dates or time slots. "Daily capacity" is how many active bookings a venue takes per calendar day (UTC for now). When a venue is full the booking is refused and no credit is taken.
3. **There is no login.** The client sends `userId` in the request, and the front desk redeems with the code alone. A real app would take the user from an auth token and make the venue sign in before redeeming. That gap matters for the 6pm question in Part 3.
4. **Codes are single-use, hard to guess, and expire after 10 minutes.** Eight characters from an alphabet without look-alikes (no 0/O or 1/I), generated with `crypto.randomInt`. If a code expires unredeemed, nobody visited: the booking lapses, the credit goes back to the member and the spot is freed.
5. **Data lives in memory.** Plain `Map`s, reset on every restart, seeded with two users and two venues. One user has a single credit and one venue has two spots, so the "no credits" and "venue full" paths are easy to show.
