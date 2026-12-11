const $ = (id) => document.getElementById(id);
let S = null, lastState = null;
const pv = $('preview'), pctx = pv.getContext('2d');

async function load() {
  S = await hj.invoke('settings:get');
  const s = S.settings;
  $('mx').value = s.minimap.x; $('my').value = s.minimap.y; $('ms').value = s.minimap.size;
  $('calls').checked = s.callsEnabled; $('voice').checked = s.voice; $('ghosts').checked = s.showGhosts;
  $('hidecap').checked = s.hideFromCapture; $('fps').value = s.captureFps;
}
load();

const set = (patch) => hj.invoke('settings:set', patch).then((d) => { S.settings = d; });
$('save-mm').onclick = () => set({ minimap: { x: +$('mx').value, y: +$('my').value, size: +$('ms').value } });
$('reset-mm').onclick = () => { $('mx').value = S.defaults.x; $('my').value = S.defaults.y; $('ms').value = S.defaults.size; $('save-mm').onclick(); };
for (const id of ['mx', 'my', 'ms']) $(id).addEventListener('change', () => $('save-mm').onclick());
$('calls').onchange = (e) => set({ callsEnabled: e.target.checked });
$('voice').onchange = (e) => set({ voice: e.target.checked });
$('ghosts').onchange = (e) => set({ showGhosts: e.target.checked });
$('hidecap').onchange = (e) => set({ hideFromCapture: e.target.checked });
$('fps').onchange = (e) => set({ captureFps: Math.max(2, Math.min(15, +e.target.value || 5)) });
$('prev-screen').onclick = () => hj.invoke('preview:screen');
$('test-open').onclick = async () => { const p = await hj.invoke('test:open'); if (p) log('Testing on ' + p); };
$('test-stop').onclick = () => hj.invoke('test:stop');

function log(msg) { $('log').textContent = (msg + '\n' + $('log').textContent).slice(0, 2000); }
hj.on('log', log);

hj.on('state', (s) => {
  lastState = s;
  $('st-game').textContent = s.inGame ? 'In game' : s.testMode ? 'Test mode' : 'Waiting for a game';
  $('st-game').className = 'pill' + (s.inGame || s.testMode ? ' on' : '');
  $('st-cap').textContent = s.captureRunning ? 'Capture on' : 'Capture off';
  $('st-cap').className = 'pill' + (s.captureRunning ? ' on' : '');
  $('call').textContent = s.call ? `▶ ${s.call.text}` : '';
  const m = s.minimap;
  if (m) {
    const waves = Object.values(m.waves).map((w) => `${w.lane}: ${w.state} (${w.allyCount} vs ${w.enemyCount})`).join(' · ');
    $('info').innerHTML = `Enemies visible: ${m.visibleEnemies.length} · ghosts: ${m.ghosts.length} · you: ${m.me ? `${m.me.x.toFixed(2)}, ${m.me.y.toFixed(2)} (${m.me.src})` : '?'}<br>Waves — ${waves}`;
  }
});

hj.on('preview', (p) => {
  const img = new Image();
  img.onload = () => {
    const W = pv.width;
    pctx.drawImage(img, 0, 0, W, W);
    const d = p.det;
    const ring = (c, col) => { pctx.strokeStyle = col; pctx.lineWidth = 2; pctx.beginPath(); pctx.arc(c.x * W, c.y * W, W * 0.055, 0, 7); pctx.stroke(); };
    d.enemies.forEach((c) => { ring(c, '#ffe600'); if (c.champ) label(c, c.champ, '#ffe600'); });
    d.allies.forEach((c) => { ring(c, '#36ff7a'); if (c.champ) label(c, c.champ, '#36ff7a'); });
    pctx.fillStyle = '#ff8c00'; d.enemyMinions.forEach((c) => pctx.fillRect(c.x * W - 3, c.y * W - 3, 6, 6));
    pctx.fillStyle = '#ff40ff'; d.allyMinions.forEach((c) => pctx.fillRect(c.x * W - 3, c.y * W - 3, 6, 6));
    if (d.camera) { pctx.strokeStyle = '#fff'; pctx.strokeRect((d.camera.x - d.camera.w / 2) * W, (d.camera.y - d.camera.h / 2) * W, d.camera.w * W, d.camera.h * W); }
    if (lastState && lastState.minimap) {
      for (const g of lastState.minimap.ghosts) {
        pctx.setLineDash([5, 4]); pctx.strokeStyle = '#f5c542'; pctx.beginPath(); pctx.arc(g.x * W, g.y * W, W * 0.05, 0, 7); pctx.stroke(); pctx.setLineDash([]);
        label(g, `${g.champ || '?'} ${Math.round(g.age)}s`, '#f5c542');
      }
    }
  };
  img.src = p.img;
});

function label(c, text, col) {
  const W = pv.width;
  pctx.font = '12px Segoe UI';
  pctx.fillStyle = 'rgba(0,0,0,.7)';
  const tw = pctx.measureText(text).width;
  pctx.fillRect(c.x * W - tw / 2 - 2, c.y * W + W * 0.06, tw + 4, 15);
  pctx.fillStyle = col; pctx.fillText(text, c.x * W - tw / 2, c.y * W + W * 0.06 + 12);
}
