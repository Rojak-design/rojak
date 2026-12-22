/* Time Well Spent: days and hours spent on what matters, from Google Calendar (read-only).
   Stage 1: setting up and connecting. Categories, syncing and the dashboard come next.

   Saved under 'mod:timewell' (see ../core/store.js):
     settings: { clientId      your Google Web Client ID (an address for the app, not a password)
                 connectedAt   when you first connected (ISO date-time), or null }
   Google's sign-in pass is never saved here (see google.js). */
'use strict';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = { settings: { clientId: '', connectedAt: null } };
let calendars = null;   // shown on screen only, never saved
let problem = '';       // what went wrong last, in plain words
let busy = false;
let editingId = false;  // changing a Client ID that's already saved
let expiryTimer;

async function load() {
  const saved = (await Rojak.load('timewell')) || {};
  state = Object.assign({}, saved, { settings: Object.assign({ clientId: '', connectedAt: null }, saved.settings) });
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
  api_off: 'Signed in, but the Google Calendar API is still off in your project. Do step 2, wait a few minutes, then tap Try again.',
  busy: 'Google is busy right now. Wait a minute, then try again.',
  expired: ''  // the Reconnect card says it already
};
const explain = (err) => (err.code in PROBLEMS ? PROBLEMS[err.code] : `Something went wrong with Google (${err.code || err.message}). Please try again.`);

/* ---------- Connecting ---------- */
async function readCalendars() {
  try { calendars = await Google.calendars(); problem = ''; } catch (err) { console.error(err); calendars = null; problem = explain(err); }
}
async function connect() {
  if (busy) return;
  busy = true; problem = '';
  renderConnection();
  try {
    await Google.signIn(state.settings.clientId);
    await readCalendars();
    if (calendars && !state.settings.connectedAt) {
      state.settings.connectedAt = new Date().toISOString();
      await save();
    }
  } catch (err) {
    console.error(err);
    problem = explain(err);
  }
  busy = false;
  render();
}
async function retry() {
  if (busy) return;
  busy = true;
  renderConnection();
  await readCalendars();
  if (calendars && !state.settings.connectedAt) { state.settings.connectedAt = new Date().toISOString(); await save(); }
  busy = false;
  render();
}
async function disconnect() {
  if (!confirm('Disconnect Google Calendar from Rojak? Your Client ID stays saved, so you can connect again.')) return;
  const revoked = await Google.disconnect(state.settings.clientId);
  calendars = null; problem = '';
  state.settings.connectedAt = null;
  await save();
  render();
  toast(revoked ? 'Disconnected' : 'Disconnected here. To remove access fully, see your Google Account’s connections');
}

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
    el.innerHTML = `<div class="card"><h2>${calendars ? '✅ Connected' : '📅 Google Calendar'}</h2>
      ${busy ? '<p class="muted">Reading your calendars…</p>' : ''}
      ${problemHtml}
      ${calendars ? `<p class="muted small">Signed in until about ${esc(new Date(until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}. After that, tap Reconnect.</p>
        <div class="label-t">${calendars.length} calendar${calendars.length === 1 ? '' : 's'} found</div>
        <ul class="cals">${calendars.map((c) => `<li><span class="dot" style="background:${/^#[0-9a-f]{6}$/i.test(c.color) ? c.color : 'var(--muted)'}"></span><span>${esc(c.name)}</span></li>`).join('')}</ul>
        <p class="muted small">This list is only shown here, not saved. Next, you'll link these to your categories.</p>` : ''}
      ${!busy && !calendars ? '<button class="btn" id="retryBtn">Try again</button>' : ''}
      <button class="link-btn" id="disconnectBtn">Disconnect</button></div>`;
  } else {
    calendars = null;
    const again = !!state.settings.connectedAt;
    el.innerHTML = `<div class="card"><h2>${again ? '🔄 Sign-in expired' : '📅 Ready to connect'}</h2>
      <p class="muted">${again ? 'Google sign-ins last about an hour. Tap to carry on.' : 'Google will warn that it hasn\'t verified the app. That\'s expected: the app is your own. Tap Continue.'}</p>
      ${problemHtml}
      <button class="btn" id="connectBtn" ${busy ? 'disabled' : ''}>${busy ? 'Waiting for Google…' : again ? 'Reconnect' : 'Connect Google Calendar'}</button>
      ${again ? '<button class="link-btn" id="disconnectBtn">Disconnect</button>' : ''}</div>`;
  }
  const on = (sel, fn) => { const b = $(sel); if (b) b.addEventListener('click', fn); };
  on('#connectBtn', connect); on('#retryBtn', retry); on('#disconnectBtn', disconnect);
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
    calendars = null; problem = '';
    await save();
  }
  editingId = false;
  $('#setup details').open = false;
  render();
  scrollTo(0, 0);
  toast('Client ID saved');
  Google.loadLibrary().catch(() => {});
}

function render() { renderConnection(); renderSetup(); }

/* ---------- Start ---------- */
async function init() {
  try { await load(); } catch (err) {
    console.error(err);
    $('#connection').innerHTML = '<div class="card">Could not open storage on this browser.</div>';
    return;
  }
  const id = state.settings.clientId;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
  if (Google.active(id)) { busy = true; render(); await readCalendars(); busy = false; }
  render();
  // Ready before the tap, so the browser doesn't block the sign-in window. Google isn't contacted before setup.
  if (id) Google.loadLibrary().catch(() => {});
}
// When a new version of the app arrives, reload to use it — but not while signing in or typing the Client ID.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!busy && !($('#clientId') && $('#clientId').value)) location.reload(); });
}
// Coming back after the sign-in ran out shows Reconnect straight away.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !busy && state.settings.clientId) renderConnection(); });
init();
