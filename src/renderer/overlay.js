/* In-game overlay: stats panel, coach call banner, minimap layer.
 * Also runs inside the settings page as a live preview: overlay.html?preview=call|stats|build
 * (no Electron bridge there; the page sends settings with postMessage). */
const PREVIEW = new URLSearchParams(location.search).get('preview');
if (PREVIEW && !window.hj) {
  const handlers = {};
  window.hj = { on: (ch, fn) => { handlers[ch] = fn; }, invoke: () => Promise.resolve(), send: () => {}, _h: handlers };
}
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
  document.documentElement.style.setProperty('--fade', style().callFade + 's');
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
  const sc = style().panelScale * (name === 'call' ? style().callScale : 1);
  el.style.transformOrigin = name === 'call' && p.x == null ? 'top center' : 'top left';
  el.style.transform = PREVIEW ? `translate(-50%, -50%) scale(${fitPreview(el, sc)})` : (name === 'call' && p.x == null ? 'translateX(-50%) ' : '') + `scale(${sc})`;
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
    const sty = style();
    const recent = me.gpmNow != null && st.gameTime >= 120;
    if (sty.gpmMode === 'recent' && recent) {
      $('s-gpm').textContent = Math.round(me.gpmNow);
      $('s-gpm-now').textContent = `game avg ${Math.round(me.gpm)}`;
    } else {
      $('s-gpm').textContent = Math.round(me.gpm);
      $('s-gpm-now').textContent = recent ? `last min ${Math.round(me.gpmNow)} ${me.gpmNow >= me.gpm * 1.05 ? '▲' : me.gpmNow <= me.gpm * 0.95 ? '▼' : '·'}` : 'game average';
    }
    const tiles = document.querySelectorAll('#stats .tile');
    tiles[0].classList.toggle('hidden', !sty.statsCsm); tiles[1].classList.toggle('hidden', !sty.statsGpm); tiles[2].classList.toggle('hidden', !sty.statsKda);
    $('s-kda').textContent = `${me.kills}/${me.deaths}/${me.assists}`;
    $('s-kp').textContent = `KP ${Math.round(me.kp * 100)}%`;
  }

  renderBuild(s.build);

  if (!PREVIEW) renderCall(s.call);     // in the settings preview the sample loop drives the banner
  for (const el of document.querySelectorAll('[data-panel]')) el.classList.toggle('off', !!el.dataset.off);

  drawMinimap(s);
}

/*
 * Call banner: a new call fades in; the one it replaces slides down and fades out
 * (cascade); when the coach has nothing new, the last call lingers and fades slowly.
 */
// In the small settings preview, shrink a panel if needed so it always fits whole.
function fitPreview(el, sc) {
  const w = el.offsetWidth || 1, h = el.offsetHeight || 1;
  const maxH = (PREVIEW === 'build' ? innerHeight - 88 - 40 : innerHeight - 24);
  return Math.min(sc, (innerWidth - 28) / w, maxH / h);
}
window.addEventListener('resize', () => { if (PREVIEW && layout) { for (const n of ['stats', 'build']) placePanel(n); placeCall($('call')); } });
const fadeMs = () => Math.round(style().callFade * 1000);
let shownCall = null, fadeTimer = null;
function placeCall(el) {
  const sc = style().panelScale * style().callScale;
  if (PREVIEW) el.style.transform = `translate(-50%, -50%) scale(${fitPreview(el, sc * 0.8)})`;
  else if (layout && layout.panels.call && layout.panels.call.x != null) el.style.transform = `scale(${sc})`;
  else el.style.transform = `translateX(-50%) scale(${sc})`;
}
function renderCall(call) {
  const callEl = $('call');
  if (document.body.classList.contains('edit')) { callEl.classList.remove('fading'); return; }
  const key = call ? call.kind + '|' + call.text : null;
  if (call) {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; }
    if (key !== shownCall) {
      if (shownCall && !callEl.classList.contains('hidden') && style().callCascade) cascadeOut(callEl);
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
    fadeTimer = setTimeout(() => { callEl.className = 'panel call hidden'; shownCall = null; fadeTimer = null; }, fadeMs());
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
  const sty = style();
  el.querySelector('.dmgbar').classList.toggle('hidden', !sty.buildComp);
  el.querySelector('.b-legend').classList.toggle('hidden', !sty.buildComp);
  el.classList.toggle('no-why', !sty.buildReasons);
  const items = b.items.slice(0, sty.buildCount);
  const key = JSON.stringify(items.map((i) => [i.id, i.owned, i.reason])) + Object.keys(icons).length;
  if (key === lastBuildKey) return;
  lastBuildKey = key;
  $('b-items').innerHTML = items.map((i) => {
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
    { id: 3115, name: "Nashor's Tooth", reason: 'core' }, { id: 3006, name: "Berserker's Greaves", reason: 'boots' }, { id: 3157, name: "Zhonya's Hourglass", reason: 'vs fed Katarina' },
    { id: 4633, name: 'Riftmaker', reason: 'core' }, { id: 3165, name: 'Morellonomicon', reason: 'anti-heal · Briar, Aatrox' }, { id: 3089, name: "Rabadon's Deathcap", reason: 'core' }] },
};

/* ---- settings-page preview ---- */
if (PREVIEW) {
  document.body.classList.add('preview', 'preview-' + PREVIEW);
  const offEl = document.createElement('div'); offEl.id = 'pv-off'; offEl.className = 'hidden'; document.body.appendChild(offEl);
  // one example per kind of call (same text as the settings page shows)
  const SAMPLE_CALLS = [
    { k: 'kJungle', kind: 'jungler', text: 'Kha\'Zix near you — back off', level: 'danger' },
    { k: 'kLaning', kind: 'back', text: 'Wave crashed, 1,350g — recall now', level: 'go' },
    { k: 'kObjectives', kind: 'objective', text: 'Voidgrubs in 1:10 — shove your wave so you\'re there first, or crash and recall', level: 'info' },
    { k: 'kFights', kind: 'fight', text: 'Fight forming: 5v4 for 18s — take the fight', level: 'go' },
    { k: 'kJunglePlan', kind: 'jgplan', text: 'Start Blue, full clear, finish bot — bot has setup into Jhin/Miss Fortune', level: 'info' },
  ];
  let loop = null, step = 0, vis = { calls: true, call: true, stats: true, build: true };
  const base = () => ({ panels: {}, minimap: { x: -9999, y: 0, size: 10 }, visible: {}, edit: false, showGhosts: true });
  const offMsg = () => {
    const sty = style();
    if (PREVIEW === 'call') {
      if (!vis.calls) return 'Coaching calls are off';
      if (!vis.call) return 'Banner hidden — calls are only spoken (if voice is on)';
      if (!SAMPLE_CALLS.some((c) => sty[c.k])) return 'Every kind of call is switched off';
    }
    if (PREVIEW === 'stats' && !vis.stats) return 'Stats panel hidden in game';
    if (PREVIEW === 'build' && !vis.build) return 'Item build hidden in game';
    return null;
  };
  const showOff = () => {
    const msg = offMsg();
    offEl.textContent = msg || '';
    offEl.classList.toggle('hidden', !msg);
    document.body.classList.toggle('pv-is-off', !!msg);
    return !!msg;
  };
  const stop = () => {
    clearTimeout(loop); loop = null; step = 0; shownCall = null;
    clearTimeout(fadeTimer); fadeTimer = null;
    $('call').className = 'panel call hidden';
    for (const g of document.querySelectorAll('.call.cascade')) g.remove();
  };
  const apply = (sty) => {
    layout = Object.assign(base(), { style: sty });
    window.hj._h.layout(layout);
    lastBuildKey = '';
    render(Object.assign({}, DEMO, { call: null }));
  };
  // "Play all": every kind you have on, with your timing (on-screen time, cascade, fade)
  const play = () => {
    stop();
    document.body.classList.remove('pv-kind-off');
    if (showOff()) return;
    const sty = style();
    const calls = SAMPLE_CALLS.filter((c) => sty[c.k]);
    const run = () => {
      if (step < calls.length) { renderCall(calls[step]); step++; loop = setTimeout(run, sty.callSeconds * 1000); }
      else { renderCall(null); step = 0; loop = null; tell('done'); }
    };
    tell('playing');
    run();
  };
  // one kind, held on screen (no fade). If that kind is switched off it's shown greyed out.
  let shownKind = null;
  const show = (k) => {
    stop();
    shownKind = k;
    const c = SAMPLE_CALLS.find((x) => x.k === k) || SAMPLE_CALLS[0];
    const kindOff = !style()[c.k];
    const off = showOff();
    document.body.classList.toggle('pv-kind-off', kindOff && !off);
    if (kindOff && !off) { offEl.textContent = 'Off — you won’t get calls like this'; offEl.classList.remove('hidden'); }
    renderCall(Object.assign({}, c));
    tell('showing', c.k);
  };
  const tell = (what, k) => { try { parent.postMessage({ type: 'pv-call', what, k }, '*'); } catch (e) { /* not embedded */ } };
  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.vis) vis = Object.assign(vis, m.vis);
    if (m.type === 'style') {
      apply(HJStyle.sanitize(m.style));
      if (PREVIEW === 'call') { if (m.replay) play(); else show(shownKind || 'kJungle'); } else showOff();
    }
    if (m.type === 'play' && PREVIEW === 'call') play();
    if (m.type === 'show' && PREVIEW === 'call') show(m.k);
    if (m.type === 'icons') { Object.assign(icons, m.icons || {}); lastBuildKey = ''; render(Object.assign({}, DEMO, { call: null })); }
  });
  apply(HJStyle.DEFAULT_STYLE);
  if (PREVIEW === 'call') show('kJungle');
}
