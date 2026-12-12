/* In-game overlay: stats panel, coach call banner, minimap layer. */
let layout = null;
const style = () => (layout && layout.style) || HJStyle.DEFAULT_STYLE;
let icons = {};          // itemId -> data URL
let lastState = null;
hj.on('itemIcons', (m) => { Object.assign(icons, m); if (lastState) render(lastState); });
const $ = (id) => document.getElementById(id);
const mm = $('mm');
const mctx = mm.getContext('2d');
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const signed = (n) => (n > 0 ? '+' : '') + n;
const k = (n) => (Math.abs(n) >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(Math.round(n)));

hj.on('layout', (l) => {
  layout = l;
  document.body.classList.toggle('edit', l.edit);
  $('edit-hint').classList.toggle('hidden', !l.edit);
  const dpr = window.devicePixelRatio || 1;
  mm.style.left = l.minimap.x + 'px'; mm.style.top = l.minimap.y + 'px';
  mm.style.width = l.minimap.size + 'px'; mm.style.height = l.minimap.size + 'px';
  mm.width = Math.round(l.minimap.size * dpr); mm.height = Math.round(l.minimap.size * dpr);
  document.documentElement.style.setProperty('--pa', String(style().panelOpacity));
  for (const n of ['stats', 'call', 'build']) {
    placePanel(n);
    const el = document.querySelector(`[data-panel="${n}"]`);
    el.dataset.off = layout.visible && layout.visible[n] === false ? '1' : '';
  }
  if (l.edit && !(lastState && lastState.stats)) render(DEMO);
  else if (lastState) render(lastState);
});

function placePanel(name) {
  const el = document.querySelector(`[data-panel="${name}"]`);
  let p = (layout.panels || {})[name] || {};
  if (name === 'build' && p.x == null) {
    // default: right side, just above the minimap
    const m = layout.minimap;
    p = { x: Math.round(m.x + m.size - 300), y: Math.round(m.y - 270) };
  }
  const sc = style().panelScale;
  el.style.transformOrigin = name === 'call' && p.x == null ? 'top center' : 'top left';
  el.style.transform = (name === 'call' && p.x == null ? 'translateX(-50%) ' : '') + `scale(${sc})`;
  el.style.left = p.x != null ? p.x + 'px' : name === 'call' ? '50%' : '24px';
  if (p.y != null) el.style.top = p.y + 'px';
}

hj.on('state', (s) => { lastState = s; if (layout && layout.edit && !s.stats) render(DEMO); else render(s); });
let audio = null;
hj.on('playAudio', ({ url, volume }) => {
  try { if (audio) audio.pause(); audio = new Audio(url); audio.volume = volume == null ? 0.9 : volume; audio.play(); } catch (e) {}
});
hj.on('speak', (text) => {
  try { const u = new SpeechSynthesisUtterance(text.replace(/—/g, ',')); u.rate = 1.1; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {}
});

function render(s) {
  const st = s.stats;
  if (st) {
    const me = st.me;
    const csm = $('s-csm');
    csm.textContent = me.csPerMin.toFixed(1);
    csm.className = 'value' + (me.role === 'UTILITY' ? '' : me.csPerMin >= me.csTarget ? ' good' : me.csPerMin < me.csTarget - 1.5 ? ' bad' : '');
    $('s-cs').textContent = `${me.cs} CS`;
    // whole-game average (what the end screen and match history compare), with the last minute as the trend
    $('s-gpm').textContent = Math.round(me.gpm);
    $('s-gpm-now').textContent = me.gpmNow != null && st.gameTime >= 120
      ? `last min ${Math.round(me.gpmNow)} ${me.gpmNow >= me.gpm * 1.05 ? '▲' : me.gpmNow <= me.gpm * 0.95 ? '▼' : '·'}` : 'game average';
    $('s-kda').textContent = `${me.kills}/${me.deaths}/${me.assists}`;
    $('s-kp').textContent = `KP ${Math.round(me.kp * 100)}%`;
  }

  renderBuild(s.build);

  renderCall(s.call);
  for (const el of document.querySelectorAll('[data-panel]')) el.classList.toggle('off', !!el.dataset.off);

  drawMinimap(s);
}

/*
 * Call banner: a new call fades in; the one it replaces slides down and fades out
 * (cascade); when the coach has nothing new, the last call lingers and fades slowly.
 */
const FADE_MS = 2600;
let shownCall = null, fadeTimer = null;
function placeCall(el) {
  const sc = style().panelScale;
  if (layout && layout.panels.call && layout.panels.call.x != null) el.style.transform = `scale(${sc})`;
  else el.style.transform = `translateX(-50%) scale(${sc})`;
}
function renderCall(call) {
  const callEl = $('call');
  if (document.body.classList.contains('edit')) { callEl.classList.remove('fading'); return; }
  const key = call ? call.kind + '|' + call.text : null;
  if (call) {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; }
    if (key !== shownCall) {
      if (shownCall && !callEl.classList.contains('hidden')) cascadeOut(callEl);
      shownCall = key;
      callEl.className = `panel call lvl-${call.level || 'info'}`;
      callEl.querySelector('.tag').textContent = call.kind;
      callEl.querySelector('.text').textContent = call.text;
      void callEl.offsetWidth;                 // restart the fade-in
      callEl.classList.add('enter');
    }
    callEl.classList.remove('fading');
    placeCall(callEl);
  } else if (shownCall && !fadeTimer) {
    callEl.classList.add('fading');
    fadeTimer = setTimeout(() => { callEl.className = 'panel call hidden'; shownCall = null; fadeTimer = null; }, FADE_MS);
  }
}
function cascadeOut(el) {
  const ghost = el.cloneNode(true);
  ghost.removeAttribute('id'); ghost.removeAttribute('data-panel');
  ghost.classList.remove('enter', 'fading');
  ghost.classList.add('cascade');
  ghost.style.left = el.style.left; ghost.style.top = el.style.top; ghost.style.transform = el.style.transform;
  el.parentNode.insertBefore(ghost, el.nextSibling);
  setTimeout(() => ghost.remove(), 1400);
}

function drawMinimap(s) {
  const W = mm.width;
  mctx.clearRect(0, 0, W, W);
  if (!layout || !s.minimap) return;
  const m = s.minimap;
  // NOTE: no pure red/blue here — keeps our drawings from looking like champions to the detector
  if (layout.showGhosts) {
    for (const g of m.ghosts) HJStyle.drawMarker(mctx, g, W, style());
  }
  // ward / objective spot for the current call
  if (s.call && s.call.spot) {
    const x = s.call.spot.x * W, y = s.call.spot.y * W;
    mctx.strokeStyle = style().spotColor; mctx.lineWidth = Math.max(2, W / 140);
    const t = (Date.now() / 300) % (Math.PI * 2);
    mctx.beginPath(); mctx.arc(x, y, W * (0.03 + 0.01 * Math.sin(t)), 0, Math.PI * 2); mctx.stroke();
  }
}

/* ---- drag panels in edit mode ---- */
let drag = null;
document.addEventListener('mousedown', (e) => {
  if (!layout || !layout.edit) return;
  const el = e.target.closest('[data-panel]');
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.transformOrigin = 'top left';
  el.style.transform = `scale(${style().panelScale})`;
  el.style.left = r.left + 'px';
  el.style.top = r.top + 'px';
  drag = { el, dx: e.clientX - r.left, dy: e.clientY - r.top };
});
document.addEventListener('mousemove', (e) => {
  if (!drag) return;
  drag.el.style.left = e.clientX - drag.dx + 'px';
  drag.el.style.top = e.clientY - drag.dy + 'px';
});
document.addEventListener('mouseup', () => {
  if (!drag) return;
  const name = drag.el.dataset.panel;
  layout.panels[name] = { x: parseInt(drag.el.style.left, 10), y: parseInt(drag.el.style.top, 10) };
  hj.invoke('panels:set', layout.panels);
  drag = null;
});

const CLS_NAME = { MARKSMAN: 'Marksman', MAGE: 'Mage', AP_ASSASSIN: 'AP assassin', AD_ASSASSIN: 'AD assassin', BRUISER: 'Bruiser',
  AP_BRUISER: 'AP bruiser', AP_ONHIT: 'AP on-hit', TANK: 'Tank', ENCHANTER: 'Enchanter' };

let lastBuildKey = '';
function renderBuild(b) {
  const el = $('build');
  if (!b) { el.classList.toggle('hidden', !(layout && layout.edit)); return; }
  el.classList.remove('hidden');
  const c = b.comp;
  $('b-cls').textContent = CLS_NAME[b.cls] || '';
  $('b-ad').style.width = c.adPct + '%'; $('b-ap').style.width = c.apPct + '%';
  $('b-adt').textContent = `AD ${c.adPct}%`; $('b-apt').textContent = `AP ${c.apPct}%`;
  const tags = [`CC ${c.ccLevel.toLowerCase()}`];
  if (c.healers) tags.push(`${c.healers} heal`);
  if (c.tanks) tags.push(`${c.tanks} tank${c.tanks > 1 ? 's' : ''}`);
  $('b-tags').textContent = tags.join(' · ');
  const key = JSON.stringify(b.items.map((i) => [i.id, i.owned, i.reason])) + Object.keys(icons).length;
  if (key === lastBuildKey) return;
  lastBuildKey = key;
  $('b-items').innerHTML = b.items.map((i) => {
    const sit = i.reason !== 'core' && i.reason !== 'boots' && i.reason !== 'flex';
    const img = icons[i.id] ? `<img src="${icons[i.id]}" title="${esc(i.name)}">` : `<div class="ph" title="${esc(i.name)}"></div>`;
    return `<div class="it${i.owned ? ' owned' : ''}${sit ? ' sit' : ''}">${img}<div class="why">${esc(shortWhy(i))}</div></div>`;
  }).join('');
}
function shortWhy(i) {
  if (i.reason === 'core' || i.reason === 'flex' || i.reason === 'boots') return i.name.replace(/'s\b/, '').split(/[ ,]/)[0];
  return i.reason.replace('anti-heal · ', 'anti-heal ').replace(' champs', '');
}
function esc(s) { return String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

const DEMO = {
  stats: { gameTime: 512, me: { csPerMin: 7.4, cs: 63, csTarget: 8, role: 'TOP', gpm: 402, gpmNow: 431, kills: 3, deaths: 1, assists: 2, kp: 0.55 } },
  minimap: null,
  call: { kind: 'back', text: 'Wave crashed — recall window (1,350g)', level: 'go' },
  build: { cls: 'AP_ONHIT', comp: { adPct: 68, apPct: 32, ccLevel: 'Medium', healers: 2, tanks: 1 }, items: [
    { id: 1, name: "Nashor's Tooth", reason: 'core' }, { id: 2, name: 'Riftmaker', reason: 'core' }, { id: 3, name: "Berserker's Greaves", reason: 'boots' },
    { id: 4, name: 'Morellonomicon', reason: 'anti-heal · 2 healers' }, { id: 5, name: "Zhonya's Hourglass", reason: 'vs 68% AD' }, { id: 6, name: "Rabadon's Deathcap", reason: 'core' }] },
};
