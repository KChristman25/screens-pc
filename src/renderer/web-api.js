// Stands in for the app's bridge (preload.js) when the operator window is opened from another
// computer: the same calls, made over HTTP to the computer running the show. Loaded only by the
// remote server's copy of operator.html (see remote.js), never inside the app itself.
(function () {
  window.screensRemote = true;
  let pin = sessionStorage.getItem('screens-pin') || '';
  const listeners = {};
  const emit = (ev, data) => (listeners[ev] || []).forEach((fn) => fn(data));

  // Asks for the PIN in the page (Electron windows have no prompt()).
  let asking = null;
  function askPin(wrong) {
    if (asking) return asking;
    asking = new Promise((resolve) => {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.75);display:flex;align-items:center;justify-content:center';
      box.innerHTML = '<form style="background:#1C1C1C;border:1px solid #333;border-radius:10px;padding:22px;display:flex;flex-direction:column;gap:10px;width:300px">'
        + '<b style="font-size:16px">PIN</b><span style="color:#ABABAB;font-size:13px"></span>'
        + '<input type="password" inputmode="numeric" autocomplete="off" style="font-size:18px">'
        + '<button type="submit" style="background:#CAE7F9;color:#121212;border:0;font-weight:700;padding:8px">Connect</button></form>';
      box.querySelector('span').textContent = wrong ? 'Wrong PIN. Try again.' : 'This computer needs its PIN (set in its Setup).';
      const input = box.querySelector('input');
      box.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        pin = input.value.trim();
        sessionStorage.setItem('screens-pin', pin);
        box.remove(); asking = null; resolve();
      };
      document.body.append(box);
      input.focus();
    });
    return asking;
  }

  async function call(path, body, retried) {
    const r = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-Pin': pin, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) { await askPin(retried); return call(path, body, true); }
    return r.json();
  }

  let events = null;
  function listen() {
    if (events) events.close();
    events = new EventSource('/api/events?pin=' + encodeURIComponent(pin));
    events.addEventListener('op-live', (e) => emit('live', JSON.parse(e.data)));
    events.addEventListener('library', async () => emit('library', await call('/api/snapshot')));
    events.addEventListener('error', () => {
      // The computer went away or restarted: try again shortly.
      events.close();
      setTimeout(listen, 2000);
    });
  }

  window.screens = {
    platform: 'web',
    snapshot: async () => { const s = await call('/api/snapshot'); listen(); return s; },
    live: () => call('/api/live'),
    cmd: (c) => call('/api/cmd', c),
    outline: (id) => call('/api/pres/' + encodeURIComponent(id)),
    edit: async (name, args) => {
      const r = await call('/api/edit', { name, args });
      if (r && r.error) throw new Error(r.error);
      return r ? r.result : null;
    },
    frame: async () => null,
    updateState: async () => ({ status: 'idle' }),
    updateInstall: () => {},
    on: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
  };

  // Pictures and videos come from the other computer too.
  window.ScreensRender.setMediaURL((p) => '/media/' + encodeURIComponent(p) + '?pin=' + encodeURIComponent(pin));
})();
