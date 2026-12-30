/* Puts the drawing on the screen and connects it to the Google Sheet and to Telegram. */
(function () {
  'use strict';
  const CONN = 'line.v1.connection', HINT = 'line.v1.address';
  const $ = (id) => document.getElementById(id);
  const isApi = (url) => /^https:\/\/script\.google\.com\/(a\/)?macros\/[\w./-]+\/exec$/.test(String(url || '').trim());
  const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const put = (key, value) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage blocked: works until closed */ } };
  let conn = null;
  try { conn = JSON.parse(get(CONN) || 'null'); } catch { /* sign in again */ }
  if (!conn || !isApi(conn.api) || !conn.token) conn = null;

  /* ---------- the sheet ---------- */
  async function post(api, body) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 60000);
    try {
      const res = await fetch(api, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: stop.signal });
      return await res.json();
    } catch { throw new Error('Google could not be reached'); } finally { clearTimeout(timer); }
  }
  let tg = null;
  async function send(action, payload) {
    const used = conn;
    let reply = await post(used.api, { action, token: used.token, ...payload });
    if (reply.code === 'AUTH_REQUIRED' && tg) {
      // Inside Telegram a session renews itself
      const fresh = await post(used.api, { action: 'telegram', initData: tg.initData });
      if (fresh.ok && conn === used) { connect(used.api, fresh.token); reply = await post(used.api, { action, token: fresh.token, ...payload }); }
    }
    return reply;
  }
  function connect(api, token) { conn = { api, token }; put(CONN, JSON.stringify(conn)); put(HINT, api); }

  /* ---------- the drawing ---------- */
  const store = new LineStore.Store({ storage: { getItem: get, setItem: (key, value) => localStorage.setItem(key, value), removeItem: (key) => put(key, null) }, send, connected: () => Boolean(conn), onChange: () => { queue(); showSync(); } });
  const stage = $('stage'), show = LineView.mount($('page'), stage);
  let waiting = 0, line = null;
  function queue() { if (!waiting && line) waiting = requestAnimationFrame(() => { waiting = 0; show(line.renderVals()); }); }
  line = new LineDrawing.Line(store, queue);
  line.openSync = openSync;

  const inset = document.createElement('div');
  inset.style.cssText = 'position:fixed;visibility:hidden;padding-top:var(--top);padding-bottom:var(--foot)';
  document.body.append(inset);
  function layout() {
    const css = getComputedStyle(inset), top = parseFloat(css.paddingTop) || 0, foot = parseFloat(css.paddingBottom) || 0;
    const wide = window.innerWidth, high = Math.max(200, window.innerHeight - top - foot);
    // As wide as the phone, unless that leaves too little height. On big screens a phone-shaped middle.
    const size = Math.min(wide / 390, high / 600, Math.max(1, high / 844));
    line.layout(Math.min(1000, high / size) - 72);
    const tall = (line.height() + 72) * size;
    stage.style.transform = `translate(${(wide - 390 * size) / 2}px, ${top + (high - tall)}px) scale(${size})`;
    queue();
  }
  window.addEventListener('resize', layout);

  function wake() { line.wake(); if (document.visibilityState === 'visible') store.sync(); }
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  window.addEventListener('storage', (e) => { if (e.key === LineStore.KEY) { store.read(); queue(); } });
  setInterval(() => line.wake(), 30000);

  /* ---------- the Google Sheet window ---------- */
  const box = $('sync');
  let leaving = false;
  function showSync(message) {
    if (!box.open) return;
    const again = store.status === 'denied', refused = store.data.refused.length;
    $('sync-connect').hidden = Boolean(conn) && !again;
    $('sync-now').hidden = !conn || again;
    $('sync-now').textContent = refused ? 'Try again' : 'Save now';
    $('sync-leave').textContent = leaving ? (store.waiting || refused || !conn ? 'Yes, clear it. Unsaved sets are lost' : 'Yes, clear this device') : conn ? 'Disconnect and clear this device' : 'Clear this device';
    const host = conn ? `script.google.com, ending ${conn.api.slice(-13, -5)}` : '';
    $('sync-info').textContent = message || (refused ? `${refused} change${refused === 1 ? '' : 's'} not accepted by the sheet: ${store.data.refused[0].error}. Still kept on this device.`
      : again ? 'Your sign-in ended. Type your passphrase to go on. Nothing is lost.'
      : !conn ? 'Your sets are kept on this device only. Connect your Google Sheet to have them everywhere.'
      : store.status === 'offline' ? `${store.error}. ${store.waiting ? `${store.waiting} waiting to be saved. ` : ''}It keeps trying by itself.`
      : store.waiting ? `Saving to ${host}` : `Everything is saved. Connected to ${host}`);
  }
  function openSync() {
    leaving = false;
    $('sync-api').value = conn ? conn.api : get(HINT) || '';
    $('sync-pass').value = '';
    if (!box.open) box.showModal();
    showSync();
  }
  $('sync-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('sync-connect').hidden) return;
    const api = $('sync-api').value.trim();
    if (!isApi(api)) { showSync('That address should start with https://script.google.com and end with /exec'); return; }
    $('sync-go').disabled = true;
    showSync('Connecting');
    try {
      const reply = await post(api, { action: 'unlock', passphrase: $('sync-pass').value });
      if (!reply.ok) { showSync(reply.error || 'That did not work'); return; }
      $('sync-pass').value = '';
      connect(api, reply.token);
      store.fullNext = true;
      store.setStatus('ok');
      showSync();
      await store.sync();
    } catch (err) { showSync(`${err.message}. Check the address and your connection.`); } finally { $('sync-go').disabled = false; }
  });
  $('sync-now').addEventListener('click', () => (store.data.refused.length ? store.retryRefused() : store.sync()));
  $('sync-close').addEventListener('click', () => box.close());
  $('sync-export').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(store.export(), null, 1)], { type: 'application/json' }));
    a.download = `line-${LineDrawing.keyOf(LineDrawing.todayNo())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  $('sync-leave').addEventListener('click', () => {
    if (!leaving) { leaving = true; showSync(); return; }
    conn = null;
    put(CONN, null);
    put(HINT, null);
    store.wipe();
    box.close();
  });

  /* ---------- Telegram ---------- */
  async function telegram() {
    let launched = /tgWebApp/.test(location.hash);
    try { launched = launched || /tgWebApp/.test(sessionStorage.getItem('__telegram__initParams') || ''); } catch { /* not in Telegram */ }
    if (!launched) return;
    await new Promise((done) => {
      const script = document.createElement('script');
      script.src = 'https://telegram.org/js/telegram-web-app.js';
      script.onload = script.onerror = done;
      setTimeout(done, 4000);
      document.head.append(script);
    });
    const app = window.Telegram && window.Telegram.WebApp;
    if (!app || !app.initData) return;
    tg = app;
    const call = (name, ...args) => { try { if (app[name]) app[name](...args); } catch { /* older Telegram */ } };
    call('ready');
    call('expand');
    call('disableVerticalSwipes'); // otherwise a push-up stroke closes the app
    if (/^(ios|android)/.test(app.platform)) call('requestFullscreen');
    call('setHeaderColor', '#ff6a42');
    call('setBackgroundColor', '#ff6a42');
    call('setBottomBarColor', '#1a0d09');
    ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'viewportChanged'].forEach((name) => call('onEvent', name, () => setTimeout(layout, 50)));
    line.buzz = (kind) => { try { if (kind === 'rep') app.HapticFeedback.selectionChanged(); else app.HapticFeedback.impactOccurred(kind); } catch { /* no vibration here */ } };
    layout();
    const api = (conn && conn.api) || get(HINT);
    if (!conn && isApi(api)) {
      try {
        const reply = await post(api, { action: 'telegram', initData: app.initData });
        if (reply.ok) connect(api, reply.token);
      } catch { /* works on this device until the next opening */ }
    }
  }

  /* ---------- start ---------- */
  const url = new URL(location.href), offered = url.searchParams.get('api');
  if (offered !== null) {
    url.searchParams.delete('api');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  // A link may suggest an address once. It never replaces a sheet that is already connected.
  const invited = offered && isApi(offered) && !conn;
  if (invited) put(HINT, offered.trim());
  layout();
  telegram().then(() => {
    if (conn) store.sync();
    else if (invited && !tg) openSync();
    queue();
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (document.fonts) document.fonts.ready.then(queue);
})();
