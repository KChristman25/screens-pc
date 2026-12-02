// The web remote: a small HTTP server on this computer that another computer on
// the same network (a Mac, another PC, a phone) opens in a browser to run the
// show. It is off until the operator turns it on, and can require a PIN.
//
//   GET  /                 the remote page
//   GET  /api/state        services, library and the live position
//   GET  /api/pres/:id     one presentation's slides, as text
//   POST /api/cmd          a live command (next, prev, go, clear, stageMessage, ...)
//   GET  /api/events       server-sent events: "live" and "library" when they change
//
// The whole operator window, mirrored (what Connect opens): the same page the app shows,
// talking to this computer over HTTP instead of from inside the app.
//   GET  /operator/        the operator window (with web-api.js standing in for the app)
//   GET  /api/snapshot     the library and settings (the PIN left out)
//   GET  /api/live         the live position and the preview frame
//   POST /api/edit         a library edit, as the operator window makes them
//   GET  /media/<path>     a media file the library uses
//   events "op-live"       the live position and preview frame, for mirrored windows

const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { enumCase, ordered, slideText } = require('./library');

const MAX_BODY = 64 * 1024;

function addresses(port) {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) out.push({ name, url: `http://${a.address}:${port}` });
    }
  }
  return out;
}

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

class RemoteServer {
  constructor({ lib, live, staticDir, onCommand, operator }) {
    this.operator = operator || null;   // { dir, sharedDir, snapshot(), live(), edit(name, args), mediaFile(path) }
    this.lib = lib;
    this.live = live;
    this.staticDir = staticDir;
    this.onCommand = onCommand;     // runs a command the same way the operator window does
    this.server = null;
    this.clients = new Set();
    this.pin = '';
    this.port = 0;
    this.error = null;
  }

  get running() { return !!this.server && this.server.listening; }

  start(port, pin) {
    this.stop();
    this.pin = pin || '';
    this.port = port;
    this.error = null;
    return new Promise((resolve) => {
      const s = http.createServer((req, res) => this.handle(req, res).catch((e) => this.send(res, 500, { error: e.message })));
      s.on('error', (e) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program. Choose another port.` : e.message;
        this.server = null;
        resolve(false);
      });
      s.listen(port, '0.0.0.0', () => { this.server = s; resolve(true); });
    });
  }

  stop() {
    for (const c of this.clients) c.end();
    this.clients.clear();
    if (this.server) this.server.close();
    this.server = null;
  }

  status() {
    return { running: this.running, port: this.port, error: this.error, addresses: this.running ? addresses(this.port) : [], clients: this.clients.size };
  }

  send(res, code, obj, type = 'application/json') {
    const body = type === 'application/json' ? JSON.stringify(obj) : obj;
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  }

  authorized(req, url) {
    if (!this.pin) return true;
    return sameSecret(req.headers['x-pin'] || url.searchParams.get('pin') || '', this.pin);
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://remote');
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/remote.js' || p === '/remote.css')) {
      const file = p === '/' ? 'remote.html' : p.slice(1);
      const type = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' }[file.split('.').pop()];
      return this.send(res, 200, fs.readFileSync(path.join(this.staticDir, file)), type);
    }
    if (req.method === 'GET' && p === '/api/hello') return this.send(res, 200, { needsPin: !!this.pin, name: os.hostname(), operator: !!this.operator });
    if (req.method === 'GET' && this.operator && (p.startsWith('/operator/') || p === '/shared/render.js')) return this.operatorFile(res, p);
    if (req.method === 'GET' && this.operator && p.startsWith('/media/')) {
      if (!this.authorized(req, url)) return this.send(res, 401, { error: 'Wrong PIN' });
      const file = this.operator.mediaFile(decodeURIComponent(p.slice(7)));
      if (!file) return this.send(res, 404, { error: 'Not found' });
      return sendFile(req, res, file);
    }
    if (!p.startsWith('/api/')) return this.send(res, 404, { error: 'Not found' });
    if (!this.authorized(req, url)) return this.send(res, 401, { error: 'Wrong PIN' });

    if (req.method === 'GET' && p === '/api/state') return this.send(res, 200, this.state());
    if (req.method === 'GET' && p.startsWith('/api/pres/')) {
      const pres = this.lib.presentations.get(decodeURIComponent(p.slice(10)));
      if (!pres) return this.send(res, 404, { error: 'No such presentation' });
      return this.send(res, 200, presOutline(pres));
    }
    if (req.method === 'POST' && p === '/api/cmd') {
      const cmd = await readJSON(req);
      // The remote runs the show; it never edits or deletes the library.
      const allowed = ['go', 'next', 'prev', 'nextItem', 'clear', 'stageMessage', 'look', 'blackout', 'showScreens'];
      if (!allowed.includes(cmd.type)) return this.send(res, 400, { error: 'Not allowed from the remote' });
      return this.send(res, 200, this.onCommand(cmd));
    }
    if (this.operator && req.method === 'GET' && p === '/api/snapshot') return this.send(res, 200, this.operator.snapshot());
    if (this.operator && req.method === 'GET' && p === '/api/live') return this.send(res, 200, this.operator.live());
    if (this.operator && req.method === 'POST' && p === '/api/edit') {
      const { name, args } = await readJSON(req);
      if (!REMOTE_EDITS.has(name)) return this.send(res, 400, { error: 'That can only be done on the computer itself.' });
      try { return this.send(res, 200, { result: await this.operator.edit(name, args || {}) }); }
      catch (e) { return this.send(res, 400, { error: e.message }); }
    }
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`event: live\ndata: ${JSON.stringify(this.live.position())}\n\n`);
      this.clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); this.clients.delete(res); });
      return;
    }
    return this.send(res, 404, { error: 'Not found' });
  }

  /** The operator window's own files, read from the app; nothing else on this computer. */
  operatorFile(res, p) {
    const o = this.operator;
    const base = p === '/shared/render.js' ? o.sharedDir : o.dir;
    const rel = p === '/shared/render.js' ? 'render.js' : decodeURIComponent(p.slice('/operator/'.length)) || 'operator.html';
    const file = path.resolve(base, rel);
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type || !file.startsWith(path.resolve(base) + path.sep) || !fs.existsSync(file)) return this.send(res, 404, { error: 'Not found' });
    let body = fs.readFileSync(file);
    if (rel === 'operator.html') {
      body = body.toString('utf8').replace('<script src="operator.js"></script>', '<script src="web-api.js"></script>\n<script src="operator.js"></script>');
    }
    return this.send(res, 200, body, type);
  }

  broadcast(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) c.write(msg);
  }

  state() {
    const lib = this.lib;
    return {
      services: lib.show.playlists.map((pl) => ({
        id: pl.id, name: pl.name, date: pl.date,
        items: (pl.items || []).map((it) => {
          const c = enumCase(it.kind);
          const pres = c.name === 'presentation' ? lib.presentations.get(c.value) : null;
          return {
            id: it.id, type: c.name, presID: pres ? pres.id : null,
            title: pres ? pres.name : c.name === 'header' ? c.value : c.name === 'media' ? (c.value.path || '').split(/[\\/]/).pop() : c.value || 'Missing item',
          };
        }),
      })),
      library: [...lib.presentations.values()].map((p) => ({ id: p.id, name: p.name, kind: p.kind })).sort((a, b) => a.name.localeCompare(b.name)),
      looks: lib.show.looks.map((l) => ({ id: l.id, name: l.name })),
      lookID: lib.show.lookID || null,
      live: this.live.position(),
    };
  }
}

function presOutline(pres) {
  const rgb = (c) => c ? `rgb(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)})` : '#8B939C';
  return {
    id: pres.id, name: pres.name, kind: pres.kind,
    slides: ordered(pres).map((s) => ({
      index: s.index, group: s.group.name, color: rgb(s.group.color), text: slideText(s.slide), label: s.slide.label || '', enabled: s.slide.enabled !== false,
    })),
  };
}

// What a mirrored operator window may change. Not: picking or opening this computer's folders,
// its remote and name (it could lock itself out), or anything that opens a dialog here.
const REMOTE_EDITS = new Set(['createPresentation', 'updatePresentation', 'setSlideNotes', 'toggleSlide', 'deletePresentation',
  'createPlaylist', 'renamePlaylist', 'deletePlaylist', 'addToPlaylist', 'removeFromPlaylist', 'moveInPlaylist',
  'bibleLookup', 'makeScripture', 'setOutput', 'addScreen', 'renameScreen', 'removeScreen', 'setScreenStageLayout',
  'reloadLibrary', 'removeSlideMedia', 'setTransition']);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.png': 'image/png',
};
const MEDIA_TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
};

/** A file, with byte ranges so videos can seek. */
function sendFile(req, res, file) {
  const size = fs.statSync(file).size;
  const type = MEDIA_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? parseInt(m[1], 10) : size - parseInt(m[2], 10);
    let end = m[1] && m[2] ? parseInt(m[2], 10) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

function readJSON(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

module.exports = { RemoteServer, addresses, presOutline, REMOTE_EDITS };
