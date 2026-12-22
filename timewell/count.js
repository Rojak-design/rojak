/* Turns calendar events into days and hours per category. No screen and no saving here, so it's easy to check.

   Rules:
   - An event belongs to one category: the one linked to its colour, otherwise the one linked to its calendar.
   - A calendar can be linked without its all-day events (e.g. Runna, where those are planned runs, not done ones).
   - A day counts once for a category, however many events it has.
   - All-day events count each day they cover (up to today) and add no hours.
   - Timed events are split at midnight; each day's part counts once it's over.
   - Overlapping events in the same category aren't added up twice. */
'use strict';

const Count = (() => {
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const nextDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);

  function categoryOf(ev, cats) {
    return (ev.hex && cats.find((c) => c.sources.some((s) => s.type === 'color' && s.hex === ev.hex)))
      || cats.find((c) => c.sources.some((s) => s.type === 'calendar' && s.id === ev.cal && !(s.skipAllDay && ev.allDay))) || null;
  }

  // One entry per category per day: { id, date, catId, minutes }, from the day `from` (YYYY-MM-DD) until `now`.
  function tally(events, cats, from, now = new Date()) {
    const days = new Map(); // 'date|catId' → [[start, end], …] in ms
    const add = (date, cat, part) => {
      if (date < from) return;
      const k = `${date}|${cat.id}`;
      if (!days.has(k)) days.set(k, []);
      if (part) days.get(k).push(part);
    };
    const today = iso(now);
    for (const ev of events) {
      const cat = categoryOf(ev, cats);
      if (!cat) continue;
      if (ev.allDay) { // the end date is the day after the last one
        let d = day(ev.start), n = 0;
        do { if (iso(d) > today) break; add(iso(d), cat); d = nextDay(d); } while (iso(d) < ev.end && ++n < 3700);
        continue;
      }
      const end = new Date(ev.end);
      let s = new Date(ev.start);
      if (!(end >= s)) continue;
      do {
        const e = new Date(Math.min(end, nextDay(s)));
        if (e > now) break;
        add(iso(s), cat, [+s, +e]);
        s = e;
      } while (s < end);
    }
    return [...days].map(([id, parts]) => {
      let ms = 0, until = 0;
      for (const [s, e] of parts.sort((a, b) => a[0] - b[0])) { if (e > until) { ms += e - Math.max(s, until); until = e; } }
      const [date, catId] = id.split('|');
      return { id, date, catId, minutes: Math.round(ms / 60000) };
    }).sort((a, b) => a.id.localeCompare(b.id));
  }

  return { tally, iso };
})();
