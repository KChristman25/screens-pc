// Updates. The installed app checks GitHub Releases for a newer version when it
// starts, every 5 minutes, and when the window is clicked back into (at most once a minute).
// GitHub allows about 60 checks an hour from one internet address, shared by every computer
// there, so it can't be much more often than this. When there is one, the operator window shows an
// Update button; clicking it downloads the new version and restarts into it.
// The library and this computer's settings are not touched by an update.
//
// On Windows electron-updater installs it. A Mac copy is not signed with an Apple certificate,
// and electron-updater's Mac installer refuses unsigned apps, so on a Mac this file does it
// itself: download the zip, check it against the release's checksum, unpack it, then a small
// script waits for the app to close, swaps the new app in place of the old one and opens it.
// Only if the app can't replace itself (run straight from Downloads, or a folder it can't
// write to) does the button open the download page instead.

const { app, shell, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const EVERY = 5 * 60 * 1000;
const SOONEST = 60 * 1000;   // a focus check never comes sooner than this after the last one

class Updates {
  constructor(send) {
    this.send = send;                 // (state) => the operator window
    this.state = { status: 'idle', version: app.getVersion() };
    this.updater = null;
    this.releasePage = null;
    this.lastCheck = 0;
  }

  set(patch) {
    this.state = { ...this.state, ...patch };
    this.send(this.state);
  }

  start() {
    // A copy run from the source folder (npm start) has nothing to update.
    if (!app.isPackaged && !process.env.SCREENS_UPDATE_TEST) return;
    let autoUpdater;
    try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
    this.updater = autoUpdater;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', (info) => {
      this.info = info;
      this.releasePage = releaseURL(autoUpdater, info.version);
      this.set({ status: 'available', latest: info.version, notes: plainNotes(info.releaseNotes) });
    });
    autoUpdater.on('update-not-available', () => this.set({ status: 'current', checkedAt: Date.now() }));
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
    autoUpdater.on('update-downloaded', () => this.set({ status: 'ready' }));
    autoUpdater.on('error', (e) => {
      // A check that fails (no internet on a Sunday) is not worth a warning; a failed download is.
      if (this.state.status === 'downloading') this.set({ status: 'error', error: String(e && e.message || e).slice(0, 200) });
      else if (this.state.status !== 'available') this.set({ status: 'idle' });
    });
    this.check();
    setInterval(() => this.check(), EVERY);
  }

  /** The operator window was clicked back into. */
  focused() { if (Date.now() - this.lastCheck >= SOONEST) this.check(); }

  check() {
    if (!this.updater || this.state.status === 'downloading' || this.state.status === 'ready') return;
    this.lastCheck = Date.now();
    this.updater.checkForUpdates().catch(() => {});
  }

  /** The Update button: download the new version, close, and open again as the new version. */
  async install() {
    if (!this.updater) return { ok: false };
    if (process.platform === 'darwin') return this.installMac();
    if (this.state.status === 'ready') { this.updater.quitAndInstall(false, true); return { ok: true }; }
    this.set({ status: 'downloading', percent: 0 });
    try {
      await this.updater.downloadUpdate();
      // Downloaded: restart into the new version straight away, as the button promised.
      setTimeout(() => this.updater.quitAndInstall(false, true), 800);
    } catch (e) {
      this.set({ status: 'error', error: String(e && e.message || e).slice(0, 200) });
    }
    return { ok: true };
  }
}

Updates.prototype.installMac = async function () {
  const bundle = appBundle();
  if (!bundle || !canReplace(bundle)) {
    // Running from Downloads (macOS runs it from a hidden read-only copy) or from a folder
    // this user can't change: the only way is the download page.
    if (this.releasePage) shell.openExternal(this.releasePage);
    return { ok: true, opened: true };
  }
  if (this.state.status === 'downloading') return { ok: true };
  this.set({ status: 'downloading', percent: 0 });
  try {
    const file = (this.info.files || []).find((f) => /\.zip$/i.test(f.url)) || {};
    const url = macZipURL(this.info.version, file.url);
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'screens-update-'));
    const zip = path.join(work, 'update.zip');
    await download(url, zip, (pct) => this.set({ status: 'downloading', percent: pct }));
    if (file.sha512 && sha512(zip) !== file.sha512) throw new Error('The download was damaged. Try again.');
    const out = path.join(work, 'app');
    await run('/usr/bin/ditto', ['-x', '-k', zip, out]);
    const name = fs.readdirSync(out).find((n) => n.endsWith('.app'));
    if (!name) throw new Error('The download had no app in it.');
    await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', path.join(out, name)]).catch(() => {});
    this.set({ status: 'ready' });
    swapAndRelaunch(bundle, path.join(out, name), work);
  } catch (e) {
    this.set({ status: 'error', error: String(e && e.message || e).slice(0, 200) });
  }
  return { ok: true };
};

/** /Applications/Screens PC.app, from the running program inside it. */
function appBundle() {
  const m = app.getPath('exe').match(/^(.*?\.app)\//);
  return m ? m[1] : null;
}

function canReplace(bundle) {
  if (bundle.includes('/AppTranslocation/')) return false;
  try { fs.accessSync(path.dirname(bundle), fs.constants.W_OK); fs.accessSync(bundle, fs.constants.W_OK); return true; } catch { return false; }
}

function macZipURL(version, file) {
  const page = releaseURL(null, version);
  if (/^https?:/.test(file || '')) return file;
  return page.replace('/releases/tag/', '/releases/download/') + '/' + (file || 'Screens-PC-Mac.zip');
}

async function download(url, dest, progress) {
  const r = await net.fetch(url);
  if (!r.ok) throw new Error(`Download failed (${r.status}).`);
  const total = Number(r.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  let got = 0, shown = -1;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((res) => out.once('drain', res));
    const pct = total ? Math.min(99, Math.floor((got / total) * 100)) : 0;
    if (pct !== shown) { shown = pct; progress(pct); }
  }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
}

function sha512(file) {
  return crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
}

function run(cmd, args) {
  return new Promise((res, rej) => execFile(cmd, args, (e) => (e ? rej(e) : res())));
}

/** Quit; a script outside the app waits for it to close, swaps in the new copy and opens it. */
function swapAndRelaunch(bundle, fresh, work) {
  const script = [
    'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done',
    'rm -rf "$2.old"',
    'if mv "$2" "$2.old" && mv "$3" "$2"; then rm -rf "$2.old"; else rm -rf "$2"; mv "$2.old" "$2"; fi',
    'rm -rf "$4"',
    'open "$2"',
  ].join('\n');
  spawn('/bin/sh', ['-c', script, 'sh', String(process.pid), bundle, fresh, work], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 500);
}

/** The release's page on GitHub, from the same app-update.yml electron-updater reads. */
function releaseURL(_updater, version) {
  try {
    const fs = require('fs'), path = require('path');
    const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const owner = (yml.match(/owner:\s*(\S+)/) || [])[1], repo = (yml.match(/repo:\s*(\S+)/) || [])[1];
    if (owner && repo) return `https://github.com/${owner}/${repo}/releases/tag/v${version}`;
  } catch {}
  return null;
}

function plainNotes(n) {
  if (!n) return '';
  const s = Array.isArray(n) ? n.map((x) => x.note || '').join('\n') : String(n);
  return s.replace(/<[^>]+>/g, '').trim().slice(0, 600);
}

module.exports = { Updates };
