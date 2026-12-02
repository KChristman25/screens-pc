// Updates. The installed app checks GitHub Releases for a newer version when it
// starts, every 5 minutes, and when the window is clicked back into (at most once a minute).
// GitHub allows about 60 checks an hour from one internet address, shared by every computer
// there, so it can't be much more often than this. When there is one, the operator window shows an
// Update button; clicking it downloads the new version and restarts into it.
// The library and this computer's settings are not touched by an update.
//
// On Windows the update installs itself. A Mac copy is not code signed, and macOS
// only lets signed apps replace themselves, so there the button opens the download page.

const { app, shell } = require('electron');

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

  /** The Update button: download and restart on Windows, the download page on a Mac. */
  async install() {
    if (!this.updater) return { ok: false };
    if (process.platform === 'darwin') {
      if (this.releasePage) shell.openExternal(this.releasePage);
      return { ok: true, opened: true };
    }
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
