const { setupUpdater } = require('./updater');
let updater = null;
const { app, BrowserWindow, ipcMain, screen, desktopCapturer, session, globalShortcut, dialog } = require('electron');
const path = require('path');
const { Settings, defaultMinimap } = require('./settings');
const { LiveClient } = require('./liveclient');
const { Icons } = require('./icons');
const { Engine } = require('../core/engine');
const { sanitize: sanitizeStyle } = require('../core/style');
const { PiperVoice } = require('./voice');
const { GameLog } = require('./gamelog');
const { ProfileService } = require('./profile-service');
const { shell } = require('electron');

const now = () => Date.now() / 1000;
const preload = path.join(__dirname, 'preload.js');
const appIcon = path.join(__dirname, '..', 'renderer', 'icon.png');

// The app was called "Project Hail Joseph", then briefly "Fogwatch". Carry the
// settings, API key, linked account, match cache and logs over to GankAlert once.
function migrateOldData() {
  const fs = require('fs');
  const newDir = app.getPath('userData');
  const oldDir = ['Fogwatch', 'Project Hail Joseph'].map((n) => path.join(app.getPath('appData'), n))
    .find((d) => fs.existsSync(path.join(d, 'settings.json')));
  try {
    if (oldDir && !fs.existsSync(path.join(newDir, 'settings.json'))) {
      fs.mkdirSync(newDir, { recursive: true });
      for (const name of ['settings.json', 'riot-cache', 'ddragon', 'logs', 'voice-cache']) {
        const from = path.join(oldDir, name);
        if (fs.existsSync(from)) fs.cpSync(from, path.join(newDir, name), { recursive: true });
      }
    }
  } catch (e) { /* start fresh if the copy fails */ }
}
const page = (name) => path.join(__dirname, '..', 'renderer', name);

let settings, engine, icons, live, display, voice, gamelog, profile;
let overlay, capture, control;
let editMode = false, overlayHidden = false, testMode = false, captureRunning = false;
let lastCallAt = null;
const callHistory = [];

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
    width: 1180, height: 800, minWidth: 940, minHeight: 640, title: 'GankAlert', autoHideMenuBar: true,
    backgroundColor: '#11161F', titleBarStyle: 'hidden', icon: appIcon,
    titleBarOverlay: { color: '#11161F', symbolColor: '#AEB9CC', height: 44 },
    webPreferences: { preload },
  });
  control.setTitle('GankAlert v' + app.getVersion());
  control.loadFile(page('control.html'));
  control.on('page-title-updated', (e) => e.preventDefault());
  control.on('closed', () => app.quit());
}

function overlayLayout() {
  const s = display.scaleFactor;
  const m = settings.data.minimap;
  return {
    minimap: { x: m.x / s, y: m.y / s, size: m.size / s },
    panels: settings.data.panels, edit: editMode, visible: settings.data.visible || {},
    showGhosts: settings.data.showGhosts, showWaves: settings.data.showWaves, voice: settings.data.voice,
    style: sanitizeStyle(settings.data.style),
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
    if (settings.data.gameLogs !== false) gamelog.start();
    engine.onLiveData(data);
    engine.markLiveDataTime(now());
    if (!testMode) { startCapture(); setOverlayVisible(true); }
    if (engine.st) {
      const ic = await icons.forTeams(engine.st).catch(() => null);
      if (ic) { capture.webContents.send('capture:icons', ic); gamelog.saveIcons(ic); }
      // what this game was played with, so a log can be read without guessing the setup
      const d = settings.data;
      gamelog.meta({
        app: app.getVersion(), patch: icons.version, screen: display ? { w: display.size.width, h: display.size.height, scale: display.scaleFactor } : null,
        minimap: d.minimap, captureFps: d.captureFps, hideFromCapture: !!d.hideFromCapture, callsEnabled: d.callsEnabled !== false, voice: !!d.voice,
        visible: d.visible, style: d.style, edition: engine.feats && engine.feats.edition,
        team: engine.st.myTeam, me: { champ: engine.st.me.champKey, skin: engine.st.me.skinID, role: engine.st.me.role },
        allies: engine.st.allies.map((p) => ({ champ: p.champKey, skin: p.skinID, role: p.role })),
        enemies: engine.st.enemies.map((p) => ({ champ: p.champKey, skin: p.skinID, role: p.role })),
        exactSkinIcons: ic ? Object.fromEntries([...ic.allies, ...ic.enemies].map((p) => [p.key, (p.circles || []).length])) : null,
      });
    }
    const [champData, itemJson] = await Promise.all([icons.champData().catch(() => ({})), icons.itemData().catch(() => null)]);
    if (itemJson) engine.setGameData({ champData, itemJson });
    else if (process.env.HJ_DD_FIXTURE) engine.setGameData(require(process.env.HJ_DD_FIXTURE)); // dev only
  });
  let wasAlive = null;
  live.on('data', (data) => {
    engine.onLiveData(data); engine.markLiveDataTime(now());
    const alive = !!(engine.st && !engine.st.me.isDead);
    if (alive !== wasAlive && capture) { wasAlive = alive; capture.webContents.send('capture:self', { alive }); }
  });
  live.on('gameend', () => {
    // the client adds the finished match to your history a minute or so after the game
    setTimeout(() => { if (control && !control.isDestroyed()) control.webContents.send('profile:changed'); }, 90000);
    gamelog.stop();
    callHistory.length = 0; if (!testMode) { stopCapture(); setOverlayVisible(false); } engine.reset(); });
  live.start();
}

const sentIcons = new Set();
function sendItemIcons(build) {
  if (!build) return;
  const missing = build.items.map((i) => i.id).filter((id) => !sentIcons.has(id));
  if (!missing.length) return;
  missing.forEach((id) => sentIcons.add(id));
  Promise.all(missing.map(async (id) => [id, await icons.itemIcon(id)])).then((pairs) => {
    const m = {};
    for (const [id, url] of pairs) if (url) m[id] = url; else sentIcons.delete(id);
    if (Object.keys(m).length) overlay.webContents.send('itemIcons', m);
  });
}

function piperDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'piper') : path.join(__dirname, '..', '..', 'vendor', 'piper');
}

function speak(text, kind, voiceId) {
  const vol = settings.data.voiceVolume != null ? settings.data.voiceVolume : 0.9;
  voice.configure(voiceId || settings.data.voiceId, settings.data.voiceRate);
  return voice.say(text, kind)
    .then((file) => { overlay.webContents.send('playAudio', { url: require('url').pathToFileURL(file).href, volume: vol }); return 'piper'; })
    .catch((e) => { overlay.webContents.send('speak', text); return 'fallback: ' + e.message; });
}

function setEdit(on) {
  editMode = on;
  overlay.setIgnoreMouseEvents(!editMode, { forward: true });
  overlay.setFocusable(editMode);
  if (editMode) overlay.showInactive(); else if (!live.inGame || overlayHidden) overlay.hide();
  sendLayout();
  if (control && !control.isDestroyed()) control.webContents.send('editMode', editMode);
}

function tick() {
  const st = engine.state(now());
  sendItemIcons(st.build);
  st.hideCap = !!settings.data.hideFromCapture;
  gamelog.write(st, engine.det);
  if (overlay && overlay.isVisible()) overlay.webContents.send('state', st);
  if (control && !control.isDestroyed()) control.webContents.send('state', Object.assign({ inGame: live.inGame, testMode, captureRunning, history: callHistory, version: app.getVersion() }, st));
  if (st.call && st.call.at !== lastCallAt) {
    lastCallAt = st.call.at;
    callHistory.unshift({ t: st.stats ? st.stats.gameTime : null, text: st.call.text, level: st.call.level, kind: st.call.kind });
    callHistory.length = Math.min(callHistory.length, 30);
    if (settings.data.voice) speak(st.call.text, st.call.kind);
    if (capture && !capture.isDestroyed()) capture.webContents.send('capture:snap', 'call-' + st.call.kind);
  }
}

function wireIpc() {
  ipcMain.on('detections', (_e, det) => engine.onDetections(det, now()));
  ipcMain.on('logframe', (_e, f) => { if (engine.st) gamelog.frame(engine.st.gameTime, f && f.img ? f.img : f, f && f.tag); });
  ipcMain.handle('logs:open', () => shell.openPath(gamelog.root));
  ipcMain.on('preview', (_e, p) => { if (control && !control.isDestroyed()) control.webContents.send('preview', p); });
  ipcMain.on('capture:error', (_e, msg) => { if (control && !control.isDestroyed()) control.webContents.send('log', 'Capture error: ' + msg); });

  ipcMain.handle('settings:get', () => ({ settings: settings.data, screen: physicalSize(), scale: display.scaleFactor, defaults: defaultMinimap(physicalSize().w, physicalSize().h) }));
  ipcMain.handle('settings:set', (_e, patch) => {
    if (patch && patch.style) patch.style = sanitizeStyle(Object.assign({}, settings.data.style, patch.style));
    settings.set(patch);
    settings.data.ghostMaxAge = sanitizeStyle(settings.data.style).markerFade;
    engine.settings = settings.data;
    overlay.setContentProtection(!!settings.data.hideFromCapture);
    sendLayout();
    if (captureRunning && !testMode) startCapture();
    return settings.data;
  });
  ipcMain.handle('panels:set', (_e, panels) => { settings.set({ panels }); return true; });
  // Profile (from the League client). Errors come back as { error } so the page can show them.
  const safe = (fn) => async (_e, arg) => { try { return await fn(arg); } catch (e) { return { error: e.message || String(e), code: e.code }; } };
  ipcMain.handle('profile:load', safe(() => (process.env.HJ_PROFILE_FIXTURE ? require(process.env.HJ_PROFILE_FIXTURE).payload() : profile.load())));
  ipcMain.handle('profile:more', safe(() => profile.more()));
  ipcMain.handle('voice:list', () => ({ voices: voice.list(), available: voice.available() }));
  ipcMain.handle('voice:test', (_e, opts) => speak("Kha'Zix spotted bot side — top is clear to push", 'spotted', opts && opts.voiceId));
  ipcMain.handle('layout:edit', (_e, on) => { setEdit(on == null ? !editMode : !!on); return editMode; });
  ipcMain.handle('layout:reset', () => { settings.set({ panels: { stats: { x: 24, y: 160 }, call: { x: null, y: 110 }, build: { x: null, y: null } } }); sendLayout(); return true; });
  ipcMain.handle('layout:visible', (_e, v) => { settings.set({ visible: Object.assign({}, settings.data.visible, v) }); sendLayout(); return settings.data.visible; });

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
  globalShortcut.register('CommandOrControl+Shift+L', () => setEdit(!editMode));
  globalShortcut.register('CommandOrControl+Shift+H', () => { overlayHidden = !overlayHidden; setOverlayVisible(live.inGame || editMode); });
}

app.setAppUserModelId('com.foster.hailjoseph');
app.whenReady().then(() => {
  migrateOldData();
  display = screen.getPrimaryDisplay();
  settings = new Settings(app.getPath('userData'));
  const ps = physicalSize();
  settings.ensureMinimap(ps.w, ps.h);
  settings.data.ghostMaxAge = sanitizeStyle(settings.data.style).markerFade;
  engine = new Engine(settings.data);
  icons = new Icons(app.getPath('userData'));
  voice = new PiperVoice(piperDir(), app.getPath('userData'));
  gamelog = new GameLog(app.getPath('userData'));
  profile = new ProfileService(settings, icons, app.getPath('userData'));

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
  updater = setupUpdater({
    inGame: () => !!(live && live.inGame),
    send: (s) => { if (control && !control.isDestroyed()) control.webContents.send('update:status', s); },
  });
  ipcMain.handle('update:status', () => updater.status());
  // item art for the settings-page previews
  ipcMain.handle('icons:items', async (_e, ids) => {
    const out = {};
    for (const id of (ids || []).slice(0, 12)) { try { const u = await icons.itemIcon(id); if (u) out[id] = u; } catch (e) { /* offline */ } }
    return out;
  });
  ipcMain.handle('update:check', () => { updater.check(); return updater.status(); });
  ipcMain.handle('update:install', () => updater.install());
  setInterval(tick, 250);

  // Dev hooks: HJ_TEST_VIDEO=<file> starts test mode on launch;
  // HJ_SHOT=<png> saves a screenshot of the control window after 12s.
  if (process.env.HJ_TEST_VIDEO) {
    control.webContents.once('did-finish-load', () => {
      testMode = true;
      startCapture({ mode: 'video', videoPath: process.env.HJ_TEST_VIDEO, preview: true });
    });
  }
  if (process.env.HJ_EDIT) setTimeout(() => setEdit(true), 1500);
  if (process.env.HJ_WIN_H) control.setSize(1280, Number(process.env.HJ_WIN_H));
  if (process.env.HJ_PAGE) control.webContents.once('did-finish-load', () => setTimeout(() => control.webContents.executeJavaScript(`document.querySelector('[data-page="${process.env.HJ_PAGE}"]').click()`), 2000));
  if (process.env.HJ_JS) control.webContents.once('did-finish-load', () => setTimeout(() => control.webContents.executeJavaScript(process.env.HJ_JS), 6000));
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
