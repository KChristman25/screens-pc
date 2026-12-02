// The web remote: a small HTTP server on this computer that another computer on
// the same network (a Mac, another PC, a phone) opens in a browser to run the
// show. It is off until the operator turns it on, and can require a PIN.
//
//   GET  /                 the remote page
//   GET  /api/state        services, library and the live position
//   GET  /api/pres/:id     one presentation's slides, as text
//   POST /api/cmd          a live command (next, prev, go, clear, stageMessage, ...)
//   GET  /api/events       server-sent events: "live" and "library" when they change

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
  constructor({ lib, live, staticDir, onCommand }) {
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
    if (req.method === 'GET' && p === '/api/hello') return this.send(res, 200, { needsPin: !!this.pin, name: os.hostname() });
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
      const allowed = ['go', 'next', 'prev', 'clear', 'stageMessage', 'look', 'blackout'];
      if (!allowed.includes(cmd.type)) return this.send(res, 400, { error: 'Not allowed from the remote' });
      return this.send(res, 200, this.onCommand(cmd));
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

function readJSON(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

module.exports = { RemoteServer, addresses, presOutline };
