// Dev tool: run the minimap pipeline over extracted minimap frames.
// usage: node test/run-recording.js <dir of 320x320 minimap pngs> [fps]
const fs = require('fs'), path = require('path');
const { PNG } = require('pngjs');
const D = require('../src/core/detector');
const { Engine } = require('../src/core/engine');
const dir = process.argv[2], fps = +(process.argv[3] || 2);
const files = fs.readdirSync(dir).filter((f) => /\.png$/.test(f) && !/_ann/.test(f)).sort();
const e = new Engine({});
let sm = null, lastCall = null;
files.forEach((f, i) => {
  const im = PNG.sync.read(fs.readFileSync(path.join(dir, f)));
  if (!sm) sm = new D.StaticMask(im.width);
  const det = D.detect(im.data, { size: im.width, staticMask: sm.ready() ? sm.mask : null });
  sm.update(det.cls); delete det.cls;
  const t = i / fps;
  e.onDetections(det, t);
  const s = e.state(t);
  const w = s.minimap.waves;
  if (i % (fps * 10) === 0) console.log(`t=${t}s vis=${s.minimap.visibleEnemies.length} ghosts=${s.minimap.ghosts.map((g) => Math.round(g.age) + 's').join(',')} me=${s.minimap.me ? s.minimap.me.x.toFixed(2) + ',' + s.minimap.me.y.toFixed(2) : '-'} waves=${['TOP', 'MID', 'BOT'].map((l) => l + ':' + w[l].state + '(' + w[l].allyCount + 'v' + w[l].enemyCount + ')').join(' ')}`);
  if (s.call && s.call !== lastCall) { lastCall = s.call; console.log(`  CALL @${t}s: ${s.call.text}`); }
});
