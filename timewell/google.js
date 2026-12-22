/* Google Calendar connection, straight from this browser (no server, no client secret), read-only.

   Signing in uses Google Identity Services. Google gives the browser a pass (access token) that lasts about an
   hour and can only be renewed by a tap, so there is no silent refresh: when it runs out the screen shows
   "Reconnect". The pass is kept in sessionStorage — it goes when the app is closed, and is never in the shared
   store or in backups. */
'use strict';

const Google = (() => {
  const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
  const API = 'https://www.googleapis.com/calendar/v3/';
  const KEY = 'rojak:timewell:token';
  let pass = null; // { token, until, clientId }
  try { pass = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* not signed in */ }

  // Errors carry a `code` so the screen can explain what to do.
  const fail = (code) => Object.assign(new Error(code), { code });

  function keep(p) {
    pass = p;
    try { if (p) sessionStorage.setItem(KEY, JSON.stringify(p)); else sessionStorage.removeItem(KEY); } catch { /* kept until this page closes */ }
  }
  // A minute early, so it doesn't run out in the middle of something.
  const active = (clientId) => !!(pass && pass.token && pass.clientId === clientId && Date.now() < pass.until - 60000);
  const activeUntil = () => (pass ? pass.until : 0);

  let library = null;
  function loadLibrary() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (!library) {
      library = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://accounts.google.com/gsi/client';
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => { library = null; s.remove(); reject(fail('offline')); };
        document.head.appendChild(s);
      });
    }
    return library;
  }

  // Opens Google's sign-in window. Call it from a tap, otherwise the browser blocks the window.
  async function signIn(clientId) {
    await loadLibrary();
    return new Promise((resolve, reject) => {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        callback: (res) => {
          if (res.error) return reject(fail(res.error));
          if (!window.google.accounts.oauth2.hasGrantedAllScopes(res, SCOPE)) return reject(fail('no_calendar'));
          keep({ token: res.access_token, until: Date.now() + Number(res.expires_in) * 1000, clientId });
          resolve();
        },
        error_callback: (err) => reject(fail((err && err.type) || 'unknown'))
      });
      client.requestAccessToken({ prompt: '' }); // '' = only ask for permission when Google needs it again
    });
  }

  // Reads from the Calendar API. `params` should always include `fields`, so only what's needed is sent back.
  async function get(path, params) {
    if (!pass) throw fail('expired');
    let res;
    try {
      res = await fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${pass.token}` } });
    } catch { throw fail('offline'); }
    if (res.ok) return res.json();
    if (res.status === 401) { keep(null); throw fail('expired'); }
    const body = await res.json().catch(() => null);
    const why = JSON.stringify((body && body.error) || '');
    if (res.status === 403 && /accessNotConfigured|SERVICE_DISABLED/.test(why)) throw fail('api_off');
    if (res.status === 429 || /rateLimitExceeded/i.test(why)) throw fail('busy');
    throw fail('google_' + res.status);
  }

  // Every page of a list.
  async function getAll(path, params) {
    const out = [];
    let pageToken = '';
    do {
      const page = await get(path, pageToken ? { ...params, pageToken } : params);
      out.push(...(page.items || []));
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  // Your calendars. The main one is called 'primary', so its real id (your email address) never has to be saved.
  // `own`: you can add events to it, so the colours on its events are yours.
  async function calendars() {
    const items = await getAll('users/me/calendarList', { maxResults: '250', minAccessRole: 'reader',
      fields: 'nextPageToken,items(id,summary,summaryOverride,backgroundColor,primary,accessRole)' });
    return items.map((c) => ({ id: c.primary ? 'primary' : c.id, name: c.primary ? 'Main calendar' : c.summaryOverride || c.summary || 'Calendar',
      color: hexOf(c.backgroundColor), own: c.accessRole === 'owner' || c.accessRole === 'writer' }))
      .sort((x, y) => (y.id === 'primary') - (x.id === 'primary') || x.name.localeCompare(y.name));
  }

  // Google's 11 classic event colours, by colorId. Since June 2026 events can instead carry a label
  // (eventLabelId) whose colour is kept on the calendar; both are turned into a plain colour code here.
  const CLASSIC = { 1: ['Lavender', '#7986cb'], 2: ['Sage', '#33b679'], 3: ['Grape', '#8e24aa'], 4: ['Flamingo', '#e67c73'], 5: ['Banana', '#f6bf26'],
    6: ['Tangerine', '#f4511e'], 7: ['Peacock', '#039be5'], 8: ['Graphite', '#616161'], 9: ['Blueberry', '#3f51b5'], 10: ['Basil', '#0b8043'], 11: ['Tomato', '#d50000'] };
  const hexOf = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c.toLowerCase() : '');

  // A calendar's events from `from` until now, as { cal, hex, allDay, start, end } plus the names of its colour
  // labels. Titles, descriptions, places and guests are never asked for (`fields`); of the guest list only your
  // own reply is, to leave out invitations you declined.
  async function events(cal, from) {
    const items = await getAll(`calendars/${encodeURIComponent(cal.id)}/events`, { singleEvents: 'true', maxResults: '2500', maxAttendees: '1',
      timeMin: from.toISOString(), timeMax: new Date().toISOString(),
      fields: 'nextPageToken,items(status,eventType,start,end,colorId,eventLabelId,attendees(self,responseStatus))' });
    const labels = {}, names = {};
    if (cal.own && items.some((e) => e.eventLabelId)) {
      const c = await get(`calendars/${encodeURIComponent(cal.id)}`, { fields: 'labelProperties' });
      for (const l of (c.labelProperties && c.labelProperties.eventLabels) || []) {
        const hex = hexOf(l.backgroundColor);
        if (hex) { labels[l.id] = hex; if (l.name) names[hex] = l.name; }
      }
    }
    const list = [];
    for (const e of items) {
      if (e.status === 'cancelled' || !e.start || !e.end) continue;
      if (e.eventType === 'workingLocation' || e.eventType === 'birthday') continue; // not time you spent
      if ((e.attendees || []).some((x) => x.self && x.responseStatus === 'declined')) continue;
      const allDay = !!e.start.date;
      list.push({ cal: cal.id, hex: cal.own ? labels[e.eventLabelId] || (CLASSIC[e.colorId] || [])[1] || '' : '', allDay,
        start: e.start.date || e.start.dateTime, end: e.end.date || e.end.dateTime });
    }
    return { list, names };
  }

  // Takes back the permission at Google (needs a working pass) and forgets the pass here.
  // Returns false when it could only be forgotten here.
  async function disconnect(clientId) {
    const token = active(clientId) ? pass.token : '';
    keep(null);
    if (!token) return false;
    try {
      await loadLibrary();
      return await new Promise((resolve) => {
        const t = setTimeout(() => resolve(false), 5000);
        window.google.accounts.oauth2.revoke(token, (r) => { clearTimeout(t); resolve(!!(r && r.successful)); });
      });
    } catch { return false; }
  }

  return { loadLibrary, signIn, active, activeUntil, calendars, events, disconnect, CLASSIC };
})();
