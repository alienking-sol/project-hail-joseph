const { app, BrowserWindow, ipcMain, screen, desktopCapturer, session, globalShortcut, dialog } = require('electron');
const path = require('path');
const { Settings, defaultMinimap } = require('./settings');
const { LiveClient } = require('./liveclient');
const { Icons } = require('./icons');
const { Engine } = require('../core/engine');

const now = () => Date.now() / 1000;
const preload = path.join(__dirname, 'preload.js');
const page = (name) => path.join(__dirname, '..', 'renderer', name);

let settings, engine, icons, live, display;
let overlay, capture, control;
let editMode = false, overlayHidden = false, testMode = false, captureRunning = false;
let lastCallAt = null;

if (!app.requestSingleInstanceLock()) app.quit();

function physicalSize() {
  const s = display.scaleFactor;
  return { w: Math.round(display.size.width * s), h: Math.round(display.size.height * s) };
}

function createWindows() {
  const b = display.bounds;
  overlay = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true, frame: false, resizable: false, movable: false, focusable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, show: false,
    webPreferences: { preload, backgroundThrottling: false },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.setContentProtection(!!settings.data.hideFromCapture); // keeps our drawings out of the minimap capture
  overlay.loadFile(page('overlay.html'));

  capture = new BrowserWindow({ show: false, webPreferences: { preload, backgroundThrottling: false } });
  capture.loadFile(page('capture.html'));

  control = new BrowserWindow({
    width: 1000, height: 840, title: 'Project Hail Joseph', autoHideMenuBar: true,
    webPreferences: { preload },
  });
  control.setTitle('Project Hail Joseph v' + app.getVersion());
  control.loadFile(page('control.html'));
  control.on('page-title-updated', (e) => e.preventDefault());
  control.on('closed', () => app.quit());
}

function overlayLayout() {
  const s = display.scaleFactor;
  const m = settings.data.minimap;
  return {
    minimap: { x: m.x / s, y: m.y / s, size: m.size / s },
    panels: settings.data.panels, edit: editMode,
    showGhosts: settings.data.showGhosts, showWaves: settings.data.showWaves, voice: settings.data.voice,
  };
}

function sendLayout() { if (overlay && !overlay.isDestroyed()) overlay.webContents.send('layout', overlayLayout()); }

function captureConfig(extra) {
  const ps = physicalSize();
  return Object.assign({
    mode: 'screen', minimap: settings.data.minimap, screen: ps, fps: settings.data.captureFps,
    preview: control && !control.isDestroyed() && control.isVisible(),
  }, extra || {});
}

function startCapture(extra) {
  captureRunning = true;
  capture.webContents.send('capture:start', captureConfig(extra));
}
function stopCapture() { captureRunning = false; capture.webContents.send('capture:stop'); }

function setOverlayVisible(v) {
  if (!overlay) return;
  if (v && !overlayHidden) overlay.showInactive(); else overlay.hide();
}

function wireLiveClient() {
  live = new LiveClient(1000);
  live.on('gamestart', async (data) => {
    engine.reset();
    engine.onLiveData(data);
    engine.markLiveDataTime(now());
    if (!testMode) { startCapture(); setOverlayVisible(true); }
    if (engine.st) {
      const ic = await icons.forTeams(engine.st).catch(() => null);
      if (ic) capture.webContents.send('capture:icons', ic);
    }
  });
  live.on('data', (data) => { engine.onLiveData(data); engine.markLiveDataTime(now()); });
  live.on('gameend', () => { if (!testMode) { stopCapture(); setOverlayVisible(false); } engine.reset(); });
  live.start();
}

function tick() {
  const st = engine.state(now());
  if (overlay && overlay.isVisible()) overlay.webContents.send('state', st);
  if (control && !control.isDestroyed()) control.webContents.send('state', Object.assign({ inGame: live.inGame, testMode, captureRunning }, st));
  if (st.call && st.call.at !== lastCallAt) {
    lastCallAt = st.call.at;
    if (settings.data.voice) overlay.webContents.send('speak', st.call.text);
  }
}

function wireIpc() {
  ipcMain.on('detections', (_e, det) => engine.onDetections(det, now()));
  ipcMain.on('preview', (_e, p) => { if (control && !control.isDestroyed()) control.webContents.send('preview', p); });
  ipcMain.on('capture:error', (_e, msg) => { if (control && !control.isDestroyed()) control.webContents.send('log', 'Capture error: ' + msg); });

  ipcMain.handle('settings:get', () => ({ settings: settings.data, screen: physicalSize(), scale: display.scaleFactor, defaults: defaultMinimap(physicalSize().w, physicalSize().h) }));
  ipcMain.handle('settings:set', (_e, patch) => {
    settings.set(patch);
    engine.settings = settings.data;
    overlay.setContentProtection(!!settings.data.hideFromCapture);
    sendLayout();
    if (captureRunning && !testMode) startCapture();
    return settings.data;
  });
  ipcMain.handle('panels:set', (_e, panels) => { settings.set({ panels }); return true; });

  ipcMain.handle('test:open', async () => {
    const r = await dialog.showOpenDialog(control, { title: 'Pick a League recording', filters: [{ name: 'Video', extensions: ['mp4', 'mkv', 'webm', 'mov'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return null;
    testMode = true;
    engine.reset();
    startCapture({ mode: 'video', videoPath: r.filePaths[0], preview: true });
    return r.filePaths[0];
  });
  ipcMain.handle('test:stop', () => { testMode = false; stopCapture(); engine.reset(); if (live.inGame) { startCapture(); } return true; });
  ipcMain.handle('preview:screen', () => { if (!captureRunning) startCapture({ preview: true }); else capture.webContents.send('capture:preview', true); return true; });
}

function wireShortcuts() {
  globalShortcut.register('CommandOrControl+Shift+L', () => {
    editMode = !editMode;
    overlay.setIgnoreMouseEvents(!editMode, { forward: true });
    overlay.setFocusable(editMode);
    if (editMode) overlay.showInactive();
    sendLayout();
  });
  globalShortcut.register('CommandOrControl+Shift+H', () => { overlayHidden = !overlayHidden; setOverlayVisible(live.inGame || editMode); });
}

app.whenReady().then(() => {
  display = screen.getPrimaryDisplay();
  settings = new Settings(app.getPath('userData'));
  const ps = physicalSize();
  settings.ensureMinimap(ps.w, ps.h);
  engine = new Engine(settings.data);
  icons = new Icons(app.getPath('userData'));

  // Screen capture source for getDisplayMedia() in the capture window: primary display.
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
      cb({ video: src });
    }).catch(() => cb({}));
  });

  createWindows();
  overlay.webContents.on('did-finish-load', sendLayout);
  wireIpc();
  wireShortcuts();
  wireLiveClient();
  setInterval(tick, 250);

  // Dev hooks: HJ_TEST_VIDEO=<file> starts test mode on launch;
  // HJ_SHOT=<png> saves a screenshot of the control window after 12s.
  if (process.env.HJ_TEST_VIDEO) {
    control.webContents.once('did-finish-load', () => {
      testMode = true;
      startCapture({ mode: 'video', videoPath: process.env.HJ_TEST_VIDEO, preview: true });
    });
  }
  if (process.env.HJ_SHOT) {
    setTimeout(async () => {
      const img = await control.webContents.capturePage();
      require('fs').writeFileSync(process.env.HJ_SHOT, img.toPNG());
      if (process.env.HJ_SHOT_OVERLAY) {
        const o = await overlay.webContents.capturePage();
        require('fs').writeFileSync(process.env.HJ_SHOT_OVERLAY, o.toPNG());
      }
      app.quit();
    }, 12000);
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
