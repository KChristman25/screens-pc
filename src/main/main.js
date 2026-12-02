// Screens PC: the app. Opens the library, the operator window and one window per
// screen, and runs the web remote when it is turned on.

const { app, BrowserWindow, ipcMain, protocol, net, screen, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const L = require('./library');
const { Live } = require('./live');
const { Bible } = require('./bible');
const { RemoteServer, presOutline } = require('./remote');
const discovery = require('./discovery');
const { Updates } = require('./updater');
const os = require('os');

const ROOT = path.join(__dirname, '..', '..');
// For development: a throwaway settings folder, so testing never touches the real setup.
if (process.env.SCREENS_USERDATA) app.setPath('userData', process.env.SCREENS_USERDATA);
const RES = app.isPackaged ? path.join(process.resourcesPath, 'resources') : path.join(ROOT, 'resources');

// ---- Settings that belong to this computer, not the library
//
// Which display each screen goes to is kept here, not in show.json, so a library
// shared with a Mac keeps the Mac's outputs and this PC keeps its own.

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { libraryPath: null, outputs: {}, remote: { enabled: false, port: 8090, pin: '' }, recent: [], computerName: '' };
function loadSettings() {
  try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch {}
  settings.remote = { enabled: false, port: 8090, pin: '', ...(settings.remote || {}) };
  settings.outputs = settings.outputs || {};
  settings.recent = Array.isArray(settings.recent) ? settings.recent : [];
}
/** The name other computers see in Connect: the one set in Settings, or this computer's own. */
const computerName = () => settings.computerName || os.hostname().replace(/\.(local|localdomain|lan|home)$/i, '');
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
}
const libraryRoot = () => settings.libraryPath || process.env.SCREENS_LIBRARY || path.join(app.getPath('documents'), 'Churchfront Screens');

// ---- State

let lib, live, bible, remote, responder, updates;
const remoteWindows = new Map();   // url -> BrowserWindow controlling another computer
let operator = null;
const outputs = new Map();     // screen id -> BrowserWindow

protocol.registerSchemesAsPrivileged([
  { scheme: 'screens-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: false } },
]);

function openLibrary() {
  lib = new L.Library(libraryRoot()).load();
  if (live) live.lib = lib; else live = new Live(lib);
  allowedMedia = lib.allowedMedia();
}
let allowedMedia = new Set();

// ---- What each window is sent

function stageLayoutFor(scr) {
  const look = lib.screenLook(scr.id);
  const id = look.stageLayoutID || scr.stageLayoutID;
  return lib.show.stageLayouts.find((l) => l.id === id) || lib.show.stageLayouts[0] || L.defaultShow().stageLayouts[0];
}

/** A layer's transition in seconds: a cut is 0. */
const secs = (t, fallback) => (t && t.kind === 'cut' ? 0 : (t && t.duration) ?? fallback);

/** Everything one screen draws right now. */
function frameFor(scr) {
  const pos = live.position();
  const { pres, cur, next } = live.slides();
  const look = lib.screenLook(scr.id);
  const theme = (look.themeID && lib.theme(look.themeID)) || lib.themeFor(pres);
  const base = {
    screen: { id: scr.id, name: scr.name, role: scr.role },
    transition: secs(lib.show.slideTransition, 0.4),
    mediaTransition: secs(lib.show.mediaTransition, 0.6),
    rev: live.rev,
  };
  if (scr.role === 'stage') {
    return {
      ...base, kind: 'stage', layout: stageLayoutFor(scr), theme,
      text: pos.text, nextText: pos.nextText, groupName: pos.slideCleared ? '' : pos.groupName, nextGroup: pos.nextGroup,
      notes: cur && !pos.slideCleared ? cur.slide.notes || '' : '', stageMessage: pos.stageMessage, presName: pos.presName,
      slide: cur && !pos.slideCleared ? cur.slide : null, nextSlide: next ? next.slide : null,
    };
  }
  const layers = look.layers;
  const wordsOnly = look.songsWordsOnly && pres && pres.kind === 'song';
  return {
    ...base, kind: 'audience', theme,
    blackout: pos.blackout,
    noBackground: !layers.has('media') && !!look.themeID,
    slide: layers.has('slide') && cur && !pos.slideCleared ? cur.slide : null,
    slideKey: cur && !pos.slideCleared ? `${pres.id}:${cur.index}` : null,
    media: layers.has('media') && !wordsOnly ? pos.media : null,
  };
}

function sendFrames() {
  for (const scr of lib.show.screens) {
    const w = outputs.get(scr.id);
    if (w && !w.isDestroyed()) w.webContents.send('frame', frameFor(scr));
  }
  if (operator && !operator.isDestroyed()) operator.webContents.send('live', operatorLive());
  if (remote) { remote.broadcast('live', live.position()); remote.broadcast('op-live', operatorLive()); }
}

function operatorLive() {
  const front = lib.show.screens.find((s) => s.role === 'audience') || { id: 'preview', role: 'audience', name: 'Preview' };
  return { position: live.position(), preview: frameFor(front) };
}

// ---- Output windows

function displaysList() {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id, label: d.label || `Display ${i + 1}`, primary: d.id === primary,
    bounds: d.bounds, size: `${d.size.width}×${d.size.height}`,
  }));
}

/** Opens, moves or closes each screen's window to match the settings. */
function syncOutputs() {
  const displays = screen.getAllDisplays();
  const wanted = new Set();
  for (const scr of lib.show.screens) {
    const out = settings.outputs[scr.id] || { type: 'none' };
    if (scr.enabled === false || out.type === 'none' || live.state.showScreens === false) continue;
    let bounds = null;
    if (out.type === 'display') {
      const d = displays.find((x) => x.id === out.displayId) || displays.find((x) => x.label && x.label === out.label);
      if (!d) continue;   // the display isn't plugged in
      bounds = d.bounds;
    }
    wanted.add(scr.id);
    let w = outputs.get(scr.id);
    const key = out.type + ':' + (bounds ? JSON.stringify(bounds) : '');
    if (w && !w.isDestroyed() && w.outputKey === key) continue;
    if (w && !w.isDestroyed()) w.destroy();
    w = new BrowserWindow({
      title: scr.name,
      backgroundColor: '#000000',
      show: false,
      ...(bounds
        ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, frame: false, fullscreen: true, skipTaskbar: true, focusable: false }
        : { width: 960, height: 540, autoHideMenuBar: true }),
      webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
    });
    w.outputKey = key;
    w.setMenu(null);
    if (bounds) w.setAlwaysOnTop(true, 'screen-saver');
    w.loadFile(path.join(ROOT, 'src', 'renderer', 'output.html'), { query: { screen: scr.id } });
    w.once('ready-to-show', () => { w.showInactive(); w.webContents.send('frame', frameFor(scr)); });
    w.webContents.on('did-finish-load', () => w.webContents.send('frame', frameFor(scr)));
    w.on('closed', () => { if (outputs.get(scr.id) === w) outputs.delete(scr.id); });
    if (process.env.SCREENS_SNAPSHOTS) w.webContents.on('console-message', (e) => console.log(`[${scr.name}]`, e.message, e.lineNumber));
    outputs.set(scr.id, w);
  }
  for (const [id, w] of outputs) {
    if (!wanted.has(id)) { if (!w.isDestroyed()) w.destroy(); outputs.delete(id); }
  }
}

// ---- Library edits from the operator window

function libraryChanged() {
  allowedMedia = lib.allowedMedia();
  if (operator && !operator.isDestroyed()) operator.webContents.send('library', snapshot());
  if (remote) remote.broadcast('library', {});
  sendFrames();
}

function snapshot() {
  return {
    root: lib.root,
    problems: lib.problems,
    show: lib.show,
    presentations: [...lib.presentations.values()],
    displays: displaysList(),
    settings,
    computerName: computerName(),
    remote: remote ? remote.status() : null,
    bible: { translation: bible.translation, books: bible.bookNames() },
  };
}

const findPlaylist = (id) => lib.show.playlists.find((p) => p.id === id);

/** Every change the operator window can make. Each saves straight away. */
const edits = {
  createPresentation({ name, kind, lyrics, playlistID }) {
    const p = L.newPresentation(String(name || 'Untitled').trim() || 'Untitled', kind || 'song');
    L.applyLyrics(p, lyrics || '');
    lib.savePresentation(p);
    if (playlistID) edits.addToPlaylist({ playlistID, presID: p.id });
    return { id: p.id };
  },
  updatePresentation({ id, name, kind, lyrics, themeID, arrangementID, loops }) {
    const p = lib.presentations.get(id);
    if (!p) throw new Error('That item is no longer in the library.');
    if (name != null && name.trim()) p.name = name.trim();
    if (kind) p.kind = kind;
    if (lyrics != null) L.applyLyrics(p, lyrics);
    if (themeID !== undefined) { if (themeID) p.themeID = themeID; else delete p.themeID; }
    if (arrangementID !== undefined) { if (arrangementID) p.arrangementID = arrangementID; else delete p.arrangementID; }
    if (loops !== undefined) p.loops = !!loops;
    lib.savePresentation(p);
    return { id };
  },
  setSlideNotes({ id, slideID, notes }) {
    const p = lib.presentations.get(id);
    for (const g of (p && p.groups) || []) for (const s of g.slides) if (s.id === slideID) s.notes = String(notes || '');
    if (p) lib.savePresentation(p);
    return {};
  },
  toggleSlide({ id, slideID }) {
    const p = lib.presentations.get(id);
    for (const g of (p && p.groups) || []) for (const s of g.slides) if (s.id === slideID) s.enabled = s.enabled === false;
    if (p) lib.savePresentation(p);
    return {};
  },
  async deletePresentation({ id }) {
    if (live.state.presID === id) { live.state.presID = null; live.state.slideCleared = true; live.changed(); }
    await lib.deletePresentation(id, (f) => shell.trashItem(f));
    return {};
  },
  createPlaylist({ name }) {
    const pl = { id: L.uuid(), name: String(name || 'New Service').trim() || 'New Service', date: L.isoDate(), items: [] };
    lib.show.playlists.push(pl);
    lib.saveShow();
    return { id: pl.id };
  },
  renamePlaylist({ id, name }) { const pl = findPlaylist(id); if (pl && name.trim()) pl.name = name.trim(); lib.saveShow(); return {}; },
  deletePlaylist({ id }) { lib.show.playlists = lib.show.playlists.filter((p) => p.id !== id); lib.saveShow(); return {}; },
  addToPlaylist({ playlistID, presID, header, index }) {
    const pl = findPlaylist(playlistID);
    if (!pl) throw new Error('No such service.');
    const item = header != null
      ? { id: L.uuid(), kind: L.makeCase('header', String(header)) }
      : { id: L.uuid(), kind: L.makeCase('presentation', presID) };
    pl.items = pl.items || [];
    pl.items.splice(index == null ? pl.items.length : index, 0, item);
    lib.saveShow();
    return { id: item.id };
  },
  removeFromPlaylist({ playlistID, itemID }) {
    const pl = findPlaylist(playlistID);
    if (pl) pl.items = (pl.items || []).filter((i) => i.id !== itemID);
    lib.saveShow();
    return {};
  },
  moveInPlaylist({ playlistID, itemID, to }) {
    const pl = findPlaylist(playlistID);
    if (!pl) return {};
    const from = pl.items.findIndex((i) => i.id === itemID);
    if (from < 0) return {};
    const [it] = pl.items.splice(from, 1);
    pl.items.splice(Math.max(0, Math.min(to, pl.items.length)), 0, it);
    lib.saveShow();
    return {};
  },
  bibleLookup({ ref }) { return bible.lookup(ref); },
  makeScripture({ ref, perSlide, playlistID }) {
    const r = bible.lookup(ref);
    if (r.error) throw new Error(r.error);
    const n = Math.max(1, Math.min(10, perSlide || 1));
    const chunks = [];
    for (let i = 0; i < r.verses.length; i += n) chunks.push(r.verses.slice(i, i + n));
    const p = L.newPresentation(r.title, 'scripture');
    const g = L.newGroup('Scripture');
    for (const ch of chunks) {
      const s = L.newSlide(ch.map((v) => (r.verses.length > 1 ? v.n + ' ' : '') + v.text).join(' '));
      const first = ch[0].n, last = ch[ch.length - 1].n;
      s.label = `${r.book} ${r.chapter}:${first}${last !== first ? '–' + last : ''}`;
      // The reference under the verse, smaller.
      const refEl = L.newTextElement(`${s.label} ${bible.abbreviation}`, { x: 120, y: 900, w: 1680, h: 100 });
      refEl.style = { size: 44, weight: 500, vAlign: 'bottom', hAlign: 'trailing', shrinkToFit: true, shadow: true, color: { r: 1, g: 1, b: 1, a: 0.8 } };
      s.elements[0].box = { x: 120, y: 90, w: 1680, h: 790 };
      s.elements.push(refEl);
      g.slides.push(s);
    }
    p.groups = [g];
    lib.savePresentation(p);
    if (playlistID) edits.addToPlaylist({ playlistID, presID: p.id });
    return { id: p.id };
  },
  /** Words or media: Cut or Fade, and how long. Other fields (a push's direction) are kept. */
  setTransition({ layer, kind, duration }) {
    const key = layer === 'media' ? 'mediaTransition' : 'slideTransition';
    const t = { kind: 'dissolve', direction: 'left', duration: layer === 'media' ? 0.6 : 0.4, ...(lib.show[key] || {}) };
    if (kind === 'cut' || kind === 'dissolve') t.kind = kind;
    const d = Number(duration);
    if (d > 0) t.duration = Math.min(10, Math.max(0.1, Math.round(d * 10) / 10));
    lib.show[key] = t;
    lib.saveShow();
    return {};
  },
  setOutput({ screenID, output }) {
    settings.outputs[screenID] = output;
    saveSettings();
    syncOutputs();
    return {};
  },
  addScreen({ role }) {
    const scr = { id: L.uuid(), name: role === 'stage' ? 'Stage' : 'Screen', role: role || 'audience', output: { none: {} }, width: 1920, height: 1080, enabled: true };
    if (role === 'stage' && lib.show.stageLayouts[0]) scr.stageLayoutID = lib.show.stageLayouts[0].id;
    lib.show.screens.push(scr);
    if (role === 'stage' && !lib.show.stageLayouts.length) { const d = L.defaultShow(); lib.show.stageLayouts.push(d.stageLayouts[0]); scr.stageLayoutID = d.stageLayouts[0].id; }
    lib.saveShow();
    return { id: scr.id };
  },
  renameScreen({ id, name }) { const s = lib.show.screens.find((x) => x.id === id); if (s && name.trim()) s.name = name.trim(); lib.saveShow(); return {}; },
  removeScreen({ id }) {
    lib.show.screens = lib.show.screens.filter((s) => s.id !== id);
    delete settings.outputs[id]; saveSettings();
    lib.saveShow(); syncOutputs();
    return {};
  },
  setScreenStageLayout({ id, layoutID }) { const s = lib.show.screens.find((x) => x.id === id); if (s) s.stageLayoutID = layoutID; lib.saveShow(); return {}; },
  async setRemote({ enabled, port, pin }) {
    settings.remote = { enabled: !!enabled, port: parseInt(port, 10) || 8090, pin: String(pin || '').trim() };
    saveSettings();
    await startRemote();
    return remote.status();
  },
  /** Looks for other Screens computers on the network. */
  async discover() {
    const found = await discovery.search(1500);
    return { found, recent: settings.recent, networks: discovery.networks() };
  },
  /** Opens the remote of another computer in a window of its own, and remembers it. */
  connect({ url, name }) {
    let u;
    try { u = new URL(/^https?:\/\//.test(url) ? url : 'http://' + url); } catch { throw new Error('That address does not look right. It should look like 192.168.1.20:8090'); }
    if (!u.port) u.port = '8090';
    const href = `http://${u.hostname}:${u.port}`;
    settings.recent = [{ url: href, name: name || u.hostname }, ...settings.recent.filter((r) => r.url !== href)].slice(0, 6);
    saveSettings();
    openRemoteWindow(href, name || u.hostname);
    return { url: href };
  },
  forgetRecent({ url }) { settings.recent = settings.recent.filter((r) => r.url !== url); saveSettings(); return {}; },
  setComputerName({ name }) { settings.computerName = String(name || '').trim().slice(0, 60); saveSettings(); return { name: computerName() }; },
  async chooseLibrary() {
    const r = await dialog.showOpenDialog(operator, { title: 'Choose the library folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    settings.libraryPath = r.filePaths[0];
    saveSettings();
    live.state.presID = null; live.state.slideCleared = true; live.state.media = null;
    openLibrary();
    syncOutputs();
    live.changed();
    return { root: lib.root };
  },
  openLibraryFolder() { shell.openPath(lib.root); return {}; },
  reloadLibrary() { openLibrary(); syncOutputs(); live.changed(); return {}; },
  async addMediaToSlide({ id, slideID }) {
    const r = await dialog.showOpenDialog(operator, {
      title: 'Choose a picture or video', properties: ['openFile'],
      filters: [{ name: 'Pictures and videos', extensions: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'mp4', 'm4v', 'mov', 'webm'] }],
    });
    if (r.canceled || !r.filePaths[0]) return { canceled: true };
    // Copy into the library's Media folder so the library can move between computers.
    const src = r.filePaths[0];
    let dest = path.join(lib.mediaDir, path.basename(src));
    if (path.resolve(src) !== path.resolve(dest)) {
      for (let n = 2; fs.existsSync(dest); n++) dest = path.join(lib.mediaDir, path.basename(src, path.extname(src)) + ` ${n}` + path.extname(src));
      fs.copyFileSync(src, dest);
    }
    const ext = path.extname(dest).slice(1).toLowerCase();
    const kind = ['mp4', 'm4v', 'mov', 'webm'].includes(ext) ? 'video' : 'image';
    const p = lib.presentations.get(id);
    for (const g of (p && p.groups) || []) for (const s of g.slides) if (s.id === slideID) {
      s.media = { id: L.uuid(), path: dest, kind, loop: kind === 'video', muted: false };
    }
    if (p) lib.savePresentation(p);
    return {};
  },
  removeSlideMedia({ id, slideID }) {
    const p = lib.presentations.get(id);
    for (const g of (p && p.groups) || []) for (const s of g.slides) if (s.id === slideID) delete s.media;
    if (p) lib.savePresentation(p);
    return {};
  },
};

/** Runs one library edit, from this window or a mirrored one, and tells every window. */
async function runEdit(name, args) {
  if (!Object.prototype.hasOwnProperty.call(edits, name)) throw new Error(`Unknown edit ${name}`);
  const r = await edits[name](args || {});
  if (name === 'connect' || name === 'forgetRecent') { menu(); return r; }
  if (name === 'discover' || name === 'bibleLookup') return r;
  libraryChanged();
  return r;
}

/** The snapshot a mirrored window gets: no PIN, no list of other computers. */
function remoteSnapshot() {
  const s = snapshot();
  return { ...s, settings: { ...s.settings, remote: { ...s.settings.remote, pin: '' }, recent: [] } };
}

// ---- Remote

async function startRemote() {
  if (!remote) {
    remote = new RemoteServer({
      lib, live, staticDir: path.join(ROOT, 'src', 'remote'), onCommand: (c) => live.run(c),
      operator: {
        dir: path.join(ROOT, 'src', 'renderer'), sharedDir: path.join(ROOT, 'src', 'shared'),
        snapshot: remoteSnapshot, live: operatorLive, edit: runEdit,
        mediaFile: (p) => { const r = lib.resolveMedia(p); return r && allowedMedia.has(path.resolve(r)) ? r : null; },
      },
    });
  }
  remote.lib = lib;
  remote.stop();
  if (!responder) responder = new discovery.Responder(() => ({ id: machineID(), name: computerName(), port: remote.port, needsPin: !!remote.pin }));
  responder.stop();
  if (settings.remote.enabled && await remote.start(settings.remote.port, settings.remote.pin)) await responder.start();
  if (operator && !operator.isDestroyed()) operator.webContents.send('remote', remote.status());
}

/** A steady id for this computer, so Connect lists it once even with Wi-Fi and a cable. */
function machineID() {
  if (!settings.machineID) { settings.machineID = L.uuid(); saveSettings(); }
  return settings.machineID;
}

/** Another computer's remote, in a window here. Plain web page: no access to this app or this computer. */
function openRemoteWindow(url, name) {
  const open = remoteWindows.get(url);
  if (open && !open.isDestroyed()) { open.focus(); return; }
  const w = new BrowserWindow({
    width: 1100, height: 820, minWidth: 380, minHeight: 500, title: `Controlling ${name}`, backgroundColor: '#0b1016',
    webPreferences: { partition: 'persist:remote', contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  w.setMenuBarVisibility(false);
  // Stay on that computer: links elsewhere open in the browser instead.
  w.webContents.setWindowOpenHandler(({ url: u }) => { shell.openExternal(u); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, u) => { if (!u.startsWith(url)) { e.preventDefault(); } });
  w.webContents.on('did-fail-load', (_e, _code, desc) => {
    if (w.isDestroyed()) return;
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="background:#0b1016;color:#e6e7e8;font:16px system-ui;padding:40px">
      <h2>Can't reach ${name.replace(/[<&>"]/g, '')}</h2><p>${url} did not answer (${String(desc).replace(/[<&>"]/g, '')}).</p>
      <p>Check that Screens is open there, its web remote is on (Settings), both computers are on the same network, and Windows Firewall allows Screens PC.</p></body>`));
  });
  w.on('page-title-updated', (e) => { e.preventDefault(); });
  // A computer with the mirrored operator window shows exactly that; an older one, its web remote.
  net.fetch(url + '/api/hello').then((r) => r.json()).catch(() => ({}))
    .then((hello) => { if (!w.isDestroyed()) w.loadURL(url + (hello.operator ? '/operator/' : '/')); });
  w.on('closed', () => remoteWindows.delete(url));
  remoteWindows.set(url, w);
}

// ---- Windows and app

function createOperator() {
  operator = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 680,
    title: 'Screens PC',
    backgroundColor: '#121212',
    // On a Mac the top bar sits in the title bar, as in Churchfront Screens. On Windows the
    // window keeps its menu bar (File, Connect, Edit, View).
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 16 } } : {}),
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, sandbox: true },
  });
  operator.loadFile(path.join(ROOT, 'src', 'renderer', 'operator.html'));
  operator.on('focus', () => { if (updates) updates.focused(); });
  operator.on('closed', () => {
    operator = null;
    // Closing the operator window closes the app, screens and all.
    app.quit();
  });
}

function menu() {
  const isMac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { label: 'Choose Library Folder…', click: () => edits.chooseLibrary() },
      { label: 'Show Library Folder', click: () => edits.openLibraryFolder() },
      { label: 'Reload Library', accelerator: 'CmdOrCtrl+R', click: () => edits.reloadLibrary() },
      { label: `Check for Updates (version ${app.getVersion()})`, click: () => updates && updates.check() },
      { type: 'separator' },
      isMac ? { role: 'close' } : { role: 'quit' },
    ] },
    { label: 'Connect', submenu: [
      { label: 'Control Another Computer…', accelerator: 'CmdOrCtrl+K', click: () => operator && operator.webContents.send('connect') },
      ...settings.recent.map((r) => ({ label: `${r.name} (${r.url.replace('http://', '')})`, click: () => edits.connect(r) })),
      { type: 'separator' },
      { label: 'Let Other Computers Control This One…', click: () => operator && operator.webContents.send('open-settings') },
    ] },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'toggleDevTools' }, { role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
  ]));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (operator) { if (operator.isMinimized()) operator.restore(); operator.focus(); } });

  app.whenReady().then(async () => {
    loadSettings();
    if (process.env.SCREENS_LIBRARY) settings.libraryPath = process.env.SCREENS_LIBRARY;
    bible = Bible.load(RES);
    openLibrary();

    // Media files the library uses, and the app's own font, served to the windows.
    protocol.handle('screens-media', (req) => {
      const u = new URL(req.url);
      const asked = decodeURIComponent(u.pathname.slice(1));
      const resolved = lib.resolveMedia(asked);
      if (!resolved || !allowedMedia.has(path.resolve(resolved))) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(resolved).toString(), { headers: req.headers });
    });

    updates = new Updates((st) => { if (operator && !operator.isDestroyed()) operator.webContents.send('update', st); });
    ipcMain.handle('update-state', () => updates.state);
    ipcMain.handle('update-install', () => updates.install());
    ipcMain.handle('update-check', () => { updates.check(); return updates.state; });
    ipcMain.handle('snapshot', () => snapshot());
    ipcMain.handle('live', () => operatorLive());
    ipcMain.handle('cmd', (_e, c) => live.run(c));
    ipcMain.handle('outline', (_e, id) => { const p = lib.presentations.get(id); return p ? presOutline(p) : null; });
    ipcMain.handle('edit', (_e, name, args) => runEdit(name, args));
    ipcMain.handle('frame', (e) => {
      const id = new URL(e.sender.getURL()).searchParams.get('screen');
      const scr = lib.show.screens.find((s) => s.id === id);
      return scr ? frameFor(scr) : null;
    });

    live.on('change', sendFrames);
    // The Outputs switch opens or closes every output window.
    let outputsOn = live.state.showScreens;
    live.on('change', () => { if (live.state.showScreens !== outputsOn) { outputsOn = live.state.showScreens; syncOutputs(); } });
    // The clock on stage screens.
    setInterval(() => { for (const scr of lib.show.screens) if (scr.role === 'stage') { const w = outputs.get(scr.id); if (w && !w.isDestroyed()) w.webContents.send('tick'); } }, 1000);

    screen.on('display-added', () => { syncOutputs(); libraryChanged(); });
    screen.on('display-removed', () => { syncOutputs(); libraryChanged(); });

    menu();
    createOperator();
    syncOutputs();
    await startRemote();
    updates.start();
    if (process.env.SCREENS_SNAPSHOTS) runSnapshots(process.env.SCREENS_SNAPSHOTS);
  });

  /**
   * For development: puts the first service item live, saves a picture of every window to
   * `dir`, and quits. SCREENS_SNAPSHOTS=<folder> with SCREENS_LIBRARY and SCREENS_USERDATA.
   */
  async function runSnapshots(dir) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    fs.mkdirSync(dir, { recursive: true });
    await wait(2500);
    const pl = lib.show.playlists[0];
    const first = pl && (pl.items || []).find((i) => L.enumCase(i.kind).name === 'presentation' && lib.presentations.get(L.enumCase(i.kind).value)
      && lib.presentations.get(L.enumCase(i.kind).value).kind === (process.env.SCREENS_SNAPSHOT_KIND || 'song'));
    if (first) {
      live.run({ type: 'go', presID: L.enumCase(first.kind).value, index: 0, playlistID: pl.id, itemID: first.id });
      live.run({ type: 'stageMessage', text: 'Two minutes' });
    }
    await wait(1500);
    const shots = [['operator', operator], ...[...outputs].map(([id, w]) => [lib.show.screens.find((s) => s.id === id).name, w])];
    for (const [name, w] of shots) {
      if (!w || w.isDestroyed()) continue;
      if (w !== operator) console.log(name, await w.webContents.executeJavaScript(`JSON.stringify({w: innerWidth, h: innerHeight, t: document.querySelector('.sr-canvas').style.transform, kids: document.querySelector('.sr-canvas').innerText.slice(0, 80), vis: document.visibilityState})`));
      const img = await w.webContents.capturePage();
      fs.writeFileSync(path.join(dir, name.replace(/\W+/g, '_') + '.png'), img.toPNG());
    }
    fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify(remote.status(), null, 2));
    if (remote.running) {
      // The remote as a browser on another computer sees it, over the network address.
      const addr = remote.status().addresses[0];
      const rw = new BrowserWindow({ width: 430, height: 900, show: false, webPreferences: { partition: 'remote-test' } });
      await rw.loadURL((addr ? addr.url : `http://127.0.0.1:${remote.port}`) + '/');
      await wait(1500);
      fs.writeFileSync(path.join(dir, 'remote_phone.png'), (await rw.webContents.capturePage()).toPNG());
      rw.setSize(1200, 800);
      await wait(800);
      fs.writeFileSync(path.join(dir, 'remote_mac.png'), (await rw.webContents.capturePage()).toPNG());
      rw.destroy();
      // The whole operator window, mirrored, as Connect shows it on another computer.
      const mw = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { partition: 'mirror-test' } });
      await mw.loadURL((addr ? addr.url : `http://127.0.0.1:${remote.port}`) + '/operator/');
      await wait(2500);
      fs.writeFileSync(path.join(dir, 'mirror.png'), (await mw.webContents.capturePage()).toPNG());
      mw.destroy();
    }
    if (process.env.SCREENS_SNAPSHOT_UPDATE) {
      updates.set({ status: 'available', latest: '0.2.0', notes: 'Connect button, updates' });
      await wait(500);
      fs.writeFileSync(path.join(dir, 'update.png'), (await operator.webContents.capturePage()).toPNG());
    }
    if (process.env.SCREENS_SNAPSHOT_CONNECT) {
      operator.webContents.send('connect');
      await wait(2500);
      fs.writeFileSync(path.join(dir, 'connect.png'), (await operator.webContents.capturePage()).toPNG());
      const found = await discovery.search(1200);
      fs.writeFileSync(path.join(dir, 'found.json'), JSON.stringify(found, null, 2));
      if (found[0]) {
        edits.connect(found[0]);
        await wait(2500);
        const rw = remoteWindows.get(found[0].url);
        if (rw) fs.writeFileSync(path.join(dir, 'connected.png'), (await rw.webContents.capturePage()).toPNG());
      }
    }
    if (!process.env.SCREENS_SNAPSHOT_STAY) app.quit();
  }

  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { if (remote) remote.stop(); if (responder) responder.stop(); });
}
