/* Rojak home screen. It reads each module's data to show its summary, and does backup, restore and delete for
   the whole app (every module at once). */
'use strict';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDay(new Date());

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

/* ----- Money summary: worked out the same way as in the money tracker ----- */
function moneyFormat(cents, currency) {
  const n = (cents || 0) / 100;
  const txt = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '−' : ''}${currency}${txt}`;
}
// An account's balance today, as on the Accounts screen: the starting balance plus entries from its start date
// up to today (entries dated later are planned and don't count yet).
function accountBalance(s, acc, until) {
  let startDate = acc.startDate;
  if (startDate === undefined) startDate = acc.createdAt > 1e12 ? isoDay(new Date(acc.createdAt)) : ''; // as in the tracker
  let total = acc.start || 0;
  for (const t of s.transactions || []) {
    if (t.accountId !== acc.id || t.date > until) continue;
    if (startDate && t.date < startDate) continue;
    total += t.type === 'income' ? t.amount : -t.amount;
  }
  return total;
}
// Spent today, as in History: expenses minus money back; transfers and card payments don't count.
function spentOn(s, day) {
  let total = 0;
  for (const t of s.transactions || []) {
    if (t.date !== day || t.transferId || t.category === 'Transfer') continue;
    if (t.type === 'expense') total += t.amount;
    else if (t.refund) total -= t.amount;
  }
  return total;
}

function renderMoney(s) {
  const el = $('#moneySummary');
  if (!s || !(s.accounts || []).length) {
    el.innerHTML = `<div class="muted small" style="grid-column:1/-1">No accounts yet. Tap to open the money tracker and add one.</div>`;
    return;
  }
  const cur = (s.settings && s.settings.currency) || 'S$';
  const t = today();
  // Cards count as the bills due this month / pay cycle, as worked out by the money tracker (kept until that
  // period ends); if it's out of date, a card counts as everything owed on it.
  const due = s.cardsDue && t <= s.cardsDue.until ? s.cardsDue.byCard || {} : {};
  const total = s.accounts.reduce((sum, a) => sum + (a.type === 'credit' && due[a.id] != null ? -due[a.id] : accountBalance(s, a, t)), 0);
  const hasCards = s.accounts.some((a) => a.type === 'credit');
  const spent = spentOn(s, t);
  const count = (s.transactions || []).filter((x) => x.date === t && x.type === 'expense' && !x.transferId && x.category !== 'Transfer').length;
  el.innerHTML = `
    <div class="stat"><div class="label">Spent today</div><div class="value">${esc(moneyFormat(spent, cur))}</div>
      <div class="sub">${count ? `${count} expense${count > 1 ? 's' : ''}` : 'Nothing yet'}</div></div>
    <div class="stat"><div class="label">${hasCards ? 'Net total' : 'Total balance'}</div><div class="value ${total < 0 ? 'neg' : ''}">${esc(moneyFormat(total, cur))}</div>
      <div class="sub">${hasCards ? (s.cardsDue && t <= s.cardsDue.until ? 'bank accounts − card bills due now' : 'bank accounts − card bills') : `${s.accounts.length} account${s.accounts.length > 1 ? 's' : ''}`}</div></div>`;
}

/* ----- Backup, restore and delete, for the whole app ----- */
const niceWhen = (iso) => {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  const ago = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return `${ago} (${new Date(iso).toLocaleDateString()})`;
};
/* ----- Fitness summary ----- */
function dayLabel(iso) {
  const t = today(), y = new Date(); y.setDate(y.getDate() - 1);
  if (iso === t) return 'Today';
  if (iso === isoDay(y)) return 'Yesterday';
  return new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
const newest = (list) => [...(list || [])].sort((a, b) => (b.date + (b.savedAt || '')).localeCompare(a.date + (a.savedAt || '')))[0];
// The newest best: a lift that beat that lift's estimated 1-rep max at the time, or a run time faster than before.
function latestRecord(f) {
  const e1 = (l) => (l.reps <= 1 ? l.weightKg : l.weightKg * (1 + l.reps / 30));
  const found = [];
  const lifts = ((f && f.lifts) || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const best = {};
  for (const l of lifts) { const k = l.name.toLowerCase(); if (best[k] == null || e1(l) > best[k]) { best[k] = e1(l); found.push({ date: l.date, value: `${+e1(l).toFixed(1)} kg`, what: `${l.name} est. 1RM` }); } }
  const names = { '5k': '5K', '10k': '10K', half: 'Half marathon', full: 'Marathon' };
  const runs = ((f && f.runRecords) || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const fast = {};
  const t = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  for (const r of runs) if (fast[r.distance] == null || r.timeSec < fast[r.distance]) { fast[r.distance] = r.timeSec; found.push({ date: r.date, value: t(r.timeSec), what: `Fastest ${names[r.distance] || r.distance}` }); }
  const hx = {}, hxDiv = { open: 'Open', pro: 'Pro', doubles: 'Doubles', mixed: 'Mixed doubles', relay: 'Relay' };
  for (const r of ((f && f.hyroxRaces) || []).slice().sort((a, b) => a.date.localeCompare(b.date))) {
    if (hx[r.division] == null || r.finishSec < hx[r.division]) { hx[r.division] = r.finishSec; found.push({ date: r.date, value: t(r.finishSec), what: `Hyrox ${hxDiv[r.division] || ''} best` }); }
  }
  return found.sort((a, b) => b.date.localeCompare(a.date))[0] || null;
}
function renderFitness(f) {
  const el = $('#fitnessSummary');
  const acts = (f && f.activities) || [];
  const r = newest(((f && f.recoveryDays) || []).filter((x) => x.recoveryScore != null));
  const pr = latestRecord(f);
  if (!acts.length && !r && !pr) {
    el.innerHTML = `<div class="muted small" style="grid-column:1/-1">Nothing yet. Tap to import your Garmin activities, or add your weight or recovery.</div>`;
    return;
  }
  // This week (Monday to Sunday): sessions by category, with the category icons set up in Fitness.
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const p = (n) => String(n).padStart(2, '0');
  const mon = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  // Each category counts once a day (e.g. CrossFit's strength part and workout are one session).
  const seen = new Set();
  const week = acts.filter((a) => a.date >= mon).filter((a) => { const k = a.date + ' ' + a.catId; return !seen.has(k) && seen.add(k); });
  const cats = (f && f.categories) || [];
  const n = {};
  for (const a of week) n[a.catId] = (n[a.catId] || 0) + 1;
  const icons = Object.keys(n).map((id) => `${esc((cats.find((c) => c.id === id) || {}).icon || '💪')}${n[id] > 1 ? `×${n[id]}` : ''}`).join(' ');
  el.innerHTML = `
    <div class="stat"><div class="label">This week</div><div class="value">${week.length}<small> session${week.length === 1 ? '' : 's'}</small></div>
      <div class="sub">${icons || 'None yet'}</div></div>
    ${pr ? `<div class="stat wide"><div class="label">Latest record</div><div class="value">${esc(pr.value)}</div><div class="sub">${esc(pr.what)} · ${esc(dayLabel(pr.date))}</div></div>` : ''}
    <div class="stat"><div class="label">Recovery</div><div class="value">${r ? `${Math.round(r.recoveryScore)}<small>%</small>` : '–'}</div>
      <div class="sub">${r ? esc(dayLabel(r.date)) : 'None yet'}</div></div>`;
}

/* ----- Time Well Spent: this month's days per category, worked out by the module's own timewell/days.js ----- */
function renderTimeWell(data, fitness) {
  const el = $('#timewellSummary');
  const list = data ? TimeWell.days(TimeWell.prepare(data), fitness) : [];
  const cats = data ? TimeWell.active(data, list) : [];
  if (!cats.length) {
    el.innerHTML = '<div class="muted small">Tap to count the days you spend on what matters, from your Google Calendar.</div>';
    return;
  }
  const month = today().slice(0, 7);
  const rows = cats.map((c) => ({ c, n: list.filter((d) => d.catId === c.id && d.date.startsWith(month)).length })).filter((r) => r.n).sort((a, b) => b.n - a.n);
  const split = TimeWell.split(data, list, month + '-01', today());
  const at = data.settings.syncedAt;
  el.innerHTML = `<div class="muted small">Days this month</div>
    <div class="tw-row">${TimeWell.donut(split)}<div class="tw-list">${rows.map((r) => `<div><i style="background:${esc(r.c.color)}"></i><span>${esc(r.c.name)}</span><strong>${r.n}</strong></div>`).join('') || '<div class="muted small">Nothing counted yet.</div>'}</div></div>
    ${split.out.length ? `<div class="muted small">${esc(split.out.map((c) => c.name).join(' and '))} ${split.out.length === 1 ? "isn't" : "aren't"} in the donut.</div>` : ''}
    ${at ? `<div class="muted small">Calendar synced ${esc(dayLabel(isoDay(new Date(at))).replace(/^(Today|Yesterday)$/, (x) => x.toLowerCase()))}</div>` : ''}`;
}

/* ----- Habits summary: worked out by the Habits module's own engine (habits/engine.js) ----- */
function renderHabits(h, sources) {
  const el = $('#habitsSummary');
  if (!h || !(h.habits || []).length) {
    el.innerHTML = `<div class="muted small" style="grid-column:1/-1">No habits yet. Tap to add one — tick them off yourself, or link them to Fitness and Money.</div>`;
    return;
  }
  HabitsEngine.use({ habits: h.habits, checks: h.checks || [] }, sources);
  const s = HabitsEngine.summary();
  if (!s.live) {
    // Nothing running today: say when the next one starts, or that only finished habits are left.
    el.innerHTML = `<div class="muted small" style="grid-column:1/-1">${s.nextStart ? `Your next habit starts on ${esc(dayLabel(s.nextStart))}.`
      : `No current habits — your ${s.finished === 1 ? 'finished habit is' : 'finished habits are'} kept in Habits. Tap to add a new one.`}</div>`;
    return;
  }
  // Linked daily habits show how far along they are today, e.g. "Drink 2½ bottles of water a day (½ of 2½)".
  const halves = (n) => { const r = Math.round(n * 2) / 2; return r % 1 ? `${Math.floor(r) || ''}½` : String(r); };
  const t = HabitsEngine.today();
  // (HTML: the progress in brackets is kept together on one line.)
  const left = s.notDone.map((x) => esc(x.name) + (HabitsEngine.isLinked(x)
    ? ` <span class="nowrap">(${halves(HabitsEngine.measure(x, t, t).value)} of ${halves(HabitsEngine.targetOf(x))})</span>` : ''));
  const risky = s.risks.slice(0, 4);
  el.innerHTML = `
    <div class="stat"><div class="label">Daily habits done today</div><div class="value">${s.daily ? `${s.doneToday}<small>/${s.daily}</small>` : '–'}</div>
      <div class="sub">${!s.daily ? 'No daily habits' : left.length ? `To do: ${left.slice(0, 3).join(', ')}${left.length > 3 ? ` +${left.length - 3}` : ''}` : 'All done ✓'}</div></div>
    <div class="stat"><div class="label">At risk</div><div class="value ${s.risks.length ? 'neg' : ''}">${s.others ? s.risks.length : '–'}</div>
      <div class="sub">${!s.others ? 'No weekly or monthly habits' : s.risks.length ? 'this week or month' : `All on track ✓${s.metNow ? ` · ${s.metNow} done` : ''}`}</div></div>
    ${risky.length ? `<div class="risks">${risky.map((x) => `<div class="risk${x.over ? ' over' : ''}"><span class="risk-icon">${esc(x.icon)}</span>
      <div class="risk-text"><strong>${esc(x.habit.name)}</strong><div class="sub">${esc(x.over && !x.limit ? `${x.text} · won't make it this ${x.period}` : x.text)}</div></div></div>`).join('')}
      ${s.risks.length > risky.length ? `<div class="sub muted">+${s.risks.length - risky.length} more</div>` : ''}</div>` : ''}`;
}

async function renderBackupInfo() {
  const last = await Rojak.lastBackupAt();
  $('#backupInfo').textContent = (last ? `Last backup ${niceWhen(last)}. ` : 'No backup made yet. ') +
    'Everything in Rojak is saved only on this phone. Keep a backup file somewhere safe.';
  const u = await Rojak.undoInfo();
  $('#undoBox').classList.toggle('hidden', !u);
  if (u) {
    $('#undoInfo').textContent = `Your data as it was just before the ${u.what === 'delete' ? 'delete' : 'restore'} ${niceWhen(u.at)} is kept on this phone.`;
    $('#undoBtn').textContent = u.what === 'delete' ? 'Undo delete' : 'Undo restore';
  }
  const shots = await Rojak.screenshotsInfo();
  $('#shotsBox').classList.toggle('hidden', !shots.count);
  if (shots.count) {
    $('#shotsInfo').textContent = `${shots.count} bank screenshot${shots.count > 1 ? 's' : ''} saved by earlier versions of Money (about ${(shots.bytes / 1024 / 1024).toFixed(1)} MB). ` +
      'Screenshots are no longer kept or backed up; these stay on this phone until you delete them.';
  }
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const { usage } = await navigator.storage.estimate();
      $('#storageInfo').textContent = `Rojak uses about ${(usage / 1024 / 1024).toFixed(1)} MB on this phone.`;
    } catch { /* ignore */ }
  }
}
/* ----- Books: a wooden bookshelf (one or two levels) with the books being read and finished this year ----- */
// Books being read stand first (with a bookmark), then this year's finished books. Covers come from the Books module's pictures ('mod:bookcovers'; before Books has moved them there, 'bookcover:<id>'), otherwise Open Library's link,
// otherwise a plain coloured cover with the title (as in Books).
let bookUrls = [];
function bookColour(title) {
  let h = 0;
  for (const c of String(title || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 38% 42%)`;
}
async function renderBooks(data) {
  const el = $('#booksSummary');
  const books = (data && Array.isArray(data.books)) ? data.books : [];
  const t = today(), done = books.filter((b) => b.status === 'finished' && /^\d{4}-\d{2}-\d{2}$/.test(b.finish || ''));
  const month = done.filter((b) => b.finish.startsWith(t.slice(0, 7))).length;
  const year = done.filter((b) => b.finish.startsWith(t.slice(0, 4))).length;
  const reading = books.filter((b) => b.status === 'reading').sort((a, b) => (b.start || b.date || '').localeCompare(a.start || a.date || ''));
  // On the shelf: the books being read (with a bookmark), then the books finished this year, newest first.
  // The shelf fills in reading order like a real one: the bottom row first, then the top row (which only appears
  // from the 6th book). In each row the newest book is on the left, so the next book always goes to the left of
  // the last one, and the current read is top-left once the bottom row is full. Up to 10 books (the most recent);
  // older ones are "+N" at the right end of the bottom row.
  const finished = done.filter((b) => b.finish.startsWith(t.slice(0, 4)))
    .sort((a, b) => b.finish.localeCompare(a.finish) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const onShelf = [...reading, ...finished];
  const ROW = 5, MAX = ROW * 2, shown = onShelf.slice(0, MAX);
  const urls = [];
  const covers = [];
  let saved = null;
  try { saved = await Rojak.load('bookcovers'); } catch { /* plain covers */ }
  for (const b of shown) {
    let src = '';
    const pic = saved && Array.isArray(saved.covers) && saved.covers.find((c) => c.id === b.id);
    if (pic && typeof pic.data === 'string' && pic.data.startsWith('data:image/')) src = pic.data;
    else if (b.hasCover) {
      try { const blob = await dbGet('bookcover:' + b.id); if (blob instanceof Blob) { src = URL.createObjectURL(blob); urls.push(src); } } catch { /* plain cover */ }
    }
    if (!src && b.coverId) src = `https://covers.openlibrary.org/b/id/${encodeURIComponent(b.coverId)}-M.jpg`;
    const isReading = b.status === 'reading';
    covers.push(`<div class="shelf-book${isReading ? ' reading' : ''}" style="background:${bookColour(b.title)}" title="${esc(b.title)}${isReading ? ' (reading)' : ''}"><span>${esc(b.title)}</span>${src ? `<img src="${esc(src)}" alt="${esc(b.title)}" onerror="this.remove()">` : ''}</div>`);
  }
  for (const u of bookUrls) URL.revokeObjectURL(u);
  bookUrls = urls;
  const more = onShelf.length - shown.length;
  // `covers` is newest first: the newest (up to 5) are the top row, the 5 before them the bottom row.
  const upTop = Math.max(0, covers.length - ROW);
  const top = covers.slice(0, upTop), bottom = covers.slice(upTop);
  const two = top.length > 0;
  const level = (list, extra) => `<div class="shelf${two ? ' two' : ''}"><div class="shelf-back">${list.join('')}${extra}</div><div class="shelf-plank"></div></div>`;
  const caption = reading.length === 1 ? `Reading ${esc(reading[0].title)}${reading[0].author ? ` · ${esc(reading[0].author)}` : ''}`
    : reading.length ? `Reading ${reading.length} books` : finished.length ? 'Nothing on the go — tap to pick your next read' : '';
  el.innerHTML = `
    ${onShelf.length ? (two ? level(top, '') : '') + level(bottom, more > 0 ? `<div class="shelf-more">+${more}</div>` : '')
      : `<div class="shelf empty"><div class="shelf-back"><div class="shelf-msg">${books.length ? 'Empty shelf — tap to pick your next read' : 'Empty shelf — tap to add your first book'}</div></div><div class="shelf-plank"></div></div>`}
    ${caption ? `<div class="shelf-caption">${caption}</div>` : ''}
    <div class="shelf-stats">
      <div><strong>${month}</strong> book${month === 1 ? '' : 's'} this month</div>
      <div><strong>${year}</strong> book${year === 1 ? '' : 's'} this year</div>
    </div>`;
}

// The Habits card updates as soon as a water bottle is tapped (Water habits read the bottles).
let lastHabits = null;
Water.onChange(() => { if (lastHabits) { try { renderHabits(...lastHabits); } catch (err) { console.error(err); } } });
async function refresh() {
  try {
    const water = await Water.load();
    const money = await Rojak.load('money'), fitness = await Rojak.load('fitness');
    renderMoney(money);
    renderFitness(fitness);
    let books = null;
    try { books = await Rojak.load('books'); await renderBooks(books); } catch (err) {
      console.error(err);
      $('#booksSummary').innerHTML = '<div class="small">Tap to open Books.</div>';
    }
    let timewell = null;
    try { timewell = await Rojak.load('timewell'); renderTimeWell(timewell, fitness); } catch (err) {
      console.error(err);
      $('#timewellSummary').innerHTML = '<div class="muted small">Tap to open Time Well Spent.</div>';
    }
    try {
      const habits = await Rojak.load('habits');
      Water.setHabits(habits); // the bottles also celebrate when a Water habit's target is reached
      renderHabits(habits, { money, fitness, water, books, timewell });
      lastHabits = [habits, { money, fitness, water, books, timewell }];
    } catch (err) {
      console.error(err);
      $('#habitsSummary').innerHTML = '<div class="muted small" style="grid-column:1/-1">Tap to open Habits.</div>';
    }
    await renderBackupInfo();
  } catch (err) {
    console.error(err);
    $('#moneySummary').innerHTML = `<div class="muted small">Could not open storage on this browser.</div>`;
    $('#fitnessSummary').innerHTML = '';
    $('#booksSummary').innerHTML = '';
    $('#timewellSummary').innerHTML = '';
    $('#habitsSummary').innerHTML = '';
  }
}

$('#exportBtn').addEventListener('click', async () => {
  try {
    const how = await Rojak.exportBackup();
    if (how === 'downloaded') toast('Backup downloaded');
    if (how !== 'cancelled') renderBackupInfo();
  } catch (err) {
    console.error(err);
    toast('Could not make the backup');
  }
});

function openSheet(html, title = 'Restore from backup') {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  $('#sheet').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  $('#sheet').classList.add('hidden');
  document.body.style.overflow = '';
}
$('#sheet').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });

// Restore: shows what's in the file and on this phone, and lets you choose which modules to bring back.
$('#restoreFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let backup;
  try { backup = Rojak.readBackup(await file.text()); } catch (err) {
    console.error(err);
    return toast('That file is not a Rojak backup');
  }
  const now = await Rojak.allModules();
  const ids = Object.keys(backup.modules).filter((id) => backup.modules[id] != null);
  if (!ids.length) return toast('That backup is empty');
  openSheet(`
    <p class="muted small" style="margin-top:0">Backup made ${backup.exportedAt ? esc(new Date(backup.exportedAt).toLocaleString()) : 'on an unknown date'}. Choose what to bring back:</p>
    ${ids.map((id) => `<label class="pick"><input type="checkbox" data-id="${esc(id)}" checked>
      <span><strong>${esc(Rojak.nameOf(id))}</strong>
      <span class="small">In the backup: ${esc(Rojak.describe(backup.modules[id]))}</span><br>
      <span class="small muted">On this phone now: ${esc(Rojak.describe(now[id]))}</span></span></label>`).join('')}
    <div class="warn">Each module you tick is <strong>replaced</strong> by the backup. Modules you don't tick stay as they are. You can undo this afterwards.</div>
    <button class="btn" id="restoreGo">Restore</button>
    <button class="btn secondary" data-close>Cancel</button>`);
  $('#restoreGo').addEventListener('click', async () => {
    const pick = [...document.querySelectorAll('#sheetBody input[data-id]:checked')].map((x) => x.dataset.id);
    if (!pick.length) return toast('Tick at least one module');
    try {
      await Rojak.restore(backup, pick);
      closeSheet();
      await refresh();
      toast(`Restored ${pick.map(Rojak.nameOf).join(' and ')}`);
    } catch (err) {
      console.error(err);
      toast('Could not restore the backup');
    }
  });
});

$('#undoBtn').addEventListener('click', async () => {
  const u = await Rojak.undoInfo();
  if (!u) return;
  if (!confirm(`Put everything back as it was just before the ${u.what}? Changes made since then will be lost.`)) return;
  try {
    await Rojak.undo();
    await refresh();
    toast('Done — your data is back as it was');
  } catch (err) {
    console.error(err);
    toast('Could not undo');
  }
});

$('#shotsBtn').addEventListener('click', async () => {
  if (!confirm('Delete the bank screenshots saved on this phone? Your reconciliations and their numbers stay. This cannot be undone.')) return;
  const n = await Rojak.deleteScreenshots();
  await refresh();
  toast(`${n} screenshot${n === 1 ? '' : 's'} deleted`);
});

/* ----- Memories photos: their own backup, restore and delete (core/photostore.js) ----- */
async function refreshPhotoInfo() {
  try { await Photos.load(); } catch { return; }
  const u = Photos.usage();
  $('#photoInfo').textContent = u.count
    ? `${u.count} memories photo${u.count > 1 ? 's' : ''} (about ${(u.bytes / 1024 / 1024).toFixed(1)} MB). Photos are backed up separately, so the backup above stays small.`
    : 'Memories photos are backed up separately, so the backup above stays small.';
  $('#photoWipeBtn').classList.toggle('hidden', !u.count);
}
// Saves a file: the share sheet on phones (save to Files / Drive), otherwise a download.
async function saveFile(blob, name, title) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; } catch (err) { if (err.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}
$('#photoBackupBtn').addEventListener('click', async () => {
  try {
    await Photos.load();
    if (!Photos.usage().count) return toast('No memories photos to back up yet');
    toast('Making the photo backup…');
    const { blob, name, count } = await Photos.backupFile();
    const how = await saveFile(blob, name, 'Rojak photos');
    if (how === 'downloaded') toast(`Photo backup downloaded (${count} photo${count > 1 ? 's' : ''})`);
  } catch (err) {
    console.error(err);
    toast('Could not make the photo backup');
  }
});
$('#photoRestoreFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    toast('Restoring photos…');
    const { added, skipped } = await Photos.restoreFile(file, (i, n) => { if (n > 3) toast(`Restoring photos… ${i} of ${n}`); });
    await Memories.reload();
    await refreshPhotoInfo();
    toast(`${added} photo${added === 1 ? '' : 's'} restored${skipped ? ` · ${skipped} already here` : ''}`);
  } catch (err) {
    console.error(err);
    toast(/not a|zip/i.test(err.message) ? `That file can't be restored: ${err.message}` : 'Could not restore the photos');
  }
});
$('#photoWipeBtn').addEventListener('click', async () => {
  const n = Photos.usage().count;
  if (!confirm(`Delete all ${n} memories photo${n === 1 ? '' : 's'} from Rojak? (They stay in your phone's gallery.)`)) return;
  if (!confirm('Are you really sure? This can\'t be undone — back up photos first if you might need them.')) return;
  try {
    const k = await Photos.removeAll();
    await Memories.reload();
    await refreshPhotoInfo();
    toast(`${k} photo${k === 1 ? '' : 's'} deleted`);
  } catch (err) {
    console.error(err);
    toast('Could not delete the photos');
  }
});

$('#wipeBtn').addEventListener('click', async () => {
  if (!confirm('Delete ALL your data in Rojak (Money, Fitness and every other module) from this phone? (Memories photos are kept: use "Delete all photos" for those.)')) return;
  if (!confirm('Are you really sure? Export a backup first if you might need it.')) return;
  try {
    await Rojak.deleteAll();
    await refresh();
    toast('All data deleted. You can still undo it from here.');
  } catch (err) {
    console.error(err);
    toast('Could not delete the data');
  }
});

/* ----- She waves and the cat swishes its tail ----- */
const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeOut = (x) => 1 - (1 - x) * (1 - x);
const anims = {};
// Runs step(t) every frame for `ms` milliseconds (t from 0 to 1); a new run of the same name replaces the old one.
function animate(name, ms, step) {
  cancelAnimationFrame(anims[name]);
  const start = performance.now();
  const frame = (now) => {
    const t = Math.min(1, (now - start) / ms);
    step(t * ms);
    if (t < 1) anims[name] = requestAnimationFrame(frame);
  };
  anims[name] = requestAnimationFrame(frame);
}
// Hand peeks up beside her shoulder (the elbow stays below the card edge), waves twice, goes down; then she blinks.
function wave() {
  if (reduceMotion()) return;
  const svg = $('#avatar svg');
  if (!svg) return;
  const lift = svg.querySelector('.arm-lift'), rock = svg.querySelector('.arm-wave');
  const open = svg.querySelector('.eyes-open'), shut = svg.querySelector('.eyes-shut');
  animate('wave', 1800, (ms) => {
    // How far up the hand is: 0 = hidden below the edge, 1 = up beside her shoulder.
    const up = ms < 250 ? easeOut(ms / 250) : ms < 1250 ? 1 : ms < 1500 ? 1 - easeOut((ms - 1250) / 250) : 0;
    const deg = ms >= 250 && ms < 1250 ? -12 * Math.sin(((ms - 250) / 500) * 2 * Math.PI) : 0;
    lift.setAttribute('transform', `translate(0 ${13 + (1 - up) * 32})`);
    rock.setAttribute('transform', `rotate(${deg.toFixed(2)} 90 95)`);
    const blink = ms >= 1550 && ms < 1720;
    open.setAttribute('display', blink ? 'none' : 'inline');
    shut.setAttribute('display', blink ? 'inline' : 'none');
  });
}
// The cat's tail swishes three times around its base.
function swish() {
  if (reduceMotion()) return;
  const tail = $('#cat .tail');
  if (!tail) return;
  animate('swish', 1500, (ms) => {
    const deg = ms < 1500 ? -22 * Math.sin((ms / 500) * 2 * Math.PI) * (1 - ms / 1700) : 0;
    tail.setAttribute('transform', `rotate(${deg.toFixed(2)} 3 70)`);
  });
}
function hello() { wave(); swish(); }
$('#avatar').addEventListener('click', wave);
$('#cat').addEventListener('click', swish);
// Opening the app again after switching away says hello again.
// (A new day also starts the water bottles at 0.)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { Water.checkDay(); hello(); } });

async function init() {
  const hair = hairForMonth(), cat = catForMonth();
  $('#avatar').innerHTML = avatarFigure(hair);
  $('#cat').innerHTML = catSVG(cat);
  setAvatarFavicon();
  $('#today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); // short, to leave room for the weather
  $('#hairNote').textContent = `This month: ${hair.name} hair and a ${cat.name} cat. They change every month.`;
  setTimeout(hello, 350);
  if (!init.weather) { init.weather = true; Weather.start(); Memories.start().then(refreshPhotoInfo); }
  await refresh();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  // When a new version of the app arrives, reload to use it (unless the restore sheet is open).
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller && !init.watching) {
    init.watching = true;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if ($('#sheet').classList.contains('hidden')) location.reload(); });
  }
}
init();
// Coming back to the home screen (e.g. from the money tracker) shows fresh numbers.
window.addEventListener('pageshow', (e) => { if (e.persisted) init(); });
