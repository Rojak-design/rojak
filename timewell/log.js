/* Quick-log: a day (and, if you like, hours) for something that isn't in your calendar. */
'use strict';

const QuickLog = (() => {
  function render() {
    $('#quicklog').innerHTML = state.categories.length ? `<section class="card"><h2>Quick log</h2>
      <p class="muted small">For things that aren't in your calendar.</p>
      <div class="chips">${state.categories.map((c) => `<button type="button" class="chip" data-log="${esc(c.id)}">${dot(c.color)}${esc(c.name)}</button>`).join('')}</div></section>` : '';
  }

  function form(catId) {
    const cat = state.categories.find((c) => c.id === catId);
    if (!cat) return;
    openSheet(`Log ${cat.name}`, `<form id="logForm">
      <label>Date<input type="date" id="lDate" value="${today()}" max="${today()}" required></label>
      ${cat.daysOnly ? '' : '<label>Hours (optional)<input id="lHours" inputmode="decimal" autocomplete="off" placeholder="e.g. 1.5"></label>'}
      <p class="problem hidden" id="logProblem" role="alert"></p>
      <button class="btn">Save</button></form>`);
    $('#logForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const say = (msg) => { $('#logProblem').textContent = msg; $('#logProblem').classList.remove('hidden'); };
      const date = $('#lDate').value, text = $('#lHours') ? $('#lHours').value.trim().replace(',', '.') : '';
      const h = text ? Number(text) : 0;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return say('Pick a date.');
      if (date > today()) return say('That day hasn\'t happened yet.');
      if (!(h >= 0 && h <= 24)) return say('Hours should be a number up to 24, e.g. 1.5');
      const before = TimeWell.days(state, fitness).some((d) => d.date === date && d.catId === cat.id);
      state.logs.push({ id: uid(), date, catId: cat.id, minutes: Math.round(h * 60) });
      await save();
      closeSheet();
      Dashboard.showDay(date);
      toast(before ? `Saved. That day already counted for ${cat.name}` : `${cat.name} logged`);
    });
  }

  async function remove(id) {
    const l = state.logs.find((x) => x.id === id);
    if (!l || !confirm('Remove this quick log?')) return;
    state.logs = state.logs.filter((x) => x !== l);
    await save();
    Dashboard.render();
    toast('Removed');
  }

  const start = () => $('#quicklog').addEventListener('click', (e) => { const b = e.target.closest('[data-log]'); if (b) form(b.dataset.log); });
  return { render, start, remove };
})();
