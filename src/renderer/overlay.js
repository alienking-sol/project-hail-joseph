/* In-game overlay: stats panel, coach call banner, minimap layer. */
let layout = null;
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
  placePanel('stats'); placePanel('call');
});

function placePanel(name) {
  const el = document.querySelector(`[data-panel="${name}"]`);
  const p = (layout.panels || {})[name] || {};
  if (p.x != null) { el.style.left = p.x + 'px'; if (name === 'call') el.style.transform = 'none'; }
  if (p.y != null) el.style.top = p.y + 'px';
}

hj.on('state', render);
hj.on('speak', (text) => {
  try { const u = new SpeechSynthesisUtterance(text.replace(/—/g, ',')); u.rate = 1.1; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) {}
});

function render(s) {
  const st = s.stats;
  if (st) {
    const me = st.me;
    $('s-time').textContent = fmt(st.gameTime);
    $('s-champ').textContent = `${me.champ} · ${me.role || '?'}`;
    $('s-cs').textContent = me.cs;
    $('s-csm').textContent = me.csPerMin.toFixed(1) + '/m';
    const csDiff = me.cs - me.csTargetNow;
    $('s-cst').innerHTML = me.role === 'UTILITY' ? '' : `<span class="${csDiff >= 0 ? 'good' : 'bad'}">${signed(csDiff)} vs ${me.csTarget}/m</span>`;
    $('s-gold').textContent = me.gold;
    $('s-gpm').textContent = Math.round(me.gpm) + '/m';
    $('s-kda').textContent = `${me.kills}/${me.deaths}/${me.assists}`;
    $('s-kp').textContent = `KP ${Math.round(me.kp * 100)}%`;
    $('s-vis').textContent = Math.round(me.vision);
    $('s-cw').textContent = me.hasControlWard ? 'control ward ✓' : 'no control ward';
    if (st.opp) {
      const o = st.opp;
      const cd = me.cs - o.cs, ld = me.level - o.level, gd = me.itemGold - o.itemGold;
      $('s-opp').innerHTML = `${o.champ}: <span class="${cd >= 0 ? 'good' : 'bad'}">${signed(cd)} CS</span> · <span class="${ld >= 0 ? 'good' : 'bad'}">${signed(ld)} lvl</span> · <span class="${gd >= 0 ? 'good' : 'bad'}">${signed(k(gd))}g</span>${o.isDead ? ` · <span class="good">dead ${Math.round(o.respawn)}s</span>` : ''}`;
    } else $('s-opp').textContent = '–';
    const tg = st.teamGoldDiff;
    $('s-team').innerHTML = `<span class="${tg >= 0 ? 'good' : 'bad'}">${signed(k(tg))} item gold</span> · ${st.enemiesDead}↓ them / ${st.alliesDead}↓ us`;
    const m = s.minimap;
    if (m) {
      const vis = m.visibleEnemies.length, alive = 5 - st.enemiesDead;
      $('s-map').innerHTML = `${vis}/${alive} enemies visible${alive - vis >= 3 ? ' <span class="bad">· ' + (alive - vis) + ' missing</span>' : ''}`;
    } else $('s-map').textContent = 'minimap not read';
    const names = { dragon: 'Drake', grubs: 'Grubs', herald: 'Herald', baron: 'Baron' };
    $('s-obj').innerHTML = Object.entries(st.objectives || {})
      .filter(([, o]) => o)
      .map(([key, o]) => `<span class="${o.alive ? 'up' : o.in <= 60 ? 'soon' : ''}">${names[key]} ${o.alive ? 'UP' : fmt(o.in)}</span>`)
      .join('');
  }

  const callEl = $('call');
  if (s.call) {
    callEl.className = `panel call lvl-${s.call.level || 'info'}`;
    callEl.querySelector('.tag').textContent = s.call.kind;
    callEl.querySelector('.text').textContent = s.call.text;
    if (layout && layout.panels.call && layout.panels.call.x != null) callEl.style.transform = 'none';
  } else if (!document.body.classList.contains('edit')) callEl.className = 'panel call hidden';

  drawMinimap(s);
}

function drawMinimap(s) {
  const W = mm.width;
  mctx.clearRect(0, 0, W, W);
  if (!layout || !s.minimap) return;
  const m = s.minimap;
  // NOTE: no pure red/blue here — keeps our drawings from looking like champions to the detector
  if (layout.showGhosts) {
    for (const g of m.ghosts) {
      const a = Math.max(0.25, 1 - g.age / 45);
      const x = g.x * W, y = g.y * W, r = W * 0.045;
      mctx.globalAlpha = a;
      mctx.strokeStyle = '#f5c542'; mctx.lineWidth = Math.max(2, W / 160);
      mctx.setLineDash([4, 3]);
      mctx.beginPath(); mctx.arc(x, y, r, 0, Math.PI * 2); mctx.stroke();
      mctx.setLineDash([]);
      mctx.fillStyle = 'rgba(20,20,20,0.75)';
      const label = `${g.champ ? g.champ.slice(0, 6) + ' ' : ''}${Math.round(g.age)}s`;
      mctx.font = `${Math.round(W / 22)}px Segoe UI`;
      const tw = mctx.measureText(label).width;
      mctx.fillRect(x - tw / 2 - 3, y + r + 2, tw + 6, W / 18);
      mctx.fillStyle = '#f5c542';
      mctx.fillText(label, x - tw / 2, y + r + W / 22);
      mctx.globalAlpha = 1;
    }
  }
  // ward / objective spot for the current call
  if (s.call && s.call.spot) {
    const x = s.call.spot.x * W, y = s.call.spot.y * W;
    mctx.strokeStyle = '#7cf0a0'; mctx.lineWidth = Math.max(2, W / 140);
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
  el.style.transform = 'none';
  el.style.left = r.left + 'px';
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
