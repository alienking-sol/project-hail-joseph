/*
 * Automatic updates from GitHub Releases (public repo, no token needed).
 * Each new version CI publishes (installer + latest.yml) is downloaded in the background
 * — only while you're not in a game, so it never costs you frames or ping — and installed
 * the next time you close GankAlert, or straight away from Settings → About.
 */
const { app } = require('electron');

function setupUpdater({ inGame, send }) {
  let status = { state: app.isPackaged ? 'idle' : 'dev', version: app.getVersion() };
  const emit = (s) => { status = Object.assign({ version: app.getVersion() }, s); send(status); };
  if (!app.isPackaged) return { status: () => status, check() {}, install: () => 'dev' };

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => emit({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => emit({ state: 'current' }));
  autoUpdater.on('update-available', (i) => emit({ state: 'downloading', next: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => emit({ state: 'downloading', next: status.next, percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => emit({ state: 'ready', next: i.version }));
  autoUpdater.on('error', (e) => emit({ state: 'error', message: String((e && e.message) || e).split('\n')[0] }));

  const check = () => {
    if (inGame() || status.state === 'downloading' || status.state === 'ready') return;
    autoUpdater.checkForUpdates().catch(() => {});
  };
  setTimeout(check, 8000);
  setInterval(check, 30 * 60 * 1000);
  return {
    status: () => status,
    check,
    install() {
      if (status.state !== 'ready') return 'not-ready';
      if (inGame()) return 'in-game';
      setImmediate(() => autoUpdater.quitAndInstall(true, true));
      return 'ok';
    },
  };
}

module.exports = { setupUpdater };
