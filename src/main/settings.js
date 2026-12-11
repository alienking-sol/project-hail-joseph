const fs = require('fs');
const path = require('path');

// Minimap rectangle in physical screen pixels. Defaults measured on Foster's
// setup: 2560x1440, HUD scale 17, minimap scale 207, minimap on the right.
// Other resolutions scale proportionally from the same measurement.
function defaultMinimap(screenW, screenH) {
  const k = screenH / 1080;
  return {
    x: Math.round(screenW - (1920 - 1584) * k),
    y: Math.round(743 * k),
    size: Math.round(320 * k),
  };
}

const DEFAULTS = {
  minimap: null,            // filled from screen size on first run
  captureFps: 5,
  callsEnabled: true,
  voice: false,
  voiceId: 'en_US-ryan-high',
  voiceRate: 1.1,
  voiceVolume: 0.9,
  hideFromCapture: true,    // keeps the overlay out of screen capture (and out of OBS)
  showGhosts: true,
  showWaves: true,
  ghostMaxAge: 45,
  style: {},                // overlay appearance; see src/core/style.js for defaults and limits
  csTarget: {},
  panels: { stats: { x: 24, y: 160 }, call: { x: null, y: 110 }, build: { x: null, y: null } },
  visible: { stats: true, build: true, call: true },
  coach: {},
  leagueDir: null,          // League install folder, if not the default
};

class Settings {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.data = Object.assign({}, DEFAULTS);
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch (e) { /* first run */ }
  }
  ensureMinimap(w, h) {
    if (!this.data.minimap) { this.data.minimap = defaultMinimap(w, h); this.save(); }
  }
  set(patch) { Object.assign(this.data, patch); this.save(); return this.data; }
  save() { fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2)); }
}

module.exports = { Settings, defaultMinimap, DEFAULTS };
