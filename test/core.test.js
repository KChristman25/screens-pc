// Tests for the library format, the lyrics editor, the Bible, the live engine and the remote.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const L = require('../src/main/library');
const { Live } = require('../src/main/live');
const { Bible } = require('../src/main/bible');
const { RemoteServer } = require('../src/main/remote');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'screens-pc-'));

// A library shaped like the Mac app's, with fields this app does not use.
function macLibrary() {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'Presentations'));
  const show = L.defaultShow();
  show.somethingNew = { keep: 'me' };
  const scr = show.screens[0].id;
  show.looks = [{ id: 'LOOK-1', name: 'Lyrics only', screens: [scr, { layers: ['slide'], themeID: show.themes[1].id }] }];
  show.lookID = 'LOOK-1';
  const p = L.newPresentation('Test Hymn');
  L.applyLyrics(p, '[Verse 1]\nLine one\nLine two\n\nLine three\n\n[Chorus]\nSing it');
  p.groups[0].slides[0].notes = 'Watch the key change';
  p.groups[0].slides[0].elements[0].style = { size: 70 };
  p.groups[0].slides[0].futureField = 42;
  p.timeline = [{ slideID: p.groups[0].slides[0].id, occurrence: 0, time: 3.5 }];
  const items = [
    { id: 'H1', kind: { header: { _0: 'Worship' } } },
    { id: 'I1', kind: { presentation: { _0: p.id } } },
  ];
  show.playlists[0].items = items;
  fs.writeFileSync(path.join(root, 'show.json'), JSON.stringify(show));
  fs.writeFileSync(path.join(root, 'Presentations', 'Test Hymn.json'), JSON.stringify(p));
  return { root, p, show };
}

test('reads a Mac library and writes back fields it does not use', () => {
  const { root, p } = macLibrary();
  const lib = new L.Library(root).load();
  assert.equal(lib.presentations.size, 1);
  const q = lib.presentations.get(p.id);
  q.name = 'Test Hymn (edited)';
  lib.savePresentation(q);
  lib.saveShow();
  const files = fs.readdirSync(path.join(root, 'Presentations'));
  assert.deepEqual(files, ['Test Hymn (edited).json'], 'renamed file replaces the old one');
  const back = JSON.parse(fs.readFileSync(path.join(root, 'Presentations', files[0]), 'utf8'));
  assert.equal(back.groups[0].slides[0].futureField, 42);
  assert.equal(back.timeline[0].time, 3.5);
  assert.match(back.modified, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, 'dates have no fractional seconds, as Swift expects');
  const show = JSON.parse(fs.readFileSync(path.join(root, 'show.json'), 'utf8'));
  assert.deepEqual(show.somethingNew, { keep: 'me' });
});

test('an unreadable show.json is never saved over', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'show.json'), '{ not json');
  const lib = new L.Library(root).load();
  assert.equal(lib.saveShow(), false);
  assert.equal(fs.readFileSync(path.join(root, 'show.json'), 'utf8'), '{ not json');
  assert.ok(lib.problems.length);
});

test('a new library gets a starter show', () => {
  const root = tmp();
  const lib = new L.Library(root).load();
  assert.ok(fs.existsSync(path.join(root, 'show.json')));
  assert.ok(lib.show.themes.length && lib.show.screens.length && lib.show.playlists.length);
});

test('lyrics: sections, slides, and edits keep notes and styles', () => {
  const g = L.parseLyrics('[Verse 1]\na\nb\n\nc\n\n[Chorus]\nd\r\n\r\nChorus 2:\ne');
  assert.deepEqual(g.map((x) => x.name), ['Verse 1', 'Chorus', 'Chorus 2']);
  assert.deepEqual(g[0].slides, ['a\nb', 'c']);
  const { p } = macLibrary();
  const oldGroup = p.groups[0].id;
  L.applyLyrics(p, '[Verse 1]\nNew words\n\nLine three\n\n[Bridge]\nNew part');
  assert.equal(p.groups[0].id, oldGroup, 'group kept');
  assert.equal(p.groups[0].slides[0].notes, 'Watch the key change');
  assert.equal(p.groups[0].slides[0].elements[0].style.size, 70);
  assert.equal(L.slideText(p.groups[0].slides[0]), 'New words');
  assert.equal(p.groups[1].name, 'Bridge');
  assert.equal(L.lyricsText(p), '[Verse 1]\nNew words\n\nLine three\n\n[Bridge]\nNew part');
});

test('looks: Swift UUID dictionaries read as maps', () => {
  const { root, show } = macLibrary();
  const lib = new L.Library(root).load();
  const look = lib.screenLook(show.screens[0].id);
  assert.deepEqual([...look.layers], ['slide']);
  assert.equal(look.themeID, show.themes[1].id);
  assert.equal(lib.screenLook('other').layers.size, 5);
});

test('media saved on a Mac is found in the library Media folder', () => {
  const { root } = macLibrary();
  const lib = new L.Library(root).load();
  fs.writeFileSync(path.join(lib.mediaDir, 'loop.mp4'), 'x');
  assert.equal(lib.resolveMedia('/Users/someone/Documents/Churchfront Screens/Media/loop.mp4'), path.join(lib.mediaDir, 'loop.mp4'));
  assert.equal(lib.resolveMedia('/nowhere/missing.mp4'), null);
});

test('bible references', () => {
  const b = Bible.load(path.join(__dirname, '..', 'resources'));
  assert.equal(b.lookup('John 3:16').verses[0].text.startsWith('For God so loved'), true);
  assert.equal(b.lookup('jn 3:16-18').verses.length, 3);
  assert.equal(b.lookup('1 cor 13:4').book, '1 Corinthians');
  assert.equal(b.lookup('Psalm 23').verses.length, 6);
  assert.equal(b.lookup('ps 23:1,3-4').verses.map((v) => v.n).join(), '1,3,4');
  assert.equal(b.lookup('Phil 4:13').book, 'Philippians');
  assert.equal(b.lookup('Jude 1:3').book, 'Jude');
  assert.ok(b.lookup('Hezekiah 1:1').error);
  assert.ok(b.lookup('John 99').error);
});

test('live: next, previous, off slides, loops and on into the next service item', () => {
  const { root, p } = macLibrary();
  const lib = new L.Library(root).load();
  const p2 = L.newPresentation('Second');
  L.applyLyrics(p2, 'one\n\ntwo');
  lib.savePresentation(p2);
  lib.show.playlists[0].items.push({ id: 'I2', kind: L.makeCase('presentation', p2.id) });
  const live = new Live(lib);
  assert.ok(live.run({ type: 'go', presID: p.id, index: 0, playlistID: lib.show.playlists[0].id, itemID: 'I1' }).ok);
  lib.presentations.get(p.id).groups[0].slides[1].enabled = false;
  live.run({ type: 'next' });
  assert.equal(live.state.index, 2, 'skips the slide that is off');
  live.run({ type: 'next' });
  assert.equal(live.state.presID, p2.id, 'goes on to the next item in the service');
  assert.equal(live.state.itemID, 'I2');
  live.run({ type: 'prev' });
  assert.equal(live.state.presID, p.id);
  assert.equal(live.state.index, 2, 'back to the last slide of the item before');
  live.run({ type: 'clear', layer: 'slide' });
  assert.equal(live.position().text, '');
  live.run({ type: 'next' });
  assert.equal(live.state.index, 2, 'Next after a clear brings the same slide back');
  assert.equal(live.run({ type: 'nonsense' }).ok, false);
  clearTimeout(live.autoTimer);
});

function request(port, method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d ? JSON.parse(d) : null }));
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

test('remote: PIN, state and commands over the network', async () => {
  const { root, p } = macLibrary();
  const lib = new L.Library(root).load();
  const live = new Live(lib);
  const remote = new RemoteServer({ lib, live, staticDir: path.join(__dirname, '..', 'src', 'remote'), onCommand: (c) => live.run(c) });
  assert.ok(await remote.start(0 || 18090 + Math.floor(Math.random() * 1000), '4321'));
  const port = remote.server.address().port;
  try {
    assert.equal((await request(port, 'GET', '/api/state')).status, 401, 'no PIN, no access');
    assert.equal((await request(port, 'GET', '/api/state', null, { 'X-Pin': '0000' })).status, 401);
    const st = await request(port, 'GET', '/api/state', null, { 'X-Pin': '4321' });
    assert.equal(st.status, 200);
    assert.equal(st.body.services[0].items[1].title, 'Test Hymn');
    const r = await request(port, 'POST', '/api/cmd', { type: 'go', presID: p.id, index: 1 }, { 'X-Pin': '4321' });
    assert.ok(r.body.ok);
    assert.equal(live.position().text, 'Line three');
    const no = await request(port, 'POST', '/api/cmd', { type: 'deletePresentation', id: p.id }, { 'X-Pin': '4321' });
    assert.equal(no.status, 400, 'the remote cannot edit the library');
    const page = await new Promise((res) => http.get({ host: '127.0.0.1', port, path: '/' }, (x) => res(x.statusCode)));
    assert.equal(page, 200);
  } finally {
    remote.stop();
    clearTimeout(live.autoTimer);
  }
});

test('remote: the whole operator window, mirrored, for Connect', async () => {
  const { root, p } = macLibrary();
  const lib = new L.Library(root).load();
  const live = new Live(lib);
  const edits = [];
  const remote = new RemoteServer({
    lib, live, staticDir: path.join(__dirname, '..', 'src', 'remote'), onCommand: (c) => live.run(c),
    operator: {
      dir: path.join(__dirname, '..', 'src', 'renderer'), sharedDir: path.join(__dirname, '..', 'src', 'shared'),
      snapshot: () => ({ show: lib.show, settings: { remote: { pin: '' } } }), live: () => ({ position: live.position() }),
      edit: async (name, args) => { edits.push(name); return { ok: name, args }; }, mediaFile: () => null,
    },
  });
  assert.ok(await remote.start(18090 + Math.floor(Math.random() * 1000), '4321'));
  const port = remote.server.address().port;
  const raw = (pth) => new Promise((res) => http.get({ host: '127.0.0.1', port, path: pth }, (x) => { let d = ''; x.on('data', (c) => { d += c; }); x.on('end', () => res({ status: x.statusCode, body: d })); }));
  const pin = { 'X-Pin': '4321' };
  try {
    const page = await raw('/operator/');
    assert.equal(page.status, 200);
    assert.match(page.body, /<script src="web-api.js"><\/script>\s*<script src="operator.js">/, 'the web bridge loads before the window');
    assert.equal((await raw('/operator/web-api.js')).status, 200);
    assert.equal((await raw('/shared/render.js')).status, 200);
    assert.equal((await raw('/operator/../main/main.js')).status, 404, 'nothing outside the window files');
    assert.equal((await raw('/operator/%2e%2e/main/main.js')).status, 404);
    assert.equal((await request(port, 'GET', '/api/snapshot')).status, 401, 'no PIN, no library');
    assert.equal((await request(port, 'GET', '/api/snapshot', null, pin)).body.settings.remote.pin, '');
    const ok = await request(port, 'POST', '/api/edit', { name: 'renamePlaylist', args: { id: 'x', name: 'y' } }, pin);
    assert.equal(ok.status, 200);
    for (const name of ['chooseLibrary', 'openLibraryFolder', 'setRemote', 'connect', 'addMediaToSlide']) {
      assert.equal((await request(port, 'POST', '/api/edit', { name }, pin)).status, 400, name + ' only on the computer itself');
    }
    assert.deepEqual(edits, ['renamePlaylist']);
    const go = await request(port, 'POST', '/api/cmd', { type: 'go', presID: p.id, index: 0 }, pin);
    assert.equal(go.body.ok, true);
    assert.equal((await request(port, 'POST', '/api/cmd', { type: 'showScreens', on: false }, pin)).body.ok, true);
    assert.equal(live.state.showScreens, false, 'the Outputs switch works from the mirror');
    assert.equal((await request(port, 'GET', '/api/hello')).body.operator, true);
  } finally {
    remote.stop();
    clearTimeout(live.autoTimer);
  }
});

test('live: next item, clear announcements, outputs switch', () => {
  const { root, p } = macLibrary();
  const lib = new L.Library(root).load();
  const live = new Live(lib);
  live.run({ type: 'go', presID: p.id, index: 0 });
  live.run({ type: 'clear', layer: 'announcements' });
  assert.equal(live.state.slideCleared, false, 'a song is not an announcement');
  assert.equal(live.position().presKind, 'song');
  assert.equal(live.run({ type: 'showScreens' }).ok, true);
  assert.equal(live.state.showScreens, false);
  assert.equal(live.run({ type: 'nextItem' }).ok, false, 'not fired from a service: no next item');
  clearTimeout(live.autoTimer);
});

test('discovery: a computer with the remote on is found on the network', async () => {
  const discovery = require('../src/main/discovery');
  const r = new discovery.Responder(() => ({ id: 'TEST-ID', name: 'Church PC', port: 8090, needsPin: true }));
  if (!(await r.start())) return; // port 8091 busy on this machine (a running copy of the app)
  try {
    const found = await discovery.search(800);
    const me = found.find((c) => c.name === 'Church PC');
    assert.ok(me, 'found itself by broadcast');
    assert.equal(me.port, 8090);
    assert.equal(me.needsPin, true);
    assert.match(me.url, /^http:\/\/\d+\.\d+\.\d+\.\d+:8090$/);
    assert.equal(found.filter((c) => c.name === 'Church PC').length, 1, 'listed once, however many networks');
  } finally { r.stop(); }
});
