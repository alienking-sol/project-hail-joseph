let lastUpd = null;
const $ = (id) => document.getElementById(id);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let S = null, lastState = null, lastCallKey = '';

/* ---------- navigation ---------- */
for (const b of document.querySelectorAll('.nav')) {
  b.onclick = () => {
    document.querySelectorAll('.nav').forEach((n) => n.classList.toggle('active', n === b));
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + b.dataset.page));
  };
}

/* ---------- settings ---------- */
const set = (patch) => hj.invoke('settings:set', patch).then((d) => { S.settings = d; });

async function load() {
  S = await hj.invoke('settings:get');
  const s = S.settings;
  $('mx').value = s.minimap.x; $('my').value = s.minimap.y; $('ms').value = s.minimap.size; $('fps').value = s.captureFps;
  $('mm-default').textContent = `Default for your ${S.screen.w}×${S.screen.h} screen: left ${S.defaults.x}, top ${S.defaults.y}, size ${S.defaults.size}.`;
  $('calls').checked = s.callsEnabled !== false; $('ghosts').checked = s.showGhosts !== false;
  $('voice').checked = !!s.voice; $('hidecap').checked = !!s.hideFromCapture;
  const v = s.visible || {};
  $('v-stats').checked = v.stats !== false; $('v-build').checked = v.build !== false; $('v-call').checked = v.call !== false;
  $('voice-rate').value = s.voiceRate; $('voice-vol').value = s.voiceVolume; showRange();
  await loadVoices();
}
load();

const saveMinimap = () => set({ minimap: { x: +$('mx').value, y: +$('my').value, size: +$('ms').value } });
for (const id of ['mx', 'my', 'ms']) $(id).addEventListener('change', saveMinimap);
$('fps').onchange = (e) => set({ captureFps: Math.max(2, Math.min(15, +e.target.value || 5)) });
$('reset-mm').onclick = () => { $('mx').value = S.defaults.x; $('my').value = S.defaults.y; $('ms').value = S.defaults.size; saveMinimap(); };
$('calls').onchange = (e) => set({ callsEnabled: e.target.checked });
$('ghosts').onchange = (e) => set({ showGhosts: e.target.checked });
$('voice').onchange = (e) => set({ voice: e.target.checked });
$('hidecap').onchange = (e) => set({ hideFromCapture: e.target.checked });
for (const k of ['stats', 'build', 'call']) $('v-' + k).onchange = (e) => hj.invoke('layout:visible', { [k]: e.target.checked });

function showRange() {
  $('rate-out').textContent = (+$('voice-rate').value).toFixed(2) + '×';
  $('vol-out').textContent = Math.round($('voice-vol').value * 100) + '%';
}
$('voice-rate').oninput = showRange; $('voice-vol').oninput = showRange;
$('voice-rate').onchange = (e) => set({ voiceRate: +e.target.value });
$('voice-vol').onchange = (e) => set({ voiceVolume: +e.target.value });

/* ---------- voices ---------- */
async function loadVoices() {
  const r = await hj.invoke('voice:list');
  const box = $('voices');
  if (!r.voices.length) { box.innerHTML = ''; $('voice-status').textContent = 'The natural voices aren’t installed, so calls use the Windows voice. Reinstall the app to add them.'; return; }
  box.innerHTML = r.voices.map((v) => {
    const [name, desc] = v.label.split(' — ');
    return `<div class="voice-card${v.id === S.settings.voiceId ? ' selected' : ''}" data-id="${v.id}" role="radio" tabindex="0" aria-checked="${v.id === S.settings.voiceId}">
      <span class="meta"><b>${esc(name)}</b><small>${esc(desc || '')}</small></span>
      <button class="play" title="Play a sample" aria-label="Play ${esc(name)}"><svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg></button></div>`;
  }).join('');
  for (const card of box.querySelectorAll('.voice-card')) {
    const pick = () => { set({ voiceId: card.dataset.id }); box.querySelectorAll('.voice-card').forEach((c) => { c.classList.toggle('selected', c === card); c.setAttribute('aria-checked', c === card); }); };
    card.onclick = pick;
    card.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
    const play = card.querySelector('.play');
    play.onclick = async (e) => {
      e.stopPropagation();
      play.classList.add('busy');
      const res = await hj.invoke('voice:test', { voiceId: card.dataset.id });
      play.classList.remove('busy');
      $('voice-status').textContent = res === 'piper' ? '' : 'The natural voice didn’t start, so the Windows voice played instead (' + res + ').';
    };
  }
}

/* ---------- overlay layout ---------- */
$('edit-layout').onclick = () => hj.invoke('layout:edit');
$('reset-layout').onclick = () => hj.invoke('layout:reset');
hj.on('editMode', (on) => { const b = $('edit-layout'); b.textContent = on ? 'Done' : 'Edit layout'; b.classList.toggle('done', on); });

/* ---------- logs and testing ---------- */
$('open-logs').onclick = () => hj.invoke('logs:open');
$('prev-screen').onclick = () => hj.invoke('preview:screen');
$('test-open').onclick = async () => { const p = await hj.invoke('test:open'); if (p) log('Testing on ' + p); };
$('test-stop').onclick = () => hj.invoke('test:stop');
function log(msg) { $('log').textContent = (msg + '\n' + $('log').textContent).slice(0, 3000); }
hj.on('log', log);

/* ---------- live ---------- */
const PHASE = { laning: 'Laning phase', mid: 'Mid game', late: 'Late game' };
const LANE = { TOP: 'Top', MID: 'Mid', BOT: 'Bot' };

hj.on('state', (s) => {
  lastState = s;
  const st = $('status');
  st.className = 'status' + (s.inGame ? ' on' : s.testMode ? ' test' : '');
  $('status-text').textContent = s.inGame ? 'In game' : s.testMode ? 'Testing a recording' : 'Waiting for a game';
  if (!lastUpd || lastUpd.state !== 'ready') $('version').textContent = s.version ? 'Version ' + s.version : '';

  const call = $('call');
  if (s.call) {
    const key = s.call.text + s.call.at;
    if (key !== lastCallKey) {
      lastCallKey = key;
      call.textContent = s.call.text;
      call.className = 'call fresh lvl-' + (s.call.level || 'info');
    }
    $('now-label').textContent = 'Your coach says';
  } else if (!s.inGame && !s.testMode) {
    call.textContent = 'Start a game and calls will show up here.'; call.className = 'call idle'; lastCallKey = '';
    $('now-label').textContent = 'Your coach';
  } else if (!lastCallKey || lastCallKey === 'quiet') {
    lastCallKey = 'quiet';
    call.textContent = 'Watching the map. Calls show up here when something matters.'; call.className = 'call idle';
    $('now-label').textContent = 'Your coach';
  } else {
    call.classList.add('stale');
    $('now-label').textContent = 'Last call';
  }

  const g = s.stats;
  $('gamebar').innerHTML = g ? [
    `<span>Game time <b>${fmt(g.gameTime)}</b></span>`,
    `<span><b>${esc(g.me.champ)}</b>${g.me.lane ? ' ' + LANE[g.me.lane] : ''}</span>`,
    g.phase ? `<span><b>${PHASE[g.phase]}</b></span>` : '',
    g.enemyJungler ? `<span>Enemy jungler <b>${esc(g.enemyJungler.champ)}</b></span>` : '',
  ].join('') : '';

  const h = s.history || [];
  $('timeline').innerHTML = h.length > 1
    ? h.slice(1, 12).map((c) => `<li><time>${c.t != null ? fmt(c.t) : ''}</time><i class="lvl-${c.level || 'info'}"></i><span>${esc(c.text)}</span></li>`).join('')
    : '<li class="empty">Nothing yet this game.</li>';

  const m = s.minimap;
  if (m) {
    const w = m.waves || {};
    const wave = (l) => (w[l] ? `${w[l].state === 'unknown' ? 'unclear' : w[l].state.replace(/-/g, ' ')} (${w[l].allyCount} vs ${w[l].enemyCount})` : '–');
    $('readout').innerHTML = `<dt>Enemies on map</dt><dd>${m.visibleEnemies.length} visible, ${m.ghosts.length} last seen</dd>
      <dt>You</dt><dd>${m.me ? 'found by your icon' : 'your icon isn’t readable right now (calls that need your position wait)'}</dd>
      <dt>Top wave</dt><dd>${wave('TOP')}</dd><dt>Mid wave</dt><dd>${wave('MID')}</dd><dt>Bot wave</dt><dd>${wave('BOT')}</dd>`;
  }
});

/* ---------- minimap board ---------- */
const pv = $('preview'), pctx = pv.getContext('2d');
hj.on('preview', (p) => {
  const img = new Image();
  img.onload = () => {
    $('board-empty').style.display = 'none';
    const W = pv.width;
    pctx.drawImage(img, 0, 0, W, W);
    const d = p.det;
    const ring = (c, col, dash) => { pctx.setLineDash(dash || []); pctx.strokeStyle = col; pctx.lineWidth = 2.5; pctx.beginPath(); pctx.arc(c.x * W, c.y * W, W * 0.056, 0, 7); pctx.stroke(); pctx.setLineDash([]); };
    pctx.fillStyle = '#FF8C3A'; d.enemyMinions.forEach((c) => pctx.fillRect(c.x * W - 3, c.y * W - 3, 6, 6));
    pctx.fillStyle = '#FF5CF0'; d.allyMinions.forEach((c) => pctx.fillRect(c.x * W - 3, c.y * W - 3, 6, 6));
    d.allies.forEach((c) => ring(c, '#36FF7A'));
    const vis = lastState && lastState.minimap ? lastState.minimap.visibleEnemies : d.enemies;
    vis.forEach((c) => { ring(c, '#FFE14D'); if (c.champ) label(c, c.champ, '#FFE14D'); });
    if (lastState && lastState.minimap) for (const g of lastState.minimap.ghosts) { ring(g, '#FFB547', [6, 4]); label(g, `${g.champ || '?'} ${Math.round(g.age)}s`, '#FFB547'); }
    if (d.camera) { pctx.strokeStyle = 'rgba(255,255,255,.8)'; pctx.lineWidth = 1.5; pctx.strokeRect((d.camera.x - d.camera.w / 2) * W, (d.camera.y - d.camera.h / 2) * W, d.camera.w * W, d.camera.h * W); }
  };
  img.src = p.img;
});
function label(c, text, col) {
  const W = pv.width;
  pctx.font = '600 13px "Segoe UI", sans-serif';
  const tw = pctx.measureText(text).width;
  const x = c.x * W - tw / 2 - 5, y = c.y * W + W * 0.066;
  pctx.fillStyle = 'rgba(10,16,27,.85)';
  pctx.beginPath(); pctx.roundRect(x, y, tw + 10, 19, 5); pctx.fill();
  pctx.fillStyle = col; pctx.fillText(text, x + 5, y + 14);
}

/* ---- automatic updates ---- */
function renderUpdate(u) {
  if (!u) return;
  lastUpd = u;
  const t = $('upd-title'), sub = $('upd-sub'), inst = $('upd-install'), chk = $('upd-check');
  inst.classList.toggle('hidden', u.state !== 'ready');
  chk.classList.toggle('hidden', u.state === 'ready' || u.state === 'dev');
  const v = 'Version ' + u.version;
  const text = {
    dev: [v, 'Updates are off when running from source.'],
    idle: [v, 'Checks GitHub for new versions while you\'re not in a game.'],
    checking: ['Checking for updates…', v],
    current: ['Up to date', `${v} is the latest.`],
    downloading: [`Downloading ${u.next || 'update'}… ${u.percent || 0}%`, 'It installs when you close GankAlert.'],
    ready: [`Version ${u.next} is ready`, 'It installs when you close GankAlert, or restart now.'],
    error: ['Couldn\'t check for updates', (u.message || '') + ' — it tries again every 30 minutes.'],
  }[u.state] || [v, ''];
  t.textContent = text[0]; sub.textContent = text[1];
  const foot = $('version');
  if (foot) foot.textContent = u.state === 'ready' ? `Update ${u.next} ready` : v;
}
hj.on('update:status', renderUpdate);
hj.invoke('update:status').then(renderUpdate).catch(() => {});
$('upd-check').addEventListener('click', () => hj.invoke('update:check').then(renderUpdate));
$('upd-install').addEventListener('click', () => hj.invoke('update:install').then((r) => {
  if (r === 'in-game') { $('upd-sub').textContent = 'Finish your game first — it installs when you close GankAlert.'; }
}));

// The page layout never scrolls as a whole (only <main> does). If a focused control ever
// scrolls an outer box, put it back so the window never shows half-empty.
for (const el of [document.documentElement, document.body, document.querySelector('.shell')]) {
  if (el) el.addEventListener('scroll', () => { if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; } }, { passive: true });
}
window.addEventListener('scroll', () => { if (window.scrollY || window.scrollX) window.scrollTo(0, 0); }, { passive: true });
