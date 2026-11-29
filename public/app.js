// Demo client for the booking API. Plain DOM, no build step. Everything the
// server returns is inserted as text nodes, never as HTML.

const $ = (selector) => document.querySelector(selector);

const els = {
  memberSelect: $('#member-select'),
  credits: $('#credits'),
  creditCount: $('#credit-count'),
  creditLabel: $('#credit-label'),
  pass: $('#pass'),
  venues: $('#venue-list'),
  memberMessage: $('#member-message'),
  visits: $('#visit-list'),
  redeemForm: $('#redeem-form'),
  codeInput: $('#code-input'),
  deskResult: $('#desk-result'),
  log: $('#log-list'),
  logEmpty: $('#log-empty'),
};

const state = {
  users: [],
  venues: [],
  memberId: null,
  member: null,
  newBookingId: null,
  expiryRefreshPending: false,
};

const STATUS_LABELS = { booked: 'Booked', redeemed: 'Redeemed', expired: 'Expired' };
const ENDING_SOON_SHARE = 0.2; // the last 2 of 10 minutes
const MAX_LOG_ENTRIES = 30;

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const clockFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });

const formatTime = (iso) => timeFormat.format(new Date(iso));
const formatCode = (code) => `${code.slice(0, 4)} ${code.slice(4)}`;
const venueName = (id) => state.venues.find((venue) => venue.id === id)?.name ?? id;
const userName = (id) => state.users.find((user) => user.id === id)?.name ?? id;

function formatDuration(ms) {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// Tiny element builder: h('p', { class: 'x', onclick }, 'text', childNode)
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

// ---- API ------------------------------------------------------------------

async function api(method, path, body, { log = true } = {}) {
  let result;
  try {
    const res = await fetch(path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    result = { ok: res.ok, status: res.status, data: await res.json() };
  } catch {
    result = {
      ok: false,
      status: 0,
      data: { error: { code: 'NETWORK_ERROR', message: "Can't reach the booking service. Check that the server is running." } },
    };
  }
  if (log) addLogEntry({ method, path, body, ...result });
  return result;
}

async function loadLists() {
  const [users, venues] = await Promise.all([
    api('GET', '/users', null, { log: false }),
    api('GET', '/venues', null, { log: false }),
  ]);
  if (users.ok) state.users = users.data;
  if (venues.ok) state.venues = venues.data;
  return users.ok && venues.ok;
}

async function loadMember() {
  if (!state.memberId) return;
  const { ok, data } = await api('GET', `/users/${encodeURIComponent(state.memberId)}`);
  if (ok) state.member = data;
}

async function refresh() {
  await Promise.all([loadLists(), loadMember()]);
  render();
}

// ---- Actions --------------------------------------------------------------

async function book(venueId, button) {
  setMemberMessage('');
  button.disabled = true; // a double click must not spend two credits
  const { ok, data } = await api('POST', '/bookings', { userId: state.memberId, venueId });
  if (ok) state.newBookingId = data.id;
  else setMemberMessage(data.error.message);
  await refresh();
}

async function redeem(event) {
  event.preventDefault();
  const button = els.redeemForm.querySelector('button');
  button.disabled = true;
  const { ok, data } = await api('POST', '/bookings/redeem', { code: els.codeInput.value });
  button.disabled = false;
  renderDeskResult(ok, data);
  if (ok) els.codeInput.value = '';
  await refresh();
}

function showAtDesk(code) {
  els.codeInput.value = code;
  els.codeInput.focus();
}

function setMemberMessage(text) {
  els.memberMessage.textContent = text;
}

// ---- Rendering ------------------------------------------------------------

function render() {
  renderMemberPicker();
  renderCredits();
  renderPass();
  renderVenues();
  renderVisits();
}

function renderMemberPicker() {
  els.memberSelect.replaceChildren(
    ...state.users.map((user) => h('option', { value: user.id, selected: user.id === state.memberId }, user.name)),
  );
}

function renderCredits() {
  const credits = state.member?.credits;
  els.creditCount.textContent = credits ?? '–';
  els.creditLabel.textContent = credits === 1 ? 'visit credit' : 'visit credits';
  els.credits.classList.toggle('is-empty', credits === 0);
}

function renderPass() {
  const booking = state.member?.bookings[0];
  const pass = els.pass;
  pass.className = 'pass';
  if (!booking) {
    pass.classList.add('is-empty');
    pass.replaceChildren(h('p', {}, 'No pass yet. Book a visit below to get a code.'));
    return;
  }

  pass.classList.add(`is-${booking.status}`);
  if (booking.id === state.newBookingId) {
    pass.classList.add('is-new');
    state.newBookingId = null;
  }

  const spokenCode = booking.code.split('').join(' ');
  pass.replaceChildren(
    h('p', { class: 'pass-venue' }, venueName(booking.venueId)),
    h('p', { class: 'pass-code', 'aria-label': `Code ${spokenCode}` }, formatCode(booking.code)),
  );

  if (booking.status === 'booked') {
    pass.append(
      h('p', { class: 'pass-note' }, 'Show this code at the front desk.'),
      h(
        'div',
        { class: 'pass-actions' },
        h('button', { type: 'button', class: 'button-ghost', onclick: () => showAtDesk(booking.code) }, 'Show at front desk'),
      ),
      h('div', { class: 'pass-timer' }, h('div', { class: 'pass-bar' }, h('span', { class: 'pass-bar-fill' })), h('p', { class: 'pass-time' })),
    );
    updateCountdown();
  } else if (booking.status === 'redeemed') {
    pass.append(h('p', { class: 'pass-note' }, `Redeemed at ${formatTime(booking.redeemedAt)}.`));
  } else {
    pass.append(h('p', { class: 'pass-note' }, `Expired at ${formatTime(booking.expiresAt)}. The credit was returned.`));
  }
}

function updateCountdown() {
  const booking = state.member?.bookings[0];
  if (!booking || booking.status !== 'booked') return;

  const total = Date.parse(booking.expiresAt) - Date.parse(booking.createdAt);
  const left = Math.max(Date.parse(booking.expiresAt) - Date.now(), 0);
  const fill = els.pass.querySelector('.pass-bar-fill');
  const label = els.pass.querySelector('.pass-time');
  if (fill) fill.style.transform = `scaleX(${left / total})`;
  if (label) label.textContent = left > 0 ? `${formatDuration(left)} left` : 'Expired';
  els.pass.classList.toggle('is-ending', left > 0 && left <= total * ENDING_SOON_SHARE);

  // The server decides when a booking has expired; ask it again until it agrees.
  if (left === 0 && !state.expiryRefreshPending) {
    state.expiryRefreshPending = true;
    refresh().finally(() => {
      setTimeout(() => {
        state.expiryRefreshPending = false;
      }, 1500);
    });
  }
}

function renderVenues() {
  els.venues.replaceChildren(
    ...state.venues.map((venue) => {
      const full = venue.spotsLeftToday === 0;
      const spots = full
        ? `Full today, all ${venue.dailyCapacity} spots booked.`
        : `${venue.spotsLeftToday} of ${venue.dailyCapacity} spots left today.`;
      return h(
        'li',
        { class: full ? 'venue is-full' : 'venue' },
        h(
          'div',
          {},
          h('p', { class: 'venue-name' }, venue.name),
          h('p', { class: 'venue-meta' }, `${spots} The venue is paid ${money.format(venue.pricePerVisitCents / 100)} a visit.`),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'button',
            'aria-label': `Book ${venue.name} for 1 credit`,
            onclick: (event) => book(venue.id, event.currentTarget),
          },
          'Book for 1 credit',
        ),
      );
    }),
  );
}

function renderVisits() {
  const bookings = state.member?.bookings ?? [];
  if (bookings.length === 0) {
    els.visits.replaceChildren(h('li', { class: 'visits-empty' }, 'No visits booked yet.'));
    return;
  }
  els.visits.replaceChildren(
    ...bookings.map((booking) =>
      h(
        'li',
        { class: 'visit' },
        h('div', {}, h('p', { class: 'visit-venue' }, venueName(booking.venueId)), h('p', { class: 'visit-meta' }, visitDetail(booking))),
        h('span', { class: `chip chip-${booking.status}` }, STATUS_LABELS[booking.status]),
      ),
    ),
  );
}

function visitDetail(booking) {
  const booked = `Booked ${formatTime(booking.createdAt)} with code ${formatCode(booking.code)}.`;
  if (booking.status === 'redeemed') return `${booked} Redeemed ${formatTime(booking.redeemedAt)}.`;
  if (booking.status === 'expired') return `${booked} Expired ${formatTime(booking.expiresAt)}, credit returned.`;
  return `${booked} Valid until ${formatTime(booking.expiresAt)}.`;
}

const DESK_ERRORS = {
  CODE_NOT_FOUND: () => ['No booking has this code', 'Check the code with the member. Codes are 8 letters and numbers.'],
  ALREADY_REDEEMED: (details) => [
    'Already redeemed',
    `This code was redeemed at ${formatTime(details.redeemedAt)}. Each code works once.`,
  ],
  CODE_EXPIRED: (details) => [
    'Code expired',
    `It expired at ${formatTime(details.expiresAt)}. The member got the credit back and can book again.`,
  ],
};

function renderDeskResult(ok, data) {
  const box = els.deskResult;
  if (ok) {
    box.className = 'desk-result is-success';
    box.replaceChildren(
      h('p', { class: 'desk-result-title' }, 'Redeemed'),
      h('p', {}, `${userName(data.userId)} at ${venueName(data.venueId)}.`),
      h('p', {}, `Booked ${formatTime(data.createdAt)}, redeemed ${formatTime(data.redeemedAt)}.`),
    );
    return;
  }
  const { code, message, details } = data.error;
  const [title, body] = DESK_ERRORS[code]?.(details) ?? ['Not redeemed', message];
  box.className = 'desk-result is-error';
  box.replaceChildren(h('p', { class: 'desk-result-title' }, title), h('p', {}, body));
}

function addLogEntry({ method, path, body, status, data }) {
  const statusClass = status >= 200 && status < 300 ? 'status-ok' : 'status-error';
  const entry = h(
    'li',
    { class: 'log-entry' },
    h(
      'details',
      {},
      h(
        'summary',
        {},
        h('span', { class: 'log-method' }, method),
        h('span', { class: 'log-path' }, path),
        h('span', { class: `log-status ${statusClass}` }, status === 0 ? 'failed' : String(status)),
        h('time', { class: 'log-time' }, clockFormat.format(new Date())),
      ),
      body ? h('p', { class: 'log-label' }, 'Request') : null,
      body ? h('pre', { class: 'log-json' }, JSON.stringify(body, null, 2)) : null,
      h('p', { class: 'log-label' }, 'Response'),
      h('pre', { class: 'log-json' }, JSON.stringify(data, null, 2)),
    ),
  );
  els.log.prepend(entry);
  els.logEmpty.hidden = true;
  while (els.log.children.length > MAX_LOG_ENTRIES) els.log.lastElementChild.remove();
}

// ---- Start ----------------------------------------------------------------

els.memberSelect.addEventListener('change', () => {
  state.memberId = els.memberSelect.value;
  setMemberMessage('');
  refresh();
});

els.redeemForm.addEventListener('submit', redeem);
setInterval(updateCountdown, 1000);

async function start() {
  const loaded = await loadLists();
  if (!loaded) {
    setMemberMessage("Can't reach the booking service. Check that the server is running.");
    return;
  }
  state.memberId = state.users[0]?.id ?? null;
  await loadMember();
  render();
}

start();
