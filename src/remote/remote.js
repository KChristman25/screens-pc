// The web remote, opened in a browser on another computer or a phone.

const $ = (s) => document.querySelector(s);
let pin = localStorage.getItem('screens-pin') || '';
let state = null;            // services, library, live
let pick = localStorage.getItem('screens-pick') || '';   // "svc:<id>" or "lib"
let itemSel = null;          // { presID, itemID }
let outline = null;          // the selected presentation's slides
let live = null;
let events = null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

async function api(path, body) {
  const r = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Pin': pin, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { showLogin('Wrong PIN.'); throw new Error('pin'); }
  return r.json();
}
const cmd = (c) => api('/api/cmd', c).catch(() => {});

function showLogin(err) {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#pinErr').textContent = err || '';
  $('#pin').focus();
}

async function start() {
  const hello = await fetch('/api/hello').then((r) => r.json()).catch(() => null);
  if (!hello) { document.body.textContent = 'Cannot reach the presentation computer.'; return; }
  document.title = 'Screens Remote · ' + hello.name;
  if (hello.needsPin && !pin) return showLogin();
  try { state = await api('/api/state'); } catch { return; }
  $('#login').hidden = true;
  $('#app').hidden = false;
  live = state.live;
  if (!pick || (pick.startsWith('svc:') && !state.services.find((s) => 'svc:' + s.id === pick))) pick = state.services[0] ? 'svc:' + state.services[0].id : 'lib';
  renderPick();
  await followLive(true);
  renderItems();
  connect();
}

function connect() {
  if (events) events.close();
  events = new EventSource('/api/events?pin=' + encodeURIComponent(pin));
  events.addEventListener('open', () => { $('#conn').textContent = 'Connected'; $('#conn').className = 'conn ok'; });
  events.addEventListener('error', () => { $('#conn').textContent = 'Reconnecting…'; $('#conn').className = 'conn bad'; });
  events.addEventListener('live', async (e) => {
    const was = live && live.presID;
    live = JSON.parse(e.data);
    if (live.presID !== was) await followLive(false);
    renderLive(); renderItems(); renderSlides();
  });
  events.addEventListener('library', async () => {
    state = await api('/api/state');
    renderPick();
    if (itemSel) outline = await api('/api/pres/' + encodeURIComponent(itemSel.presID)).catch(() => null);
    renderItems(); renderSlides();
  });
}

/** Shows the live item's slides when the show moves on to another item. */
async function followLive(first) {
  if (live && live.presID) {
    itemSel = { presID: live.presID, itemID: live.itemID };
    if (live.playlistID && first) pick = 'svc:' + live.playlistID;
    outline = await api('/api/pres/' + encodeURIComponent(live.presID)).catch(() => null);
  }
  renderPick(); renderLive(); renderSlides();
}

function renderPick() {
  const s = $('#pick');
  s.innerHTML = '';
  for (const svc of state.services) { const o = el('option', null, svc.name); o.value = 'svc:' + svc.id; s.append(o); }
  const o = el('option', null, 'Library'); o.value = 'lib'; s.append(o);
  s.value = pick;
}
$('#pick').onchange = (e) => { pick = e.target.value; localStorage.setItem('screens-pick', pick); renderItems(); };

function renderItems() {
  const box = $('#items');
  box.innerHTML = '';
  const choose = async (presID, itemID) => {
    itemSel = { presID, itemID };
    outline = await api('/api/pres/' + encodeURIComponent(presID)).catch(() => null);
    renderItems(); renderSlides();
  };
  if (pick === 'lib') {
    for (const p of state.library) {
      const b = el('button', [itemSel && itemSel.presID === p.id && !itemSel.itemID ? 'sel' : '', live && live.presID === p.id ? 'livenow' : ''].join(' '), p.name);
      b.onclick = () => choose(p.id, null);
      box.append(b);
    }
    return;
  }
  const svc = state.services.find((s) => 'svc:' + s.id === pick);
  for (const it of (svc && svc.items) || []) {
    if (it.type === 'header') { box.append(el('span', 'hdr', it.title)); continue; }
    if (!it.presID) continue;
    const b = el('button', [itemSel && itemSel.itemID === it.id ? 'sel' : '', live && live.itemID === it.id ? 'livenow' : ''].join(' '), it.title);
    b.onclick = () => choose(it.presID, it.id);
    box.append(b);
  }
}

function renderSlides() {
  const box = $('#slides');
  box.innerHTML = '';
  if (!outline) return;
  for (const s of outline.slides) {
    const isLive = live && !live.slideCleared && live.presID === outline.id && live.index === s.index;
    const b = el('button', ['slide', isLive ? 'live' : '', s.enabled ? '' : 'off'].join(' '));
    const cap = el('div', 'cap', s.label || s.group);
    cap.style.background = s.color;
    b.append(cap, el('div', 't', s.text || ' '));
    b.onclick = () => {
      const svc = pick.startsWith('svc:') && itemSel && itemSel.itemID ? pick.slice(4) : null;
      cmd({ type: 'go', presID: outline.id, index: s.index, playlistID: svc, itemID: svc ? itemSel.itemID : null });
    };
    box.append(b);
  }
}

function renderLive() {
  if (!live) return;
  $('#liveName').textContent = live.presName && !live.slideCleared ? `${live.presName} · ${live.groupName || ''}` : 'Nothing on the screens';
  $('#liveText').textContent = live.slideCleared ? '' : live.text;
  $('#black').classList.toggle('on', !!live.blackout);
}

$('#prev').onclick = () => cmd({ type: 'prev' });
$('#next').onclick = () => cmd({ type: 'next' });
$('#black').onclick = () => cmd({ type: 'blackout' });
document.querySelectorAll('[data-clear]').forEach((b) => { b.onclick = () => cmd({ type: 'clear', layer: b.dataset.clear }); });
$('#msgGo').onclick = () => cmd({ type: 'stageMessage', text: $('#msg').value });
$('#msgClear').onclick = () => { $('#msg').value = ''; cmd({ type: 'stageMessage', text: '' }); };
$('#pinGo').onclick = () => { pin = $('#pin').value.trim(); localStorage.setItem('screens-pin', pin); start(); };
$('#pin').onkeydown = (e) => { if (e.key === 'Enter') $('#pinGo').click(); };
document.addEventListener('keydown', (e) => {
  if (/^(INPUT|SELECT)$/.test(document.activeElement.tagName)) return;
  if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); cmd({ type: 'next' }); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); cmd({ type: 'prev' }); }
});

start();
