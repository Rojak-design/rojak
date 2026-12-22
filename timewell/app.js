/* Time Well Spent: days and hours spent on what matters, from Google Calendar (read-only).
   This file: connecting, categories and syncing; the charts are in dashboard.js, quick-log in log.js.

   Saved under 'mod:timewell' (see ../core/store.js):
     settings:   { clientId      your Google Web Client ID (an address for the app, not a password)
                   connectedAt   when you first connected (ISO date-time), or null
                   syncedAt      when events were last read (ISO date-time), or null }
     categories: [{ id, date (added), name, color, sources, daysOnly (true = never show hours),
                   noDonut (left out of the donut; missing = only when another category already holds all its days) }], in the order shown. sources is what it's linked to, any of:
                   { type: 'calendar', id ('primary' = your main calendar), name, skipAllDay (true = leave out all-day events) }
                   { type: 'color', hex, name }
                   { type: 'fitness', name }: days with a session in the Fitness module (read from there, see days.js)
     logs:       [{ id, date, catId, minutes }], days you logged yourself (minutes is 0 when you left the hours out)
     entries:    [{ id: 'date|catId', date (YYYY-MM-DD), catId, minutes }], one per category per day with something
                   in it (minutes is 0 for a day with only all-day events). Worked out by count.js.
   Nothing else about events is ever saved, and titles, places and guests aren't even read. Each sync replaces the
   past 12 months, so changed and deleted events correct themselves; older entries stay.
   Google's sign-in pass is never saved here (see google.js). */
'use strict';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const COLOURS = TimeWell.PALETTE;
const STARTERS = [['family', 'Family', '#f58c8c'], ['friends', 'Friends', '#ffd561'], ['partner', 'Partner', '#f8a3c4'],
  ['workout', 'Workout', '#a2d873'], ['work', 'Work', '#7ba0ec'], ['metime', 'Me-time', '#c4a5fa']];
const today = () => Count.iso(new Date());
const yearAgo = () => { const d = new Date(); return Count.iso(new Date(d.getFullYear() - 1, d.getMonth(), d.getDate())); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let state;
// What was read from Google this time: { calendars, events, names (of colour labels), from }. Kept in memory only.
let read = null;
let fitness = null; // the Fitness module's data, only read
let readAt = 0;
let problem = '';       // what went wrong last, in plain words
let busy = false;        // signing in or syncing
let syncing = false;
let editingId = false;  // changing a Client ID that's already saved
let expiryTimer;

async function load() {
  const saved = (await Rojak.load('timewell')) || {};
  if (!Array.isArray(saved.categories)) saved.categories = STARTERS.map(([id, name, color]) => ({ id, date: today(), name, color, sources: [] }));
  state = TimeWell.prepare(saved);
  await loadFitness();
}
async function loadFitness() { try { fitness = (await Rojak.load('fitness')) || null; } catch (err) { console.error(err); } }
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
const usesCalendar = (c, id) => c.sources.some((s) => s.type === 'calendar' && s.id === id);
const lostCalendar = (c, calendars) => c.sources.some((s) => s.type === 'calendar' && !calendars.some((x) => x.id === s.id));
// Reads the past 12 months from Google, then counts them. Nothing is saved unless everything needed was read.
async function sync() {
  try {
    const from = yearAgo(), start = new Date(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
    const calendars = await Google.calendars();
    const events = [], names = {}, queue = [...calendars];
    const linked = (id) => state.categories.some((c) => usesCalendar(c, id));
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
    const gone = state.categories.filter((c) => lostCalendar(c, calendars));
    problem = gone.length ? `A calendar linked to ${gone.map((c) => c.name).join(' and ')} wasn't found. Tap the category to change its links.` : '';
  } catch (err) { console.error(err); problem = explain(err); }
}
// Works out the entries again from what was read (also after a category is linked differently).
async function recount() {
  if (read) {
    // A category with a calendar that has gone keeps what it had (the bigger number, for days that are counted again).
    const kept = new Set(state.categories.filter((c) => lostCalendar(c, read.calendars)).map((c) => c.id));
    const days = new Map(state.entries.filter((e) => e.date < read.from || kept.has(e.catId)).map((e) => [e.id, e]));
    for (const e of Count.tally(read.events, state.categories, read.from)) if (!days.has(e.id) || days.get(e.id).minutes < e.minutes) days.set(e.id, e);
    state.entries = [...days.values()].sort((a, b) => a.id.localeCompare(b.id));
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
      <button class="mini-btn" id="syncBtn" ${busy ? 'disabled' : ''}>Sync now</button></div>`;
  } else {
    const at = state.settings.syncedAt;
    const again = !!state.settings.connectedAt;
    el.innerHTML = `<div class="card"><h2>${again ? '🔄 Sign-in expired' : '📅 Ready to connect'}</h2>
      <p class="muted">${again ? `${at ? `Last synced ${esc(when(at))}. ` : ''}Google sign-ins last about an hour. Tap to get your latest events.` : 'Google will warn that it hasn\'t verified the app. That\'s expected: the app is your own. Tap Continue.'}</p>
      ${problemHtml}
      <button class="btn" id="connectBtn" ${busy ? 'disabled' : ''}>${busy ? 'Waiting for Google…' : again ? 'Reconnect' : 'Connect Google Calendar'}</button></div>`;
  }
  const on = (sel, fn) => { const b = $(sel); if (b) b.addEventListener('click', fn); };
  on('#connectBtn', connect); on('#syncBtn', () => run());
}

/* ---------- Setup guide ---------- */
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
function renderSetup() {
  const id = state.settings.clientId, origin = location.origin;
  const wasOpen = $('#setup details') ? $('#setup details').open : !id;
  $('#setup').innerHTML = `<details class="card" ${wasOpen || editingId ? 'open' : ''}><summary>${state.settings.connectedAt ? 'Google connection' : 'Google setup guide'}</summary>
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
    <p class="muted small">New settings can take a few minutes to start working at Google.</p>
    ${state.settings.connectedAt ? '<button class="btn danger" id="disconnectBtn">Disconnect Google Calendar</button>' : ''}</details>`;
  if ($('#disconnectBtn')) $('#disconnectBtn').addEventListener('click', disconnect);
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
// How Samsung Calendar shows Google's classic colours (it has its own shades).
const SAMSUNG = { '#7986cb': 'light blue', '#33b679': 'mint green', '#8e24aa': 'purple', '#e67c73': 'pink', '#f6bf26': 'yellow', '#f4511e': 'orange',
  '#039be5': 'turquoise', '#616161': 'grey', '#3f51b5': 'dark blue', '#0b8043': 'green', '#d50000': 'red' };
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const dot = (color) => `<span class="dot" style="background:${esc(color || 'var(--muted)')}"></span>`;
const sourceText = (s) => (s.type === 'fitness' ? 'Fitness sessions' : s.type === 'calendar' ? `Calendar: ${s.name}` : `Colour: ${s.name}`);
const linksHtml = (c) => (c.sources.length ? c.sources.map((s) => `<span class="src">${s.type === 'color' ? dot(s.hex) : ''}${esc(sourceText(s))}</span>`).join('') : 'Not linked yet');

function renderCategories() {
  const el = $('#categories');
  const anyLinked = state.categories.some((c) => c.sources.length);
  el.innerHTML = `<div class="card"><h2>Categories</h2>
    <p class="muted small">${anyLinked ? 'Tap one to change its name, colour or links.' : 'Tap a category to link it to calendars or event colours.'}</p>
    ${state.categories.map((c) => `<button class="cat" data-id="${esc(c.id)}">${dot(c.color)}<span class="cat-text"><strong>${esc(c.name)}</strong><span class="muted small">${linksHtml(c)}</span></span>
      <span class="link-word">${c.sources.length ? 'Edit' : 'Link'} ›</span></button>`).join('') || '<p class="muted">No categories yet.</p>'}
    <button class="link-btn" id="addCat">+ Add a category</button></div>`;
  el.querySelectorAll('.cat').forEach((b) => b.addEventListener('click', () => categoryForm(b.dataset.id)));
  $('#addCat').addEventListener('click', () => categoryForm(null));
}

// Everything a category can be linked to, as [value, colour, name, how many events, source].
const valueOf = (s) => (s.type === 'fitness' ? 'fitness' : s.type === 'calendar' ? 'cal:' + s.id : 'col:' + s.hex);
function choices() {
  const byCal = {}, byHex = {}, allDay = {};
  for (const e of read.events) {
    if (e.allDay) allDay[e.cal] = (allDay[e.cal] || 0) + 1;
    byCal[e.cal] = (byCal[e.cal] || 0) + 1; if (e.hex) byHex[e.hex] = (byHex[e.hex] || 0) + 1; }
  const classic = Object.fromEntries(Object.values(Google.CLASSIC).map(([name, hex]) => [hex, name]));
  const colour = (hex) => { const name = read.names[hex] || classic[hex] || hex; return ['col:' + hex, hex, name, byHex[hex] || 0, { type: 'color', hex, name }]; };
  return {
    allDay,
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
  const color = ex ? ex.color : unused, now = new Map((ex ? ex.sources : []).map((s) => [valueOf(s), s]));
  const all = read ? choices() : null;
  const sources = new Map(all ? [...all.calendars, ...all.used, ...all.other].map((x) => [x[0], x[4]]) : []);
  sources.set('fitness', { type: 'fitness', name: 'Fitness sessions' });
  const missing = [...now].filter(([v]) => !sources.has(v)); // e.g. a calendar that's gone, or signed out
  for (const [v, s] of missing) sources.set(v, s);
  const option = (value, hex, name, n) => {
    const others = state.categories.filter((c) => c !== ex && c.sources.some((s) => valueOf(s) === value)).map((c) => c.name);
    const samsung = SAMSUNG[value.slice(4)];
    // Runna leaves runs that were planned but not done as all-day events, so those are skipped unless you say otherwise.
    const s = sources.get(value), skip = now.has(value) ? !!now.get(value).skipAllDay : /\brunna\b/i.test(name);
    const n2 = all && s.type === 'calendar' ? all.allDay[s.id] || 0 : 0;
    return `<label class="pick"><input type="checkbox" name="source" value="${esc(value)}" ${now.has(value) ? 'checked' : ''}>
      ${dot(hex)}<span class="pick-name">${esc(name)}${samsung ? `<span class="muted small"> · ${samsung} in Samsung</span>` : ''}${others.length ? `<span class="also muted small">Also in ${esc(others.join(', '))}</span>` : ''}</span><span class="muted small">${n == null ? '' : plural(n, 'event')}</span></label>${s.type === 'calendar' ? `<label class="pick sub"><input type="checkbox" data-skip="${esc(value)}" ${skip ? 'checked' : ''}><span class="pick-name">Skip all-day events${n2 ? ` (${n2.toLocaleString()})` : ''}</span></label>` : ''}`;
  };
  const group = (title, list) => (list.length ? `<div class="label-t">${title}</div>${list.map((x) => option(...x)).join('')}` : '');
  const swatches = (title, list) => `<div class="label-t">${title}</div><div class="swatches">${list.map(([name, c]) => {
    const users = state.categories.filter((x) => x !== ex && x.color === c).map((x) => x.name);
    return `<label class="swatch"><input type="radio" name="color" value="${esc(c)}" aria-label="${esc(name + (users.length ? `, used by ${users.join(', ')}` : ''))}" ${c === color ? 'checked' : ''}><span style="background:${esc(c)}">${users.length ? '•' : ''}</span></label>`;
  }).join('')}</div>`;
  openSheet(ex ? 'Edit category' : 'New category', `<form id="catForm">
    <label>Name<input id="cName" maxlength="30" autocomplete="off" value="${esc(ex ? ex.name : '')}"></label>
    <fieldset><legend>Colour in Rojak</legend><p class="muted small">A dot means another category uses it.</p>${swatches('Like Samsung Calendar', TimeWell.SAMSUNG)}${swatches('More colours', COLOURS.includes(color) ? TimeWell.MORE : [...TimeWell.MORE, ['Current colour', color]])}</fieldset>
    <fieldset><legend>Counts events from</legend>
      <p class="muted small">Tick as many as you like. Time that overlaps is only counted once. Categories can share a link, e.g. Running and Workout.</p>
      ${group('In Rojak', [['fitness', '#c2410c', 'Fitness sessions', null]])}
      <p class="muted small">Every day with a session in the Fitness module. It adds days, not hours.</p>
      ${missing.map(([v, s]) => option(v, s.hex, sourceText(s), null)).join('')}
      ${all ? `${group('Calendars', all.calendars)}${group('Colours you\'ve used', all.used)}
        <details ${all.other.some((x) => now.has(x[0])) ? 'open' : ''}><summary class="more">Other event colours</summary>${all.other.map((x) => option(...x)).join('')}</details>
        <p class="muted small">Numbers are for the past 12 months. If an event's colour is linked to one category and its calendar to another, the colour wins. Events you never coloured only count through their calendar.</p>`
    : '<p class="muted small">Reconnect Google Calendar to choose from your calendars and colours.</p>'}</fieldset>
    <label class="pick"><input type="checkbox" id="cDays" ${ex && ex.daysOnly ? 'checked' : ''}><span class="pick-name">Only count days<span class="also muted small">Hides the hours for this category</span></span></label>
    <label class="pick"><input type="checkbox" id="cDonut" ${ex && TimeWell.leftOut(ex, state.categories) ? 'checked' : ''}><span class="pick-name">Leave out of donut<span class="also muted small">For a category that's part of another, e.g. Running in Workout</span></span></label>
    <p class="problem hidden" id="catProblem" role="alert"></p>
    <button class="btn">Save</button>
    ${ex ? '<button type="button" class="btn danger" id="catDel">Delete category</button>' : ''}</form>`);
  let donutTouched = false; // untouched, Rojak works it out from the links
  $('#cDonut').addEventListener('change', () => { donutTouched = true; });
  $('#catForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#cName').value.trim();
    const say = (msg) => { $('#catProblem').textContent = msg; $('#catProblem').classList.remove('hidden'); };
    if (!name) return say('Give the category a name.');
    if (state.categories.some((c) => c !== ex && c.name.toLowerCase() === name.toLowerCase())) return say('You already have a category with that name.');
    const picked = [...document.querySelectorAll('#catForm input[name=source]:checked')].map((x) => {
      const { skipAllDay, ...s } = sources.get(x.value);
      const box = [...document.querySelectorAll('#catForm [data-skip]')].find((b) => b.dataset.skip === x.value);
      return box && box.checked ? { ...s, skipAllDay: true } : s;
    });
    const changed = JSON.stringify(picked) !== JSON.stringify(ex ? ex.sources : []);
    const cat = ex || { id: uid(), date: today() };
    Object.assign(cat, { name, color: $('#catForm input[name=color]:checked').value, sources: picked, daysOnly: $('#cDays').checked });
    if (donutTouched) cat.noDonut = $('#cDonut').checked;
    if (!ex) state.categories.push(cat);
    if (!picked.some((s) => s.type !== 'fitness')) state.entries = state.entries.filter((x) => x.catId !== cat.id);
    if (changed) await recount(); else await save();
    closeSheet();
    render();
    toast(changed && picked.some((s) => s.type !== 'fitness') && !read ? 'Saved. Reconnect to update the totals' : 'Saved');
  });
  // The all-day choice only shows for calendars that are ticked.
  const showSkips = () => document.querySelectorAll('#catForm [data-skip]').forEach((b) => {
    const on = [...document.querySelectorAll('#catForm input[name=source]')].find((x) => x.value === b.dataset.skip).checked;
    b.closest('label').classList.toggle('hidden', !on);
  });
  $('#catForm').addEventListener('change', showSkips);
  showSkips();
  if (ex) $('#catDel').addEventListener('click', async () => {
    if (!confirm(`Delete “${ex.name}” and the days counted and logged for it? Nothing in Google Calendar changes.`)) return;
    state.categories = state.categories.filter((c) => c !== ex);
    state.entries = state.entries.filter((x) => x.catId !== ex.id);
    state.logs = state.logs.filter((x) => x.catId !== ex.id);
    await recount();
    closeSheet();
    render();
    toast('Category deleted');
  });
}

function render() { renderConnection(); QuickLog.render(); Dashboard.render(); renderCategories(); renderSetup(); }

/* ---------- Start ---------- */
async function init() {
  try { await load(); } catch (err) {
    console.error(err);
    $('#connection').innerHTML = '<div class="card">Could not open storage on this browser.</div>';
    return;
  }
  const id = state.settings.clientId;
  Dashboard.start();
  QuickLog.start();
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
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || busy || !state || !$('#sheet').classList.contains('hidden')) return;
  await loadFitness();
  if (state.settings.clientId && Google.active(state.settings.clientId) && Date.now() - readAt > 5 * 60000) run(); else { renderConnection(); Dashboard.render(); }
});
init();
