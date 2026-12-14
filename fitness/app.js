/* Fitness — a calendar of what you did each day, your records (max lifts, fastest runs), body measurements and
   recovery, stored on this device in the shared Rojak store.

   Saved under 'mod:fitness' (see ../core/store.js). Every entry has its own `date` (YYYY-MM-DD) for the day it
   belongs to, and the store adds `savedAt` / `updatedAt`, so other modules (e.g. a habit tracker) can read it:
     categories:        { id, name, icon, color, words: [words in an activity's name that mean this category] }
                          the kinds of session shown on the calendar, in the order shown
     activities:        { id, date, time ('19:19' or null), name (as in Garmin), catId, source }   the calendar
     nameCats:          { 'activity name (lower case)': catId }   categories you picked for a name, used next time
     lifts:             { id, date, name, weightKg, reps, source }   any weight × reps; bests and est. 1RM worked out
     runRecords:        { id, date, distance: '5k' | '10k' | 'half' | 'full', timeSec, source }   run times
     hyroxRaces:        { id, date, location, division: 'open' | 'pro' | 'doubles' | 'mixed' (mixed doubles) | 'relay', category, ageGroup,
                          finishSec, runningSec, functionalSec, roxzoneSec, avgPaceSec, avgRunSec, percentile (top %),
                          rankOverall, rankAge, partners: [names], source }   Hyrox race results; bests are per division
                          (settings.hyroxMe: your own name as race results show it, to leave out of partners)
     links:             { id, date (added), name, url }   your own links, e.g. a workout spreadsheet in Google Drive
     bodyMeasurements:  { id, date, weightKg, heightCm, bodyFatPct }          one per day
     recoveryDays:      { id, date, recoveryScore, hrvMs, restingHr, sleepHours, sleepScore, bodyBattery, source,
                          sources: { field: 'Whoop' | 'Garmin' } for numbers read from a screenshot }  one per day
   Kept from earlier versions (not shown, not changed): workoutTypes, workouts, importAliases.
   Numbers left empty are saved as null. */
'use strict';

/* ---------- Categories (you can add, rename, recolour and delete them) ---------- */
const DEFAULT_CATS = [
  { id: 'strength', name: 'Strength', icon: '🏋️‍♀️', color: '#ea580c', words: ['strength', 'lifting', 'weights', 'powerlifting'] },
  { id: 'weightlifting', name: 'Weightlifting', icon: '🏋️‍♀️', color: '#b45309', words: ['weightlifting', 'olympic', 'snatch', 'clean and jerk'] },
  { id: 'crossfit', name: 'CrossFit', icon: '⚡', color: '#dc2626', words: ['crossfit', 'wod', 'metcon', 'amrap', 'emom', 'hiit'] },
  { id: 'gymnastics', name: 'Gymnastics', icon: '🤸‍♀️', color: '#9333ea', words: ['gymnastics', 'handstand', 'muscle-up'] },
  { id: 'easy', name: 'Easy run', icon: '🏃‍♀️', color: '#16a34a', words: ['easy', 'recovery run', 'run', 'running', 'jog'] },
  { id: 'tempo', name: 'Tempo run', icon: '🔥', color: '#d97706', words: ['tempo', 'threshold', 'progression'] },
  { id: 'intervals', name: 'Intervals', icon: '⏱️', color: '#2563eb', words: ['interval', 'repeats', 'track', 'fartlek', 'speed'] },
  { id: 'long', name: 'Long run', icon: '🛣️', color: '#0d9488', words: ['long run', 'long'] },
  { id: 'race', name: 'Race', icon: '🏅', color: '#ca8a04', words: ['race', 'parkrun', 'marathon'] },
  { id: 'cycling', name: 'Cycling', icon: '🚴‍♀️', color: '#0891b2', words: ['cycling', 'bike', 'ride', 'spin'] },
  { id: 'swim', name: 'Swimming', icon: '🏊‍♀️', color: '#0284c7', words: ['swim', 'pool'] },
  { id: 'other', name: 'Other', icon: '💪', color: '#64748b', words: [] }
];
const ICONS = ['🏋️‍♀️', '⚡', '🤸‍♀️', '🏃‍♀️', '🔥', '⏱️', '🛣️', '🏅', '🚴‍♀️', '🏊‍♀️', '🚶‍♀️', '🥾', '🧘‍♀️', '🤾‍♀️', '🚣‍♀️', '🧗‍♀️', '⛹️‍♀️', '🤽‍♀️', '🏄‍♀️', '⛷️', '💃', '🥊', '🎾', '⚽', '🏸', '🛷', '🎽', '🏟️', '🏁', '🥇', '🏆', '❤️', '💪', '⭐'];
// One emoji typed or pasted as an icon (letters and numbers aren't icons).
const oneEmoji = (v) => { const t = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(String(v || '').trim())].map((x) => x.segment);
  return t.length === 1 && /\p{Extended_Pictographic}/u.test(t[0]) ? t[0] : null; };
// The icons of the first version, swapped for the female ones.
const FEMALE = { '🏋️': '🏋️‍♀️', '🤸': '🤸‍♀️', '🏃': '🏃‍♀️', '🚴': '🚴‍♀️', '🏊': '🏊‍♀️', '🚶': '🚶‍♀️', '🧘': '🧘‍♀️', '🧗': '🧗‍♀️', '🚣': '🚣‍♀️' };
const COLORS = ['#ea580c', '#dc2626', '#db2777', '#9333ea', '#2563eb', '#0284c7', '#0891b2', '#0d9488', '#16a34a', '#65a30d', '#ca8a04', '#d97706', '#64748b'];
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const OTHER = { id: 'other', name: 'Other', icon: '💪', color: '#64748b', words: [] };
const catOf = (id) => state.categories.find((c) => c.id === id) || state.categories.find((c) => c.id === 'other') || OTHER;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The category for an activity's name: the one you picked for that name before, otherwise the category with the
// longest word found in the name ("Tempo run" → Tempo run, not Easy run; "Gymnastics WOD" → Gymnastics). A name
// like "6x800" counts as intervals.
function guessCat(name) {
  const n = String(name || '').toLowerCase().trim();
  const picked = (state.nameCats || {})[n];
  if (picked && state.categories.some((c) => c.id === picked)) return picked;
  const s = /\b\d+\s*[x×]\s*\d+/.test(n) ? n + ' intervals' : n;
  let best = null, len = 0;
  for (const c of state.categories) for (const w0 of c.words || []) {
    const w = w0.toLowerCase().trim();
    if (w && w.length > len && new RegExp(`(^|[^a-z])${escRe(w)}`).test(s)) { best = c; len = w.length; }
  }
  return (best || catOf('other')).id;
}

/* ---------- State ---------- */
const emptyState = () => ({ categories: [], activities: [], nameCats: {}, lifts: [], runRecords: [], hyroxRaces: [], links: [], bodyMeasurements: [], recoveryDays: [], settings: {} });
let state = emptyState();

async function load() {
  const saved = await Rojak.load('fitness');
  state = Object.assign(emptyState(), saved || {});
  for (const k of ['categories', 'activities', 'lifts', 'runRecords', 'hyroxRaces', 'links', 'bodyMeasurements', 'recoveryDays']) if (!Array.isArray(state[k])) state[k] = [];
  if (!state.nameCats || typeof state.nameCats !== 'object') state.nameCats = {};
  if (!state.settings || typeof state.settings !== 'object') state.settings = {};
  if (migrate() && saved) await save();
}
// Fill in anything added in newer versions. Returns true if something changed.
function migrate() {
  let changed = false;
  if (!state.categories.length) { state.categories = DEFAULT_CATS.map((c) => Object.assign({}, c, { words: c.words.slice() })); state.settings.catsV2 = true; changed = true; }
  // Female icons, and Weightlifting as a category of its own (after Strength): activities it now matches move to it,
  // unless you picked their category yourself.
  if (!state.settings.catsV2) {
    for (const c of state.categories) if (FEMALE[c.icon]) c.icon = FEMALE[c.icon];
    if (!state.categories.some((c) => c.id === 'weightlifting' || sameName(c.name, 'Weightlifting'))) {
      const st = state.categories.find((c) => c.id === 'strength');
      if (st) st.words = (st.words || []).filter((w) => w !== 'weightlifting');
      const wl = DEFAULT_CATS.find((c) => c.id === 'weightlifting');
      state.categories.splice(st ? state.categories.indexOf(st) + 1 : 0, 0, Object.assign({}, wl, { words: wl.words.slice() }));
      for (const a of state.activities) if (a.catId === 'strength' && guessCat(a.name) === 'weightlifting') a.catId = 'weightlifting';
    }
    state.settings.catsV2 = true;
    changed = true;
  }
  // Weights logged in the earlier version's workouts become lifts: the best set of each movement in each workout.
  if (!state.settings.liftsFromWorkouts) {
    for (const w of state.workouts || []) for (const m of w.movements || []) {
      if (!w.date || !m.name || (m.unit && m.unit !== 'reps')) continue;
      const sets = (m.sets || []).filter((x) => x.weightKg > 0 && x.reps >= 1);
      if (!sets.length) continue;
      const b = sets.reduce((p, q) => (e1rm(q.weightKg, q.reps) > e1rm(p.weightKg, p.reps) ? q : p));
      state.lifts.push({ id: uid(), date: w.date, name: m.name, weightKg: b.weightKg, reps: b.reps, source: 'workout log' });
    }
    state.settings.liftsFromWorkouts = true;
    changed = true;
  }
  // Workouts logged in the earlier version go on the calendar (the workouts themselves are kept as they were).
  if (!state.settings.calendarFromWorkouts) {
    for (const w of state.workouts || []) {
      if (!w.date) continue;
      state.activities.push({ id: uid(), date: w.date, time: null, name: w.type || 'Workout', catId: guessCat(w.type), source: 'workout log' });
    }
    state.settings.calendarFromWorkouts = true;
    changed = true;
  }
  return changed;
}
function save() {
  return Rojak.save('fitness', state).catch((err) => {
    console.error(err);
    toast('Could not save! Storage may be full.');
  });
}

/* ---------- Helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDay(new Date());
const dayDate = (iso) => new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
function niceDate(iso) {
  if (!iso) return '';
  const t = today();
  if (iso === t) return 'Today';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (iso === isoDay(y)) return 'Yesterday';
  const d = dayDate(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
// "today", "yesterday" or "on Tue, 10 Nov", for use in a sentence.
const onDay = (iso) => { const n = niceDate(iso); return n === 'Today' || n === 'Yesterday' ? n.toLowerCase() : 'on ' + n; };
// A number typed in a field (accepts a comma as the decimal point); null when empty or not a number.
function num(v) {
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
const round = (n, dp) => (n == null ? null : Math.round(n * 10 ** dp) / 10 ** dp);
const fmt = (n, dp = 1) => (n == null ? '' : (+n.toFixed(dp)).toLocaleString(undefined, { maximumFractionDigits: dp }));

// Many phone number keypads have no ":" key, so a dot or comma works as one: "2.40" is 2:40.
const colons = (s) => String(s ?? '').trim().replace(/\s*[.,:]\s*/g, ':');
// Times: "28:36" or "28.36" (minutes:seconds), "1:02:30" (hours:minutes:seconds) or "28" (minutes) → seconds.
function parseTime(v) {
  const s = colons(v);
  if (!s) return null;
  if (/^\d+$/.test(s)) return +s * 60;
  const m = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (!m) return NaN;
  return m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
}
function fmtTime(sec) {
  if (sec == null || !Number.isFinite(sec)) return '';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
const fmtSleep = (h) => { if (h == null) return ''; const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${pad(m % 60)}m`; };
// Sleep typed as "7:30" or "7.5" hours.
function parseSleep(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2}):(\d{1,2})$/);
  if (m) return +m[1] + +m[2] / 60;
  const h = s.match(/^(\d{1,2})\s*h(?:\s*(\d{1,2})\s*m?)?$/i);
  if (h) return +h[1] + (+h[2] || 0) / 60;
  return num(s);
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

/* ---------- Views ---------- */
const VIEWS = {
  calendar: { title: 'Calendar', add: 'Add a session', open: () => daySheet(today(), true) },
  records: { title: 'Records', add: 'Add a record', open: () => recordChoice() },
  body: { title: 'Body', add: 'Add body measurement', open: () => bodySheet() },
  recovery: { title: 'Recovery', add: 'Add recovery', open: () => recoverySheet() }
};
let currentView = 'calendar';
function show(view) {
  currentView = view;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  $('#viewTitle').textContent = VIEWS[view].title;
  $('#fab').setAttribute('aria-label', VIEWS[view].add);
  render();
  window.scrollTo(0, 0);
}
$$('.tabbar button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
$('#fab').addEventListener('click', () => VIEWS[currentView].open());

function openSheet(title, html) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  $('#sheet').classList.remove('hidden');
  $('.sheet-panel').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  catsBack = null;
  $('#sheet').classList.add('hidden');
  document.body.style.overflow = '';
  if (updateReady) location.reload();
}
// When a new version of the app arrives, reload to use it — but not while a form is open.
let updateReady = false;
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if ($('#sheet').classList.contains('hidden')) location.reload(); else updateReady = true;
  });
}
$('#sheet').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').classList.contains('hidden')) closeSheet(); });

function render() {
  if (currentView === 'calendar') renderCalendar();
  if (currentView === 'records') renderRecords();
  if (currentView === 'body') renderBody();
  if (currentView === 'recovery') renderRecovery();
}
const byDateDesc = (a, b) => (b.date + (b.savedAt || '')).localeCompare(a.date + (a.savedAt || ''));
// A list of entries grouped under date headings.
function groupedList(entries, itemHtml) {
  let last = null, html = '';
  for (const e of entries) {
    if (e.date !== last) { html += `<div class="date-head">${esc(niceDate(e.date))}</div>`; last = e.date; }
    html += itemHtml(e);
  }
  return html;
}


/* ---------- Calendar ---------- */
let calMonth = null; // 'YYYY-MM' shown
const byTime = (a, b) => (a.time || '99').localeCompare(b.time || '99') || (a.savedAt || '').localeCompare(b.savedAt || '');
const dayActs = (iso) => state.activities.filter((a) => a.date === iso).sort(byTime);
// Monday of the week a day is in.
function weekStart(iso) { const d = dayDate(iso); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDay(d); }
function addDays(iso, n) { const d = dayDate(iso); d.setDate(d.getDate() + n); return isoDay(d); }
// "🏋️ Strength 2 · 🏃 Easy run 3", in category order.
// A category counts once a day: two CrossFit entries on one day (e.g. its strength part and its workout, recorded
// separately in Garmin) are one CrossFit session.
const oncePerDay = (acts) => { const seen = new Set(); return acts.filter((a) => { const k = a.date + ' ' + catOf(a.catId).id; return !seen.has(k) && seen.add(k); }); };
function countChips(acts) {
  acts = oncePerDay(acts);
  if (!acts.length) return '<span class="muted small">Nothing yet</span>';
  const n = {};
  for (const a of acts) n[catOf(a.catId).id] = (n[catOf(a.catId).id] || 0) + 1;
  const order = state.categories.map((c) => c.id).concat(OTHER.id);
  return Object.keys(n).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((id) => { const c = catOf(id);
    return `<span class="count-chip" style="--c:${c.color}">${c.icon} ${esc(c.name)} <strong>${n[id]}</strong></span>`; }).join('');
}
// Recovery as Whoop colours it: green 67%+, yellow 34–66%, red below.
const recBand = (score) => (score == null ? '' : score >= 67 ? 'rec-g' : score >= 34 ? 'rec-y' : 'rec-r');
const REC_WORD = { 'rec-g': 'green', 'rec-y': 'yellow', 'rec-r': 'red' };
// Days a record was set: a lift beating that lift's best est. 1RM so far, or a run faster than before at its distance.
// { date: ['Back squat est. 1RM 104.5 kg', 'Fastest 5K 21:58'] }
function recordDays() {
  const out = {}, add = (d, x) => (out[d] || (out[d] = [])).push(x);
  const best = {};
  for (const l of [...state.lifts].sort((a, b) => a.date.localeCompare(b.date) || (a.savedAt || '').localeCompare(b.savedAt || ''))) {
    const k = l.name.toLowerCase(), v = e1rm(l.weightKg, l.reps);
    if (best[k] == null || v > best[k] + 1e-9) { best[k] = v; add(l.date, `${l.name}: est. 1RM ${fmtKg(round(v, 1))} (${fmtKg(l.weightKg)} × ${l.reps})`); }
  }
  const fast = {};
  for (const r of [...state.runRecords].sort((a, b) => a.date.localeCompare(b.date))) {
    if (fast[r.distance] == null || r.timeSec < fast[r.distance]) { fast[r.distance] = r.timeSec; add(r.date, `Fastest ${runOf(r.distance).name}: ${fmtTime(r.timeSec)}`); }
  }
  const hx = {};
  for (const r of [...state.hyroxRaces].sort((a, b) => a.date.localeCompare(b.date))) {
    if (hx[r.division] == null || r.finishSec < hx[r.division]) { hx[r.division] = r.finishSec; add(r.date, `Hyrox ${HX_DIV[r.division] || r.division} best: ${fmtTime(r.finishSec)}${r.location ? ` (${r.location})` : ''}`); }
  }
  return out;
}
function renderCalendar() {
  if (!calMonth) calMonth = today().slice(0, 7);
  const [y, m] = calMonth.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7, days = new Date(y, m, 0).getDate();
  const t = today();
  let cells = '';
  const prs = recordDays();
  for (let i = 0; i < lead; i++) cells += '<div class="day blank"></div>';
  for (let d = 1; d <= days; d++) {
    const iso = `${calMonth}-${pad(d)}`, acts = dayActs(iso);
    const rec = recoveryOn(iso), band = recBand(rec && rec.recoveryScore), pr = prs[iso];
    const label = [niceDate(iso), acts.length ? acts.map((a) => catOf(a.catId).name).join(', ') : 'nothing',
      band ? `recovery ${fmt(rec.recoveryScore, 0)}% (${REC_WORD[band]})` : '', pr ? `record: ${pr.join(', ')}` : ''].filter(Boolean).join('; ');
    cells += `<button type="button" class="day${iso === t ? ' today' : ''}${iso > t ? ' future' : ''}${band ? ' ' + band : ''}" data-day="${iso}" aria-label="${esc(label)}">
      ${pr ? '<span class="pr" aria-hidden="true">🏆</span>' : ''}<span class="n">${d}</span><span class="marks">${acts.slice(0, 4).map((a) => { const c = catOf(a.catId); return `<span class="mark" style="--c:${c.color}" title="${esc(a.name)}">${c.icon}</span>`; }).join('')}${acts.length > 4 ? `<span class="more">+${acts.length - 4}</span>` : ''}</span></button>`;
  }
  const ws = weekStart(t), we = addDays(ws, 6);
  const monthActs = state.activities.filter((a) => a.date.slice(0, 7) === calMonth);
  const weekActs = state.activities.filter((a) => a.date >= ws && a.date <= we);
  $('#calendar').innerHTML = `${linksRow()}<div class="card cal">
      <div class="cal-head"><button type="button" class="icon-btn" data-cal="-1" aria-label="Previous month">‹</button>
        <h2>${esc(first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h2>
        <button type="button" class="icon-btn" data-cal="1" aria-label="Next month">›</button></div>
      <div class="cal-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<div class="dow">${x}</div>`).join('')}${cells}</div>
      <div class="cal-key"><span><span class="key rec-g"></span> Recovery 67%+</span><span><span class="key rec-y"></span> 34–66%</span><span><span class="key rec-r"></span> under 34%</span><span>🏆 record</span></div>
      ${calMonth !== t.slice(0, 7) ? '<button type="button" class="link-btn" data-cal="0">Back to this month</button>' : ''}
    </div>
    <div class="card"><h2>This week</h2><div class="counts">${countChips(weekActs)}</div></div>
    <div class="card"><h2>${esc(first.toLocaleDateString(undefined, { month: 'long' }))}</h2><div class="counts">${countChips(monthActs)}</div></div>
    ${state.activities.length ? '' : '<div class="empty">Nothing on the calendar yet.<br>Tap <strong>📷 Import from Garmin / Whoop</strong> and pick a screenshot of Garmin Connect\'s <strong>All Activities</strong> list or Whoop\'s <strong>Today\'s Activities</strong>, or tap a day.</div>'}`;
  $$('[data-cal]').forEach((b) => b.addEventListener('click', () => {
    const k = +b.dataset.cal;
    if (!k) calMonth = today().slice(0, 7);
    else { const d = new Date(y, m - 1 + k, 1); calMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
    renderCalendar();
  }));
  $$('[data-day]').forEach((b) => b.addEventListener('click', () => daySheet(b.dataset.day)));
  $('#editLinks').addEventListener('click', linksSheet);
}

/* ---------- Your links (e.g. a workout spreadsheet in Google Drive) ---------- */
// Only web links are kept (https:// or http://), and they open in a new tab or the app that handles them.
function cleanUrl(v) {
  let s = String(v || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : null; } catch (e) { return null; }
}
const linkIcon = (url) => (/docs\.google\.com\/spreadsheets|\.xlsx?\b|sheets/i.test(url) ? '📊' : /drive\.google\.com|docs\.google\.com/i.test(url) ? '📁' : '🔗');
function linksRow() {
  return `<div class="links-row">${state.links.map((l) => `<a class="link-chip" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${linkIcon(l.url)} ${esc(l.name)}</a>`).join('')}
    <button type="button" class="link-btn" id="editLinks">${state.links.length ? 'Edit links' : '🔗 Add a link (e.g. your workout spreadsheet)'}</button></div>`;
}
function linksSheet() {
  openSheet('Your links', `<div class="form">
      <div class="hint">Links to open from Fitness with one tap, e.g. the spreadsheet in Google Drive where you track your workouts. Copy its link from Drive (⋮ → Share → Copy link) and paste it here.</div>
      <div class="list">${state.links.map((l, i) => `<div class="item link-item">
        <span class="ico" aria-hidden="true">${linkIcon(l.url)}</span>
        <button type="button" class="left link-like" data-link="${l.id}"><div class="title">${esc(l.name)}</div><div class="sub">${esc(l.url)}</div></button>
        <span class="order"><button type="button" class="icon-btn" data-lup="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" class="icon-btn" data-ldown="${i}" ${i < state.links.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button></span></div>`).join('')}</div>
      <button type="button" class="btn" id="newLink">+ Add a link</button></div>`);
  $$('[data-link]').forEach((b) => b.addEventListener('click', () => linkForm(b.dataset.link)));
  const move = async (i, j) => { const l = state.links; [l[i], l[j]] = [l[j], l[i]]; await save(); render(); linksSheet(); };
  $$('[data-lup]').forEach((b) => b.addEventListener('click', () => move(+b.dataset.lup, +b.dataset.lup - 1)));
  $$('[data-ldown]').forEach((b) => b.addEventListener('click', () => move(+b.dataset.ldown, +b.dataset.ldown + 1)));
  $('#newLink').addEventListener('click', () => linkForm(null));
}
function linkForm(id) {
  const ex = id ? state.links.find((l) => l.id === id) : null;
  openSheet(ex ? 'Edit link' : 'Add a link', `<form class="form" id="lkForm" novalidate>
      <label>Name <input id="lkName" value="${esc(ex ? ex.name : '')}" placeholder="e.g. Workout log" autocomplete="off"></label>
      <label>Link <input id="lkUrl" type="url" inputmode="url" value="${esc(ex ? ex.url : '')}" placeholder="https://docs.google.com/…" autocomplete="off"></label>
      <button class="btn" type="submit">Save</button>
      ${ex ? '<button type="button" class="btn danger" id="lkDel">Delete</button>' : ''}
      <button type="button" class="btn secondary" id="lkBack">Back</button>
    </form>`);
  if (!ex) $('#lkName').focus();
  $('#lkBack').addEventListener('click', linksSheet);
  $('#lkForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = cleanUrl($('#lkUrl').value);
    if (!url) return toast('Paste a web link (starting https://)');
    let name = $('#lkName').value.trim();
    if (!name) name = /spreadsheets|\.xlsx?\b/i.test(url) ? 'Workout spreadsheet' : new URL(url).hostname.replace(/^www\./, '');
    if (ex) Object.assign(ex, { name, url });
    else state.links.push({ id: uid(), date: today(), name, url });
    await save(); render(); linksSheet();
    toast('Saved');
  });
  if (ex) $('#lkDel').addEventListener('click', async () => {
    if (!confirm(`Delete the link ${ex.name}?`)) return;
    state.links = state.links.filter((l) => l !== ex);
    await save(); render(); linksSheet();
    toast('Deleted');
  });
}
const catOptions = (sel) => state.categories.map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('');
// A day's sessions: change their category or name, add or delete.
function daySheet(iso, addNew) {
  reopen = () => daySheet(iso);
  const acts = dayActs(iso);
  const row = (a) => `<div class="act-row" data-id="${a ? a.id : ''}">
      <select class="acat" aria-label="Category">${catOptions(a ? a.catId : guessCat(''))}</select>
      <input class="aname" placeholder="Name (optional)" aria-label="Name" value="${esc(a ? a.name : '')}" autocomplete="off">
      <button type="button" class="x-btn" aria-label="Delete">🗑</button>
      ${a && a.time ? `<span class="muted small atime">${esc(a.time)}</span>` : ''}</div>`;
  const rec = recoveryOn(iso), pr = recordDays()[iso];
  const recLine = rec ? [rec.recoveryScore != null ? `<strong class="${recBand(rec.recoveryScore)}-t">Recovery ${fmt(rec.recoveryScore, 0)}%</strong>` : '',
    rec.hrvMs != null ? `HRV ${fmt(rec.hrvMs, 0)} ms` : '', rec.restingHr != null ? `RHR ${fmt(rec.restingHr, 0)}` : '', rec.sleepHours != null ? `Sleep ${fmtSleep(rec.sleepHours)}` : ''].filter(Boolean).join(' · ') : '';
  openSheet(niceDate(iso), `<form class="form" id="dForm" novalidate>
      ${recLine || pr ? `<div class="day-info">${recLine ? `<div>${recLine}</div>` : ''}${(pr || []).map((x) => `<div>🏆 ${esc(x)}</div>`).join('')}</div>` : ''}
      <label>Date <input type="date" id="dDate" value="${esc(iso)}" required></label>
      <div id="acts">${acts.map(row).join('')}</div>
      <div class="row-btns"><button type="button" class="mini-btn" id="addAct">+ Add a session</button><button type="button" class="link-btn" data-cats>Edit categories ›</button></div>
      <div class="hint">The category is what shows on the calendar. Change it for an imported name and that name gets this category next time too.</div>
      <button class="btn" type="submit">Save</button>
    </form>`);
  const bindRow = (el) => {
    $('.x-btn', el).addEventListener('click', () => el.remove());
    // Typing a name picks its category, until you pick one yourself.
    const sel = $('.acat', el);
    sel.addEventListener('change', () => { sel.dataset.chosen = '1'; });
    $('.aname', el).addEventListener('change', () => { if (!sel.dataset.chosen && !el.dataset.id) sel.value = guessCat($('.aname', el).value); });
  };
  $$('.act-row').forEach(bindRow);
  const add = () => { $('#acts').insertAdjacentHTML('beforeend', row(null)); const el = $('#acts').lastElementChild; bindRow(el); return el; };
  $('#addAct').addEventListener('click', () => $('.acat', add()).focus());
  if (addNew || !acts.length) add();
  $('#dForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const date = $('#dDate').value;
    if (!date) return toast('Pick a date');
    const keep = new Set();
    for (const el of $$('.act-row')) {
      const catId = $('.acat', el).value, name = $('.aname', el).value.trim() || catOf(catId).name;
      const was = el.dataset.id ? state.activities.find((a) => a.id === el.dataset.id) : null;
      // A category picked for a name that would have got another one: remember it for that name.
      if (catId !== guessCat(name) && !sameName(name, catOf(catId).name)) state.nameCats[name.toLowerCase()] = catId;
      if (was) { Object.assign(was, { date, name, catId }); keep.add(was.id); }
      else { const a = { id: uid(), date, time: null, name, catId, source: 'manual' }; state.activities.push(a); keep.add(a.id); }
    }
    state.activities = state.activities.filter((a) => a.date !== iso || keep.has(a.id));
    await save();
    closeSheet();
    calMonth = date.slice(0, 7);
    render();
    toast('Saved');
  });
}

/* ---------- Managing categories ---------- */
let catsBack = null;
function catsSheet() {
  openSheet('Categories', `<div class="form">
      <div class="hint">Shown on the calendar in this order. Each has words that put an activity in it by its name — the longest word found wins, so "Tempo run" is a tempo run even though "run" means an easy run.</div>
      <div class="list">${state.categories.map((c, i) => `<div class="item cat-item">
        <span class="ico" style="background:color-mix(in srgb, ${c.color} 22%, transparent)">${c.icon}</span>
        <button type="button" class="left link-like" data-cat="${c.id}"><div class="title">${esc(c.name)}</div><div class="sub">${esc((c.words || []).join(', ')) || (c.id === 'other' ? 'anything not matched' : 'no words')}</div></button>
        <span class="order"><button type="button" class="icon-btn" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" class="icon-btn" data-down="${i}" ${i < state.categories.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button></span></div>`).join('')}</div>
      <button type="button" class="btn secondary" id="newCat">+ New category</button>
      ${catsBack ? '<button type="button" class="btn" id="catsDone">Done</button>' : ''}</div>`);
  if (catsBack) $('#catsDone').addEventListener('click', () => { const b = catsBack; catsBack = null; b(); });
  $$('[data-cat]').forEach((b) => b.addEventListener('click', () => catSheet(b.dataset.cat)));
  const move = async (i, j) => { const c = state.categories; [c[i], c[j]] = [c[j], c[i]]; await save(); catsSheet(); render(); };
  $$('[data-up]').forEach((b) => b.addEventListener('click', () => move(+b.dataset.up, +b.dataset.up - 1)));
  $$('[data-down]').forEach((b) => b.addEventListener('click', () => move(+b.dataset.down, +b.dataset.down + 1)));
  $('#newCat').addEventListener('click', () => catSheet(null));
}
$('#catsBtn').addEventListener('click', () => { catsBack = null; catsSheet(); });
// "Edit categories" in the day and import screens.
document.addEventListener('click', (e) => { const b = e.target.closest('[data-cats]'); if (b) { catsBack = reopen; catsSheet(); } });
// The day or import screen open now, to go back to after editing categories.
let reopen = null;
function catSheet(id) {
  const c = id ? state.categories.find((x) => x.id === id) : null;
  const used = c ? state.activities.filter((a) => a.catId === c.id).length : 0;
  let icon = c ? c.icon : '💪', color = c ? c.color : COLORS[state.categories.length % COLORS.length];
  openSheet(c ? 'Edit category' : 'New category', `<form class="form" id="cForm" novalidate>
      <label>Name <input id="cName" value="${esc(c ? c.name : '')}" placeholder="e.g. Hyrox" autocomplete="off"></label>
      <div><div class="label-t">Icon</div><div class="chips" id="cIcons">${ICONS.map((x) => `<button type="button" class="chip${x === icon ? ' on' : ''}" data-icon="${x}">${x}</button>`).join('')}</div>
        <label class="own-icon">Or type any emoji <input id="cOwnIcon" value="${ICONS.includes(icon) ? '' : esc(icon)}" placeholder="e.g. 🏟️" autocomplete="off" aria-label="Your own icon (one emoji)"></label></div>
      <div><div class="label-t">Colour</div><div class="chips" id="cColors">${COLORS.map((x) => `<button type="button" class="swatch${x === color ? ' on' : ''}" data-color="${x}" style="background:${x}" aria-label="Colour ${x}"></button>`).join('')}</div></div>
      <label>Words in an activity's name <span class="hint">separated by commas</span>
        <textarea id="cWords" rows="2" placeholder="e.g. hyrox, sled">${esc(c ? (c.words || []).join(', ') : '')}</textarea></label>
      <button class="btn" type="submit">Save</button>
      ${c && c.id !== 'other' ? `<button type="button" class="btn danger" id="cDel">Delete${used ? ` (${used} session${used > 1 ? 's' : ''} move to Other)` : ''}</button>` : ''}
      <button type="button" class="btn secondary" id="cBack">Back</button>
    </form>`);
  $$('[data-icon]').forEach((b) => b.addEventListener('click', () => { icon = b.dataset.icon; $('#cOwnIcon').value = ''; $$('[data-icon]').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#cOwnIcon').addEventListener('input', () => { const e = oneEmoji($('#cOwnIcon').value); if (e) { icon = e; $$('[data-icon]').forEach((x) => x.classList.toggle('on', x.dataset.icon === e)); } });
  $$('[data-color]').forEach((b) => b.addEventListener('click', () => { color = b.dataset.color; $$('[data-color]').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#cBack').addEventListener('click', catsSheet);
  $('#cForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#cName').value.trim();
    if (!name) return toast('Give it a name');
    if ($('#cOwnIcon').value.trim() && !oneEmoji($('#cOwnIcon').value)) return toast('Type one emoji as the icon');
    if (state.categories.some((x) => x !== c && sameName(x.name, name))) return toast('There is already a category with that name');
    const words = [...new Set($('#cWords').value.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean))];
    if (c) Object.assign(c, { name, icon, color, words });
    else state.categories.push({ id: uid(), name, icon, color, words });
    await save(); render(); catsSheet();
  });
  if ($('#cDel')) $('#cDel').addEventListener('click', async () => {
    if (!confirm(`Delete ${c.name}?${used ? ` Its ${used} session${used > 1 ? 's' : ''} will show as Other.` : ''}`)) return;
    for (const a of state.activities) if (a.catId === c.id) a.catId = 'other';
    for (const [k, v] of Object.entries(state.nameCats)) if (v === c.id) delete state.nameCats[k];
    state.categories = state.categories.filter((x) => x !== c);
    await save(); render(); catsSheet();
  });
}

/* ---------- Records: max lifts and fastest runs ---------- */
const RUNS = [
  { id: '5k', name: '5K', km: 5 },
  { id: '10k', name: '10K', km: 10 },
  { id: 'half', name: 'Half marathon', km: 21.0975 },
  { id: 'full', name: 'Marathon', km: 42.195 }
];
const runOf = (id) => RUNS.find((r) => r.id === id) || RUNS[0];
const LIFT_NAMES = ['Back squat', 'Front squat', 'Overhead squat', 'Deadlift', 'Bench press', 'Strict press', 'Push press', 'Push jerk',
  'Snatch', 'Power snatch', 'Clean', 'Power clean', 'Clean and jerk', 'Jerk', 'Thruster', 'Weighted pull-up'];
// Estimated one-rep max (Epley): what a set of `reps` at `kg` suggests you could lift once.
const e1rm = (kg, reps) => (reps <= 1 ? kg : kg * (1 + reps / 30));
const liftNames = () => [...new Set(state.lifts.map((l) => l.name))].sort((a, b) => a.localeCompare(b));
const liftsOf = (name) => state.lifts.filter((l) => sameName(l.name, name)).sort((a, b) => b.date.localeCompare(a.date) || (b.savedAt || '').localeCompare(a.savedAt || ''));
const best1rm = (list) => list.reduce((b, l) => (!b || e1rm(l.weightKg, l.reps) > e1rm(b.weightKg, b.reps) ? l : b), null);
const heaviest = (list) => list.reduce((b, l) => (!b || l.weightKg > b.weightKg || (l.weightKg === b.weightKg && l.reps > b.reps) ? l : b), null);
const runsOf = (id) => state.runRecords.filter((r) => r.distance === id).sort((a, b) => b.date.localeCompare(a.date));
const fastest = (list) => list.reduce((b, r) => (!b || r.timeSec < b.timeSec ? r : b), null);
const fmtKg = (kg) => `${fmt(kg, 2)} kg`;
const paceOf = (r) => `${fmtTime(r.timeSec / runOf(r.distance).km)} /km`;
// Your body weight on a day (the latest measurement on or before it) and that day's recovery.
const weightOn = (iso) => state.bodyMeasurements.filter((m) => m.weightKg != null && m.date <= iso).sort((a, b) => b.date.localeCompare(a.date))[0];
const recoveryOn = (iso) => state.recoveryDays.find((r) => r.date === iso);
function dayContext(iso) {
  const w = weightOn(iso), r = recoveryOn(iso);
  return [w ? `Body weight ${fmt(w.weightKg, 1)} kg${w.date !== iso ? ` (${niceDate(w.date)})` : ''}` : '',
    r && r.recoveryScore != null ? `Recovery ${fmt(r.recoveryScore, 0)}%` : '', r && r.hrvMs != null ? `HRV ${fmt(r.hrvMs, 0)}` : '',
    r && r.sleepHours != null ? `Sleep ${fmtSleep(r.sleepHours)}` : ''].filter(Boolean).join(' · ');
}

// A small line chart over time. `series`: [{ name, cls, points: [{ date, v, label }] (oldest first) }], all on one
// scale (e.g. kg). `invert` puts lower values at the top (faster times). With two lines there's a legend and each line
// is named at its end; tap a point to see it.
function lineChart(series, opts = {}) {
  series = series.filter((x) => x.points.length);
  const all = series.flatMap((x) => x.points);
  if (all.length < 2) return '';
  const W = 340, H = 170, L = 46, R = series.length > 1 ? 54 : 12, T = 12, B = 24;
  const tm = (p) => dayDate(p.date).getTime();
  const t0 = Math.min(...all.map(tm)), t1 = Math.max(...all.map(tm));
  let lo = Math.min(...all.map((p) => p.v)), hi = Math.max(...all.map((p) => p.v));
  const padV = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
  lo -= padV; hi += padV;
  const x = (p) => (t1 === t0 ? (L + W - R) / 2 : L + ((tm(p) - t0) / (t1 - t0)) * (W - L - R));
  const y = (v) => (opts.invert ? T + ((v - lo) / (hi - lo)) * (H - T - B) : H - B - ((v - lo) / (hi - lo)) * (H - T - B));
  const ticks = [lo + padV, (lo + hi) / 2, hi - padV];
  // "1 Sep" within one year; "Sep 2025" across years.
  const first = all.reduce((p, q) => (tm(q) < tm(p) ? q : p)), last = all.reduce((p, q) => (tm(q) > tm(p) ? q : p));
  const oneYear = first.date.slice(0, 4) === last.date.slice(0, 4);
  const short = (iso) => dayDate(iso).toLocaleDateString(undefined, oneYear ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' });
  const f = opts.fmt || ((v) => fmt(v, 0));
  const lines = series.map((sr) => {
    const path = sr.points.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const end = sr.points[sr.points.length - 1];
    return `<g class="${sr.cls || 's1'}"><path d="${path}" class="line"/>
      ${sr.points.map((p) => `<circle cx="${x(p).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="4.5" class="dot"/>`).join('')}
      ${series.length > 1 ? `<text x="${(x(end) + 8).toFixed(1)}" y="${(y(end.v) + 4).toFixed(1)}" class="end">${esc(sr.short || sr.name)}</text>` : ''}</g>`;
  }).join('');
  const hits = series.flatMap((sr) => sr.points.map((p) => `<circle cx="${x(p).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="13" class="hit" data-pt="${esc(p.label)}"><title>${esc(p.label)}</title></circle>`)).join('');
  return `<figure class="chart">
    ${series.length > 1 ? `<div class="legend">${series.map((sr) => `<span class="key ${sr.cls}"><i></i>${esc(sr.name)}</span>`).join('')}</div>` : ''}
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title || '')}">
      ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="grid"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" class="tick" text-anchor="end">${esc(f(v))}</text>`).join('')}
      <text x="${L}" y="${H - 6}" class="tick">${esc(short(first.date))}</text>
      <text x="${W - R}" y="${H - 6}" class="tick" text-anchor="end">${esc(short(last.date))}</text>
      ${lines}${hits}
    </svg>
    <figcaption class="readout muted small">${esc(series[0].points[series[0].points.length - 1].label)}</figcaption></figure>`;
}
document.addEventListener('click', (e) => {
  const pt = e.target.closest('[data-pt]');
  if (!pt) return;
  const fig = pt.closest('figure');
  $('.readout', fig).textContent = pt.dataset.pt;
  const i = $$('.hit', fig).indexOf(pt);
  $$('.dot', fig).forEach((d, j) => d.classList.toggle('on', j === i));
});

function renderRecords() {
  const runs = RUNS.map((d) => { const b = fastest(runsOf(d.id)); return `<button type="button" class="tile run-tile" data-run="${d.id}">
      <div class="label">${esc(d.name)}</div><div class="value">${b ? esc(fmtTime(b.timeSec)) : '–'}</div>
      <div class="label">${b ? `${esc(paceOf(b))} · ${esc(niceDate(b.date))}` : 'Tap to add'}</div></button>`; }).join('');
  const names = liftNames();
  const lifts = names.map((n) => {
    const list = liftsOf(n), b = best1rm(list), h = heaviest(list);
    return `<button class="item" data-lift="${esc(n)}">
      <span class="ico" aria-hidden="true">🏋️‍♀️</span>
      <div class="left"><div class="title">${esc(n)}</div>
        <div class="sub">Heaviest ${esc(fmtKg(h.weightKg))} × ${h.reps} · ${esc(niceDate(h.date))}</div></div>
      <div class="amt">${esc(fmtKg(round(e1rm(b.weightKg, b.reps), 1)))}<div class="sub">est. 1RM</div></div></button>`;
  }).join('');
  $('#records').innerHTML = `${insightsCard()}<div class="card"><h2>Fastest runs</h2><div class="tiles runs">${runs}</div></div>
    <div class="card"><div class="card-head"><h2>Max lifts</h2><button type="button" class="link-btn" id="addLift">+ Log a lift</button></div>
      ${names.length ? `<div class="list">${lifts}</div>` : '<div class="empty">No lifts yet.<br>Log any weight × reps — your best and estimated 1-rep max are worked out for each lift.</div>'}</div>
    ${hyroxCard()}`;
  $$('[data-run]').forEach((b) => b.addEventListener('click', () => runSheet(b.dataset.run)));
  $$('[data-lift]').forEach((b) => b.addEventListener('click', () => liftSheet(b.dataset.lift)));
  $('#addLift').addEventListener('click', () => liftForm(null));
  bindHyroxCard();
}
function recordChoice() {
  openSheet('Add a record', `<div class="form">
    <button type="button" class="btn" id="chLift">🏋️‍♀️ Log a lift</button>
    <button type="button" class="btn secondary" id="chRun">🏃‍♀️ Add a run time</button>
    <button type="button" class="btn secondary" id="chHyrox">🛷 Add a Hyrox race</button></div>`);
  $('#chLift').addEventListener('click', () => liftForm(null));
  $('#chRun').addEventListener('click', () => runForm(null));
  $('#chHyrox').addEventListener('click', () => hyroxForm(null));
}

/* ---------- Hyrox races ---------- */
// One entry per race, with the numbers a race result shows. Bests are per division (weights differ).
const HX_DIV = { open: 'Open', pro: 'Pro', doubles: 'Doubles', mixed: 'Mixed doubles', relay: 'Relay' };
const HX_TIMES = [
  { key: 'finishSec', label: 'Finish time', ph: 'e.g. 1:10:37' },
  { key: 'runningSec', label: 'Running', ph: 'e.g. 39:16' },
  { key: 'functionalSec', label: 'Functional (stations)', ph: 'e.g. 26:25' },
  { key: 'roxzoneSec', label: 'Roxzone', ph: 'e.g. 5:03' },
  { key: 'avgPaceSec', label: 'Avg pace (/km)', ph: 'e.g. 5:05' },
  { key: 'avgRunSec', label: 'Avg run (1 km)', ph: 'e.g. 4:54' }
];
const HX_NUMS = [
  { key: 'percentile', label: 'Percentile (top %)', ph: 'e.g. 1.1', min: 0, max: 100 },
  { key: 'rankOverall', label: 'Overall rank', ph: 'e.g. 18', min: 1, max: 100000 },
  { key: 'rankAge', label: 'Age group rank', ph: 'e.g. 10', min: 1, max: 100000 }
];
const hxRaces = (division) => state.hyroxRaces.filter((r) => !division || r.division === division).sort((a, b) => b.date.localeCompare(a.date));
const hxBest = (division) => hxRaces(division).reduce((b, r) => (!b || r.finishSec < b.finishSec ? r : b), null);
// The division shown: the last one picked, else the latest race's, else Open.
const hxDivision = () => state.settings.hyroxDivision || (hxRaces()[0] || {}).division || 'open';
const hxSplits = (r) => [r.runningSec != null ? `Running ${fmtTime(r.runningSec)}` : '', r.functionalSec != null ? `Functional ${fmtTime(r.functionalSec)}` : '',
  r.roxzoneSec != null ? `Roxzone ${fmtTime(r.roxzoneSec)}` : ''].filter(Boolean).join(' · ');
const hxWith = (r) => (r.partners && r.partners.length ? `with ${r.partners.join(' & ')}` : '');
const hxPlace = (r) => [r.percentile != null ? `Top ${fmt(r.percentile, 1)}%` : '', r.rankOverall != null ? `#${r.rankOverall} overall` : '', r.rankAge != null ? `#${r.rankAge} age group` : ''].filter(Boolean).join(' · ');
function hyroxCard() {
  const div = hxDivision(), list = hxRaces(div), b = hxBest(div), last = list[0];
  const pts = [...list].reverse().map((r) => ({ date: r.date, v: r.finishSec, label: `${niceDate(r.date)}${r.location ? ' · ' + r.location : ''}: ${fmtTime(r.finishSec)}` }));
  return `<div class="card"><div class="card-head"><h2>🛷 Hyrox races</h2><button type="button" class="link-btn" id="addHyrox">+ Add a race</button></div>
    <div class="seg" role="group" aria-label="Division">${Object.entries(HX_DIV).map(([k, v]) => `<button type="button" class="seg-btn${k === div ? ' on' : ''}" data-hxdiv="${k}" aria-pressed="${k === div}">${v}</button>`).join('')}</div>
    ${b ? `<div class="tiles runs"><div class="tile"><div class="label">Best finish</div><div class="value">${esc(fmtTime(b.finishSec))}</div><div class="label">${esc([b.location, niceDate(b.date)].filter(Boolean).join(' · '))}</div></div>
      <div class="tile"><div class="label">Latest</div><div class="value">${esc(fmtTime(last.finishSec))}</div><div class="label">${esc([last.location, niceDate(last.date)].filter(Boolean).join(' · '))}</div></div></div>` : ''}
    ${pts.length > 1 ? `<div class="label-t" style="margin-top:10px">Finish time (faster at the top)</div>${lineChart([{ name: 'Finish', cls: 's1', points: pts }], { title: `Hyrox ${HX_DIV[div]} finish times`, invert: true, fmt: (v) => fmtTime(v) })}` : ''}
    ${list.length ? `<div class="list">${list.map((r) => `<button type="button" class="item" data-hxr="${r.id}">
      <div class="left"><div class="title">${esc([r.location || 'Hyrox', r.category || HX_DIV[r.division]].filter(Boolean).join(' · '))}${r === b ? ' 🏆' : ''}</div>
        <div class="sub">${esc([niceDate(r.date), hxWith(r), hxSplits(r), hxPlace(r)].filter(Boolean).join(' · '))}</div></div>
      <div class="amt">${esc(fmtTime(r.finishSec))}</div></button>`).join('')}</div>`
      : `<div class="empty">No ${esc(HX_DIV[div])} races yet.<br>Add one, or import a screenshot of your race result (📷 at the top of Records).</div>`}</div>`;
}
function bindHyroxCard() {
  $$('[data-hxdiv]').forEach((b) => b.addEventListener('click', async () => { state.settings.hyroxDivision = b.dataset.hxdiv; await save(); render(); }));
  $$('[data-hxr]').forEach((b) => b.addEventListener('click', () => hyroxForm(b.dataset.hxr)));
  $('#addHyrox').addEventListener('click', () => hyroxForm(null));
}
// Add or edit a race. `imp` (from a screenshot): { values, banner, onDone }.
function hyroxForm(id, imp) {
  const ex = id ? state.hyroxRaces.find((r) => r.id === id)
    : imp && imp.values.date ? state.hyroxRaces.find((r) => r.date === imp.values.date && r.finishSec === imp.values.finishSec) : null;
  const v = Object.assign({ division: hxDivision(), date: today() }, ex || {}, imp ? imp.values : {});
  const tv = (k) => (v[k] != null ? fmtTime(v[k]) : ''), nv = (k) => (v[k] != null ? v[k] : '');
  // From a screenshot: everyone on it but you. An Open race has only you on it, so it tells the app your name.
  const athletes = (imp && imp.values.athletes) || [];
  if (athletes.length === 1 && (imp.values.division || '') === 'open' && !state.settings.hyroxMe) state.settings.hyroxMe = athletes[0];
  const me = state.settings.hyroxMe;
  if (imp && athletes.length) v.partners = athletes.filter((n) => !me || !sameName(n, me));
  const askMe = imp && !me && athletes.length > 1;
  openSheet(imp ? 'Check imported race' : ex ? 'Edit Hyrox race' : 'Add a Hyrox race', `<form class="form" id="hxForm" novalidate>
      ${imp ? imp.banner : ''}
      ${imp && ex ? '<div class="hint">This race is already saved — saving updates it.</div>' : ''}
      <div class="grid2">
        <label>Date <input type="date" id="hxDate" value="${esc(v.date)}"></label>
        <label>Division <select id="hxDiv">${Object.entries(HX_DIV).map(([k, d]) => `<option value="${k}" ${k === v.division ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <label>Location <input id="hxLoc" value="${esc(v.location || '')}" placeholder="e.g. Kuala Lumpur" autocomplete="off"></label>
        <label>Category <span class="hint">optional</span><input id="hxCat" value="${esc(v.category || '')}" placeholder="e.g. Doubles Women" autocomplete="off"></label>
        <label>Age group <span class="hint">optional</span><input id="hxAge" value="${esc(v.ageGroup || '')}" placeholder="e.g. 30-34" autocomplete="off"></label>
        <label class="span2${imp && athletes.length ? ' imported' : ''}">Raced with <span class="hint">names, separated by commas</span>
          <input id="hxWith" value="${esc((v.partners || []).join(', '))}" placeholder="e.g. Shana Lim" autocomplete="off"></label>
        ${askMe ? `<div class="span2 me-pick"><span class="hint">Which one is you? Tap your name once — it's remembered and left out from then on.</span>
          <div class="chips">${athletes.map((n) => `<button type="button" class="chip-btn" data-me="${esc(n)}">${esc(n)}</button>`).join('')}</div></div>` : ''}
        ${HX_TIMES.map((f) => `<label${imp && imp.values[f.key] != null ? ' class="imported"' : ''}>${f.label} <input id="hx_${f.key}" inputmode="decimal" placeholder="${f.ph}" value="${esc(tv(f.key))}" autocomplete="off"></label>`).join('')}
        ${HX_NUMS.map((f) => `<label${imp && imp.values[f.key] != null ? ' class="imported"' : ''}>${f.label} <input id="hx_${f.key}" inputmode="decimal" placeholder="${f.ph}" value="${esc(nv(f.key))}" autocomplete="off"></label>`).join('')}
      </div>
      <div class="hint">Times as mm:ss or h:mm:ss (a dot works as ":"). Only the finish time is needed.</div>
      <button class="btn" type="submit">Save</button>
      ${ex ? '<button type="button" class="btn danger" id="hxDel">Delete</button>' : ''}
    </form>`);
  $$('[data-me]').forEach((b) => b.addEventListener('click', () => {
    state.settings.hyroxMe = b.dataset.me;
    $('#hxWith').value = athletes.filter((n) => !sameName(n, b.dataset.me)).join(', ');
    $('.me-pick').remove();
    toast(`Got it — ${b.dataset.me} is you`);
  }));
  $('#hxForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const entry = { date: $('#hxDate').value, division: $('#hxDiv').value, location: $('#hxLoc').value.trim() || null,
      category: $('#hxCat').value.trim() || null, ageGroup: $('#hxAge').value.trim() || null,
      partners: [...new Set($('#hxWith').value.split(',').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean))] };
    if (!entry.date) return toast('Pick a date');
    for (const f of HX_TIMES) {
      const raw = $('#hx_' + f.key).value.trim();
      const t = raw ? parseTime(raw) : null;
      if (raw && !(t > 0 && t < 6 * 3600)) return toast(`Check the ${f.label.toLowerCase()}`);
      entry[f.key] = t;
    }
    if (entry.finishSec == null) return toast('Fill in the finish time');
    for (const f of HX_NUMS) {
      const n = num($('#hx_' + f.key).value);
      if (Number.isNaN(n) || (n != null && (n < f.min || n > f.max))) return toast(`Check the ${f.label.toLowerCase()}`);
      entry[f.key] = n == null ? null : f.key === 'percentile' ? round(n, 1) : Math.round(n);
    }
    const before = hxBest(entry.division);
    if (ex) Object.assign(ex, entry); else state.hyroxRaces.push(Object.assign({ id: uid(), source: imp ? 'screenshot' : 'manual' }, entry));
    state.settings.hyroxDivision = entry.division;
    await save();
    closeSheet(); show('records');
    toast(before && before !== ex && entry.finishSec < before.finishSec ? `🏆 New best Hyrox ${HX_DIV[entry.division]}: ${fmtTime(entry.finishSec)}` : 'Saved');
    if (imp && imp.onDone) imp.onDone();
  });
  if (ex) $('#hxDel').addEventListener('click', async () => {
    if (!confirm(`Delete the Hyrox race ${[ex.location, niceDate(ex.date)].filter(Boolean).join(', ')}?`)) return;
    state.hyroxRaces = state.hyroxRaces.filter((r) => r !== ex);
    await save(); closeSheet(); render(); toast('Deleted');
  });
}

/* ---------- Insights from the records ---------- */
// Short observations, shown only when there's enough data for them.
function insights() {
  const out = [];
  const ago = (d) => { const x = new Date(); x.setDate(x.getDate() - d); return isoDay(x); };
  const kgS = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v), 1)} kg`;
  const tS = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtTime(Math.abs(v))}`;
  // Hyrox: the latest race against the one before in the same division, and where the time went.
  const last = hxRaces()[0];
  if (last) {
    const prev = hxRaces(last.division).find((r) => r !== last && r.date <= last.date);
    if (prev && prev.finishSec !== last.finishSec) {
      const d = last.finishSec - prev.finishSec;
      const parts = [['running', 'runningSec'], ['functional', 'functionalSec'], ['Roxzone', 'roxzoneSec']]
        .filter(([, k]) => last[k] != null && prev[k] != null).map(([n, k]) => [n, last[k] - prev[k]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      out.push(`🛷 Your latest Hyrox (${esc(last.location || niceDate(last.date))}) was <strong>${tS(d)}</strong> against your previous ${esc(HX_DIV[last.division])} race`
        + (parts.length ? ` — mostly in ${parts[0][0]} (${tS(parts[0][1])}${parts[1] ? `; ${parts[1][0]} ${tS(parts[1][1])}` : ''})` : '') + '.');
    }
    if (last.runningSec && last.functionalSec && last.roxzoneSec) {
      const tot = last.runningSec + last.functionalSec + last.roxzoneSec, pct = (x) => Math.round((x / tot) * 100);
      out.push(`🛷 Time split in your latest race: running <strong>${pct(last.runningSec)}%</strong>, stations ${pct(last.functionalSec)}%, Roxzone ${pct(last.roxzoneSec)}%`
        + (last.roxzoneSec / tot > 0.08 ? ' — Roxzone is high; faster transitions are an easy place to save time.' : '.'));
    }
    const ten = fastest(runsOf('10k')), five = fastest(runsOf('5k'));
    const ref = ten ? { name: '10K', pace: ten.timeSec / 10 } : five ? { name: '5K', pace: five.timeSec / 5 } : null;
    if (last.avgRunSec && ref) {
      const gap = last.avgRunSec - ref.pace;
      out.push(`🏃‍♀️ Your Hyrox runs averaged <strong>${fmtTime(last.avgRunSec)}/km</strong>, ${gap >= 0 ? `${Math.round(gap)} s/km slower than` : `${Math.round(-gap)} s/km faster than`} your ${ref.name} best pace (${fmtTime(ref.pace)}/km).`);
    }
  }
  // Your fastest race with each partner.
  const byPartner = {};
  for (const r of state.hyroxRaces) for (const n of r.partners || []) {
    const k = n.toLowerCase();
    if (!byPartner[k] || r.finishSec < byPartner[k].r.finishSec) byPartner[k] = { n, r, count: 0 };
  }
  for (const r of state.hyroxRaces) for (const n of r.partners || []) byPartner[n.toLowerCase()].count++;
  const pairs = Object.values(byPartner).sort((a, b) => a.r.finishSec - b.r.finishSec);
  if (pairs.length >= 2) out.push(`🤝 Fastest with each partner: ${pairs.slice(0, 3).map((p) => `${esc(p.n)} <strong>${fmtTime(p.r.finishSec)}</strong> (${esc(HX_DIV[p.r.division] || '')}${p.count > 1 ? `, ${p.count} races` : ''})`).join('; ')}.`);
  // Lifts: the biggest gain in estimated 1RM over the last 6 months, and lifts with no new best for 4 months.
  const gains = [], stale = [];
  for (const n of liftNames()) {
    const list = liftsOf(n), best = best1rm(list), recent = list.filter((l) => l.date >= ago(183));
    const old = best1rm(list.filter((l) => l.date < ago(183)));
    const firstRecent = recent.length ? recent.reduce((a, b) => (a.date < b.date ? a : b)) : null;
    const base = old || (recent.length > 1 ? firstRecent : null);
    if (base && best !== base && best.date >= ago(183)) {
      const g = e1rm(best.weightKg, best.reps) - e1rm(base.weightKg, base.reps);
      if (g > 0) gains.push({ n, g, pct: g / e1rm(base.weightKg, base.reps) });
    }
    if (list.length >= 2 && best.date < ago(122)) stale.push(`${n} (${niceDate(best.date)})`);
  }
  gains.sort((a, b) => b.pct - a.pct);
  if (gains.length) out.push(`🏋️‍♀️ Biggest gain in the last 6 months: <strong>${esc(gains[0].n)}</strong>, est. 1RM ${kgS(round(gains[0].g, 1))} (+${Math.round(gains[0].pct * 100)}%)`
    + (gains[1] ? `; then ${esc(gains[1].n)} (+${Math.round(gains[1].pct * 100)}%).` : '.'));
  if (stale.length) out.push(`⏳ No new best in over 4 months: ${esc(stale.slice(0, 3).join(', '))}${stale.length > 3 ? ` and ${stale.length - 3} more` : ''}.`);
  // Strength for your body weight.
  const w = latestWith(state.bodyMeasurements, 'weightKg');
  if (w) {
    const rel = liftNames().map((n) => { const b = best1rm(liftsOf(n)); return { n, x: e1rm(b.weightKg, b.reps) / w.weightKg }; }).sort((a, b) => b.x - a.x).slice(0, 3);
    if (rel.length) out.push(`⚖️ For your body weight (${fmt(w.weightKg, 1)} kg): ${rel.map((r) => `${esc(r.n)} <strong>${fmt(r.x, 2)}×</strong>`).join(', ')}.`);
  }
  // Recovery on days you set records, against all days with a recovery score.
  const recs = state.recoveryDays.filter((r) => r.recoveryScore != null);
  const prDays = Object.keys(recordDays()).map((d) => recoveryOn(d)).filter((r) => r && r.recoveryScore != null);
  if (prDays.length >= 3 && recs.length >= 10) {
    const avg = (xs) => xs.reduce((a, r) => a + r.recoveryScore, 0) / xs.length;
    out.push(`🔋 On days you set a record, recovery averaged <strong>${Math.round(avg(prDays))}%</strong>, against ${Math.round(avg(recs))}% on all days.`);
  }
  return out;
}
function insightsCard() {
  const list = insights();
  return list.length ? `<div class="card insights"><h2>💡 Insights</h2><ul>${list.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : '';
}

// One distance: the fastest, times over the years, and every time saved.
function runSheet(id) {
  const d = runOf(id), list = runsOf(id), b = fastest(list);
  const pts = [...list].reverse().map((r) => ({ date: r.date, v: r.timeSec, label: `${niceDate(r.date)}: ${fmtTime(r.timeSec)} (${paceOf(r)})` }));
  openSheet(d.name, `<div class="form">
    ${b ? `<div class="tiles"><div class="tile"><div class="label">Fastest</div><div class="value">${esc(fmtTime(b.timeSec))}</div><div class="label">${esc(paceOf(b))} · ${esc(niceDate(b.date))}</div></div></div>` : '<div class="empty">No times yet.</div>'}
    ${pts.length > 1 ? `<div><div class="label-t">Time (faster at the top)</div>${lineChart([{ name: d.name, cls: 's1', points: pts }], { title: `${d.name} times over time`, invert: true, fmt: (v) => fmtTime(v) })}</div>` : ''}
    <div class="list">${list.map((r) => { const ctx = dayContext(r.date); return `<button type="button" class="item" data-rr="${r.id}">
      <div class="left"><div class="title">${esc(fmtTime(r.timeSec))}${r === b ? ' 🏆' : ''}</div><div class="sub">${esc(niceDate(r.date))} · ${esc(paceOf(r))}${ctx ? ' · ' + esc(ctx) : ''}</div></div></button>`; }).join('')}</div>
    <button type="button" class="btn" id="runAdd">+ Add a ${esc(d.name)} time</button>
    <div class="hint">Or import a screenshot of Garmin Connect's <strong>Personal Records</strong> page (📷 at the top of Records).</div></div>`);
  $$('[data-rr]').forEach((el) => el.addEventListener('click', () => runForm(el.dataset.rr)));
  $('#runAdd').addEventListener('click', () => runForm(null, id));
}
function runForm(rid, distance) {
  const ex = rid ? state.runRecords.find((r) => r.id === rid) : null;
  const sel = ex ? ex.distance : distance || '5k';
  openSheet(ex ? 'Edit run time' : 'Add a run time', `<form class="form" id="rrForm" novalidate>
      <label>Distance <select id="rrDist">${RUNS.map((d) => `<option value="${d.id}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
      <label>Time <span class="hint">e.g. 22:21 or 1:51:49 (a dot works as ":")</span><input id="rrTime" inputmode="decimal" placeholder="e.g. 22.21" value="${ex ? esc(fmtTime(ex.timeSec)) : ''}" autocomplete="off"></label>
      <label>Date <input type="date" id="rrDate" value="${esc(ex ? ex.date : today())}"></label>
      <div class="hint" id="rrPace">&nbsp;</div>
      <button class="btn" type="submit">Save</button>
      ${ex ? '<button type="button" class="btn danger" id="rrDel">Delete</button>' : ''}
    </form>`);
  const pace = () => { const s = parseTime($('#rrTime').value); $('#rrPace').textContent = s > 0 ? `${fmtTime(s)} · ${fmtTime(s / runOf($('#rrDist').value).km)} /km` : ' '; };
  $('#rrTime').addEventListener('input', pace); $('#rrDist').addEventListener('change', pace); pace();
  $('#rrForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const distance = $('#rrDist').value, timeSec = parseTime($('#rrTime').value), date = $('#rrDate').value;
    const per = timeSec / runOf(distance).km;
    if (!(timeSec > 0) || per < 120 || per > 1200) return toast('Check the time (e.g. 22:21 or 1:51:49)');
    if (!date) return toast('Pick a date');
    const before = fastest(runsOf(distance).filter((r) => r !== ex));
    const entry = { distance, timeSec, date };
    if (ex) Object.assign(ex, entry); else state.runRecords.push(Object.assign({ id: uid(), source: 'manual' }, entry));
    await save();
    render();
    runSheet(distance);
    toast(before && timeSec < before.timeSec ? `🏆 New fastest ${runOf(distance).name}: ${fmtTime(timeSec)}` : 'Saved');
  });
  if (ex) $('#rrDel').addEventListener('click', async () => {
    if (!confirm(`Delete the ${runOf(ex.distance).name} time ${fmtTime(ex.timeSec)}?`)) return;
    state.runRecords = state.runRecords.filter((r) => r !== ex);
    await save(); render(); runSheet(ex.distance); toast('Deleted');
  });
}

/* ---------- Body measurements (one per day) ---------- */
const latestWith = (list, key) => [...list].sort(byDateDesc).find((e) => e[key] != null);
function bmi(weightKg, heightCm) { return weightKg && heightCm ? weightKg / (heightCm / 100) ** 2 : null; }
function renderBody() {
  const ms = [...state.bodyMeasurements].sort(byDateDesc);
  const w = latestWith(ms, 'weightKg'), h = latestWith(ms, 'heightCm'), f = latestWith(ms, 'bodyFatPct');
  // Change in weight since the entry before the latest.
  const prev = w ? ms.find((e) => e.weightKg != null && e.date < w.date) : null;
  const diff = w && prev ? w.weightKg - prev.weightKg : null;
  const b = w && h ? bmi(w.weightKg, h.heightCm) : null;
  $('#bodyLatest').innerHTML = ms.length ? `<div class="card"><h2>Latest</h2><div class="tiles">
      <div class="tile"><div class="label">Weight</div><div class="value">${w ? fmt(w.weightKg, 1) + '<small>kg</small>' : '–'}</div>
        <div class="label">${diff == null ? (w ? esc(niceDate(w.date)) : '') : `${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${fmt(Math.abs(diff), 1)} since ${esc(niceDate(prev.date))}`}</div></div>
      <div class="tile"><div class="label">BMI</div><div class="value">${b ? fmt(b, 1) : '–'}</div><div class="label">${h ? `${fmt(h.heightCm, 1)} cm tall` : 'add your height'}</div></div>
      <div class="tile"><div class="label">Body fat</div><div class="value">${f ? fmt(f.bodyFatPct, 1) + '<small>%</small>' : '–'}</div><div class="label">${f ? esc(niceDate(f.date)) : 'optional'}</div></div>
    </div></div>` : '';
  const list = $('#bodyList');
  if (!ms.length) {
    list.innerHTML = `<div class="empty">No measurements yet.<br>Tap <strong>+</strong> to add your weight and height.</div>`;
    return;
  }
  list.innerHTML = ms.map((m) => `<button class="item" data-b="${m.id}">
      <span class="ico" aria-hidden="true">⚖️</span>
      <div class="left"><div class="title">${esc(niceDate(m.date))}</div>
        <div class="sub">${[m.heightCm != null ? `${fmt(m.heightCm, 1)} cm` : '', m.bodyFatPct != null ? `${fmt(m.bodyFatPct, 1)}% body fat` : ''].filter(Boolean).join(' · ') || '&nbsp;'}</div></div>
      <div class="amt">${m.weightKg != null ? `${fmt(m.weightKg, 1)} kg` : ''}</div></button>`).join('');
  $$('[data-b]', list).forEach((el) => el.addEventListener('click', () => bodySheet(el.dataset.b)));
}
function bodySheet(id) {
  const existing = id ? state.bodyMeasurements.find((m) => m.id === id) : null;
  const lastH = latestWith(state.bodyMeasurements, 'heightCm');
  const v = (x) => (x == null ? '' : x);
  openSheet(existing ? 'Edit measurement' : 'Body measurement', `
    <form class="form" id="bForm" novalidate>
      <label>Date <input type="date" id="bDate" value="${esc(existing ? existing.date : today())}" required></label>
      <div class="grid2">
        <label>Body weight (kg) <input id="bWeight" inputmode="decimal" placeholder="e.g. 68.4" value="${v(existing && existing.weightKg)}"></label>
        <label>Height (cm) <input id="bHeight" inputmode="decimal" placeholder="e.g. 170" value="${v(existing ? existing.heightCm : lastH && lastH.heightCm)}"></label>
      </div>
      <label>Body fat % <span class="hint">optional</span><input id="bFat" inputmode="decimal" placeholder="e.g. 22.5" value="${v(existing && existing.bodyFatPct)}"></label>
      <button class="btn" type="submit">${existing ? 'Save changes' : 'Save'}</button>
      ${existing ? `<button type="button" class="btn danger" id="bDel">Delete</button>` : ''}
    </form>`);
  $('#bForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const date = $('#bDate').value;
    if (!date) return toast('Pick a date');
    const weightKg = num($('#bWeight').value), heightCm = num($('#bHeight').value), bodyFatPct = num($('#bFat').value);
    if (Number.isNaN(weightKg) || (weightKg != null && (weightKg < 20 || weightKg > 400))) return toast('Check the body weight (kg)');
    if (Number.isNaN(heightCm) || (heightCm != null && (heightCm < 50 || heightCm > 260))) return toast('Check the height (cm)');
    if (Number.isNaN(bodyFatPct) || (bodyFatPct != null && (bodyFatPct < 2 || bodyFatPct > 75))) return toast('Check the body fat %');
    if (weightKg == null && heightCm == null && bodyFatPct == null) return toast('Fill in at least one number');
    const entry = { date, weightKg: round(weightKg, 2), heightCm: round(heightCm, 1), bodyFatPct: round(bodyFatPct, 1) };
    if (!(await saveDaily('bodyMeasurements', existing, entry, 'measurement'))) return;
    closeSheet(); render();
    toast('Saved');
  });
  if (existing) $('#bDel').addEventListener('click', () => deleteDaily('bodyMeasurements', existing, 'measurement'));
}

/* ---------- Recovery (one per day) ---------- */
const RECOVERY_FIELDS = [
  { key: 'recoveryScore', label: 'Recovery score', unit: '%', min: 0, max: 100, dp: 0, ph: 'e.g. 72' },
  { key: 'hrvMs', label: 'HRV', unit: 'ms', min: 1, max: 300, dp: 0, ph: 'e.g. 65' },
  { key: 'restingHr', label: 'Resting heart rate', unit: 'bpm', min: 25, max: 150, dp: 0, ph: 'e.g. 54' },
  { key: 'sleepHours', label: 'Sleep', unit: 'hours', min: 0, max: 24, dp: 2, ph: 'e.g. 7:30' },
  { key: 'sleepScore', label: 'Sleep quality', unit: '% (Whoop sleep performance, Garmin sleep score)', min: 0, max: 100, dp: 0, ph: 'e.g. 85' },
  { key: 'bodyBattery', label: 'Body Battery', unit: '0–100 (Garmin)', min: 0, max: 100, dp: 0, ph: 'e.g. 48' }
];
// Whoop's colours for the recovery score: green 67+, yellow 34–66, red below.
const recoveryColor = (s) => (s == null ? '' : s >= 67 ? 'var(--good)' : s >= 34 ? '#d49b00' : 'var(--danger)');
function recoveryValue(r, key) {
  const v = r[key];
  if (v == null) return '–';
  if (key === 'sleepHours') return fmtSleep(v);
  if (key === 'recoveryScore' || key === 'sleepScore') return `${fmt(v, 0)}<small>%</small>`;
  if (key === 'hrvMs') return `${fmt(v, 0)}<small>ms</small>`;
  if (key === 'restingHr') return `${fmt(v, 0)}<small>bpm</small>`;
  return fmt(v, 1);
}
function renderRecovery() {
  const rs = [...state.recoveryDays].sort(byDateDesc);
  $('#recoveryLatest').innerHTML = rs.length ? `<div class="card"><h2>Latest</h2><div class="tiles">
    ${RECOVERY_FIELDS.map((f) => { const r = latestWith(rs, f.key); return `<div class="tile"><div class="label">${f.key === 'restingHr' ? 'Resting HR' : f.key === 'recoveryScore' ? 'Recovery' : f.label}</div>
      <div class="value"${f.key === 'recoveryScore' && r ? ` style="color:${recoveryColor(r.recoveryScore)}"` : ''}>${r ? recoveryValue(r, f.key) : '–'}</div>
      <div class="label">${r ? esc(niceDate(r.date)) : '&nbsp;'}</div></div>`; }).join('')}
    </div></div>` : '';
  const list = $('#recoveryList');
  if (!rs.length) {
    list.innerHTML = `<div class="empty">No recovery data yet.<br>Tap <strong>+</strong> to add today's recovery, HRV and sleep.</div>`;
    return;
  }
  list.innerHTML = rs.map((r) => {
    const sub = [r.hrvMs != null ? `HRV ${fmt(r.hrvMs, 0)} ms` : '', r.restingHr != null ? `RHR ${fmt(r.restingHr, 0)}` : '',
      r.sleepHours != null ? `Sleep ${fmtSleep(r.sleepHours)}${r.sleepScore != null ? ` (${fmt(r.sleepScore, 0)}%)` : ''}` : r.sleepScore != null ? `Sleep ${fmt(r.sleepScore, 0)}%` : '',
      r.bodyBattery != null ? `Body Battery ${fmt(r.bodyBattery, 0)}` : ''].filter(Boolean).join(' · ');
    return `<button class="item" data-r="${r.id}">
      <span class="ico" aria-hidden="true">🔋</span>
      <div class="left"><div class="title">${esc(niceDate(r.date))}</div><div class="sub">${esc(sub) || '&nbsp;'}</div></div>
      <div class="amt" style="color:${recoveryColor(r.recoveryScore)}">${r.recoveryScore != null ? `${fmt(r.recoveryScore, 0)}%` : ''}</div></button>`;
  }).join('');
  $$('[data-r]', list).forEach((el) => el.addEventListener('click', () => recoverySheet(el.dataset.r)));
}
// Add or edit a day's recovery. `imp` (from a screenshot import): { date, values: {field: number}, notes: {field: text},
// source: {field: 'Whoop'|'Garmin'}, banner, onDone }. The numbers read go over that day's entry, if there is one.
function recoverySheet(id, imp) {
  const existing = id ? state.recoveryDays.find((r) => r.id === id) : imp ? state.recoveryDays.find((r) => r.date === imp.date) : null;
  const show = (f, v) => { if (v == null) return ''; if (f.key !== 'sleepHours') return v; const m = Math.round(v * 60); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
  const val = (f) => show(f, imp && imp.values[f.key] != null ? imp.values[f.key] : existing && existing[f.key]);
  // Under each number read from a screenshot: where it came from, and what it was before.
  const note = (f) => {
    if (!imp || imp.values[f.key] == null) return '';
    const was = existing && existing[f.key] != null && existing[f.key] !== imp.values[f.key] ? ` · was ${show(f, existing[f.key])}` : '';
    return `<span class="from">📷 ${esc(imp.notes[f.key] || 'from screenshot')}${esc(was)}</span>`;
  };
  openSheet(imp ? 'Check imported recovery' : existing ? 'Edit recovery' : 'Recovery', `
    <form class="form" id="rForm" novalidate>
      ${imp ? imp.banner : ''}
      <label>Date <input type="date" id="rDate" value="${esc(imp ? imp.date : existing ? existing.date : today())}" required></label>
      <div class="grid2">
        ${RECOVERY_FIELDS.map((f) => `<label${imp && imp.values[f.key] != null ? ' class="imported"' : ''}>${f.label} <span class="hint">${f.key === 'sleepHours' ? 'h:mm or hours' : f.unit}</span>
          <input id="r_${f.key}" inputmode="${f.key === 'sleepHours' ? 'text' : 'decimal'}" placeholder="${f.ph}" value="${esc(val(f))}" autocomplete="off">${note(f)}</label>`).join('')}
      </div>
      <div class="hint">Fill in whatever your watch or app shows; empty boxes are fine.</div>
      <button class="btn" type="submit">${existing ? 'Save changes' : 'Save'}</button>
      ${existing ? `<button type="button" class="btn danger" id="rDel">Delete</button>` : ''}
    </form>`);
  $('#rForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const date = $('#rDate').value;
    if (!date) return toast('Pick a date');
    const entry = { date, source: existing ? existing.source || 'manual' : imp ? 'screenshot' : 'manual' };
    // Which numbers came from Whoop or Garmin (kept for numbers not changed since).
    if (existing && existing.sources) entry.sources = Object.assign({}, existing.sources);
    if (imp) for (const [k, src] of Object.entries(imp.source || {})) (entry.sources || (entry.sources = {}))[k] = src;
    for (const f of RECOVERY_FIELDS) {
      const raw = $('#r_' + f.key).value;
      const n = f.key === 'sleepHours' ? parseSleep(raw) : num(raw);
      if (Number.isNaN(n) || (n != null && (n < f.min || n > f.max))) return toast(`Check the ${f.key === 'hrvMs' ? 'HRV' : f.label.toLowerCase()} (${f.min}–${f.max}${f.key === 'sleepHours' ? ' hours' : ''})`);
      entry[f.key] = round(n, f.dp);
    }
    if (RECOVERY_FIELDS.every((f) => entry[f.key] == null)) return toast('Fill in at least one number');
    if (!(await saveDaily('recoveryDays', existing, entry, 'recovery entry'))) return;
    closeSheet(); render();
    toast('Saved');
    if (imp && imp.onDone) imp.onDone();
  });
  if (existing) $('#rDel').addEventListener('click', () => deleteDaily('recoveryDays', existing, 'recovery entry'));
  // Imported numbers on another date: the form switches to that date's entry (the first date's entry is left as it is).
  if (imp) $('#rDate').addEventListener('change', () => { const d = $('#rDate').value; if (d && d !== imp.date) { imp.date = d; recoverySheet(null, imp); } });
}

// Body measurements and recovery are one entry per day: saving on a day that already has one replaces it.
async function saveDaily(listKey, existing, entry, what) {
  const list = state[listKey];
  const clash = list.find((x) => x.date === entry.date && (!existing || x.id !== existing.id));
  if (clash && !confirm(`There's already a ${what} ${onDay(entry.date)}. Replace it with this one?`)) return false;
  if (clash) state[listKey] = list.filter((x) => x !== clash);
  if (existing) Object.assign(existing, entry);
  else state[listKey].push(Object.assign({ id: uid() }, entry));
  await save();
  return true;
}
async function deleteDaily(listKey, existing, what) {
  if (!confirm(`Delete the ${what} ${onDay(existing.date)}?`)) return;
  state[listKey] = state[listKey].filter((x) => x.id !== existing.id);
  await save();
  closeSheet(); render();
  toast('Deleted');
}

/* ---------- Start ---------- */
async function init() {
  try {
    await load();
  } catch (err) {
    console.error(err);
    toast('Could not open storage on this browser');
  }
  render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
}
init();
