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

  // Your calendars: names and colours, for showing on screen (not saved).
  async function calendars() {
    const out = [];
    let pageToken = '';
    do {
      const params = { maxResults: '250', fields: 'nextPageToken,items(id,summary,summaryOverride,backgroundColor,primary)' };
      if (pageToken) params.pageToken = pageToken;
      const page = await get('users/me/calendarList', params);
      for (const c of page.items || []) out.push({ id: c.id, name: c.summaryOverride || c.summary || 'Calendar', color: c.backgroundColor || '', primary: !!c.primary });
      pageToken = page.nextPageToken || '';
    } while (pageToken);
    return out.sort((a, b) => b.primary - a.primary || a.name.localeCompare(b.name));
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

  return { loadLibrary, signIn, active, activeUntil, calendars, disconnect };
})();
