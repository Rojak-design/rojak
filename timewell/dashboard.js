/* The dashboard: days (and hours) per category for a period, days per month for one category, and a month
   calendar with a dot per category. It only reads `state` and `fitness` (see app.js); plain HTML charts, so it works offline.
   Categories marked "days only" never show hours. */
'use strict';

const Dashboard = (() => {
  const p2 = (n) => String(n).padStart(2, '0');
  const PERIODS = { week: 'This week', month: 'This month', year: 'This year' };
  const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem('timewell:' + k); localStorage.setItem('timewell:' + k, v); } catch { /* not remembered */ } return null; };
  let days = []; // every day counted, from all sources (days.js)
  let period = PERIODS[pref('period')] ? pref('period') : 'month';
  let view = pref('view') === 'bars' ? 'bars' : 'donut';
  let picked = ''; // the slice tapped
  let trendId = pref('trend');
  let calMonth = ''; // 'YYYY-MM'
  let calDay = '';

  const monthName = (key, opts) => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString(undefined, opts);
  const addMonths = (key, n) => { const d = new Date(+key.slice(0, 4), +key.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; };
  // The first day of the current week (Monday), month or year.
  function startOf(kind) {
    const t = today();
    if (kind === 'year') return t.slice(0, 4) + '-01-01';
    if (kind === 'month') return t.slice(0, 7) + '-01';
    const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return Count.iso(d);
  }
  const total = (list) => ({ days: list.length, minutes: list.reduce((n, e) => n + e.minutes, 0) });
  const amount = (cat, t) => plural(t.days, 'day') + (!cat.daysOnly && t.minutes ? ` · ${hours(t.minutes)}` : '');

  function donutView() {
    const s = TimeWell.split(state, days, startOf(period), today());
    const sel = s.rows.find((r) => r.c.id === picked);
    if (!sel) picked = '';
    const note = s.out.map((c) => { const o = typeof c.noDonut === 'boolean' ? null : TimeWell.insideOf(c, state.categories); return `${c.name} (${amount(c, total(days.filter((d) => d.catId === c.id && d.date >= startOf(period))))}) is left out${o ? `: it's already in ${o.name}` : ''}.`; }).join(' ');
    return `<div class="donut-row${sel ? ' has-pick' : ''}">${TimeWell.donut(s).replace(`data-slice="${esc(picked)}"`, `data-slice="${esc(picked)}" data-on="1"`)}
      <div class="donut-list">${s.rows.map((r) => `<button type="button" data-pick="${esc(r.c.id)}" class="${r === sel ? 'on' : ''}" aria-pressed="${r === sel}">${dot(r.c.color)}<span>${esc(r.c.name)}</span><strong>${r.pct}%</strong></button>`).join('') || '<p class="muted small">Nothing counted yet.</p>'}</div></div>
      <p class="donut-tip small" aria-live="polite">${sel ? `<strong>${esc(sel.c.name)}</strong>: ${amount(sel.c, sel)}` : s.rows.length ? `<span class="muted">Tap a slice for its days. A day with two categories counts for both.</span>` : ''}</p>
      ${note ? `<p class="muted small">${esc(note)}</p>` : ''}`;
  }

  function compareCard(cats) {
    return `<section class="card"><div class="card-head"><h2>Days by category</h2><div class="switch" role="group" aria-label="Chart">${[['bars', 'Bars'], ['donut', 'Donut']].map(([k, t]) => `<button type="button" data-view="${k}" class="${k === view ? 'on' : ''}" aria-pressed="${k === view}">${t}</button>`).join('')}</div></div>
      <div class="seg" role="group" aria-label="Period">${Object.entries(PERIODS).map(([k, t]) => `<button type="button" data-period="${k}" class="${k === period ? 'on' : ''}" aria-pressed="${k === period}">${t}</button>`).join('')}</div>
      ${view === 'donut' ? donutView() : barsView(cats)}</section>`;
  }

  function barsView(cats) {
    const from = startOf(period), to = today();
    const rows = cats.map((c) => ({ c, ...total(days.filter((e) => e.catId === c.id && e.date >= from && e.date <= to)) }))
      .sort((a, b) => b.days - a.days || b.minutes - a.minutes);
    const max = Math.max(1, ...rows.map((r) => r.days));
    return `<div class="hbars">${rows.map((r) => `<div class="hbar"><div class="hbar-top"><span>${esc(r.c.name)}</span><span class="hbar-value"><strong>${plural(r.days, 'day')}</strong>${!r.c.daysOnly && r.minutes ? `<span class="muted"> · ${hours(r.minutes)}</span>` : ''}</span></div>
        <div class="hbar-track"><div style="width:${(r.days / max) * 100}%;background:${esc(r.c.color)}"></div></div></div>`).join('')}</div>`;
  }

  function trendCard(cats) {
    const cat = cats.find((c) => c.id === trendId) || cats[0];
    const now = today().slice(0, 7);
    const by = {};
    for (const e of days) if (e.catId === cat.id && e.date <= today()) (by[e.date.slice(0, 7)] = by[e.date.slice(0, 7)] || []).push(e);
    const cols = Array.from({ length: 12 }, (_, i) => { const key = addMonths(now, i - 11); return { key, ...total(by[key] || []) }; });
    const max = Math.max(1, ...cols.map((c) => c.days));
    const year = total(days.filter((e) => e.catId === cat.id && e.date >= startOf('year') && e.date <= today()));
    const avg = cols.slice(0, 11).reduce((n, c) => n + c.days, 0) / 11;
    return `<section class="card"><h2>Days per month</h2>
      <div class="chips" role="group" aria-label="Category">${cats.map((c) => `<button type="button" class="chip${c === cat ? ' on' : ''}" data-trend="${esc(c.id)}" aria-pressed="${c === cat}">${dot(c.color)}${esc(c.name)}</button>`).join('')}</div>
      <div class="vbars">${cols.map((c) => {
    const tip = `${monthName(c.key, { month: 'long', year: 'numeric' })}${c.key === now ? ' so far' : ''}: ${amount(cat, c)}`;
    return `<button type="button" class="vbar${c.key === now ? ' now' : ''}" data-tip="${esc(tip)}" aria-label="${esc(tip)}"><span class="vbar-plot"><span class="vbar-num">${c.days || ''}</span><span class="vbar-fill" style="height:${(c.days / max) * 100}px;background:${esc(cat.color)}"></span></span><span class="vbar-label">${esc(monthName(c.key, { month: 'narrow' }))}</span></button>`;
  }).join('')}</div>
      <p class="tip small" aria-live="polite">Tap a bar for details. This month is faded because it isn't over.</p>
      <p class="sum"><strong>${amount(cat, year)}</strong> this year · about <strong>${avg.toFixed(1).replace(/\.0$/, '')}</strong> a month <span class="muted small">(average of the past 11 full months)</span></p></section>`;
  }

  function calendarCard(cats) {
    const t = today(), now = t.slice(0, 7);
    const first = days.reduce((m, e) => (e.date < m ? e.date : m), t).slice(0, 7);
    if (!calMonth || calMonth > now) calMonth = now;
    if (calMonth < first) calMonth = first;
    if (calDay.slice(0, 7) !== calMonth) calDay = calMonth === now ? t : '';
    const y = +calMonth.slice(0, 4), m = +calMonth.slice(5, 7);
    const blanks = (new Date(y, m - 1, 1).getDay() + 6) % 7, count = new Date(y, m, 0).getDate();
    const on = (iso) => cats.map((c) => ({ c, e: days.find((x) => x.date === iso && x.catId === c.id) })).filter((x) => x.e);
    const long = (iso) => new Date(y, m - 1, +iso.slice(8)).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    let cells = '';
    for (let d = 1; d <= count; d++) {
      const iso = `${calMonth}-${p2(d)}`, list = iso <= t ? on(iso) : [];
      cells += `<button type="button" class="day${iso === t ? ' today' : ''}${iso === calDay ? ' sel' : ''}" data-day="${iso}" ${iso > t ? 'disabled' : ''} aria-label="${esc(`${long(iso)}: ${list.map((x) => x.c.name).join(', ') || 'nothing'}`)}"><span>${d}</span><span class="dots">${list.map((x) => dot(x.c.color)).join('')}</span></button>`;
    }
    const detail = calDay ? on(calDay) : null;
    return `<section class="card"><div class="cal-head"><button type="button" class="arrow" data-move="-1" aria-label="Month before" ${calMonth <= first ? 'disabled' : ''}>‹</button>
      <h2>${esc(monthName(calMonth, { month: 'long', year: 'numeric' }))}</h2><button type="button" class="arrow" data-move="1" aria-label="Next month" ${calMonth >= now ? 'disabled' : ''}>›</button></div>
      <div class="cal">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span class="dow">${x}</span>`).join('')}${'<span></span>'.repeat(blanks)}${cells}</div>
      <div class="day-detail" aria-live="polite">${detail ? `<strong>${esc(long(calDay))}</strong>${detail.length ? `<ul>${detail.map((x) => `<li>${dot(x.c.color)}<span>${esc(x.c.name)}</span>${!x.c.daysOnly && x.e.minutes ? `<span class="muted">${hours(x.e.minutes)}</span>` : ''}${x.e.fitness ? '<span class="muted small">· in Fitness</span>' : ''}${x.e.logs.map((l) => `<button type="button" class="mini-btn" data-unlog="${esc(l.id)}" aria-label="Remove the quick log for ${esc(x.c.name)}">Quick log ✕</button>`).join('')}</li>`).join('')}</ul>` : '<p class="muted small">Nothing counted.</p>'}` : '<span class="muted small">Tap a day to see what counted.</span>'}</div>
      <div class="legend">${cats.map((c) => `<span>${dot(c.color)}${esc(c.name)}</span>`).join('')}</div></section>`;
  }

  function render() {
    const el = $('#dashboard'), cats = TimeWell.active(state, days = TimeWell.days(state, fitness));
    el.innerHTML = cats.length ? compareCard(cats) + trendCard(cats) + calendarCard(cats) : '';
  }

  function start() {
    const el = $('#dashboard');
    const tip = (bar) => {
      el.querySelector('.tip').textContent = bar.dataset.tip;
      el.querySelectorAll('.vbar').forEach((x) => x.classList.toggle('sel', x === bar));
    };
    // After redrawing, the button that was pressed keeps the keyboard focus.
    const redraw = (sel) => { render(); const b = el.querySelector(sel); if (b) b.focus({ preventScroll: true }); };
    const pick = (id) => { picked = picked === id ? '' : id; redraw(`[data-pick="${CSS.escape(id)}"]`); };
    el.addEventListener('click', (e) => {
      const slice = e.target.closest('[data-slice]');
      if (slice) return pick(slice.dataset.slice);
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.period) { period = d.period; pref('period', period); redraw(`[data-period="${period}"]`); }
      else if (d.view) { view = d.view; pref('view', view); redraw(`[data-view="${view}"]`); }
      else if (d.pick) pick(d.pick);
      else if (d.trend) { trendId = d.trend; pref('trend', trendId); redraw(`[data-trend="${CSS.escape(trendId)}"]`); }
      else if (d.move) { calMonth = addMonths(calMonth, +d.move); redraw(`[data-move="${d.move}"]`); }
      else if (d.day) { calDay = d.day; redraw(`[data-day="${calDay}"]`); }
      else if (d.unlog) QuickLog.remove(d.unlog);
      else if (d.tip) tip(b);
    });
    el.addEventListener('pointerover', (e) => { const b = e.pointerType === 'mouse' && e.target.closest('.vbar'); if (b) tip(b); });
  }

  // Opens the calendar on a day, e.g. one just logged.
  function showDay(iso) { calMonth = iso.slice(0, 7); calDay = iso; render(); }

  return { render, start, showDay };
})();
