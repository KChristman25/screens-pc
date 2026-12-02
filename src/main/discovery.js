// Finding Screens computers on the network, so nobody has to type an address.
//
// A computer whose web remote is on answers a small UDP broadcast on port 8091
// ("who is running Screens?") with its name, its remote's port and whether it
// needs a PIN. A computer looking for others sends that broadcast on every
// network it is on and lists the answers. Nothing else is sent: no library, no PIN.

const dgram = require('dgram');
const os = require('os');

const PORT = 8091;
const ASK = 'SCREENS-PC-DISCOVER-1';

/** This computer's IPv4 addresses and each network's broadcast address. */
function networks() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
      out.push({ address: a.address, broadcast: ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.') });
    }
  }
  return out;
}

/** Answers searches while the remote is running. `info()` gives what to answer with. */
class Responder {
  constructor(info) { this.info = info; this.sock = null; this.error = null; }

  start() {
    this.stop();
    return new Promise((resolve) => {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('message', (msg, from) => {
        if (msg.toString('utf8') !== ASK) return;
        const reply = Buffer.from(JSON.stringify({ screens: 1, ...this.info() }));
        s.send(reply, from.port, from.address);
      });
      s.on('error', (e) => { this.error = e.message; try { s.close(); } catch {} this.sock = null; resolve(false); });
      s.bind(PORT, () => { this.sock = s; resolve(true); });
    });
  }

  stop() { if (this.sock) { try { this.sock.close(); } catch {} } this.sock = null; }
}

/**
 * Looks for Screens computers for `ms` milliseconds.
 * Returns [{ name, address, port, needsPin, url, self }], one per computer.
 */
function search(ms = 1500) {
  return new Promise((resolve) => {
    const found = new Map();
    const mine = new Set(networks().map((n) => n.address));
    const s = dgram.createSocket('udp4');
    s.on('message', (msg, from) => {
      let d;
      try { d = JSON.parse(msg.toString('utf8')); } catch { return; }
      if (!d || d.screens !== 1 || !d.port) return;
      const key = d.id || from.address;
      const loop = from.address.startsWith('127.');
      // The same computer can answer on several networks; keep the address others can reach.
      if (found.has(key) && (loop || !found.get(key).address.startsWith('127.'))) return;
      found.set(key, {
        name: String(d.name || from.address).slice(0, 80),
        address: from.address,
        port: d.port,
        needsPin: !!d.needsPin,
        url: `http://${from.address}:${d.port}`,
        self: loop || mine.has(from.address),
      });
    });
    s.on('error', () => { try { s.close(); } catch {} resolve([...found.values()]); });
    s.bind(0, () => {
      s.setBroadcast(true);
      const msg = Buffer.from(ASK);
      // This computer too (127.0.0.1), for a copy running here and for networks that drop broadcasts to self.
      const targets = new Set(['255.255.255.255', '127.0.0.1', ...networks().map((n) => n.broadcast)]);
      // Ask twice: one lost packet on Wi-Fi shouldn't hide a computer.
      const send = () => { for (const t of targets) s.send(msg, PORT, t, () => {}); };
      send();
      setTimeout(send, 400);
    });
    setTimeout(() => {
      try { s.close(); } catch {}
      resolve([...found.values()].sort((a, b) => a.self - b.self || a.name.localeCompare(b.name)));
    }, ms);
  });
}

module.exports = { Responder, search, networks, PORT };
