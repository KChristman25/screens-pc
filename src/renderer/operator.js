// The operator window: services, the library, slides, and what is live.

const R = window.ScreensRender;
const api = window.screens;
const $ = (s) => document.querySelector(s);

const REMOTE = !!window.screensRemote;   // this window is another computer's, mirrored over the network
const isMac = (api.platform || navigator.platform || '').toLowerCase().startsWith('mac') || api.platform === 'darwin';
// The window's own layout, kept between launches, as Churchfront Screens keeps UIState.
const ui = Object.assign({ mode: 'edit', serviceOff: false, monitorsOff: false }, JSON.parse(localStorage.getItem('screens-ui') || '{}'));
const saveUI = () => localStorage.setItem('screens-ui', JSON.stringify(ui));
let snap = null;              // the library and settings, from the app
let livePos = null;           // the live position
let view = { playlistID: null, itemID: null, presID: null, kind: 'all', search: '' };
const presByID = () => new Map(snap.presentations.map((p) => [p.id, p]));

const KINDS = [['all', 'All'], ['song', 'Songs'], ['message', 'Messages'], ['scripture', 'Scripture'], ['announcement', 'Announcements'], ['other', 'Other']];

// ---- Small helpers

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const enumCase = (v) => {
  if (v == null) return { name: null };
  if (typeof v === 'string') return { name: v };
  const name = Object.keys(v)[0], body = v[name];
  return { name, value: body && typeof body === 'object' && '_0' in body ? body._0 : body };
};
const slideText = (s) => (s.elements || []).filter((e) => e.kind === 'text').map((e) => e.text || '').join('\n');
function ordered(p) {
  if (!p) return [];
  let groups = p.groups || [];
  const arr = p.arrangementID && (p.arrangements || []).find((a) => a.id === p.arrangementID);
  if (arr) groups = arr.groupIDs.map((id) => groups.find((g) => g.id === id)).filter(Boolean);
  const out = [];
  groups.forEach((g) => (g.slides || []).forEach((s) => out.push({ index: out.length, group: g, slide: s })));
  return out;
}
const lyricsText = (p) => (p.groups || []).map((g) => `[${g.name}]\n` + (g.slides || []).map(slideText).join('\n\n')).join('\n\n');
function themeFor(p) {
  const t = (id) => snap.show.themes.find((x) => x.id === id);
  return (p && p.themeID && t(p.themeID)) || (p && snap.show.typeThemes && t(snap.show.typeThemes[p.kind])) || snap.show.themes[0] || {};
}

let toastTimer;
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, err ? 5000 : 2200);
}
async function edit(name, args) {
  try { return await api.edit(name, args); }
  catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '\w+': (Error: )?/, ''), true); throw e; }
}
async function cmd(c) { const r = await api.cmd(c); if (r && r.ok === false && r.error) toast(r.error, true); return r; }

// ---- Modal and menu

function modal(build) {
  const m = $('#modal'), card = m.querySelector('.card');
  card.innerHTML = '';
  const close = () => { m.hidden = true; card.innerHTML = ''; document.removeEventListener('keydown', esc, true); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc, true);
  build(card, close);
  m.hidden = false;
  const first = card.querySelector('input, textarea, select');
  if (first) first.focus();
  return close;
}
function ask(title, value = '', okText = 'OK') {
  return new Promise((resolve) => {
    modal((card, close) => {
      const input = h('input', { value });
      const done = (v) => { close(); resolve(v); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value); });
      card.append(h('h1', { text: title }), input,
        h('div', { class: 'actions' }, h('button', { text: 'Cancel', onclick: () => done(null) }), h('button', { class: 'primary', text: okText, onclick: () => done(input.value) })));
      setTimeout(() => input.select(), 0);
    });
  });
}
function confirmBox(title, text, okText = 'Delete') {
  return new Promise((resolve) => {
    modal((card, close) => {
      const done = (v) => { close(); resolve(v); };
      card.append(h('h1', { text: title }), h('div', { class: 'note', text }),
        h('div', { class: 'actions' }, h('button', { text: 'Cancel', onclick: () => done(false) }), h('button', { class: 'danger', text: okText, onclick: () => done(true) })));
    });
  });
}
function menu(x, y, entries) {
  const m = $('#menu');
  m.innerHTML = '';
  for (const en of entries) {
    if (!en) continue;
    m.append(h('div', { class: en.danger ? 'danger' : '', text: en.label, onclick: () => { m.hidden = true; en.run(); } }));
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
document.addEventListener('mousedown', (e) => { if (!$('#menu').contains(e.target)) $('#menu').hidden = true; });

// ---- Sidebar: Service, Library and Looks tabs (as Churchfront Screens' sidebar)

const kindIcon = (k) => ScreensIcons.icon(['song', 'message', 'scripture', 'announcement'].includes(k) ? (k === 'announcement' ? 'announcements' : k) : 'other', 14);
const kindName = (k) => ({ song: 'Song', message: 'Message', scripture: 'Scripture', announcement: 'Announcement' }[k] || 'Slides');

function setSideTab(t) { ui.sideTab = t; saveUI(); renderSideTabs(); renderSlides(); }
for (const b of document.querySelectorAll('#sideTabs button')) b.onclick = () => setSideTab(b.dataset.tab);
function renderSideTabs() {
  const t = ui.sideTab || 'service';
  for (const b of document.querySelectorAll('#sideTabs button')) b.classList.toggle('on', b.dataset.tab === t);
  $('#tabService').hidden = t !== 'service';
  $('#tabLibrary').hidden = t !== 'library';
  $('#tabLooks').hidden = t !== 'looks';
}

function serviceMenu(pl, x, y) {
  menu(x, y, [
    { label: 'Rename…', run: async () => { const n = await ask('Rename service', pl.name, 'Rename'); if (n) edit('renamePlaylist', { id: pl.id, name: n }); } },
    { label: 'Delete service', danger: true, run: async () => {
      if (await confirmBox(`Delete "${pl.name}"?`, 'The songs and slides stay in the library. Only the service order is removed.')) {
        if (view.playlistID === pl.id) view.playlistID = null;
        edit('deletePlaylist', { id: pl.id });
      }
    } },
  ]);
}

function renderKinds() {
  const d = $('#kinds');
  d.innerHTML = '';
  for (const [k, label] of KINDS) d.append(h('button', { class: view.kind === k ? 'on' : '', text: label, onclick: () => { view.kind = k; renderLibrary(); renderKinds(); } }));
}

function renderLibrary() {
  const ul = $('#library');
  ul.innerHTML = '';
  const q = view.search.trim().toLowerCase();
  const list = snap.presentations
    .filter((p) => view.kind === 'all' || p.kind === view.kind)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || (q.length > 2 && lyricsText(p).toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const p of list) {
    const li = h('li', {
      class: ['item', p.id === view.libPresID ? 'sel' : '', livePos && !livePos.slideCleared && livePos.presID === p.id ? 'livenow' : ''].join(' '),
      draggable: 'true',
    }, kindIcon(p.kind), h('span', { class: 'name', text: p.name }));
    li.onclick = () => { view.libPresID = p.id; view.presID = p.id; renderLibrary(); renderSlides(); };
    li.ondragstart = (e) => { e.dataTransfer.setData('text/x-pres', p.id); e.dataTransfer.effectAllowed = 'copy'; };
    li.oncontextmenu = (e) => { e.preventDefault(); itemMenu(p, e.clientX, e.clientY); };
    ul.append(li);
  }
  if (!list.length) ul.append(h('li', { class: 'missing', text: q ? 'Nothing matches' : 'Nothing here yet' }));
}

function renderLooksTab() {
  const ul = $('#looksList');
  ul.innerHTML = '';
  for (const l of snap.show.looks) {
    const li = h('li', { class: 'item' + (l.id === snap.show.lookID ? ' sel' : '') }, ScreensIcons.icon('displays', 14), h('span', { class: 'name', text: l.name }),
      l.id === snap.show.lookID ? h('span', { class: 'tag', text: 'NOW' }) : null);
    li.onclick = () => cmd({ type: 'look', lookID: l.id });
    ul.append(li);
  }
  if (!snap.show.looks.length) ul.append(h('li', { class: 'missing', text: 'No looks in this library' }));
}

// ---- The service, in the sidebar

function currentPlaylist() { return snap.show.playlists.find((p) => p.id === view.playlistID) || null; }

function renderServiceHead() {
  const pl = currentPlaylist();
  const d = pl && pl.date ? new Date(pl.date) : null;
  const today = d && d.toDateString() === new Date().toDateString();
  $('#serviceName').textContent = !pl ? 'No service' : d ? d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : pl.name;
  $('#serviceSub').textContent = !pl ? 'Make one with + Service' : d ? pl.name + (today ? ' · today' : '') : `${(pl.items || []).filter((i) => enumCase(i.kind).name !== 'header').length} items`;
  const i = snap.show.playlists.indexOf(pl);
  $('#svcPrev').disabled = i <= 0;
  $('#svcNext').disabled = i < 0 || i >= snap.show.playlists.length - 1;
}
const goService = (step) => {
  const list = snap.show.playlists, i = list.indexOf(currentPlaylist());
  const pl = list[i + step];
  if (pl) { view.playlistID = pl.id; view.itemID = null; render(); }
};
$('#svcPrev').onclick = () => goService(-1);
$('#svcNext').onclick = () => goService(1);
$('#svcPick').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.left, r.bottom + 4, snap.show.playlists.map((pl) => ({ label: (pl.id === view.playlistID ? '✓ ' : '   ') + pl.name, run: () => { view.playlistID = pl.id; view.itemID = null; render(); } })));
};

function renderService() {
  renderServiceHead();
  const pl = currentPlaylist();
  const ul = $('#serviceItems');
  ul.innerHTML = '';
  if (!pl) return;
  const pres = presByID();
  (pl.items || []).forEach((it, i) => {
    const c = enumCase(it.kind);
    let li;
    if (c.name === 'header') {
      li = h('li', { class: 'header' }, h('span', { class: 'dot' }), h('span', { class: 'name', text: c.value || '' }));
    } else if (c.name === 'presentation') {
      const p = pres.get(c.value);
      const isLive = livePos && !livePos.slideCleared && livePos.itemID === it.id;
      li = h('li', { class: ['item', p ? '' : 'missing', it.id === view.itemID ? 'sel' : '', isLive ? 'livenow' : ''].join(' ') },
        p ? kindIcon(p.kind) : ScreensIcons.icon('other', 14), h('span', { class: 'name', text: p ? p.name : 'Missing from library' }));
      li.onclick = () => { view.itemID = it.id; view.presID = p ? p.id : null; renderService(); renderInspector(); scrollToItem(it.id); };
    } else {
      li = h('li', { class: 'item' + (it.id === view.itemID ? ' sel' : '') }, ScreensIcons.icon('media', 14),
        h('span', { class: 'name', text: c.name === 'media' ? (c.value.path || '').split(/[\\/]/).pop() : (c.value || c.name) }));
      li.onclick = () => { view.itemID = it.id; renderService(); scrollToItem(it.id); };
    }
    li.draggable = true;
    li.ondragstart = (e) => { e.dataTransfer.setData('text/x-item', it.id); e.dataTransfer.effectAllowed = 'move'; };
    li.ondragover = (e) => { e.preventDefault(); li.classList.add('drop'); };
    li.ondragleave = () => li.classList.remove('drop');
    li.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); li.classList.remove('drop'); dropOnService(e, i); };
    li.oncontextmenu = (e) => {
      e.preventDefault();
      if (ui.mode === 'show') return;
      menu(e.clientX, e.clientY, [
        { label: 'Move up', run: () => edit('moveInPlaylist', { playlistID: pl.id, itemID: it.id, to: i - 1 }) },
        { label: 'Move down', run: () => edit('moveInPlaylist', { playlistID: pl.id, itemID: it.id, to: i + 1 }) },
        c.name === 'header' ? { label: 'Rename header…', run: async () => {
          const n = await ask('Header', c.value);
          if (n != null) { await edit('removeFromPlaylist', { playlistID: pl.id, itemID: it.id }); edit('addToPlaylist', { playlistID: pl.id, header: n, index: i }); }
        } } : null,
        { label: 'Remove from service', danger: true, run: () => { if (view.itemID === it.id) { view.itemID = null; view.presID = null; } edit('removeFromPlaylist', { playlistID: pl.id, itemID: it.id }); } },
      ]);
    };
    ul.append(li);
  });
  if (!(pl.items || []).length) ul.append(h('li', { class: 'missing', text: 'Add songs and slides from the Library tab (right-click one, or drag it onto the slides).' }));
}

function dropOnService(e, index) {
  const pl = currentPlaylist();
  if (!pl) return;
  const presID = e.dataTransfer.getData('text/x-pres');
  const itemID = e.dataTransfer.getData('text/x-item');
  if (presID) edit('addToPlaylist', { playlistID: pl.id, presID, index });
  else if (itemID) edit('moveInPlaylist', { playlistID: pl.id, itemID, to: index });
}
$('#serviceItems').ondragover = (e) => e.preventDefault();
$('#serviceItems').ondrop = (e) => { e.preventDefault(); dropOnService(e, (currentPlaylist() || { items: [] }).items.length); };

// ---- Slides: the whole service in one scroll, each item under its own header

function currentPres() { return view.presID ? presByID().get(view.presID) : null; }
const showingLibrary = () => ui.sideTab === 'library' && view.libPresID && presByID().has(view.libPresID);

function renderSlides() {
  const area = $('#slideArea');
  const keep = area.scrollTop;
  area.innerHTML = '';
  area.style.setProperty('--tile', (ui.zoom || 300) + 'px');
  const pres = presByID();
  if (showingLibrary()) {
    area.append(itemBlock(pres.get(view.libPresID), null));
  } else {
    const pl = currentPlaylist();
    for (const it of (pl && pl.items) || []) {
      const c = enumCase(it.kind);
      if (c.name === 'header') area.append(h('div', { class: 'section', text: c.value || '' }));
      else if (c.name === 'presentation' && pres.get(c.value)) area.append(itemBlock(pres.get(c.value), it));
      else if (c.name === 'media') area.append(mediaBlock(c.value, it));
    }
  }
  $('#empty').hidden = !!area.children.length;
  area.scrollTop = keep;
  markLive();
}
$('#slideArea').ondragover = (e) => { if (currentPlaylist() && !showingLibrary()) e.preventDefault(); };
$('#slideArea').ondrop = (e) => { e.preventDefault(); dropOnService(e, (currentPlaylist() || { items: [] }).items.length); };

function scrollToItem(itemID) {
  const el = $('#slideArea').querySelector(`[data-item="${CSS.escape(itemID)}"]`);
  if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function itemBlock(p, it) {
  const block = h('div', { class: 'block', 'data-item': it ? it.id : '', 'data-pres': p.id });
  const opts = h('button', { class: 'opt edit-only', title: 'Theme, order and more' }, ScreensIcons.icon('options', 13), ScreensIcons.icon('chevron', 9));
  opts.onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    menu(r.left, r.bottom + 4, [
      ...snap.show.themes.map((t) => ({ label: `${(p.themeID || '') === t.id ? '✓' : '   '} Theme: ${t.name || 'Theme'}`, run: () => edit('updatePresentation', { id: p.id, themeID: t.id }) })),
      { label: `${p.themeID ? '   ' : '✓'} Theme: the kind's own`, run: () => edit('updatePresentation', { id: p.id, themeID: null }) },
      ...((p.arrangements || []).length ? [{ label: `${p.arrangementID ? '   ' : '✓'} Order: as written`, run: () => edit('updatePresentation', { id: p.id, arrangementID: null }) },
        ...p.arrangements.map((a) => ({ label: `${p.arrangementID === a.id ? '✓' : '   '} Order: ${a.name}`, run: () => edit('updatePresentation', { id: p.id, arrangementID: a.id }) }))] : []),
      { label: 'Rename…', run: async () => { const n = await ask('Rename', p.name, 'Rename'); if (n) edit('updatePresentation', { id: p.id, name: n }); } },
      { label: p.loops ? 'Stop looping' : 'Loop (back to the first slide)', run: () => edit('updatePresentation', { id: p.id, loops: !p.loops }) },
      ...(it ? [] : snap.show.playlists.map((pl) => ({ label: `Add to ${pl.name}`, run: () => edit('addToPlaylist', { playlistID: pl.id, presID: p.id }).then(() => toast(`Added to ${pl.name}`)) }))),
    ]);
  };
  block.append(h('div', { class: 'itemhead' },
    h('div', {}, h('div', { class: 'eyebrow', text: kindName(p.kind) }), h('div', { class: 'title', text: p.name })),
    h('span', { class: 'spacer' }),
    opts,
    h('button', { class: 'plus edit-only', title: 'Add slides (type or paste words)', onclick: () => editor(p) }, ScreensIcons.icon('plus', 13)),
    h('button', { class: 'editbtn edit-only', text: 'EDIT', onclick: () => editor(p) })));
  const grid = h('div', { class: 'grid' });
  const theme = themeFor(p);
  const order = ordered(p);
  for (const ps of order) {
    const c = ps.group.color || { r: .55, g: .58, b: .61 };
    const thumb = h('div', { class: 'thumb' });
    const tile = h('div', { class: 'tile' + (ps.slide.enabled === false ? ' off' : ''), 'data-pres': p.id, 'data-index': ps.index, 'data-item': it ? it.id : '' },
      h('div', { class: 'frame' }, thumb, h('div', { class: 'bar', style: { background: R.css(c) } }),
        h('div', { class: 'badges' },
          ps.slide.autoAdvance ? h('span', { title: `Moves on by itself after ${ps.slide.autoAdvance} s` }, ScreensIcons.icon('clock', 12)) : null,
          ps.slide.media ? h('span', { title: ps.slide.media.kind === 'video' ? 'Video' : 'Picture' }, ScreensIcons.icon('photo', 12)) : null,
          ps.slide.notes ? h('span', { title: 'Has stage notes' }, ScreensIcons.icon('message', 12)) : null)),
      h('div', { class: 'cap' }, h('span', { class: 'n', text: String(ps.index + 1) }), h('span', { class: 'gdot', style: { background: R.css(c) } }),
        h('span', { class: 'lbl', text: ps.slide.label || ps.group.name })));
    tile.onclick = () => {
      view.presID = p.id; view.slideSel = { presID: p.id, index: ps.index };
      if (it) view.itemID = it.id;
      cmd({ type: 'go', presID: p.id, index: ps.index, playlistID: it ? view.playlistID : null, itemID: it ? it.id : null });
      renderInspector();
    };
    tile.oncontextmenu = (e) => { e.preventDefault(); if (ui.mode !== 'show') slideMenu(p, ps, e.clientX, e.clientY); };
    grid.append(tile);
    R.thumbnail(thumb, ps.slide, theme);
  }
  if (!order.length) grid.append(h('div', { class: 'empty small', text: 'No slides yet. Click EDIT to type or paste the words.' }));
  block.append(grid);
  return block;
}

function mediaBlock(m, it) {
  const name = (m.path || '').split(/[\\/]/).pop();
  const thumb = h('div', { class: 'thumb' });
  const tile = h('div', { class: 'tile', 'data-item': it.id, 'data-media': m.path || '' },
    h('div', { class: 'frame' }, thumb), h('div', { class: 'cap' }, h('span', { class: 'lbl', text: name })));
  tile.onclick = () => cmd({ type: 'media', media: m });
  const c = R.canvas(thumb, '#000'); const box = R.mediaBox(m, null, { muted: true }); if (box) c.append(box);
  return h('div', { class: 'block', 'data-item': it.id },
    h('div', { class: 'itemhead' }, h('div', {}, h('div', { class: 'eyebrow', text: 'Media' }), h('div', { class: 'title', text: name }))),
    h('div', { class: 'grid' }, tile));
}

function markLive() {
  if (!livePos) return;
  for (const t of document.querySelectorAll('#slideArea .tile')) {
    const on = !livePos.slideCleared && t.dataset.pres === livePos.presID && Number(t.dataset.index) === livePos.index
      && (!t.dataset.item || !livePos.itemID || t.dataset.item === livePos.itemID);
    const media = t.dataset.media && livePos.media && livePos.media.path === t.dataset.media;
    t.classList.toggle('live', !!(on || media));
  }
}

// ---- Transitions: the top bar (Edit) and the bottom strip

function renderTransitions() {
  const tb = $('#transitionBar');
  tb.innerHTML = '';
  const one = (title, layer, t) => {
    t = t || { kind: 'dissolve', duration: layer === 'slide' ? 0.4 : 0.6 };
    const fades = t.kind !== 'cut';
    const set = (patch) => edit('setTransition', { layer, ...t, ...patch });
    const box = h('input', { class: 'mono secs', value: Number(t.duration).toFixed(1) });
    box.onchange = () => { const v = parseFloat(box.value); if (v > 0) set({ duration: Math.min(10, Math.max(0.1, v)) }); };
    const fader = h('input', { type: 'range', min: '0.1', max: '3', step: '0.1', value: String(Math.min(3, t.duration)) });
    fader.disabled = !fades;
    fader.oninput = () => { box.value = Number(fader.value).toFixed(1); };
    fader.onchange = () => set({ duration: Number(fader.value) });
    return h('div', { class: 'tlayer' }, h('span', { class: 'tt', text: title }),
      h('div', { class: 'seg' },
        h('button', { class: !fades ? 'on' : '', text: 'Cut', onclick: () => set({ kind: 'cut' }) }),
        h('button', { class: fades ? 'on' : '', text: 'Fade', onclick: () => set({ kind: 'dissolve' }) })),
      fader, box, h('span', { class: 'dim', text: 's' }));
  };
  tb.append(one('Words', 'slide', snap.show.slideTransition), h('span', { class: 'vline' }), one('Media', 'media', snap.show.mediaTransition));
  const label = (t, d) => (t && t.kind === 'cut' ? 'Cut' : `Dissolve ${Number((t && t.duration) ?? d).toFixed(1)} s`);
  $('#bbWords').textContent = label(snap.show.slideTransition, 0.4);
  $('#bbMedia').textContent = label(snap.show.mediaTransition, 0.6);
}
$('#zoom').oninput = (e) => { ui.zoom = Number(e.target.value); saveUI(); $('#slideArea').style.setProperty('--tile', ui.zoom + 'px'); };

// ---- Inspector: Slide and Tools

function setInspTab(t) { ui.inspTab = t; saveUI(); renderInspTabs(); }
for (const b of document.querySelectorAll('#inspTabs button')) b.onclick = () => setInspTab(b.dataset.tab);
function renderInspTabs() {
  const t = ui.inspTab || 'slide';
  for (const b of document.querySelectorAll('#inspTabs button')) b.classList.toggle('on', b.dataset.tab === t);
  $('#inspSlide').hidden = t !== 'slide';
  $('#inspTools').hidden = t !== 'tools';
}

function renderInspector() {
  const box = $('#inspSlide');
  box.innerHTML = '';
  const sel = view.slideSel;
  const p = sel && presByID().get(sel.presID);
  const ps = p && ordered(p)[sel.index];
  if (!ps) { box.append(h('div', { class: 'note', text: 'Open a song or presentation and click a slide to see what it does.' })); return; }
  const thumb = h('div', { class: 'preview' });
  box.append(
    h('div', { class: 'eyebrow', text: `${kindName(p.kind)} · ${ps.group.name} · ${ps.index + 1} of ${ordered(p).length}` }),
    h('div', { class: 'title', text: p.name }),
    thumb,
    h('h3', { text: 'Words' }),
    h('div', { class: 'nexttext', text: slideText(ps.slide) || '(no words)' }),
    h('h3', { text: 'What it does' }),
    h('ul', { class: 'does' },
      h('li', { text: 'Shows on the slide layer of every screen the look puts it on' }),
      ps.slide.media ? h('li', { text: `Puts its ${ps.slide.media.kind === 'video' ? 'video' : 'picture'} on the media layer` }) : null,
      ps.slide.autoAdvance ? h('li', { text: `Moves on by itself after ${ps.slide.autoAdvance} s` }) : null,
      ps.slide.enabled === false ? h('li', { text: 'Turned off: Next skips it' }) : null));
  const notes = h('textarea', { rows: '3', placeholder: 'Shown on stage displays', disabled: ui.mode === 'show' });
  notes.value = ps.slide.notes || '';
  notes.onchange = () => edit('setSlideNotes', { id: p.id, slideID: ps.slide.id, notes: notes.value });
  box.append(h('h3', { text: 'Stage notes' }), notes);
  R.thumbnail(thumb, ps.slide, themeFor(p));
}

function slideMenu(p, ps, x, y) {
  menu(x, y, [
    { label: 'Notes for the stage…', run: async () => {
      const n = await ask('Slide notes (shown on stage screens)', ps.slide.notes || '', 'Save');
      if (n != null) edit('setSlideNotes', { id: p.id, slideID: ps.slide.id, notes: n });
    } },
    { label: ps.slide.media ? 'Change picture or video…' : 'Add picture or video…', run: () => edit('addMediaToSlide', { id: p.id, slideID: ps.slide.id }) },
    ps.slide.media ? { label: 'Remove picture or video', run: () => edit('removeSlideMedia', { id: p.id, slideID: ps.slide.id }) } : null,
    { label: ps.slide.enabled === false ? 'Turn slide on' : 'Turn slide off (skip it)', run: () => edit('toggleSlide', { id: p.id, slideID: ps.slide.id }) },
  ]);
}

function itemMenu(p, x, y) {
  menu(x, y, [
    { label: 'Edit words…', run: () => editor(p) },
    { label: 'Rename…', run: async () => { const n = await ask('Rename', p.name, 'Rename'); if (n) edit('updatePresentation', { id: p.id, name: n }); } },
    { label: p.loops ? 'Stop looping' : 'Loop (back to the first slide)', run: () => edit('updatePresentation', { id: p.id, loops: !p.loops }) },
    ...snap.show.playlists.map((pl) => ({ label: `Add to ${pl.name}`, run: () => edit('addToPlaylist', { playlistID: pl.id, presID: p.id }).then(() => toast(`Added to ${pl.name}`)) })),
    { label: 'Delete from library', danger: true, run: async () => {
      if (await confirmBox(`Delete "${p.name}"?`, 'It moves to the Recycle Bin and comes out of every service.')) {
        if (view.presID === p.id) { view.presID = null; view.itemID = null; }
        edit('deletePresentation', { id: p.id });
      }
    } },
  ]);
}

// ---- Editor: new item, or the words of one

function editor(p, playlistID) {
  modal((card, close) => {
    const name = h('input', { value: p ? p.name : '', placeholder: 'Name' });
    const kind = h('select', {}, ...KINDS.slice(1).map(([k, l]) => h('option', { value: k, text: l.replace(/s$/, '') })));
    kind.value = p ? p.kind : 'song';
    const words = h('textarea', { rows: 18, spellcheck: 'true', placeholder: '[Verse 1]\nFirst line of the first slide\nSecond line\n\nFirst line of the second slide\n\n[Chorus]\n...' });
    words.value = p ? lyricsText(p) : '';
    const save = async () => {
      if (!name.value.trim()) { name.focus(); return; }
      if (p) await edit('updatePresentation', { id: p.id, name: name.value, kind: kind.value, lyrics: words.value });
      else {
        const r = await edit('createPresentation', { name: name.value, kind: kind.value, lyrics: words.value, playlistID });
        view.presID = r.id;
        if (!playlistID) view.playlistID = null;
      }
      close();
    };
    card.append(
      h('h1', { text: p ? 'Edit words' : 'New song or slides' }),
      h('div', { class: 'two' }, h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Type', kind)),
      h('label', { class: 'f' }, 'Words', words),
      h('div', { class: 'note', text: 'A blank line starts a new slide. A line like [Verse 1], [Chorus] or [Bridge] starts a section. Changing the words keeps each slide\'s notes, media and layout.' }),
      h('div', { class: 'actions' }, h('button', { text: 'Cancel', onclick: close }), h('button', { class: 'primary', text: p ? 'Save' : 'Create', onclick: save })),
    );
  });
}

// ---- Bible

function bibleDialog() {
  modal((card, close) => {
    const ref = h('input', { placeholder: 'John 3:16-18, Psalm 23, 1 Cor 13:4-7', list: 'books' });
    const dl = h('datalist', { id: 'books' }, ...snap.bible.books.map((b) => h('option', { value: b + ' ' })));
    const per = h('select', {}, h('option', { value: '1', text: '1 verse per slide' }), h('option', { value: '2', text: '2 verses per slide' }), h('option', { value: '3', text: '3 verses per slide' }));
    const out = h('div', { class: 'verses', text: 'Type a reference.' });
    const svc = h('select', {}, h('option', { value: '', text: 'Library only' }), ...snap.show.playlists.map((pl) => h('option', { value: pl.id, text: 'Also add to ' + pl.name })));
    if (view.playlistID) svc.value = view.playlistID;
    let timer;
    ref.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!ref.value.trim()) { out.textContent = 'Type a reference.'; return; }
        const r = await api.edit('bibleLookup', { ref: ref.value });
        out.className = r.error ? 'verses err' : 'verses';
        out.textContent = r.error || r.title + '\n\n' + r.verses.map((v) => `${v.n} ${v.text}`).join('\n');
      }, 200);
    };
    const make = async (goLive) => {
      const r = await edit('makeScripture', { ref: ref.value, perSlide: parseInt(per.value, 10), playlistID: svc.value || null });
      close();
      view.presID = r.id;
      if (!svc.value) view.playlistID = null;
      else { const pl = snap.show.playlists.find((x) => x.id === svc.value); view.itemID = pl && (pl.items || []).slice(-1)[0] ? pl.items.slice(-1)[0].id : null; }
      render();
      if (goLive) cmd({ type: 'go', presID: r.id, index: 0, playlistID: svc.value || null, itemID: view.itemID });
    };
    ref.addEventListener('keydown', (e) => { if (e.key === 'Enter') make(false); });
    card.append(
      h('h1', { text: `Bible (${snap.bible.translation})` }), ref, dl,
      h('div', { class: 'row' }, per, svc),
      out,
      h('div', { class: 'actions' }, h('button', { text: 'Cancel', onclick: close }), h('button', { text: 'Make slides', onclick: () => make(false) }), h('button', { class: 'primary', text: 'Make slides and go live', onclick: () => make(true) })),
    );
  });
}

// ---- Settings: screens, remote, library

function settingsDialog() {
  if (ui.mode === 'setup') { const page = $('#setupPage'); page.innerHTML = ''; buildSettings(page, () => {}); return; }
  modal(buildSettings);
}
function buildSettings(card, close) {
  {
    const s = snap.settings;
    // Screens
    const rows = snap.show.screens.map((scr) => {
      const out = s.outputs[scr.id] || { type: 'none' };
      const sel = h('select', {},
        h('option', { value: 'none', text: 'Off' }),
        h('option', { value: 'window', text: 'A window (for testing)' }),
        ...snap.displays.map((d, i) => h('option', { value: 'display:' + d.id, text: `${d.label || 'Display ' + (i + 1)} ${d.size}${d.primary ? ' (main display)' : ''}` })));
      sel.value = out.type === 'display' ? 'display:' + out.displayId : out.type;
      if (out.type === 'display' && !snap.displays.find((d) => d.id === out.displayId)) {
        sel.append(h('option', { value: 'display:' + out.displayId, text: `${out.label || 'A display'} (not connected)` }));
        sel.value = 'display:' + out.displayId;
      }
      sel.onchange = async () => {
        let output = { type: sel.value };
        if (sel.value.startsWith('display:')) {
          const d = snap.displays.find((x) => String(x.id) === sel.value.slice(8));
          if (d && d.primary && !(await confirmBox('Use the main display?', 'This screen would cover the display this window is on. You can close it again from Settings.', 'Use it'))) { sel.value = out.type === 'display' ? 'display:' + out.displayId : out.type; return; }
          output = { type: 'display', displayId: d ? d.id : null, label: d ? d.label : '' };
        }
        edit('setOutput', { screenID: scr.id, output });
      };
      const layout = scr.role === 'stage' && snap.show.stageLayouts.length > 1
        ? (() => { const ls = h('select', {}, ...snap.show.stageLayouts.map((l) => h('option', { value: l.id, text: l.name || 'Layout' }))); ls.value = scr.stageLayoutID || ''; ls.onchange = () => edit('setScreenStageLayout', { id: scr.id, layoutID: ls.value }); return ls; })()
        : null;
      return h('tr', {},
        h('td', {}, h('b', { text: scr.name }), h('div', { class: 'note', text: scr.role === 'stage' ? 'Stage display' : 'Audience' })),
        h('td', {}, sel, layout),
        h('td', {}, h('button', { class: 'small', text: 'Rename', onclick: async () => { const n = await ask('Screen name', scr.name); if (n) { await edit('renameScreen', { id: scr.id, name: n }); close(); settingsDialog(); } } }),
          ' ', h('button', { class: 'small danger', text: 'Remove', onclick: async () => { if (await confirmBox(`Remove ${scr.name}?`, 'The screen comes out of this library.')) { await edit('removeScreen', { id: scr.id }); settingsDialog(); } } })));
    });

    // Remote
    const r = snap.remote || {};
    const on = h('input', { type: 'checkbox' }); on.checked = !!s.remote.enabled;
    const port = h('input', { value: String(s.remote.port || 8090), style: { width: '90px' } });
    const pin = h('input', { value: s.remote.pin || '', placeholder: 'No PIN', style: { width: '120px' } });
    const status = h('div');
    const showStatus = (st) => {
      status.innerHTML = '';
      if (st.error) status.append(h('div', { class: 'err', text: st.error }));
      else if (st.running) {
        status.append(h('div', { class: 'note', text: 'On the Mac or another computer on this network, open a browser and go to:' }));
        for (const a of st.addresses) status.append(h('div', { class: 'addr', text: a.url }));
        if (!st.addresses.length) status.append(h('div', { class: 'err', text: 'This computer is not on a network.' }));
        status.append(h('div', { class: 'note', text: 'Or on the other computer, open Screens and click Connect at the top: this computer shows up by name.' }));
        status.append(h('div', { class: 'note', text: 'The first time, Windows may ask whether to allow Screens PC on the network. Choose Allow (Private networks).' }));
      } else status.append(h('div', { class: 'note', text: 'The remote is off.' }));
    };
    showStatus(r);
    const applyRemote = async () => showStatus(await edit('setRemote', { enabled: on.checked, port: port.value, pin: pin.value }));
    on.onchange = applyRemote;

    if (REMOTE) {
      card.append(h('h1', { text: 'Setup' }), h('h3', { text: 'Screens' }), h('table', {}, ...rows),
        h('div', { class: 'row' }, h('button', { class: 'small', text: '+ Audience screen', onclick: async () => { await edit('addScreen', { role: 'audience' }); settingsDialog(); } }),
          h('button', { class: 'small', text: '+ Stage display', onclick: async () => { await edit('addScreen', { role: 'stage' }); settingsDialog(); } })),
        h('div', { class: 'note', text: `You are controlling ${document.title.replace(/^Screens · /, '')}. These are its screens. Its web remote and library folder are set on that computer.` }),
        h('div', { class: 'actions' }, h('button', { class: 'primary', text: 'Done', onclick: close })));
      return;
    }
    card.append(
      h('h1', { text: ui.mode === 'setup' ? 'Setup' : 'Settings' }),
      h('h3', { text: 'Screens' }),
      h('table', {}, ...rows),
      h('div', { class: 'row' }, h('button', { class: 'small', text: '+ Audience screen', onclick: async () => { await edit('addScreen', { role: 'audience' }); settingsDialog(); } }),
        h('button', { class: 'small', text: '+ Stage display', onclick: async () => { await edit('addScreen', { role: 'stage' }); settingsDialog(); } })),
      h('div', { class: 'note', text: 'Which display each screen uses is saved on this computer only, so a library shared with a Mac keeps both computers\' setups.' }),
      h('h3', { text: 'Web remote' }),
      h('div', { class: 'row' }, 'This computer\'s name in Connect',
        (() => { const n = h('input', { value: snap.computerName || '', style: { flex: '1' } }); n.onchange = () => edit('setComputerName', { name: n.value }); return n; })()),
      h('div', { class: 'row' }, h('label', { class: 'row' }, on, 'Let other computers run the show'), h('span', { class: 'spacer' }),
        'Port', port, 'PIN', pin, h('button', { class: 'small', text: 'Apply', onclick: applyRemote })),
      status,
      h('h3', { text: 'Library' }),
      h('div', { class: 'addr', style: { fontSize: '13px' }, text: snap.root }),
      h('div', { class: 'row' },
        h('button', { class: 'small', text: 'Choose another folder…', onclick: async () => { const x = await edit('chooseLibrary'); if (!x.canceled) { view = { ...view, playlistID: null, itemID: null, presID: null }; close(); } } }),
        h('button', { class: 'small', text: 'Show in folder', onclick: () => edit('openLibraryFolder') }),
        h('button', { class: 'small', text: 'Reload', onclick: () => edit('reloadLibrary') })),
      h('div', { class: 'note', text: 'This is the same format Churchfront Screens uses on a Mac. Copy the whole folder between computers to move a library.' }),
      ...(snap.problems || []).map((p) => h('div', { class: 'err', text: p })),
      h('div', { class: 'actions' }, h('button', { class: 'primary', text: 'Done', onclick: close })),
    );
  }
}

// ---- Connect: control another computer

function connectDialog() {
  modal((card, close) => {
    const list = h('div', { class: 'found' });
    const recentBox = h('div', { class: 'found' });
    const manual = h('input', { placeholder: '192.168.1.20:8090', style: { flex: '1' } });
    const go = async (url, name) => { await edit('connect', { url, name }); close(); };
    const row = (c, extra) => h('button', { class: 'comp', onclick: () => go(c.url, c.name) },
      h('span', { class: 'ic', text: '🖥' }),
      h('span', {}, h('div', { class: 'nm', text: c.name + (c.self ? ' (this computer)' : '') }), h('div', { class: 'ad', text: c.url.replace('http://', '') + (c.needsPin ? ' · PIN' : '') })),
      extra || null,
      h('span', { class: 'go', text: 'Connect ▶' }));
    const search = async () => {
      list.innerHTML = '';
      list.append(h('div', { class: 'searching', text: 'Looking for computers running Screens on this network…' }));
      const r = await edit('discover');
      list.innerHTML = '';
      const others = r.found.filter((c) => !c.self);
      for (const c of others) list.append(row(c));
      if (!others.length) {
        list.append(h('div', { class: 'note', text: 'No other computers found. On the computer you want to control, open Screens, go to Settings and turn on "Let other computers run the show". Both computers have to be on the same network.' }));
      }
      recentBox.innerHTML = '';
      const seen = new Set(r.found.map((c) => c.url));
      const recent = r.recent.filter((x) => !seen.has(x.url));
      if (recent.length) {
        recentBox.append(h('h3', { text: 'Used before' }));
        for (const x of recent) {
          const forget = h('span', { class: 'small', text: 'Forget', style: { color: 'var(--dim)', fontSize: '12px' }, onclick: (e) => { e.stopPropagation(); edit('forgetRecent', { url: x.url }).then(search); } });
          recentBox.append(row(x, forget));
        }
      }
    };
    manual.addEventListener('keydown', (e) => { if (e.key === 'Enter' && manual.value.trim()) go(manual.value.trim()); });
    card.append(
      h('h1', { text: 'Control another computer' }),
      h('div', { class: 'note', text: 'Pick the computer running the show. Its slides, services and buttons open in a window here.' }),
      list, recentBox,
      h('h3', { text: 'Or type its address' }),
      h('div', { class: 'row' }, manual, h('button', { text: 'Connect', onclick: () => manual.value.trim() && go(manual.value.trim()) })),
      h('div', { class: 'actions' }, h('button', { text: 'Search again', onclick: search }), h('button', { class: 'primary', text: 'Close', onclick: close })),
    );
    search();
  });
}
$('#connectBtn').onclick = connectDialog;
api.on('connect', connectDialog);
api.on('open-settings', () => settingsDialog());

// ---- Updates: a button in the top right when a new version is out

function renderUpdate(st) {
  const b = $('#updateBtn');
  b.className = 'update';
  b.hidden = !st || !['available', 'downloading', 'ready', 'error'].includes(st.status);
  if (b.hidden) return;
  if (st.status === 'available') { b.textContent = `Update to ${st.latest}`; b.title = st.notes || 'A new version of Screens PC is ready'; }
  if (st.status === 'downloading') { b.textContent = `Updating… ${st.percent || 0}%`; b.classList.add('busy'); }
  if (st.status === 'ready') b.textContent = 'Restart to update';
  if (st.status === 'error') { b.textContent = 'Update failed. Try again'; b.title = st.error || ''; b.classList.add('err'); }
}
$('#updateBtn').onclick = async () => {
  const st = await api.updateState();
  if (st.status === 'downloading') return;
  const onAir = livePos && (!livePos.slideCleared || livePos.media);
  const ok = await confirmBox(`Update to ${st.latest || 'the new version'}?`,
    (onAir ? 'Something is on the screens right now. ' : '') + 'Screens PC downloads the new version, closes and opens again in a few seconds. The screens go black while it restarts. Your songs, services and settings stay as they are.',
    'Update now');
  if (ok) api.updateInstall();
};
api.on('update', renderUpdate);
api.updateState().then(renderUpdate);

// ---- Live panel

let previewCanvas = null, lastPreview = '';
function renderLive(data) {
  if (!data) return;
  livePos = data.position;
  const f = data.preview;
  const key = JSON.stringify([f.slide, f.theme, f.media && f.media.path, f.blackout]);
  if (key !== lastPreview) {
    lastPreview = key;
    const host = $('#preview');
    if (!previewCanvas) previewCanvas = R.canvas(host, '#000');
    previewCanvas.innerHTML = '';
    if (!f.blackout) {
      if (f.media) { const m = R.mediaBox(f.media, null, { muted: true }); if (m) previewCanvas.append(m); }
      if (f.slide) { const s = R.slide(f.slide, f.theme, { noBackground: f.noBackground }); previewCanvas.append(s); requestAnimationFrame(() => R.fitAll(s)); }
    }
  }
  const info = $('#liveInfo');
  info.innerHTML = '';
  if (livePos.presName && !livePos.slideCleared) info.append(h('b', { text: livePos.presName }), ' · ', livePos.groupName || '');
  else info.append(livePos.media ? 'Media only' : 'Nothing on the screens');
  $('#nextText').textContent = livePos.nextText || '';
  renderTopState();
  renderMonitors(f);
  markLive();
  renderServiceMarkers();
}
function renderServiceMarkers() {
  // Redraw the lists, which mark the live item, only when the live item changes.
  const key = [livePos.slideCleared, livePos.presID, livePos.itemID].join('|');
  if (key === renderServiceMarkers.last) return;
  renderServiceMarkers.last = key;
  renderService(); renderLibrary();
}

function renderRemoteBadge(st) {
  const b = $('#remoteBadge');
  if (!st || !st.running) { b.className = 'badge down'; b.textContent = 'Remote off'; b.title = 'Web remote: off. Click to set it up.'; return; }
  b.className = 'badge up';
  b.textContent = 'Remote on';
  b.title = 'Web remote: on at ' + ((st.addresses[0] && st.addresses[0].url.replace('http://', '')) || 'this computer') + '. Click for Setup.';
}

// ---- Top bar (as Churchfront Screens' toolbar)

for (const el of document.querySelectorAll('[data-icon]')) {
  el.prepend(ScreensIcons.icon(el.dataset.icon, Number(el.dataset.size) || (el.classList.contains('tb-pane') || el.classList.contains('tb-icon') ? 13 : 11)));
}
// Hide the logo if its file is missing (also when it already failed before this line ran).
$('#logo').onerror = () => { $('#logo').hidden = true; };
if ($('#logo').complete && !$('#logo').naturalWidth) $('#logo').hidden = true;
if (api.platform === 'darwin' && !REMOTE) document.body.classList.add('mac-titlebar');
if (REMOTE) { $('#connectBtn').hidden = true; $('#updateBtn').remove(); $('#remoteBadge').hidden = true; }

function setMode(m) {
  ui.mode = m; saveUI();
  document.body.classList.toggle('mode-show', m === 'show');
  document.body.classList.toggle('mode-setup', m === 'setup');
  $('#setupPage').hidden = m !== 'setup';
  for (const b of document.querySelectorAll('#modeSwitch button')) b.classList.toggle('on', b.dataset.mode === m);
  if (m === 'setup') settingsDialog(); else $('#setupPage').innerHTML = '';
}
for (const b of document.querySelectorAll('#modeSwitch button')) b.onclick = () => setMode(b.dataset.mode);

function applyPanes() {
  document.body.classList.toggle('monitors-off', !!ui.monitorsOff);
  $('#paneService').classList.toggle('on', !ui.serviceOff);
  document.body.classList.toggle('side-off', !!ui.serviceOff);
  $('#paneService').title = (ui.serviceOff ? 'Show' : 'Hide') + ' the service (' + (isMac ? 'Command Option 1' : 'Ctrl+Alt+1') + ')';
  const mb = $('#monitorsBtn');
  mb.replaceChildren(ScreensIcons.icon(ui.monitorsOff ? 'monitorsOff' : 'monitors', 13));
  mb.title = (ui.monitorsOff ? 'Show' : 'Hide') + ' the Program and Next monitors (' + (isMac ? 'Command Option P' : 'Ctrl+Alt+P') + ')';
}
$('#paneService').onclick = () => { ui.serviceOff = !ui.serviceOff; saveUI(); applyPanes(); };
$('#monitorsBtn').onclick = () => { ui.monitorsOff = !ui.monitorsOff; saveUI(); applyPanes(); };

function renderLooks() {
  const l = snap.show.looks.find((x) => x.id === snap.show.lookID) || snap.show.looks[0];
  $('#lookBtn').hidden = !snap.show.looks.length;
  $('#lookName').textContent = l ? l.name : '';
  // A warning dot on Screens while no audience screen has an output.
  const outs = snap.settings.outputs || {};
  const hasAudience = snap.show.screens.some((s) => s.role === 'audience' && s.enabled !== false && outs[s.id] && outs[s.id].type !== 'none');
  $('#screensWarn').hidden = hasAudience;
  $('#screensBtn').title = hasAudience ? 'Screen setup' : 'Choose your presentation screen';
}
$('#lookBtn').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.left, r.bottom + 4, snap.show.looks.map((l) => ({ label: (l.id === snap.show.lookID ? '✓ ' : '   ') + l.name, run: () => cmd({ type: 'look', lookID: l.id }) })));
};

function renderTopState() {
  if (!livePos) return;
  const ann = livePos.presKind === 'announcement';
  const slideUp = !livePos.slideCleared && !!livePos.presID;
  const on = { slide: slideUp && !ann, announcements: slideUp && ann, media: !!livePos.media, messages: !!livePos.stageMessage, logo: !!livePos.blackout };
  for (const b of document.querySelectorAll('#clearBar button')) b.classList.toggle('on', !!on[b.dataset.clear]);
  $('#clearAll').classList.toggle('on', slideUp || on.media || on.messages);
  $('#outputsSwitch').classList.toggle('on', livePos.showScreens !== false);
}
const clearCmd = {
  slide: { type: 'clear', layer: 'slide' },
  media: { type: 'clear', layer: 'media' },
  messages: { type: 'clear', layer: 'message' },
  announcements: { type: 'clear', layer: 'announcements' },
  logo: { type: 'blackout' },
};
for (const b of document.querySelectorAll('#clearBar button')) b.onclick = () => clearCmd[b.dataset.clear] && cmd(clearCmd[b.dataset.clear]);
$('#clearAll').onclick = () => cmd({ type: 'clear', layer: 'all' });
$('#prevSlide').onclick = () => cmd({ type: 'prev' });
$('#nextBtnTop').onclick = () => cmd({ type: 'next' });
$('#nextItem').onclick = () => cmd({ type: 'nextItem' });
$('#outputsSwitch').onclick = () => cmd({ type: 'showScreens', on: !(livePos && livePos.showScreens !== false) });
$('#screensBtn').onclick = () => setMode('setup');
$('#prevBtn').onclick = () => cmd({ type: 'prev' });
$('#nextBtn').onclick = () => cmd({ type: 'next' });

// The clear labels give way to icons when the window is narrow, as in the Mac app.
function fitTop() {
  const top = $('#top'), cl = document.body.classList;
  const steps = ['narrow-top', 'narrower-top'];
  cl.remove(...steps);
  for (const st of steps) { if (top.scrollWidth <= top.clientWidth + 1) break; cl.add(st); }
}
addEventListener('resize', fitTop);

const clockFmt = () => { const d = new Date(); return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`; };
setInterval(() => { $('#clock').textContent = clockFmt(); }, 1000);
$('#clock').textContent = clockFmt();

// ---- Program and Next monitors

let programCanvas = null, lastProgram = '';
function renderMonitors(f) {
  const key = JSON.stringify([f.slide, f.theme, f.media && f.media.path, f.blackout, livePos.showScreens]);
  const onAir = !livePos.slideCleared || !!livePos.media;
  $('#tallyProgram').className = 'tally' + (onAir ? ' program' : '');
  $('#monProgram').classList.toggle('onair', onAir);
  if (key !== lastProgram) {
    lastProgram = key;
    if (!programCanvas) programCanvas = R.canvas($('#monProgram'), '#000');
    programCanvas.innerHTML = '';
    if (!f.blackout) {
      if (f.media) { const m = R.mediaBox(f.media, null, { muted: true }); if (m) programCanvas.append(m); }
      if (f.slide) { const sl = R.slide(f.slide, f.theme, { noBackground: f.noBackground }); programCanvas.append(sl); requestAnimationFrame(() => R.fitAll(sl)); }
    }
  }
  const pres = livePos.presID && presByID().get(livePos.presID);
  const order = ordered(pres);
  $('#programDetail').textContent = pres && !livePos.slideCleared
    ? `${pres.name} · ${livePos.groupName || ''} · ${livePos.index + 1}/${order.length}` : (livePos.media ? 'Media' : 'Clear');
  // Next: the next slide of what's live, or the first slide of what's open.
  let next = null, nextPres = null;
  if (pres && !livePos.slideCleared) {
    next = order.slice(livePos.index + 1).find((x) => x.slide.enabled !== false) || null; nextPres = pres;
    if (!next && pres.loops) next = order.find((x) => x.slide.enabled !== false) || null;
    if (!next) {
      const pl = snap.show.playlists.find((x) => x.id === livePos.playlistID);
      const items = (pl && pl.items) || [];
      for (let i = items.findIndex((it) => it.id === livePos.itemID) + 1; i > 0 && i < items.length; i++) {
        const c = enumCase(items[i].kind);
        const p2 = c.name === 'presentation' && presByID().get(c.value);
        if (p2 && ordered(p2).length) { nextPres = p2; next = ordered(p2)[0]; break; }
      }
    }
  } else if (currentPres()) { nextPres = currentPres(); next = ordered(nextPres).find((x) => x.slide.enabled !== false) || null; }
  const box = $('#monNext');
  box.innerHTML = '';
  if (next) R.thumbnail(box, next.slide, themeFor(nextPres));
  $('#nextDetail').textContent = next ? `${next.group.name} · ${next.index + 1}` : 'Nothing next';
}

$('#stageSend').onclick = () => cmd({ type: 'stageMessage', text: $('#stageMsg').value });
$('#stageMsg').onkeydown = (e) => { if (e.key === 'Enter') $('#stageSend').click(); };
$('#stageClear').onclick = () => { $('#stageMsg').value = ''; cmd({ type: 'stageMessage', text: '' }); };
$('#settingsBtn').onclick = () => (ui.mode === 'setup' ? null : settingsDialog());
$('#remoteBadge').onclick = () => setMode('setup');
$('#newService').onclick = async () => { const n = await ask('New service', 'Sunday', 'Create'); if (n) { const r = await edit('createPlaylist', { name: n }); view.playlistID = r.id; view.itemID = null; view.presID = null; setSideTab('service'); render(); } };
$('#newItem').onclick = () => editor(null, view.playlistID);
$('#bibleBtn').onclick = bibleDialog;
$('#search').oninput = (e) => { view.search = e.target.value; renderLibrary(); };
$('#serviceMenu').onclick = (e) => { const pl = currentPlaylist(); if (pl) serviceMenu(pl, e.clientX, e.clientY); };
$('#addHeader').onclick = async () => { const pl = currentPlaylist(); const n = pl && await ask('Header', 'Worship', 'Add'); if (n) edit('addToPlaylist', { playlistID: pl.id, header: n }); };

// Keyboard: the show keys work anywhere except while typing.
document.addEventListener('keydown', (e) => {
  if (!$('#modal').hidden) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (typing && !/^F\d+$/.test(e.key)) return;
  const k = e.key;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod && (k === 'k' || k === 'K')) { e.preventDefault(); if (!REMOTE) connectDialog(); return; }
  // Modes: Control Command 1/2/4 on a Mac, Ctrl Shift 1/2/4 on a PC.
  const modeKey = isMac ? e.ctrlKey && e.metaKey : e.ctrlKey && e.shiftKey;
  if (modeKey && ['Digit1', 'Digit2', 'Digit4'].includes(e.code)) { e.preventDefault(); setMode({ Digit1: 'show', Digit2: 'edit', Digit4: 'setup' }[e.code]); return; }
  if (mod && e.altKey && e.code === 'Digit1') { e.preventDefault(); $('#paneService').click(); return; }
  if (mod && e.altKey && e.code === 'KeyP') { e.preventDefault(); $('#monitorsBtn').click(); return; }
  if (mod && !e.altKey && !e.shiftKey && e.code === 'Digit1') { e.preventDefault(); $('#outputsSwitch').click(); return; }
  if (k === ' ' || k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown') { e.preventDefault(); cmd({ type: 'next' }); }
  else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') { e.preventDefault(); cmd({ type: 'prev' }); }
  else if (k === 'F1') { e.preventDefault(); cmd({ type: 'clear', layer: 'all' }); }
  else if (k === 'F2') { e.preventDefault(); cmd(clearCmd.slide); }
  else if (k === 'F3') { e.preventDefault(); cmd(clearCmd.media); }
  else if (k === 'F5') { e.preventDefault(); cmd(clearCmd.messages); }
  else if (k === 'F6' || k === 'b' || k === 'B') { e.preventDefault(); cmd(clearCmd.logo); }
});

// ---- Startup

function render() {
  // Drop selections that point at things no longer there.
  if (view.playlistID && !currentPlaylist()) { view.playlistID = null; view.itemID = null; }
  if (view.presID && !currentPres()) view.presID = null;
  renderSideTabs(); renderInspTabs(); renderKinds(); renderLibrary(); renderService(); renderLooksTab(); renderSlides(); renderTransitions(); renderLooks(); renderInspector();
  $('#zoom').value = String(ui.zoom || 300);
  if (livePos && lastFrame) renderLive({ position: livePos, preview: lastFrame });
}
let lastFrame = null;
api.on('library', (s) => {
  snap = s; render();
  if (ui.mode === 'setup' && !$('#setupPage').contains(document.activeElement)) settingsDialog();
});
api.on('live', (d) => { lastFrame = d.preview; renderLive(d); });
api.on('remote', (st) => { if (snap) snap.remote = st; renderRemoteBadge(st); });

(async () => {
  snap = await api.snapshot();
  if (!view.playlistID && snap.show.playlists[0]) view.playlistID = snap.show.playlists[0].id;
  // Start on the first item of the service, so its slides are ready to click.
  const first = currentPlaylist() && (currentPlaylist().items || []).find((i) => enumCase(i.kind).name === 'presentation' && presByID().has(enumCase(i.kind).value));
  if (first) { view.itemID = first.id; view.presID = enumCase(first.kind).value; }
  render();
  applyPanes(); setMode(ui.mode); fitTop();
  if (REMOTE) document.title = 'Screens · ' + (snap.computerName || 'another computer');
  const d = await api.live();
  lastFrame = d.preview;
  renderLive(d);
  renderRemoteBadge(snap.remote);
  if (snap.problems && snap.problems.length) toast(snap.problems[0], true);
})();
