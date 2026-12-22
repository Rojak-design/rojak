/* Every day that counts for each category, from all its sources: calendar events (already worked out and saved as
   `entries`, see count.js), your own quick logs, and sessions in the Fitness module (read each time, never copied).
   Shared by Time Well Spent, the home screen card and linked habits, so they always agree. Nothing here saves. */
'use strict';

const TimeWell = (() => {
  const p2 = (n) => String(n).padStart(2, '0');
  const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  const usesFitness = (c) => c.sources.some((s) => s.type === 'fitness');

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

  return { prepare, days, active, today };
})();
