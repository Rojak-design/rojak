/* Fitness — reading screenshots (Garmin Connect, Whoop) to fill in the calendar and a day's recovery.

   Everything happens on this phone: the screenshots are read with the same bundled reader as the money tracker
   (Tesseract.js in ../money/ocr, loaded the first time it's needed) and are never saved. Several screenshots can be
   picked at once; what they show is put together and opens in a form to check before saving.

   What is read:
     Garmin Connect  All Activities list               each activity's name, date and time → the calendar
                     Today's Activity card             each activity's name (today) → the calendar
     Hyrox           race result                       finish, running, functional, Roxzone, avg pace / run, percentile,
                                                       rankings, location, division, age group → Records
     Whoop           Today's Activities (home screen)  each activity's name and start time → the calendar
                     Personal Records (Running)        fastest 5K, 10K, half marathon, marathon with dates
                     At a Glance and other day pages   resting heart rate, HRV, Body Battery, sleep score
     Whoop           recovery and sleep pages          recovery %, HRV, resting heart rate, sleep performance,
                                                       hours of sleep (Last Night's Sleep) */
'use strict';

/* ---------- Reading the text in a screenshot ---------- */
let ocrWorker = null, ocrProgress = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}
async function getOcr() {
  if (ocrWorker) return ocrWorker;
  if (!window.Tesseract) await loadScript('../money/ocr/tesseract.min.js');
  ocrWorker = await Tesseract.createWorker('eng', 1 /* LSTM only */, {
    workerPath: '../money/ocr/worker.min.js', corePath: '../money/ocr/core', langPath: '../money/ocr/lang', gzip: true, workerBlobURL: false,
    logger: (m) => { if (ocrProgress && m.status === 'recognizing text') ocrProgress(m.progress); }
  });
  return ocrWorker;
}

// Greyscale; dark screens are flipped to dark text on white, and grey card backgrounds made white, which the
// reader handles much better.
async function prepImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, 1440 / img.width);
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, c.width, c.height);
  const color = document.createElement('canvas');
  color.width = Math.max(1, Math.round(c.width / 4)); color.height = Math.max(1, Math.round(c.height / 4));
  color.getContext('2d').drawImage(img, 0, 0, color.width, color.height);
  const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
  const dark = sum / (a.length / 4) < 110;
  for (let i = 0; i < a.length; i += 4) {
    let y = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    if (dark) y = 255 - y;
    y = y < 165 ? Math.max(0, (y - 40) * 1.6) : 255;
    a[i] = a[i + 1] = a[i + 2] = Math.min(255, y);
  }
  g.putImageData(d, 0, 0);
  return { canvas: c, url, color, img };
}

// The text of a screenshot as lines, each with its position and words.
async function readShot(canvas) {
  const W = await getOcr();
  await W.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1', tessedit_char_whitelist: '' });
  const r = await W.recognize(canvas, {}, { text: true, blocks: true });
  const lines = [];
  const box = (b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
  for (const bl of r.data.blocks || []) for (const pa of bl.paragraphs) for (const ln of pa.lines) {
    const text = ln.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    lines.push(Object.assign({ text, words: ln.words.map((w) => Object.assign({ text: w.text.trim() }, box(w.bbox))).filter((w) => w.text) }, box(ln.bbox)));
  }
  lines.sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
  return { canvas, lines, text: lines.map((l) => l.text).join('\n'), W: canvas.width };
}

// Letters a big bold number is sometimes read as ("44" → "4h", "Lh" or "4a" in Whoop's font).
const LOOKALIKE = { h: '4', A: '4', L: '4', a: '4', l: '1', I: '1', i: '1', '|': '1', O: '0', o: '0', S: '5', s: '5', B: '8', Z: '2', z: '2', b: '6', g: '9', q: '9' };
// Reads the number in one part of the screenshot again, enlarged (big, thin or bold numbers such as Whoop's are
// often missed when the whole screenshot is read). It's read at two sizes, as digits only and as any text with
// look-alike letters turned into digits — each works for different numbers ("111" as digits at 3×, "44" as text at
// 2×) — and the reading with the most digits is kept. Returns the first line.
async function readNumberAt(shot, x0, y0, x1, y1, allow = '0123456789.,:%') {
  const c = shot.canvas;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(c.width, Math.round(x1)); y1 = Math.min(c.height, Math.round(y1));
  if (x1 - x0 < 8 || y1 - y0 < 8) return '';
  const W = await getOcr();
  const digits = (t) => t.replace(/\D/g, '').length;
  let best = '';
  for (const [K, wl] of [[3, allow], [2, allow], [2, ''], [3, '']]) {
    const PAD = 40;
    const crop = document.createElement('canvas');
    crop.width = (x1 - x0) * K + PAD * 2; crop.height = (y1 - y0) * K + PAD * 2;
    const g = crop.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, crop.width, crop.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, x0, y0, x1 - x0, y1 - y0, PAD, PAD, (x1 - x0) * K, (y1 - y0) * K);
    await W.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: wl });
    const r = await W.recognize(crop);
    let txt = (r.data.text.split('\n').map((x) => x.trim()).find(Boolean) || '').replace(/[.,]+$/, '');
    // As any text: only the first word, with look-alike letters as digits ("4h" → "44"); kept only if it's a number.
    if (!wl) { txt = (txt.split(/\s+/)[0] || '').replace(/[hALalIi|OoSsBZzbgq]/g, (ch) => LOOKALIKE[ch]); if (!/^\d+(?:[.,:]\d+)?%?$/.test(txt)) txt = ''; }
    if (digits(txt) > digits(best)) best = txt;
  }
  return best;
}

/* ---------- Small helpers ---------- */
const NUM = /^[+-]?\d+(?:[.,]\d+)?%?$/;
const toNum = (s) => (s == null ? null : parseFloat(String(s).replace(',', '.')));
// "28:32.8" → 1712.8 s, "1:41:15.1" → 6075.1 s (rounded only once everything is added up).
function clockSec(s) {
  const m = String(s).replace(',', '.').match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?(?:\.(\d))?$/);
  if (!m) return null;
  const t = m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
  return t + (m[4] ? +m[4] / 10 : 0);
}
// The first number in a piece of text (e.g. "111 ▲" → 111, "65%" → 65, "7:12" → as hours when asked).
function firstNumber(s, asHours) {
  const t = String(s || '');
  if (asHours) {
    let m = t.match(/(\d{1,2})\s*[:h]\s*(\d{1,2})/);
    if (m) return +m[1] + +m[2] / 60;
  }
  const m = t.match(/\d+(?:[.,]\d+)?/);
  return m ? toNum(m[0]) : null;
}
// A line without the icons read as letters before it ("»~7 Warm Up" → "Warm Up"), and common misreadings fixed
// ("Al." → "A1.", "IRM" → "1RM").
// An icon read as a digit touches it ("»~7 Warm Up"); a real number has a space before it ("® 4 sets of 3 reps").
const cleanLine = (s) => s.replace(/^[^A-Za-z0-9\s]+\s+(?=[A-Z][0-9]?[.,)]\s)/, '').replace(/^[^A-Za-z0-9\s(+@-]+\d?\s*(?=[A-Za-z]|\d+\s+(?:alternating|sets|rounds))/, '').replace(/^[^A-Za-z0-9(+@-]+/, '')
  .replace(/^([A-Z])[lI|]([.)])/, '$11$2').replace(/\bIRM\b/g, '1RM').replace(/\s+[@®©]$/, '').replace(/\s+/g, ' ').trim();
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// A date written in a workout screenshot ("Thu, Nov 13", "13 Nov 2026", "November 13, 2026", "Yesterday").
function findDate(text) {
  if (/\byesterday\b/i.test(text)) { const d = new Date(); d.setDate(d.getDate() - 1); return isoDay(d); }
  if (/\btoday\b/i.test(text)) return today();
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  let m = text.match(new RegExp(`\\b(\\d{1,2})\\s+${mon}(?:\\s+(\\d{4}))?(?!\\s*[—–-])`, 'i'));
  let day, month, year;
  if (m) { day = +m[1]; month = MONTHS.indexOf(m[2].toLowerCase()); year = m[3] ? +m[3] : null; }
  else if ((m = text.match(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`, 'i')))) { month = MONTHS.indexOf(m[1].toLowerCase()); day = +m[2]; year = m[3] ? +m[3] : null; }
  else return null;
  if (!(day >= 1 && day <= 31) || month < 0) return null;
  const now = new Date();
  if (!year) { year = now.getFullYear(); if (new Date(year, month, day) > now) year--; }
  return isoDay(new Date(year, month, day));
}

/* ---------- Garmin Connect: All Activities list ---------- */
// The line under an activity's name: "11 Nov @ 19:19", "9 Nov 2025 @ 18:40", "Today @ 07:05" (the @ is sometimes
// read as ® or ©).
const WHEN = /^(?:(\d{1,2})\s+([A-Za-z]{3,5})\.?(?:\s+(\d{4}))?|(today|yesterday))\s*[@®©Q]?\s*(\d{1,2})[:.](\d{2})\b/i;
// Each activity: { date, time, name }. The name is the line above its date. Only the words lined up with the date
// are kept: the activity's icon to their left is often read as letters ("ES Weightlifting"), and the duration or
// distance is at the right ("44:34", "8.00 km").
function parseActivityList(shot) {
  const out = [];
  const L = shot.lines;
  for (let i = 1; i < L.length; i++) {
    const ws = L[i].words;
    let k = 0, m = null;
    for (; k < Math.min(3, ws.length); k++) if ((m = ws.slice(k).map((w) => w.text).join(' ').match(WHEN))) break;
    if (!m) continue;
    const date = m[4] ? findDate(m[4]) : findDate(`${m[1]} ${m[2]}${m[3] ? ' ' + m[3] : ''}`);
    if (!date) continue;
    const colX = ws[k].x0, h = L[i].y1 - L[i].y0;
    // The nearest line above with words in the date's column.
    let name = '';
    for (let j = i - 1; j >= 0 && L[i].y0 - L[j].y1 < h * 4; j--) {
      const words = L[j].words.filter((w) => w.x0 >= colX - h && w.x0 < shot.W * 0.72).map((w) => w.text);
      name = cleanLine(words.join(' ')).replace(/\s+[\d:.,]+\s*(km|mi|m|kcal)?\s*$/i, '').trim();
      if (/[A-Za-z]{2,}/.test(name)) break;
    }
    if (!/[A-Za-z]{2,}/.test(name) || WHEN.test(name) || /\bactivities\b|^search$/i.test(name)) continue;
    out.push({ date, time: `${pad(+m[5])}:${m[6]}`, name });
  }
  return out;
}

/* ---------- Garmin Connect: Personal Records (Running) ---------- */
// "5K" (often read as "SK") with its time, and the date on the line under it; the time is on either line.
const PR_LABELS = [['half', /\bhalf\s*marathon\b/i], ['full', /\bmarathon\b/i], ['10k', /\b1[0O]\s*K\b/], ['5k', /\b[5S]\s*K\b/]];
const CLOCK = /(\d{1,2}:\d{2}(?::\d{2})?)(?!.*\d:\d)/;
function parseRecords(shot) {
  const L = shot.lines.map((l) => l.text);
  const out = [];
  for (let i = 0; i < L.length; i++) {
    const hit = PR_LABELS.find(([, re]) => re.test(L[i]));
    if (!hit || out.some((r) => r.distance === hit[0])) continue;
    const next = L[i + 1] || '';
    const tm = (L[i].match(CLOCK) || next.match(CLOCK) || [])[1];
    const date = findDate(next.replace(CLOCK, '')) || findDate(L[i].replace(CLOCK, ''));
    const timeSec = tm ? Math.round(clockSec(tm)) : null;
    if (!timeSec || !date) continue;
    out.push({ distance: hit[0], timeSec, date });
  }
  return out;
}

/* ---------- Garmin Connect: Today's Activity card ---------- */
// "Today's Activity" (or "Yesterday's"): each activity's name, with its distance / time on the line under it. No time
// of day is shown.
// The day a screen is for: a date in its heading ("SAT, NOV 28"), "Yesterday", or today.
function shotDate(shot) {
  const top = shot.lines.filter((l) => l.y0 < shot.canvas.height * 0.12);
  const dated = top.filter((l) => /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(l.text)).map((l) => findDate(l.text)).find(Boolean);
  if (dated) return dated;
  return top.some((l) => /\byesterday\b/i.test(l.text)) ? findDate('yesterday') : today();
}

/* ---------- Whoop: Today's Activities (home screen) ---------- */
// Each row: an icon and strain on the left, the activity's name in the middle ("RUNNING"), its start and end times on
// the right (7:41 over 8:40). The reader splits rows unevenly, so they're put together by position. Sleep and naps
// aren't workouts and are left out.
function parseWhoopActivities(shot) {
  const L = shot.lines, W = shot.W;
  const top = L.findIndex((l) => /ACTIVITIES/.test(l.text) && !/ADD|START/.test(l.text));
  if (top < 0) return [];
  const endI = L.findIndex((l, i) => i > top && /\b(ADD|START)\s+ACTIVITY\b/i.test(l.text));
  const yA = L[top].y1, yB = endI > 0 ? L[endI].y0 : Infinity;
  const words = L.flatMap((l) => l.words).filter((w) => w.y0 >= yA && w.y1 <= yB);
  const times = words.filter((w) => w.x0 > W * 0.68 && /^\d{1,2}:\d{2}$/.test(w.text));
  const names = words.filter((w) => w.x0 >= W * 0.3 && w.x0 < W * 0.72 && /^[A-Z][A-Za-z'&-]{2,}$/.test(w.text)).sort((p, q) => p.y0 - q.y0 || p.x0 - q.x0);
  const cy = (w) => (w.y0 + w.y1) / 2;
  const rows = [];
  for (const w of names) {
    const r = rows.find((x) => Math.abs(cy(x[0]) - cy(w)) < (w.y1 - w.y0) * 0.8);
    if (r) r.push(w); else rows.push([w]);
  }
  const date = shotDate(shot), out = [];
  for (const r of rows) {
    const name = r.sort((p, q) => p.x0 - q.x0).map((w) => w.text).join(' ');
    if (/^(sleep|nap)$/i.test(name)) continue;
    const h = r[0].y1 - r[0].y0, c = cy(r[0]);
    // Its start: the upper of the times beside it.
    const start = times.filter((t) => Math.abs(cy(t) - c) < h * 2.2).sort((p, q) => p.y0 - q.y0)[0];
    const m = start && start.text.match(/^(\d{1,2}):(\d{2})$/);
    out.push({ date, time: m ? `${pad(+m[1])}:${m[2]}` : null, name: name.charAt(0) + name.slice(1).toLowerCase(), source: 'Whoop' });
  }
  return out;
}

function parseTodayCard(shot) {
  const L = shot.lines.map((l) => cleanLine(l.text));
  const h = L.findIndex((x) => /\b(today|yesterday).?s\s+activit/i.test(x));
  if (h < 0) return [];
  const date = /yesterday/i.test(L[h]) ? findDate('yesterday') : today();
  const out = [];
  for (let i = h + 1; i < L.length - 1; i++) {
    if (/[A-Za-z]{3,}/.test(L[i]) && !/\d/.test(L[i]) && /\d/.test(L[i + 1]) && !/\bactivit/i.test(L[i])) out.push({ date, time: null, name: L[i] });
  }
  return out;
}

/* ---------- What kind of screenshot is it? ---------- */
/* ---------- Hyrox race result ---------- */
// The subtitle line scrolls sideways, so the city can be cut off at the start ("japore", "umpur"): completed from the
// cities that host Hyrox when it's the end of one of them.
const HX_CITIES = ['Singapore', 'Kuala Lumpur', 'Jakarta', 'Bangkok', 'Taipei', 'Hong Kong', 'Manila', 'Shanghai', 'Beijing', 'Shenzhen', 'Guangzhou',
  'Seoul', 'Incheon', 'Tokyo', 'Yokohama', 'Osaka', 'Mumbai', 'Delhi', 'Bengaluru', 'Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Auckland', 'Dubai',
  'Abu Dhabi', 'Doha', 'Riyadh', 'Jeddah', 'Cape Town', 'Johannesburg', 'London', 'Manchester', 'Birmingham', 'Glasgow', 'Dublin', 'Paris',
  'Lyon', 'Nice', 'Amsterdam', 'Rotterdam', 'Utrecht', 'Maastricht', 'Brussels', 'Berlin', 'Hamburg', 'Cologne', 'Köln', 'Frankfurt', 'Munich',
  'München', 'Stuttgart', 'Düsseldorf', 'Hannover', 'Leipzig', 'Karlsruhe', 'Vienna', 'Wien', 'Zurich', 'Geneva', 'Milan', 'Rome', 'Turin',
  'Madrid', 'Barcelona', 'Valencia', 'Malaga', 'Lisbon', 'Porto', 'Copenhagen', 'Stockholm', 'Oslo', 'Helsinki', 'Warsaw', 'Gdansk', 'Poznan',
  'Prague', 'Budapest', 'Istanbul', 'New York', 'Chicago', 'Dallas', 'Houston', 'Austin', 'Miami', 'Atlanta', 'Boston', 'Washington DC',
  'Los Angeles', 'Anaheim', 'San Diego', 'Phoenix', 'Denver', 'Seattle', 'Toronto', 'Vancouver', 'Montreal', 'Mexico City', 'Monterrey',
  'Sao Paulo', 'Rio de Janeiro', 'Buenos Aires', 'Santiago', 'Bogota', 'Lima'];
function hxCity(loc) {
  loc = loc.replace(/[^A-Za-zÀ-ÿ.'\s-]+.*$/, '').trim();
  const l = loc.toLowerCase();
  const same = HX_CITIES.find((c) => c.toLowerCase() === l);
  if (same) return same;
  for (const tail of [l, l.slice(1)]) {
    const hit = tail.length >= 4 ? HX_CITIES.filter((c) => c.toLowerCase().endsWith(tail)) : [];
    if (hit.length === 1) return hit[0];
  }
  return loc.charAt(0).toUpperCase() + loc.slice(1);
}

// Any text in one part of the screenshot, read again enlarged (e.g. "#OV 18 · #AG 10" on a coloured badge).
// From the original picture in grey (not the black-and-white one): dark text on a light badge stays dark on light.
async function readTextAt(shot, x0, y0, x1, y1) {
  const c = shot.canvas;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(c.width, Math.round(x1)); y1 = Math.min(c.height, Math.round(y1));
  if (x1 - x0 < 8 || y1 - y0 < 8) return '';
  const src = shot.img || c, sc = shot.img ? c.width / shot.img.width : 1;
  const W = await getOcr(), K = 3, PAD = 30, crop = document.createElement('canvas');
  crop.width = (x1 - x0) * K + PAD * 2; crop.height = (y1 - y0) * K + PAD * 2;
  const g = crop.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, crop.width, crop.height);
  g.drawImage(src, x0 / sc, y0 / sc, (x1 - x0) / sc, (y1 - y0) / sc, PAD, PAD, (x1 - x0) * K, (y1 - y0) * K);
  if (shot.img) {
    const d = g.getImageData(0, 0, crop.width, crop.height), a = d.data;
    for (let i = 0; i < a.length; i += 4) a[i] = a[i + 1] = a[i + 2] = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    g.putImageData(d, 0, 0);
  }
  await W.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  return (await W.recognize(crop)).data.text;
}
// Finish time; Running, Functional, Roxzone; Avg pace, Avg run, Percentile (each value under its label); "#OV 18 · #AG 10";
// and "Kuala Lumpur · Doubles Women · 30-34" under the title. No date is shown.
async function parseHyroxResult(shot) {
  const L = shot.lines, v = {};
  const fi = L.findIndex((l) => /finish\s*time/i.test(l.text));
  if (fi >= 0) { const l = L.slice(fi + 1, fi + 3).find((x) => /\d{1,2}:\d{2}/.test(x.text)); if (l) v.finishSec = Math.round(clockSec(l.text.match(/\d{1,2}:\d{2}(?::\d{2})?/)[0])); }
  // A row of labels with their values in the line below, each under its label.
  const LABELS = [['runningSec', /^RUNNING$/], ['functionalSec', /^FUNCTIONAL$/], ['roxzoneSec', /^ROXZONE$/], ['avgPaceSec', /^PACE$/], ['avgRunSec', /^RUN$/], ['percentile', /^PERCENTILE$/]];
  L.forEach((l, i) => {
    const heads = l.words.map((w) => ({ w, k: (LABELS.find(([, re]) => re.test(w.text.toUpperCase())) || [])[0] })).filter((x) => x.k);
    if (!heads.length || !L[i + 1]) return;
    // A label's middle: "AVG PACE" counts from "AVG".
    const mid = (x) => { const j = l.words.indexOf(x.w), prev = l.words[j - 1]; const left = prev && /^AVG$/i.test(prev.text) ? prev.x0 : x.w.x0; return (left + x.w.x1) / 2; };
    const got = {};
    for (const w of L[i + 1].words) {
      const c = (w.x0 + w.x1) / 2, h = heads.reduce((a, b) => (Math.abs(mid(b) - c) < Math.abs(mid(a) - c) ? b : a));
      (got[h.k] || (got[h.k] = [])).push(w.text);
    }
    for (const [k, parts] of Object.entries(got)) {
      const t = parts.join(' ');
      if (k === 'percentile') { const m = t.match(/(\d+(?:[.,]\d+)?)\s*%/); if (m) v.percentile = toNum(m[1]); }
      else { const m = t.match(/\d{1,2}:\d{2}(?::\d{2})?/); if (m) v[k] = Math.round(clockSec(m[0])); }
    }
  });
  // Rankings: in the text, or on the badge under the finish time.
  let rk = shot.text;
  if (!(/OV\s*\W{0,3}\d/.test(rk) && /AG\s*\W{0,3}\d/.test(rk)) && fi >= 0) {
    const fl = L.slice(fi + 1, fi + 3).find((x) => /\d{1,2}:\d{2}/.test(x.text)) || L[fi];
    const next = L.find((x) => x.y0 > fl.y1 + 4);
    rk = await readTextAt(shot, shot.W * 0.15, fl.y1, shot.W * 0.85, next ? next.y0 : fl.y1 + (fl.y1 - fl.y0) * 1.5);
  }
  const ov = rk.match(/OV\s*[^\dA-Za-z]{0,3}\s*(\d{1,5})(?![A-Za-z\d])/), ag = rk.match(/AG\s*[^\dA-Za-z]{0,3}\s*(\d{1,5})(?![A-Za-z\d])/);
  if (ov) v.rankOverall = +ov[1];
  if (ag) v.rankAge = +ag[1];
  if (v.rankOverall != null && v.rankAge != null && v.rankAge > v.rankOverall) delete v.rankOverall;
  // Under the title: "Kuala Lumpur · Doubles Women · 30-34" — separators can be read as "-", "*" or "|", and the line can
  // wrap. The category is found by its words, the location is what comes before it, the age group what comes after.
  const CAT = /\b(?:(?:pro|open)\s+)?(?:doubles|relay|open|pro)\s+(?:women|men|mixed)\b|\bmixed\s+doubles\b/i;
  // The category may itself wrap ("… Doubles" / "Mixed · 35-39").
  const wrapped = (i) => L[i + 1] && /\b(open|pro|doubles|relay|mixed)\W*$/i.test(L[i].text) && CAT.test(L[i].text.replace(/\W*$/, '') + ' ' + L[i + 1].text.replace(/^\W+/, ''));
  const ci = L.findIndex((l, i) => CAT.test(l.text) || wrapped(i));
  if (ci >= 0) {
    const ti = L.findIndex((l) => /race\s*result/i.test(l.text));
    const before = ci - 1 > ti && ti >= 0 ? L[ci - 1].text + ' · ' : '';
    const after = !CAT.test(L[ci].text) ? ' ' + L[ci + 1].text.replace(/^\W+/, '')
      : L[ci + 1] && !/races|finish/i.test(L[ci + 1].text) && L[ci + 1].y0 - L[ci].y1 < (L[ci].y1 - L[ci].y0) * 1.5 ? ' · ' + L[ci + 1].text : '';
    const line = before + (CAT.test(L[ci].text) ? L[ci].text : L[ci].text.replace(/\W*$/, '')) + after;
    const m = line.match(CAT);
    v.category = m[0].replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\b(Women|Men|Mixed|Doubles|Relay|Open|Pro)\b/g, (w) => w);
    v.division = /mixed/i.test(m[0]) && /doubles/i.test(m[0]) ? 'mixed' : (m[0].match(/\b(doubles|relay|pro|open)\b/i)[1] || 'open').toLowerCase();
    if (/^\s*pro\b/i.test(m[0]) && !/doubles|relay/i.test(m[0])) v.division = 'pro';
    const rest = line.slice(line.indexOf(m[0]) + m[0].length);
    const age = rest.match(/\b(\d{2})\s*[-–]\s*(\d{2})\b|\b(\d{2})\s*\+/);
    if (age) v.ageGroup = age[3] ? `${age[3]}+` : `${age[1]}-${age[2]}`;
    const loc = line.slice(0, line.indexOf(m[0])).split(/\s+[-·•*|]\s+|\s*[·•*|]\s*/).map((x) => x.replace(/^[^A-Za-z]+/, '').replace(/^[A-Z]{1,2}\s+(?=[A-Z][a-z])/, '').trim()).filter((x) => /[A-Za-z]{3,}/.test(x))[0];
    if (loc) v.location = hxCity(loc);
    // The race date at the end: "29 Nov 26", "1 Mar 26" (two-digit year) or "21 Mar" (no year: the latest one past).
    const dm = rest.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}|\d{2})(?!\d))?/i);
    if (dm) {
      const day = +dm[1], mon = MONTHS.indexOf(dm[2].toLowerCase());
      let year = dm[3] ? +dm[3] : null;
      if (year != null && year < 100) year += 2000;
      if (year == null) { const now = new Date(); year = now.getFullYear(); if (new Date(year, mon, day) > now) year--; }
      const d = new Date(year, mon, day);
      if (day >= 1 && day <= 31 && d.getMonth() === mon) v.date = isoDay(d);
    }
  }
  // The athletes: each name ("Shana Lim") has its age group and races under it ("30-34 · 6 races").
  const NAME = /^(?:[A-Z]{1,3}\s+)?([A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){1,3})$/;
  const end = L.findIndex((l) => /races?\s+together|finish\s*time/i.test(l.text));
  const names = [];
  for (let i = 0; i < (end > 0 ? end : L.length) - 1; i++) {
    const t = L[i].text.replace(/\s+(?:PB|PE)\s*\d.*$/i, '').replace(/\s+[^A-Za-z]+$/, '').trim();
    const m = t.match(NAME);
    if (m && /\b\d{2}\s*[-–]\s*\d{2}\b|\d+\s+races?\b/i.test(L[i + 1].text) && !/race result|search/i.test(t)) names.push(m[1]);
  }
  if (names.length) v.athletes = [...new Set(names)];
  return v;
}

function detect(shot) {
  const t = shot.text;
  // Whoop's home screen: its activities go on the calendar.
  if (/ACTIVITIES/.test(t) && /\b(ADD|START)\s+ACTIVITY\b|\bRECOVERY\b.*\bSTRAIN\b/.test(t)) { shot.acts = parseWhoopActivities(shot); if (shot.acts.length) return 'whoopList'; }
  if (/WH\W?OO\W?P|HEART RATE VARIABILITY|SLEEP PERFORMANCE|HOURS\s+OF\s+SLEEP|LAST NIGHT.?S SLEEP|DAY STRAIN|^\W*STRAIN\W*$/im.test(t)) return 'whoop';
  if (/finish\s*time/i.test(t) && /roxzone/i.test(t)) return 'hyroxResult';
  if (/personal\s*records/i.test(t) || /\bhalf\s*marathon\b/i.test(t)) { shot.prs = parseRecords(shot); if (shot.prs.length) return 'garminRecords'; }
  shot.acts = parseActivityList(shot);
  if (!shot.acts.length) shot.acts = parseTodayCard(shot);
  if (shot.acts.length) return 'garminList';
  if (/at a\s*glance|body battery|hrv status|\bresting\b|sleep score|training readiness|overnight hrv/i.test(t)) return 'garminDay';
  return null;
}

/* ---------- Recovery: Whoop ---------- */
// Whoop's big bold digits are sometimes read as another digit (5 as 9, 9 as 2 or 5, 6 as 5, 1 as 7…). The readings
// with some digits swapped for their look-alikes, fewest swaps first, for checking against something else on the screen.
const LOOKS = { 0: '8', 1: '7', 2: '9', 3: '8', 5: '96', 6: '5', 7: '1', 8: '36', 9: '52' };
function fiveNine(text) {
  let out = [{ text, swaps: 0 }];
  [...text].forEach((ch, i) => {
    const alts = LOOKS[ch];
    if (!alts) return;
    out = out.concat(out.flatMap((x) => [...alts].map((a) => ({ text: x.text.slice(0, i) + a + x.text.slice(i + 1), swaps: x.swaps + 1 }))));
  });
  return out.filter((x) => x.swaps).sort((a, b) => a.swaps - b.swaps).map((x) => x.text);
}
// The colour of Whoop's recovery ring around the "RECOVERY" label: 'rec-g' (67%+), 'rec-y' (34–66%), 'rec-r' (under
// 34%), or null when it can't be told.
function ringBand(shot, l) {
  const c = shot.color;
  if (!c) return null;
  const k = c.width / shot.W, W = shot.W;
  const cx = (l.x0 + l.x1) / 2;
  const x0 = Math.max(0, Math.round((cx - W * 0.42) * k)), x1 = Math.min(c.width, Math.round((cx + W * 0.42) * k));
  const y0 = Math.max(0, Math.round((l.y0 - W * 0.5) * k)), y1 = Math.min(c.height, Math.round((l.y1 + W * 0.25) * k));
  if (x1 <= x0 || y1 <= y0) return null;
  const a = c.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data;
  const n = { 'rec-g': 0, 'rec-y': 0, 'rec-r': 0 };
  for (let i = 0; i < a.length; i += 4) {
    const r = a[i] / 255, g = a[i + 1] / 255, b = a[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx < 0.5 || (mx - mn) / mx < 0.55) continue;
    let h = mx === mn ? 0 : mx === r ? 60 * (((g - b) / (mx - mn)) % 6) : mx === g ? 60 * ((b - r) / (mx - mn) + 2) : 60 * ((r - g) / (mx - mn) + 4);
    if (h < 0) h += 360;
    if (h >= 80 && h <= 160) n['rec-g']++;
    else if (h >= 42 && h <= 70) n['rec-y']++;
    else if (h <= 12 || h >= 335) n['rec-r']++;
  }
  const best = Object.keys(n).sort((p, q) => n[q] - n[p])[0];
  return n[best] >= 40 ? best : null;
}
const bandOf = (v) => (v >= 67 ? 'rec-g' : v >= 34 ? 'rec-y' : 'rec-r');
// "5:45" → hours.
const hm = (t) => { const m = String(t).match(/(\d{1,2})[:.](\d{2})/); return m ? +m[1] + +m[2] / 60 : null; };
async function parseWhoop(shot, rec) {
  const L = shot.lines;
  // Recovery %: the big number just above "RECOVERY".
  const ri = L.findIndex((l) => /^\W*RECOVERY\W*$/.test(l.text));
  if (ri > 0) {
    // The biggest number in the few lines above (the % is sometimes read as "¢" or "°", or as a line of its own).
    const above = L.slice(Math.max(0, ri - 3), ri).filter((l) => /^\W*\d{1,3}(?!\d)/.test(l.text))
      .sort((p, q) => (q.y1 - q.y0) - (p.y1 - p.y0))[0];
    let v = above ? firstNumber(above.text) : null;
    // Over 100: the % was read as a digit ("55%" → "559", "100%" → "1009"), so it's left out.
    while (v > 100 && Number.isInteger(v)) v = Math.floor(v / 10);
    // Checked against the ring's colour: "90" in a yellow ring is a 50.
    let note = 'Whoop recovery';
    const band = v != null ? ringBand(shot, L[ri]) : null;
    if (band && bandOf(v) !== band) {
      const fixed = fiveNine(String(v)).map(Number).find((x) => x <= 100 && bandOf(x) === band);
      if (fixed != null) { note = `Whoop recovery (read as ${v}; the ring's colour says ${fixed})`; v = fixed; }
    }
    if (v != null && v <= 100) put(rec, 'recoveryScore', v, 'Whoop', note);
  }
  // Last Night's Sleep: the hours of sleep are the big time just under "HOURS OF SLEEP" (the smaller one under it is
  // the 30-day average).
  const hi = L.findIndex((l) => /HOURS\s+OF\s+SLEEP/i.test(l.text));
  if (hi >= 0) {
    const under = L.slice(hi + 1, hi + 3).find((l) => /^\W*\d{1,2}:\d{2}\W*$/.test(l.text));
    let v = under ? firstNumber(under.text, true) : null, note = 'Whoop hours of sleep';
    // Checked against the same page: hours of sleep are Light + Deep (SWS) + REM, and no more than the Duration
    // (time in bed). "9:45" when those say 5:45 is a 5 read as a 9.
    const stage = (re) => { const l = L.find((x) => re.test(x.text)); const m = l && l.text.match(/(\d{1,2}:\d{2})\W*$/); return m ? hm(m[1]) : null; };
    const parts = [stage(/\bLIGHT\b/), stage(/\bSWS\b|\bDEEP\b/), stage(/\bREM\b/)];
    const sum = parts.every((x) => x != null) ? parts.reduce((a, b) => a + b, 0) : null;
    const durL = L.find((x) => /DURATION/i.test(x.text));
    const dur = durL ? hm((durL.text.match(/DURATION\W*(\d{1,2}[:.]\d{2})/i) || [])[1]) : null;
    const ok = (x) => x != null && (sum != null ? Math.abs(x - sum) < 2.5 / 60 : dur != null ? x <= dur + 1 / 60 : true);
    if (v != null && !ok(v)) {
      const t = (under.text.match(/\d{1,2}:\d{2}/) || [''])[0];
      const fixed = fiveNine(t).map(hm).find(ok);
      if (fixed != null) { note = `Whoop hours of sleep (read as ${t}; Light + Deep + REM / Duration say ${fmtSleep(fixed)})`; v = fixed; }
    }
    if (fits('sleepHours', v)) put(rec, 'sleepHours', v, 'Whoop', note);
  }
  const rows = [
    [/HEART RATE VARIABILITY|\bHRV\b/, 'hrvMs', 'Whoop HRV'],
    [/RESTING HEART RATE/, 'restingHr', 'Whoop resting heart rate'],
    [/SLEEP PERFORMANCE/, 'sleepScore', 'Whoop sleep performance'],
    [/HOURS OF SLEEP|TIME ASLEEP/, 'sleepHours', 'Whoop hours of sleep']
  ];
  for (const [re, key, note] of rows) {
    const l = L.find((x) => re.test(x.text));
    if (!l || rec.values[key] != null) continue;
    // The value is at the right end of the label's row: read that part again, enlarged.
    const lastLabelWord = [...l.words].reverse().find((w) => /^[A-Z]{3,}$/.test(w.text)) || l.words[l.words.length - 1];
    const h = l.y1 - l.y0;
    // Letters only for a sleep time ("7h 12m"); otherwise a 4 can come back as an h.
    const txt = await readNumberAt(shot, lastLabelWord.x1 + 8, l.y0 - h * 0.6, shot.W, l.y1 + h * 0.6, key === 'sleepHours' ? '0123456789:hm ' : undefined);
    // The value on the label's own line, with look-alike letters as digits ("4a" → "44").
    const onLine = (l.text.slice(l.text.search(re)).replace(re, '').trim().split(/\s+/)[0] || '').replace(/[hALalIi|OoSsBZzbgq]/g, (ch) => LOOKALIKE[ch]);
    // The reading with more digits wins (the enlarged one sometimes loses one: "94" → "9"); the enlarged one on a tie.
    const digits = (x) => String(Math.round(x * 100)).length;
    const v = [firstNumber(txt, key === 'sleepHours'), firstNumber(onLine, key === 'sleepHours')].filter((x) => fits(key, x))
      .reduce((b, x) => (b == null || digits(x) > digits(b) ? x : b), null);
    if (v != null) put(rec, key, v, 'Whoop', note);
  }
}

/* ---------- Recovery: Garmin day pages (At a Glance, HRV status, sleep…) ---------- */
// The number nearest a label in the same card: above or below it.
function nearNumber(shot, labelWord, dir, maxDist, test = () => true) {
  const cardL = labelWord.x0 - shot.W * 0.05, cardR = labelWord.x0 + shot.W * 0.45;
  let best = null;
  for (const l of shot.lines) for (const w of l.words) {
    if (!NUM.test(w.text) || /^[+-]/.test(w.text) || !test(w, l)) continue;
    const cx = (w.x0 + w.x1) / 2;
    if (cx < cardL || cx > cardR) continue;
    const dist = dir === 'above' ? labelWord.y0 - w.y1 : w.y0 - labelWord.y1;
    if (dist < -2 || dist > maxDist) continue;
    if (!best || dist < best.dist) best = { w, l, dist };
  }
  return best;
}
const findWord = (shot, re) => { for (const l of shot.lines) for (const w of l.words) if (re.test(w.text)) return Object.assign({ line: l }, w); return null; };
function parseGarminDay(shot, rec) {
  const W = shot.W;
  // Resting heart rate: "48 bpm" above "Resting".
  const rest = findWord(shot, /^Resting$/i);
  if (rest) { const n = nearNumber(shot, rest, 'above', W * 0.15, (w, l) => /bpm/i.test(l.text)); if (n) put(rec, 'restingHr', toNum(n.w.text), 'Garmin', 'Garmin resting heart rate'); }
  const rhrLine = shot.lines.find((l) => /resting heart rate/i.test(l.text) && /\d+\s*bpm/i.test(l.text));
  if (rhrLine && rec.values.restingHr == null) put(rec, 'restingHr', firstNumber(rhrLine.text.match(/(\d+)\s*bpm/i)[1]), 'Garmin', 'Garmin resting heart rate');
  // HRV: "83 ms" in the HRV Status card (Garmin shows the 7-day average there).
  const hrvLabel = findWord(shot, /^HRV$/i);
  if (hrvLabel) {
    const n = nearNumber(shot, hrvLabel, 'below', W * 0.4, (w, l) => /\bms\b/i.test(l.text));
    if (n) {
      const avg7 = /7\s*d|7-day|avg/i.test(shot.lines.slice(shot.lines.indexOf(n.l), shot.lines.indexOf(n.l) + 2).map((x) => x.text).join(' '));
      put(rec, 'hrvMs', toNum(n.w.text), 'Garmin', avg7 ? 'Garmin HRV — the 7-day average; for last night\'s, screenshot the HRV Status page' : 'Garmin HRV', avg7);
    }
  }
  const night = shot.lines.find((l) => /(last night|overnight).{0,12}(avg|hrv)/i.test(l.text) && /\d+\s*ms/i.test(l.text));
  if (night) put(rec, 'hrvMs', toNum(night.text.match(/(\d+)\s*ms/i)[1]), 'Garmin', 'Garmin HRV (last night)');
  // HRV Status page: "86 ms" above "Overnight Avg" — last night's HRV (the big number in the ring is the 7-day average).
  const ov = findWord(shot, /^Overnight$/i);
  if (ov && !night) {
    const n = nearNumber(shot, ov, 'above', W * 0.12, (w, l) => /\bms\b/i.test(l.text));
    if (n) put(rec, 'hrvMs', toNum(n.w.text), 'Garmin', 'Garmin HRV (overnight average)');
  }
  // Body Battery: the number in its ring, below the label.
  // Measured from "Body" (the start of the card's label), so the Sleep Score card beside it isn't taken for it.
  const bbw = findWord(shot, /^Battery$/i);
  const bb = bbw ? ([...bbw.line.words].reverse().find((x) => x.x1 <= bbw.x0 && /^Body$/i.test(x.text)) || bbw) : null;
  if (bb) { const n = nearNumber(shot, bb, 'below', W * 0.3, (w) => !/%/.test(w.text)); if (n && toNum(n.w.text) <= 100) put(rec, 'bodyBattery', toNum(n.w.text), 'Garmin', 'Garmin Body Battery'); }
  // Sleep score (unless Garmin says no sleep was detected).
  const sl = shot.lines.find((l) => /sleep score/i.test(l.text));
  if (sl && !/no sleep/i.test(shot.text)) {
    const same = sl.text.match(/sleep score\D{0,4}(\d{1,3})\b/i);
    // From "Sleep" in "Sleep Score" (the card's left edge).
    const si = sl.words.findIndex((x, i) => /^sleep$/i.test(x.text) && sl.words[i + 1] && /^score$/i.test(sl.words[i + 1].text));
    const w = sl.words[si >= 0 ? si : 0];
    const n = same ? null : nearNumber(shot, w, 'below', W * 0.3);
    const v = same ? +same[1] : n ? toNum(n.w.text) : null;
    if (v != null && v <= 100) put(rec, 'sleepScore', v, 'Garmin', 'Garmin sleep score');
  }
  // Hours of sleep: "6h 13m" just above "Duration" (Garmin's sleep page and Sleep Score card).
  const du = /sleep/i.test(shot.text) ? findWord(shot, /^Duration$/i) : null;
  if (du) for (const l of shot.lines) {
    if (l.y1 > du.y0 + 2 || du.y0 - l.y1 > W * 0.12) continue;
    const i = l.words.findIndex((x) => /^\d{1,2}h$/i.test(x.text) && Math.abs(x.x0 - du.x0) < W * 0.12);
    if (i < 0) continue;
    const m = l.words[i + 1] && /^\d{1,2}m$/i.test(l.words[i + 1].text) ? parseInt(l.words[i + 1].text, 10) : 0;
    put(rec, 'sleepHours', parseInt(l.words[i].text, 10) + m / 60, 'Garmin', 'Garmin sleep duration');
    break;
  }
  const dur = shot.lines.find((l) => /(sleep duration|total sleep|time asleep)/i.test(l.text) && /\d+\s*h/i.test(l.text));
  if (dur && rec.values.sleepHours == null) { const m = dur.text.match(/(\d{1,2})\s*h\s*(\d{1,2})?/i); put(rec, 'sleepHours', +m[1] + (+m[2] || 0) / 60, 'Garmin', 'Garmin sleep'); }
}
// A number that makes sense for a recovery field.
function fits(key, v) {
  const f = RECOVERY_FIELDS.find((x) => x.key === key);
  return v != null && !isNaN(v) && (!f || (v >= f.min && v <= f.max)) && !(key === 'restingHr' && v < 30) && !(key === 'hrvMs' && v < 5);
}
// Keeps a number read for a field. A `weak` one (e.g. Garmin's 7-day average HRV) doesn't replace one already read
// from another screenshot (e.g. Whoop's last night HRV).
// The worse of two numbers for a field: lower recovery, HRV, sleep and Body Battery; higher resting heart rate.
const HIGHER_IS_WORSE = ['restingHr'];
// A number as shown in a note: hours of sleep as 6h 13m.
const showV = (key, v) => (key === 'sleepHours' ? fmtSleep(v) : v);
const worse = (key, a, b) => (HIGHER_IS_WORSE.includes(key) ? Math.max(a, b) : Math.min(a, b));
// When Whoop and Garmin give different numbers for the same thing, the worse one is used and both are shown.
// Garmin's 7-day average HRV (`weak`) isn't last night's, so it's only used when no last-night HRV was read.
function put(rec, key, v, source, note, weak) {
  if (!fits(key, v)) return;
  if (weak && rec.values[key] != null && !rec.weak[key]) return;
  if (!weak && rec.values[key] != null && !rec.weak[key]) {
    if (rec.values[key] === v || rec.source[key] === source) return;
    const w = worse(key, rec.values[key], v);
    rec.notes[key] = `${rec.source[key]} ${showV(key, rec.values[key])} · ${source} ${showV(key, v)} — the worse is used`;
    if (w === v) rec.source[key] = source;
    rec.values[key] = w;
    return;
  }
  const f = RECOVERY_FIELDS.find((x) => x.key === key);
  rec.values[key] = round(v, f ? f.dp : 1); rec.source[key] = source; rec.notes[key] = note;
  rec.weak[key] = !!weak;
}

/* ---------- Picking screenshots and reading them ---------- */
let lastUrls = [];
const fileInput = document.createElement('input');
fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.multiple = true; fileInput.hidden = true;
document.body.appendChild(fileInput);
$$('[data-import]').forEach((b) => b.addEventListener('click', () => { fileInput.value = ''; fileInput.click(); }));
fileInput.addEventListener('change', () => { if (fileInput.files.length) importShots([...fileInput.files]); });

const KIND_NAMES = { hyroxResult: 'Hyrox race result', whoopList: 'Whoop activities', garminList: 'Garmin activities', garminRecords: 'Garmin personal records', garminDay: 'Garmin day', whoop: 'Whoop' };

async function importShots(files) {
  for (const u of lastUrls) URL.revokeObjectURL(u);
  lastUrls = [];
  openSheet('Reading screenshots', `<div class="form">
      <p class="muted small" style="margin:0">Reading on this phone — nothing is uploaded, and the screenshots aren't kept.</p>
      <div class="progress"><div id="ocrBar"></div></div>
      <div id="ocrList" class="pick-list small"></div></div>`);
  const shots = [];
  for (const [i, file] of files.entries()) {
    const row = document.createElement('div');
    row.textContent = `Screenshot ${i + 1} of ${files.length}…`;
    $('#ocrList') && $('#ocrList').appendChild(row);
    ocrProgress = (p) => { const bar = $('#ocrBar'); if (bar) bar.style.width = `${((i + p) / files.length) * 100}%`; };
    try {
      const { canvas, url, color, img } = await prepImage(file);
      lastUrls.push(url);
      const shot = await readShot(canvas);
      shot.color = color; shot.img = img;
      shot.kind = detect(shot);
      shot.url = url;
      shots.push(shot);
      row.textContent = `Screenshot ${i + 1}: ${shot.kind ? KIND_NAMES[shot.kind] : 'nothing recognised'}`;
    } catch (err) {
      console.error(err);
      row.textContent = `Screenshot ${i + 1}: could not be read`;
    }
  }
  ocrProgress = null;
  if (!$('#ocrList')) return; // closed while reading
  await review(shots);
}

// Puts together what the screenshots show and opens the forms to check it: activities first, then recovery.
async function review(shots) {
  const listShots = shots.filter((s) => (s.kind === 'garminList' || s.kind === 'whoopList'));
  const dayShots = shots.filter((s) => s.kind === 'whoop' || s.kind === 'garminDay');
  const steps = [];

  if (listShots.length) {
    // Overlapping screenshots of the list: each activity once.
    const seen = new Set(), rows = [];
    for (const s of listShots) for (const r of s.acts) {
      const k = `${r.date} ${r.time} ${r.name.toLowerCase()}`;
      if (!seen.has(k)) { seen.add(k); rows.push(r); }
    }
    rows.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    steps.push(() => activitiesSheet(rows, listShots, next));
  }

  for (const s of shots.filter((x) => x.kind === 'hyroxResult')) {
    const values = await parseHyroxResult(s);
    if (values.finishSec == null) continue;
    steps.push(() => hyroxForm(null, { values,
      banner: `<div class="import-banner"><div>📷 <strong>Read your Hyrox race result.</strong> The numbers read are marked — check them against the screenshot. ${values.date ? `Dated ${esc(niceDate(values.date))}, from the screen.` : 'No date read: set the race date.'} Nothing is saved until you tap Save.</div>${thumbs([s])}</div>`,
      onDone: () => next() }));
  }
  const prShots = shots.filter((s) => s.kind === 'garminRecords');
  if (prShots.length) {
    const prs = [];
    for (const s of prShots) for (const r of s.prs) if (!prs.some((x) => x.distance === r.distance && x.timeSec === r.timeSec)) prs.push(r);
    steps.push(() => recordsSheet(prs, prShots, next));
  }

  if (dayShots.length) {
    const rec = { values: {}, source: {}, notes: {}, weak: {} };
    for (const s of dayShots) {
      if (s.kind === 'whoop') await parseWhoop(s, rec);
      else parseGarminDay(s, rec);
    }
    const text = dayShots.map((s) => s.text).join('\n');
    // Yesterday only when a screen's date heading says so ("Yesterday"), not a sentence like Garmin's "a relaxing day
    // yesterday".
    const headDate = dayShots.map((sh) => sh.lines.filter((l) => l.y0 < sh.canvas.height * 0.12 && /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(l.text))
      .map((l) => findDate(l.text)).find(Boolean)).find(Boolean);
    // (shotDate does the same for one screen.)
    const date = headDate || (dayShots.some((sh) => sh.lines.some((l) => /^\W*yesterday\W*$/i.test(l.text) || /^\W*<?\s*yesterday\s*>?\W*$/i.test(l.text))) ? findDate('yesterday') : today());
    // Against what's already saved for the day from the other app (e.g. Whoop this morning, Garmin now): the worse.
    const saved = state.recoveryDays.find((r) => r.date === date);
    if (saved && saved.sources) for (const key of Object.keys(rec.values)) {
      const was = saved[key], from = saved.sources[key];
      if (was == null || !from || from === rec.source[key] || was === rec.values[key]) continue;
      // Garmin's 7-day average HRV doesn't replace a last-night HRV already saved from Whoop.
      if (rec.weak[key]) { delete rec.values[key]; delete rec.source[key]; delete rec.notes[key]; continue; }
      const w = worse(key, was, rec.values[key]);
      rec.notes[key] = `${from} ${showV(key, was)} · ${rec.source[key]} ${showV(key, rec.values[key])} — the worse is used`;
      if (w === was) rec.source[key] = from;
      rec.values[key] = w;
    }
    if (Object.keys(rec.values).length) {
      const had = state.recoveryDays.some((r) => r.date === date);
      steps.push(() => recoverySheet(null, Object.assign(rec, { date,
        banner: `<div class="import-banner"><div>📷 <strong>Read from ${dayShots.length} screenshot${dayShots.length > 1 ? 's' : ''}</strong> (${esc([...new Set(dayShots.map((s) => KIND_NAMES[s.kind]))].join(' + '))}). The numbers read are marked 📷 — check them against your screenshots. Nothing is saved until you tap Save.</div>
          ${had ? '<div>• You already have recovery for this day: the numbers read replace those numbers, the rest stay.</div>' : ''}
          <div>• ${headDate ? `Dated ${esc(niceDate(date))}, from the date on the screen.` : 'No date on these screens, so they\'re dated today — change it if they\'re from another day.'}</div>
          ${thumbs(dayShots)}</div>`,
        onDone: () => { show('recovery'); next(); } })));
    }
  }

  if (!steps.length) {
    openSheet('Nothing found', `<div class="form">
      <p style="margin:0">Nothing could be read from ${shots.length > 1 ? 'these screenshots' : 'this screenshot'}.</p>
      <p class="muted small" style="margin:0">Screens that work: Garmin Connect <strong>All Activities</strong> (for the calendar), <strong>Personal Records</strong> (running), a <strong>Hyrox race result</strong>, Garmin <strong>At a Glance</strong>, and Whoop <strong>recovery</strong> and <strong>Last Night's Sleep</strong>.</p>
      ${shots.length ? thumbs(shots) : ''}
      <button type="button" class="btn secondary" data-close>Close</button></div>`);
    return;
  }
  function next() { const step = steps.shift(); if (step) step(); }
  next();
}
const thumbs = (list) => `<div class="shots">${list.map((s, i) => `<img src="${s.url}" alt="Screenshot ${i + 1}" data-shot>`).join('')}</div><div class="shot-view"></div>`;

// Fastest times read from Garmin's Personal Records, to check. Times already saved are unticked.
function recordsSheet(prs, shots, next) {
  prs.sort((a, b) => RUNS.findIndex((d) => d.id === a.distance) - RUNS.findIndex((d) => d.id === b.distance));
  const dup = (r) => state.runRecords.find((x) => x.distance === r.distance && x.timeSec === r.timeSec);
  openSheet('Check imported records', `<form class="form" id="prForm" novalidate>
      <div class="import-banner"><div>📷 <strong>Read ${prs.length} record${prs.length > 1 ? 's' : ''}</strong>. Check the times and dates against the screenshot. Each saved time is kept, so you see your records come down over time. Nothing is saved until you tap Save.</div>
        ${thumbs(shots)}</div>
      ${prs.map((r, i) => { const d = dup(r); return `<label class="rec-row${d ? ' dup' : ''}"><span><strong>${esc(runOf(r.distance).name)} ${esc(fmtTime(r.timeSec))}</strong><br>
        <span class="muted small">${esc(niceDate(r.date))} · ${esc(paceOf(r))}${d ? ' · already saved' : ''}</span></span>
        <input type="checkbox" class="pron" data-i="${i}" ${d ? '' : 'checked'}></label>`; }).join('')}
      <button class="btn" type="submit">Save</button></form>`);
  $('#prForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    let n = 0;
    for (const b of $$('.pron')) if (b.checked) { const r = prs[+b.dataset.i]; if (!dup(r)) { state.runRecords.push(Object.assign({ id: uid(), source: 'Garmin' }, r)); n++; } }
    await save();
    closeSheet();
    show('records');
    toast(n ? `Added ${n} record${n > 1 ? 's' : ''}` : 'Nothing added');
    next();
  });
}

// The activities read, each with its category to check. Ones already on the calendar are unticked.
function activitiesSheet(rows, shots, next) {
  reopen = () => activitiesSheet(rows, shots, next);
  // Already on the calendar, each saved session matching one row at most:
  //  - from the same app: the same day and start time (two EMOMs 11 minutes apart are two sessions);
  //  - Whoop against Garmin: the same day, starts within 20 minutes and the same category or name (the two apps'
  //    start times differ a little);
  //  - without a time (e.g. Garmin's Today's Activity): the same day and name, or category.
  const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const app = (x) => (x.source === 'Whoop' ? 'Whoop' : x.source === 'Garmin' || !x.source ? 'Garmin' : x.source);
  const score = (a, r) => {
    if (a.date !== r.date) return null;
    const sameCat = a.catId === guessCat(r.name), sameN = sameName(a.name, r.name);
    if (a.time && r.time) {
      const d = Math.abs(mins(a.time) - mins(r.time));
      if (app(a) === app(r)) return d <= 1 ? d - (sameN ? 0.5 : 0) : null;
      return d <= 20 && (sameCat || sameN) ? d - (sameN ? 0.5 : 0) : null;
    }
    return sameN ? 0 : sameCat ? 1 : null;
  };
  const used = new Set(), match = rows.map((r) => {
    const best = state.activities.filter((a) => !used.has(a)).map((a) => [a, score(a, r)]).filter(([, sc]) => sc != null).sort((x, y) => x[1] - y[1])[0];
    if (best) used.add(best[0]);
    return best ? best[0] : null;
  });
  const dup = (r) => match[rows.indexOf(r)];
  openSheet('Check imported activities', `<form class="form" id="iForm" novalidate>
      <div class="import-banner"><div>📷 <strong>Read ${rows.length} activit${rows.length > 1 ? 'ies' : 'y'}</strong> from ${shots.length} screenshot${shots.length > 1 ? 's' : ''}. Check each category — it's what shows on the calendar. Change the category for a name and that name gets it next time too. Nothing is saved until you tap Save.</div>
        <button type="button" class="link-btn" data-cats>Edit categories and icons ›</button>
        ${thumbs(shots)}</div>
      <div class="imp-list">${rows.map((r, i) => { const d = dup(r); return `<div class="imp-row${d ? ' dup' : ''}" data-i="${i}">
        <label class="check"><input type="checkbox" class="ion" ${d ? '' : 'checked'}>
          <span><strong>${esc(r.name)}</strong><br><span class="muted small">${esc(niceDate(r.date))}${r.time ? ` · ${esc(r.time)}` : ''}${d ? ' · already on the calendar' : ''}</span></span></label>
        <select class="icat" aria-label="Category for ${esc(r.name)}">${catOptions(d ? d.catId : guessCat(r.name))}</select></div>`; }).join('')}</div>
      <button class="btn" type="submit">Save</button>
    </form>`);
  // Changing the category ticks the row (e.g. to fix one already on the calendar).
  $$('.imp-row').forEach((el) => $('.icat', el).addEventListener('change', () => { $('.ion', el).checked = true; }));
  $('#iForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    let added = 0, changed = 0, latest = null;
    for (const el of $$('.imp-row')) {
      if (!$('.ion', el).checked) continue;
      const r = rows[+el.dataset.i], catId = $('.icat', el).value, d = dup(r);
      if (catId !== guessCat(r.name)) state.nameCats[r.name.toLowerCase()] = catId;
      if (d) { d.catId = catId; d.name = r.name; d.time = r.time; changed++; }
      else { state.activities.push({ id: uid(), date: r.date, time: r.time, name: r.name, catId, source: r.source || 'Garmin' }); added++; }
      if (!latest || r.date > latest) latest = r.date;
    }
    await save();
    closeSheet();
    if (latest) calMonth = latest.slice(0, 7);
    show('calendar');
    toast(added || changed ? [added ? `Added ${added}` : '', changed ? `updated ${changed}` : ''].filter(Boolean).join(', ') : 'Nothing added');
    next();
  });
}

// Tap a screenshot to see it bigger (tap again to close).
document.addEventListener('click', (e) => {
  const img = e.target.closest('[data-shot]');
  const big = e.target.closest('.shot-big');
  if (big) { big.remove(); return; }
  if (!img) return;
  const view = img.closest('.shots').nextElementSibling;
  view.innerHTML = `<img class="shot-big" src="${img.src}" alt="${esc(img.alt)}">`;
});
