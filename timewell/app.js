/* Time Well Spent: days and hours spent on what matters, from Google Calendar (read-only).
   So far: connecting, categories and syncing. The dashboard comes next.

   Saved under 'mod:timewell' (see ../core/store.js):
     settings:   { clientId      your Google Web Client ID (an address for the app, not a password)
                   connectedAt   when you first connected (ISO date-time), or null
                   syncedAt      when events were last read (ISO date-time), or null }
     categories: [{ id, date (added), name, color, source }], in the order shown. source is what it's linked to:
                   { type: 'calendar', id ('primary' = your main calendar), name }, { type: 'color', hex, name } or null
     entries:    [{ id: 'date|catId', date (YYYY-MM-DD), catId, minutes }], one per category per day with something
                   in it (minutes is 0 for a day with only all-day events). Worked out by count.js.
   Nothing else about events is ever saved, and titles, places and guests aren't even read. Each sync replaces the
   past 12 months, so changed and deleted events correct themselves; older entries stay.
   Google's sign-in pass is never saved here (see google.js). */
'use strict';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COLOURS = ['#e34948', '#eb6834', '#eda100', '#7a9a01', '#1a9e75', '#0e9fb5', '#2a78d6', '#4a4fc4', '#8b5bd6', '#d6539b', '#8a5a3c', '#6b7785'];
const STARTERS = [['family', 'Family', '#e34948'], ['friends', 'Friends', '#eda100'], ['partner', 'Partner', '#d6539b'],
  ['workout', 'Workout', '#1a9e75'], ['work', 'Work', '#2a78d6'], ['metime', 'Me-time', '#8b5bd6']];
const today = () => Count.iso(new Date());
const yearAgo = () => { const d = new Date(); return Count.iso(new Date(d.getFullYear() - 1, d.getMonth(), d.getDate())); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let state;
// What was read from Google this time: { calendars, events, names (of colour labels), from }. Kept in memory only.
let read = null;
let readAt = 0;
let problem = '';       // what went wrong last, in plain words
let busy = false;        // signing in or syncing
let syncing = false;
let editingId = false;  // changing a Client ID that's already saved
let expiryTimer;

async function load() {
  const saved = (await Rojak.load('timewell')) || {};
  state = Object.assign({}, saved, { settings: Object.assign({ clientId: '', connectedAt: null, syncedAt: null }, saved.settings),
    categories: Array.isArray(saved.categories) ? saved.categories : STARTERS.map(([id, name, color]) => ({ id, date: today(), name, color, source: null })),
    entries: Array.isArray(saved.entries) ? saved.entries : [] });
}
const save = () => Rojak.save('timewell', state);

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

const PROBLEMS = {
  offline: 'Could not reach Google. Check your internet connection (or an ad blocker), then try again.',
  popup_failed_to_open: 'Your browser blocked Google\'s sign-in window. Allow pop-ups for this site, then try again.',
  popup_closed: 'The Google window was closed before signing in finished. Tap the button to try again. If Google showed an error there, check steps 4 and 5 of the setup.',
  access_denied: 'Google didn\'t give permission. If you didn\'t press Cancel, check that you added your own email as a test user (step 4).',
  no_calendar: 'You signed in, but the Calendar box wasn\'t ticked. Try again and tick “See and download any calendar…”.',
  api_off: 'Signed in, but the Google Calendar API is still off in your project. Do step 2, wait a few minutes, then tap Sync now.',
  busy: 'Google is busy right now. Wait a minute, then try again.',
  expired: ''  // the Reconnect card says it already
};
const explain = (err) => (err.code in PROBLEMS ? PROBLEMS[err.code] : `Something went wrong with Google (${err.code || err.message}). Please try again.`);

/* ---------- Connecting and syncing ---------- */
// Reads the past 12 months from Google, then counts them. Nothing is saved unless everything needed was read.
async function sync() {
  try {
    const from = yearAgo(), start = new Date(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
    const calendars = await Google.calendars();
    const events = [], names = {}, queue = [...calendars];
    const linked = (id) => state.categories.some((c) => c.source && c.source.type === 'calendar' && c.source.id === id);
    await Promise.all([1, 2, 3, 4].map(async () => { // four calendars at a time
      for (let cal = queue.shift(); cal; cal = queue.shift()) {
        try {
          const r = await Google.events(cal, start);
          events.push(...r.list);
          Object.assign(names, r.names);
        } catch (err) {
          // A subscribed calendar that can't be read only matters when a category uses it.
          if (/^google_4/.test(err.code) && !cal.own && !linked(cal.id)) continue;
          throw err;
        }
      }
    }));
    read = { calendars, events, names, from };
    readAt = Date.now();
    state.settings.syncedAt = new Date().toISOString();
    if (!state.settings.connectedAt) state.settings.connectedAt = state.settings.syncedAt;
    await recount();
    const gone = state.categories.filter((c) => c.source && c.source.type === 'calendar' && !calendars.some((x) => x.id === c.source.id));
    problem = gone.length ? `The calendar linked to ${gone.map((c) => c.name).join(' and ')} wasn't found. Tap the category to link another one.` : '';
  } catch (err) { console.error(err); problem = explain(err); }
}
// Works out the entries again from what was read (also after a category is linked differently).
async function recount() {
  if (read) {
    // A category whose calendar has gone keeps what it had.
    const kept = new Set(state.categories.filter((c) => c.source && c.source.type === 'calendar' && !read.calendars.some((x) => x.id === c.source.id)).map((c) => c.id));
    state.entries = state.entries.filter((e) => e.date < read.from || kept.has(e.catId)).concat(Count.tally(read.events, state.categories, read.from));
  }
  await save();
}
async function run(first) {
  if (busy) return;
  busy = true; problem = '';
  renderConnection();
  try {
    if (first) await first();
    syncing = true;
    renderConnection();
    await sync();
  } catch (err) { console.error(err); problem = explain(err); }
  busy = syncing = false;
  render();
}
const connect = () => run(() => Google.signIn(state.settings.clientId));
async function disconnect() {
  if (!confirm('Disconnect Google Calendar from Rojak? Your Client ID, categories and the days counted so far stay saved.')) return;
  const revoked = await Google.disconnect(state.settings.clientId);
  read = null; problem = '';
  state.settings.connectedAt = null;
  await save();
  render();
  toast(revoked ? 'Disconnected' : 'Disconnected here. To remove access fully, see your Google Account’s connections');
}

const clock = (d) => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const when = (d) => (Count.iso(new Date(d)) === today() ? `today at ${clock(d)}` : new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ` at ${clock(d)}`);
function renderConnection() {
  const el = $('#connection'), id = state.settings.clientId;
  clearTimeout(expiryTimer);
  const problemHtml = problem ? `<p class="problem" role="alert">${esc(problem)}</p>` : '';
  if (!id) {
    el.innerHTML = `<div class="card"><h2>📅 Connect your calendar</h2>
      <p class="muted">See how many days and hours go to the people and things that matter. Set up Google once with the steps below, then connect.</p>
      <p class="muted small">Rojak can only read your calendar. It can't change it.</p></div>`;
    return;
  }
  if (Google.active(id)) {
    const until = Google.activeUntil();
    expiryTimer = setTimeout(render, Math.max(1000, until - 60000 - Date.now() + 500));
    const at = state.settings.syncedAt;
    el.innerHTML = `<div class="card"><h2>${problem ? '⚠️ Sync problem' : syncing ? '📅 Syncing…' : '✅ Connected'}</h2>
      ${problemHtml}
      <p class="muted small">${syncing ? 'Reading the past 12 months from Google Calendar.' : `${at ? `Last synced ${esc(when(at))}. ` : ''}Signed in until about ${esc(clock(until))}.`}</p>
      <div class="row"><button class="mini-btn" id="syncBtn" ${busy ? 'disabled' : ''}>Sync now</button>
      <button class="mini-btn" id="disconnectBtn" ${busy ? 'disabled' : ''}>Disconnect</button></div></div>`;
  } else {
    const at = state.settings.syncedAt;
    const again = !!state.settings.connectedAt;
    el.innerHTML = `<div class="card"><h2>${again ? '🔄 Sign-in expired' : '📅 Ready to connect'}</h2>
      <p class="muted">${again ? `${at ? `Last synced ${esc(when(at))}. ` : ''}Google sign-ins last about an hour. Tap to get your latest events.` : 'Google will warn that it hasn\'t verified the app. That\'s expected: the app is your own. Tap Continue.'}</p>
      ${problemHtml}
      <button class="btn" id="connectBtn" ${busy ? 'disabled' : ''}>${busy ? 'Waiting for Google…' : again ? 'Reconnect' : 'Connect Google Calendar'}</button>
      ${again ? '<button class="link-btn" id="disconnectBtn">Disconnect</button>' : ''}</div>`;
  }
  const on = (sel, fn) => { const b = $(sel); if (b) b.addEventListener('click', fn); };
  on('#connectBtn', connect); on('#syncBtn', () => run()); on('#disconnectBtn', disconnect);
}

/* ---------- Setup guide ---------- */
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
function renderSetup() {
  const id = state.settings.clientId, origin = location.origin;
  const wasOpen = $('#setup details') ? $('#setup details').open : !id;
  $('#setup').innerHTML = `<details class="card" ${wasOpen || editingId ? 'open' : ''}><summary>Google setup guide</summary>
    <p class="muted small">You only do this once. It's free and needs no card. A computer is easier; on a phone, turn on <strong>Desktop site</strong> in the browser menu. Google sometimes moves or renames buttons.</p>
    <ol class="steps">
      <li><h3>Create a project</h3>
        <p>Open ${link('https://console.cloud.google.com/projectcreate', 'New project')} and sign in with the Google account that has your calendar. Name it <strong>Rojak</strong> and tap <strong>Create</strong>. When it's ready, choose Rojak in the project list at the top.</p></li>
      <li><h3>Switch on the Calendar API</h3>
        <p>Open ${link('https://console.cloud.google.com/apis/library/calendar-json.googleapis.com', 'Google Calendar API')}. Check that it says Rojak at the top, then tap <strong>Enable</strong>.</p></li>
      <li><h3>Fill in the consent screen</h3>
        <p>Open ${link('https://console.cloud.google.com/auth/overview', 'Google Auth Platform')} and tap <strong>Get started</strong>. App name: <strong>Rojak</strong>. Support email: yours. Audience: <strong>External</strong>. Contact email: yours. Agree to the policy, then <strong>Create</strong>.</p></li>
      <li><h3>Add yourself as a test user</h3>
        <p>Open ${link('https://console.cloud.google.com/auth/audience', 'Audience')}. Leave the status on <strong>Testing</strong>. Under Test users, tap <strong>Add users</strong>, type your own Gmail address and <strong>Save</strong>.</p></li>
      <li><h3>Create the Client ID</h3>
        <p>Open ${link('https://console.cloud.google.com/auth/clients', 'Clients')} and tap <strong>Create client</strong>. Type: <strong>Web application</strong>. Under <strong>Authorised JavaScript origins</strong>, tap <strong>Add URI</strong> and paste exactly this:</p>
        <div class="copy"><code id="origin">${esc(origin)}</code><button class="mini-btn" id="copyOrigin">Copy</button></div>
        <p>Leave the redirect URIs empty. Tap <strong>Create</strong> and copy the <strong>Client ID</strong>. You don't need the client secret, so don't paste it anywhere.</p></li>
      <li><h3>Paste the Client ID here</h3>
        ${id && !editingId ? `<p class="saved-id">✓ Saved: <span>${esc(id)}</span></p><button class="mini-btn" id="editId">Change</button>`
          : `<form id="idForm"><label>Client ID<input id="clientId" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="1234-abc.apps.googleusercontent.com" value="${esc(id)}"></label>
            <p class="problem hidden" id="idProblem" role="alert"></p>
            <button class="btn">Save Client ID</button></form>
            <p class="muted small">It's saved on this phone and in your Rojak backups. It isn't a password.</p>`}</li>
    </ol>
    <p class="muted small">New settings can take a few minutes to start working at Google.</p></details>`;
  $('#copyOrigin').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(origin); toast('Copied'); } catch {
      getSelection().selectAllChildren($('#origin'));
      toast('Selected — copy it from the menu');
    }
  });
  if ($('#editId')) $('#editId').addEventListener('click', () => { editingId = true; renderSetup(); $('#clientId').focus(); });
  if ($('#idForm')) $('#idForm').addEventListener('submit', saveClientId);
}
async function saveClientId(e) {
  e.preventDefault();
  const v = $('#clientId').value.trim();
  const say = (msg) => { $('#idProblem').textContent = msg; $('#idProblem').classList.remove('hidden'); };
  if (/^GOCSPX-/i.test(v)) { $('#clientId').value = ''; return say('That\'s the client secret, which Rojak doesn\'t need. Copy the Client ID instead.'); }
  if (!/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(v)) return say('That doesn\'t look like a Client ID. It starts with numbers and ends in .apps.googleusercontent.com');
  if (v !== state.settings.clientId) {
    state.settings.clientId = v;
    state.settings.connectedAt = null;
    read = null; problem = '';
    await save();
  }
  editingId = false;
  $('#setup details').open = false;
  render();
  scrollTo(0, 0);
  toast('Client ID saved');
  Google.loadLibrary().catch(() => {});
}

/* ---------- Categories ---------- */
const hours = (min) => { const h = min / 60; return `${h && h < 10 ? +h.toFixed(1) : Math.round(h).toLocaleString()} h`; };
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const dot = (color) => `<span class="dot" style="background:${esc(color || 'var(--muted)')}"></span>`;
const sourceText = (s) => (!s ? 'Not linked yet' : s.type === 'calendar' ? `Calendar: ${s.name}` : `Colour: ${s.name}`);

function renderCategories() {
  const el = $('#categories');
  if (!state.settings.connectedAt && !state.settings.syncedAt) { el.innerHTML = ''; return; }
  const from = yearAgo(), anyLinked = state.categories.some((c) => c.source);
  el.innerHTML = `<div class="card"><h2>Categories</h2>
    <p class="muted small">${anyLinked ? 'Totals are for the past 12 months.' : 'Tap a category to link it to a calendar or an event colour.'}</p>
    ${state.categories.map((c) => {
    const list = state.entries.filter((e) => e.catId === c.id && e.date >= from);
    return `<button class="cat" data-id="${esc(c.id)}">${dot(c.color)}<span class="cat-text"><strong>${esc(c.name)}</strong><span class="muted small">${c.source && c.source.type === 'color' ? dot(c.source.hex) : ''}${esc(sourceText(c.source))}</span></span>
      <span class="cat-total">${c.source ? `<strong>${plural(list.length, 'day')}</strong><span class="muted small">${hours(list.reduce((n, e) => n + e.minutes, 0))}</span>` : '<span class="link-word">Link ›</span>'}</span></button>`;
  }).join('') || '<p class="muted">No categories yet.</p>'}
    <button class="link-btn" id="addCat">+ Add a category</button></div>`;
  el.querySelectorAll('.cat').forEach((b) => b.addEventListener('click', () => categoryForm(b.dataset.id)));
  $('#addCat').addEventListener('click', () => categoryForm(null));
}

// Everything a category can be linked to, as [value, colour, name, how many events, source].
const valueOf = (s) => (!s ? '' : s.type === 'calendar' ? 'cal:' + s.id : 'col:' + s.hex);
function choices() {
  const byCal = {}, byHex = {};
  for (const e of read.events) { byCal[e.cal] = (byCal[e.cal] || 0) + 1; if (e.hex) byHex[e.hex] = (byHex[e.hex] || 0) + 1; }
  const classic = Object.fromEntries(Object.values(Google.CLASSIC).map(([name, hex]) => [hex, name]));
  const colour = (hex) => { const name = read.names[hex] || classic[hex] || hex; return ['col:' + hex, hex, name, byHex[hex] || 0, { type: 'color', hex, name }]; };
  return {
    calendars: read.calendars.map((c) => ['cal:' + c.id, c.color, c.name, byCal[c.id] || 0, { type: 'calendar', id: c.id, name: c.name }]),
    used: Object.keys(byHex).sort((a, b) => byHex[b] - byHex[a]).map(colour),
    other: Object.keys(classic).filter((h) => !byHex[h]).map(colour)
  };
}

function openSheet(title, html) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  $('#sheet').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  $('#sheet').classList.add('hidden');
  document.body.style.overflow = '';
  if (updateReady) location.reload();
}
$('#sheet').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').classList.contains('hidden')) closeSheet(); });

function categoryForm(id) {
  const ex = id ? state.categories.find((c) => c.id === id) : null;
  const unused = COLOURS.find((c) => !state.categories.some((x) => x.color === c)) || COLOURS[0];
  const color = ex ? ex.color : unused, now = valueOf(ex && ex.source);
  const all = read ? choices() : null;
  const sources = new Map(all ? [...all.calendars, ...all.used, ...all.other].map((x) => [x[0], x[4]]) : []);
  if (ex && ex.source && !sources.has(now)) sources.set(now, ex.source); // e.g. a calendar that's gone, or signed out
  const option = (value, hex, name, n) => {
    const user = value && state.categories.find((c) => c !== ex && valueOf(c.source) === value);
    return `<label class="pick${user ? ' taken' : ''}"><input type="radio" name="source" value="${esc(value)}" ${value === now ? 'checked' : ''} ${user ? 'disabled' : ''}>
      ${value ? dot(hex) : ''}<span class="pick-name">${esc(name)}</span><span class="muted small">${user ? `used by ${esc(user.name)}` : n == null ? '' : plural(n, 'event')}</span></label>`;
  };
  const group = (title, list) => (list.length ? `<div class="label-t">${title}</div>${list.map((x) => option(...x)).join('')}` : '');
  const shown = all && [...all.calendars, ...all.used, ...all.other].some((x) => x[0] === now);
  openSheet(ex ? 'Edit category' : 'New category', `<form id="catForm">
    <label>Name<input id="cName" maxlength="30" autocomplete="off" value="${esc(ex ? ex.name : '')}"></label>
    <fieldset><legend>Colour in Rojak</legend><div class="swatches">${[...new Set([...COLOURS, color])].map((c, i) => `<label class="swatch"><input type="radio" name="color" value="${esc(c)}" aria-label="Colour ${i + 1}" ${c === color ? 'checked' : ''}><span style="background:${esc(c)}"></span></label>`).join('')}</div></fieldset>
    <fieldset><legend>Counts events from</legend>
      ${option('', '', 'Nothing yet', null)}
      ${now && !shown ? option(now, ex.source.hex, sourceText(ex.source), null) : ''}
      ${all ? `${group('A calendar', all.calendars)}${group('A colour you\'ve used', all.used)}
        <details ${all.other.some((x) => x[0] === now) ? 'open' : ''}><summary class="more">Other event colours</summary>${all.other.map((x) => option(...x)).join('')}</details>
        <p class="muted small">Numbers are for the past 12 months. If an event's colour is linked to one category and its calendar to another, the colour wins. Events you never coloured only count through their calendar.</p>`
    : '<p class="muted small">Reconnect Google Calendar to choose from your calendars and colours.</p>'}</fieldset>
    <p class="problem hidden" id="catProblem" role="alert"></p>
    <button class="btn">Save</button>
    ${ex ? '<button type="button" class="btn danger" id="catDel">Delete category</button>' : ''}</form>`);
  $('#catForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#cName').value.trim();
    const say = (msg) => { $('#catProblem').textContent = msg; $('#catProblem').classList.remove('hidden'); };
    if (!name) return say('Give the category a name.');
    if (state.categories.some((c) => c !== ex && c.name.toLowerCase() === name.toLowerCase())) return say('You already have a category with that name.');
    const picked = $('#catForm input[name=source]:checked').value;
    const cat = ex || { id: uid(), date: today() };
    Object.assign(cat, { name, color: $('#catForm input[name=color]:checked').value, source: sources.get(picked) || null });
    if (!ex) state.categories.push(cat);
    if (!cat.source) state.entries = state.entries.filter((x) => x.catId !== cat.id);
    if (picked !== now) await recount(); else await save();
    closeSheet();
    render();
    toast('Saved');
  });
  if (ex) $('#catDel').addEventListener('click', async () => {
    if (!confirm(`Delete “${ex.name}” and the days counted for it? Nothing in Google Calendar changes.`)) return;
    state.categories = state.categories.filter((c) => c !== ex);
    state.entries = state.entries.filter((x) => x.catId !== ex.id);
    await recount();
    closeSheet();
    render();
    toast('Category deleted');
  });
}

function render() { renderConnection(); renderCategories(); renderSetup(); }

/* ---------- Start ---------- */
async function init() {
  try { await load(); } catch (err) {
    console.error(err);
    $('#connection').innerHTML = '<div class="card">Could not open storage on this browser.</div>';
    return;
  }
  const id = state.settings.clientId;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
  render();
  if (Google.active(id)) run();
  // Ready before the tap, so the browser doesn't block the sign-in window. Google isn't contacted before setup.
  if (id) Google.loadLibrary().catch(() => {});
}
// When a new version of the app arrives, reload to use it — but not while syncing, typing or with a form open.
let updateReady = false;
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!$('#sheet').classList.contains('hidden')) updateReady = true;
    else if (!busy && !($('#clientId') && $('#clientId').value)) location.reload();
  });
}
// Coming back to the app syncs again if it's been a few minutes, or shows Reconnect if the sign-in ran out.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || busy || !state || !state.settings.clientId || !$('#sheet').classList.contains('hidden')) return;
  if (Google.active(state.settings.clientId) && Date.now() - readAt > 5 * 60000) run(); else renderConnection();
});
init();
