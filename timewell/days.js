/* Every day that counts for each category, from all its sources: calendar events (already worked out and saved as
   `entries`, see count.js), your own quick logs, and sessions in the Fitness module (read each time, never copied).
   Shared by Time Well Spent, the home screen card and linked habits, so they always agree. Nothing here saves. */
'use strict';

const TimeWell = (() => {
  const p2 = (n) => String(n).padStart(2, '0');
  const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const usesFitness = (c) => c.sources.some((s) => s.type === 'fitness');

  // Colours for categories. The first 12 are soft versions of Samsung Calendar's, in the same order as its picker.
  const SAMSUNG = [['Indigo', '#9aa5ec'], ['Red', '#f58c8c'], ['Pink', '#f8a3c4'], ['Orange', '#ffb774'], ['Yellow', '#ffd561'], ['Mint green', '#7ce0b6'],
    ['Green', '#a2d873'], ['Turquoise', '#7adbdf'], ['Light blue', '#a5cbfc'], ['Dark blue', '#7ba0ec'], ['Purple', '#c4a5fa'], ['Grey', '#c3c4c9']];
  const MORE = [['Peach', '#ffcdb5'], ['Rose', '#e098a8'], ['Orchid', '#e8a2e0'], ['Lilac', '#dccff8'], ['Slate', '#9db0c6'], ['Sky', '#c0e6f6'],
    ['Teal', '#79c2b6'], ['Sage', '#b4cca2'], ['Lime', '#d4e47c'], ['Sand', '#e4cea2'], ['Mocha', '#c8a48d'], ['Coral', '#f7a893']];
  const PALETTE = [...SAMSUNG, ...MORE].map((x) => x[1]);
  // Google's event colours → the matching soft colour, and the colours used before v125 → their soft version.
  const FROM_GOOGLE = { '#d50000': 1, '#e67c73': 2, '#f4511e': 3, '#f6bf26': 4, '#33b679': 5, '#0b8043': 6, '#039be5': 7, '#7986cb': 8, '#3f51b5': 9, '#8e24aa': 10, '#616161': 11 };
  const FROM_OLD = { '#e34948': 1, '#eb6834': 3, '#eda100': 4, '#7a9a01': 6, '#1a9e75': 5, '#0e9fb5': 7, '#2a78d6': 9, '#4a4fc4': 0, '#8b5bd6': 10, '#d6539b': 2, '#8a5a3c': 22, '#6b7785': 11 };
  // Gives categories still in an old colour a soft one: the colour of their events when they're linked to one event
  // colour, otherwise the soft version of what they had (or the next free one, so no two are the same).
  function soften(cats) {
    const linked = (c) => { const s = c.sources.filter((x) => x.type === 'color'); return s.length === 1 ? FROM_GOOGLE[s[0].hex] : undefined; };
    const old = cats.filter((c) => c.color in FROM_OLD), used = new Set(cats.filter((c) => !old.includes(c)).map((c) => c.color));
    const give = (c, i) => { c.color = used.has(PALETTE[i]) ? PALETTE.find((x) => !used.has(x)) || PALETTE[i] : PALETTE[i]; used.add(c.color); };
    const first = old.filter((c) => linked(c) !== undefined), rest = old.filter((c) => !first.includes(c));
    for (const c of first) give(c, linked(c));
    for (const c of rest) give(c, FROM_OLD[c.color]);
  }

  // Brings saved data (also from older versions and backups) up to date, in place.
  function prepare(data) {
    for (const k of ['categories', 'entries', 'logs']) if (!Array.isArray(data[k])) data[k] = [];
    data.settings = Object.assign({ clientId: '', connectedAt: null, syncedAt: null }, data.settings);
    // Before v122 a category had one link, `source`.
    for (const c of data.categories) { if (!Array.isArray(c.sources)) c.sources = c.source ? [c.source] : []; delete c.source; }
    // Workout counts Fitness sessions from the start; done once, so it can be unticked.
    if (!data.settings.fitnessAdded) {
      const w = data.categories.find((c) => /^work[ -]?outs?$/i.test(c.name));
      if (w && !usesFitness(w)) w.sources.push({ type: 'fitness', name: 'Fitness sessions' });
      data.settings.fitnessAdded = true;
    }
    if (!data.settings.softColours) { soften(data.categories); data.settings.softColours = true; }
    return data;
  }

  // One item per category per day up to today: { date, catId, minutes, logs, fitness }.
  // A day counts once however many sources it has. Calendar and quick-log hours add up; Fitness doesn't know how
  // long sessions took, so it only adds the day.
  function days(data, fitness) {
    const t = today(), out = new Map();
    const at = (date, catId) => {
      const k = `${date}|${catId}`;
      if (!out.has(k)) out.set(k, { date, catId, minutes: 0, logs: [], fitness: false });
      return out.get(k);
    };
    const ids = new Set(data.categories.map((c) => c.id));
    const ok = (x) => x && isDay(x.date) && x.date <= t;
    for (const e of data.entries) if (ok(e) && ids.has(e.catId)) at(e.date, e.catId).minutes += e.minutes || 0;
    for (const l of data.logs) if (ok(l) && ids.has(l.catId)) { const d = at(l.date, l.catId); d.minutes += l.minutes || 0; d.logs.push(l); }
    for (const c of data.categories) if (usesFitness(c)) for (const a of (fitness && fitness.activities) || []) if (ok(a)) at(a.date, c.id).fitness = true;
    return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  // The categories worth showing: linked to something, or with days counted.
  const active = (data, list) => data.categories.filter((c) => c.sources.length || list.some((d) => d.catId === c.id));

  /* ----- The donut: how the counted days split between categories (dashboard and home card) ----- */
  const keyOf = (s) => (s.type === 'color' ? 'c' + s.hex : s.type === 'calendar' ? 'k' + s.id : s.type);
  // The category that already holds everything this one counts (Running, when Workout counts Runna and more).
  function insideOf(c, cats) {
    const mine = c.sources.map(keyOf);
    return mine.length ? cats.find((o) => o !== c && o.sources.length > mine.length && mine.every((k) => o.sources.some((s) => keyOf(s) === k))) || null : null;
  }
  // Slices have to add up to one whole, so a category inside another is left out unless you chose otherwise.
  const leftOut = (c, cats) => (typeof c.noDonut === 'boolean' ? c.noDonut : !!insideOf(c, cats));
  // { rows: [{ c, days, minutes, pct }] (most first, none empty), total, out: [categories left out] }
  function split(data, list, from, to) {
    const cats = active(data, list), rows = [], out = [];
    for (const c of cats) {
      const mine = list.filter((d) => d.catId === c.id && d.date >= from && d.date <= to);
      if (!mine.length) continue;
      if (leftOut(c, data.categories)) out.push(c);
      else rows.push({ c, days: mine.length, minutes: mine.reduce((n, d) => n + d.minutes, 0) });
    }
    rows.sort((a, b) => b.days - a.days || b.minutes - a.minutes);
    const total = rows.reduce((n, r) => n + r.days, 0);
    // Whole percentages that add up to 100: rounded down, then the biggest remainders get the rest.
    for (const r of rows) { r.exact = (r.days / total) * 100; r.pct = Math.floor(r.exact); }
    let rest = 100 - rows.reduce((n, r) => n + r.pct, 0);
    for (const r of [...rows].sort((a, b) => (b.exact - b.pct) - (a.exact - a.pct))) if (rest-- > 0) r.pct++;
    return { rows, total, out };
  }
  const attr = (s) => String(s).replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));
  function donut({ rows, total }) {
    let at = 0;
    const gap = rows.length > 1 ? 0.8 : 0;
    const ring = (stroke, rest = '') => `<circle cx="50" cy="50" r="40" fill="none" stroke="${attr(stroke)}" stroke-width="17" pathLength="100" ${rest}/>`;
    const slices = rows.map((r) => {
      const len = Math.max(0.4, r.exact - gap);
      const s = ring(r.c.color, `class="slice" data-slice="${attr(r.c.id)}" stroke-dasharray="${len.toFixed(3)} ${(100 - len).toFixed(3)}" stroke-dashoffset="${(-at).toFixed(3)}" transform="rotate(-90 50 50)"`);
      at += r.exact;
      return s;
    }).join('');
    const label = rows.length ? rows.map((r) => `${r.c.name} ${r.days} ${r.days === 1 ? 'day' : 'days'}, ${r.pct}%`).join('; ') : 'Nothing counted yet';
    return `<svg class="donut" viewBox="0 0 100 100" role="img" aria-label="${attr(label)}">${slices || ring('rgba(128,128,128,.25)')}<text x="50" y="52" text-anchor="middle" class="donut-num">${total}</text><text x="50" y="64" text-anchor="middle" class="donut-word">${total === 1 ? 'day' : 'days'}</text></svg>`;
  }

  return { insideOf, leftOut, split, donut, SAMSUNG, MORE, PALETTE, prepare, days, active, today };
})();
