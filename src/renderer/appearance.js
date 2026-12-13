/* Coaching & overlay page: every overlay setting, with live previews.
 * Controls are generic: data-k="<style key>" on a range, checkbox or segmented control.
 * Each change is saved (the in-game overlay updates right away) and sent to the previews,
 * which are the real overlay page running in preview mode. */
(() => {
  const $ = (id) => document.getElementById(id);
  const S = HJStyle;
  let st = Object.assign({}, S.DEFAULT_STYLE);
  const map = new Image(); map.src = 'preview-map.png'; map.onload = draw;
  const SAMPLES = [{ champ: 'Lillia', x: 0.30, y: 0.30, age: 4 }, { champ: 'Gwen', x: 0.12, y: 0.55, age: 22 }, { champ: 'Jhin', x: 0.72, y: 0.84, age: 38 }];
  const pct = (v) => Math.round(v * 100) + '%';
  const FMT = {
    markerOpacity: pct, panelOpacity: pct, markerSize: pct, panelScale: pct, callScale: pct,
    markerFade: (v) => v + ' s', callSeconds: (v) => v + ' s', callFade: (v) => (v ? (+v).toFixed(1) + ' s' : 'instant'),
    callBudget: (v) => v + ' calls', buildCount: (v) => v + ' items',
  };
  const CALL_KEYS = ['callSeconds', 'callFade', 'callCascade'];
  const previews = () => ['pv-call', 'pv-stats', 'pv-build'].map((id) => $(id)).filter(Boolean);
  // which parts are switched on (these switches live in control.js; read them from the page)
  let vis = { calls: true, call: true, stats: true, build: true, ghosts: true };
  const readVis = () => {
    const on = (id, d) => ($(id) ? $(id).checked : d);
    vis = { calls: on('calls', true), call: on('v-call', true), stats: on('v-stats', true), build: on('v-build', true), ghosts: on('ghosts', true) };
  };
  const push = (replay) => {
    for (const f of previews()) if (f.contentWindow) f.contentWindow.postMessage({ type: 'style', style: st, vis, replay: replay && f.id === 'pv-call' }, '*');
    draw();
  };

  async function load() {
    const r = await hj.invoke('settings:get');
    st = S.sanitize(r.settings.style);
    const s0 = r.settings, v0 = s0.visible || {};
    vis = { calls: s0.callsEnabled !== false, call: v0.call !== false, stats: v0.stats !== false, build: v0.build !== false, ghosts: s0.showGhosts !== false };
    render();
    for (const f of previews()) f.addEventListener('load', () => push(false));
    const art = await hj.invoke('icons:items', [3115, 3006, 3157, 4633, 3165, 3089]).catch(() => ({}));
    const b = $('pv-build');
    const send = () => b.contentWindow && b.contentWindow.postMessage({ type: 'icons', icons: art }, '*');
    send(); b.addEventListener('load', send);
  }
  const save = (patch) => {
    Object.assign(st, patch); st = S.sanitize(st); render();
    push(Object.keys(patch).some((k) => CALL_KEYS.includes(k)));
    hj.invoke('settings:set', { style: patch });
  };

  function swatches(id, key) {
    const box = $(id);
    box.innerHTML = S.SWATCHES.map((c) => `<button class="swatch${c.toLowerCase() === String(st[key]).toLowerCase() ? ' on' : ''}" style="background:${c}" data-c="${c}" title="${c}" aria-label="Colour ${c}"></button>`).join('')
      + `<input type="color" class="swatch-custom" value="${st[key]}" title="Custom colour" aria-label="Custom colour">`;
    for (const b of box.querySelectorAll('.swatch')) b.onclick = () => save({ [key]: b.dataset.c });
    box.querySelector('input').onchange = (e) => {
      const seen = S.readerSees(e.target.value);
      const msg = $('color-msg');
      if (seen) {
        msg.textContent = `That colour is too close to ${seen === 'red' ? 'enemy red' : 'ally blue'} and would confuse the minimap reader. Pick another.`;
        msg.classList.add('bad');
        e.target.value = st[key];
        return;
      }
      msg.textContent = 'Reds and blues are blocked so markers are never mistaken for champion icons'; msg.classList.remove('bad');
      save({ [key]: e.target.value });
    };
  }

  function render() {
    swatches('sw-marker', 'markerColor');
    swatches('sw-spot', 'spotColor');
    for (const el of document.querySelectorAll('input[type=range][data-k]')) {
      const k = el.dataset.k, out = el.nextElementSibling, f = FMT[k] || String;
      el.value = st[k]; out.textContent = f(st[k]);
      el.oninput = () => { out.textContent = f(+el.value); st[k] = +el.value; push(false); };   // live while dragging
      el.onchange = () => save({ [k]: +el.value });
    }
    for (const el of document.querySelectorAll('input[type=checkbox][data-k]')) {
      const k = el.dataset.k;
      el.checked = !!st[k];
      el.onchange = () => save({ [k]: el.checked });
    }
    for (const seg of document.querySelectorAll('.seg[data-k]')) {
      const k = seg.dataset.k;
      for (const b of seg.querySelectorAll('button')) { b.classList.toggle('on', b.dataset.v === st[k]); b.onclick = () => save({ [k]: b.dataset.v }); }
    }
    draw();
  }

  function draw() {
    const c = $('st-preview'); if (!c) return;
    const ctx = c.getContext('2d'), W = c.width;
    ctx.clearRect(0, 0, W, W);
    if (map.complete && map.naturalWidth) ctx.drawImage(map, 0, 0, W, W);
    else { ctx.fillStyle = '#1A2130'; ctx.fillRect(0, 0, W, W); }
    if (vis.ghosts) for (const g of SAMPLES) S.drawMarker(ctx, g, W, st);
    ctx.strokeStyle = st.spotColor; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0.64 * W, 0.67 * W, 0.035 * W, 0, Math.PI * 2); ctx.stroke();
    if (!vis.ghosts) {
      const label = 'Last-seen markers are off';
      ctx.font = '600 15px "Segoe UI Variable", "Segoe UI", sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(17,22,31,0.92)'; ctx.strokeStyle = '#2B3445'; ctx.lineWidth = 1;
      const x = (W - tw) / 2 - 14, y = W - 46;
      ctx.beginPath(); ctx.roundRect(x, y, tw + 28, 30, 15); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#EDF1F7'; ctx.fillText(label, x + 14, y + 20);
    }
  }

  // "What to call": Preview shows that kind's example; switching a kind shows it on/greyed out
  const KIND_NAME = { kJungle: 'Jungler', kLaning: 'Laning and recalls', kObjectives: 'Objectives', kFights: 'Teamfights', kJunglePlan: 'Jungle plan' };
  const callFrame = () => $('pv-call') && $('pv-call').contentWindow;
  const showKind = (k) => { const f = callFrame(); if (f) f.postMessage({ type: 'show', k }, '*'); };
  for (const b of document.querySelectorAll('[data-play]')) b.onclick = () => showKind(b.dataset.play);
  for (const el of document.querySelectorAll('.kind input[data-k]')) el.addEventListener('change', () => setTimeout(() => showKind(el.dataset.k), 0));
  $('pv-replay').onclick = () => { const f = callFrame(); if (f) f.postMessage({ type: 'play' }, '*'); };
  // caption under the preview + highlight the row being shown
  window.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type !== 'pv-call') return;
    for (const r of document.querySelectorAll('.kind')) r.classList.toggle('showing', m.what === 'showing' && r.dataset.kind === m.k);
    $('pv-cap').textContent = m.what === 'playing' ? 'Playing every kind you have on, with your timing'
      : m.what === 'done' ? 'Done — pick a kind to preview, or play all again'
        : `Example: ${KIND_NAME[m.k] || ''} call${st[m.k] ? '' : ' (switched off)'}`;
  });
  // Section switches: a section's settings are greyed out and locked while its switch is off,
  // with a line saying which switch turns them back on.
  const syncDeps = () => {
    for (const el of document.querySelectorAll('.sec-state')) { const sw = $(el.dataset.for); el.textContent = sw && sw.checked ? 'On' : 'Off'; }
    for (const d of document.querySelectorAll('[data-dep]')) {
      const sw = $(d.dataset.dep); const off = !!(sw && !sw.checked);
      d.classList.toggle('dep-off', off);
      d.inert = off;
      let note = d.previousElementSibling && d.previousElementSibling.classList.contains('dep-note') ? d.previousElementSibling : null;
      if (off && !note) {
        note = document.createElement('p'); note.className = 'dep-note';
        const label = sw.getAttribute('aria-label') || 'the switch above';
        note.textContent = `Off — turn on “${label}” above to use these settings.`;
        d.parentNode.insertBefore(note, d);
      } else if (!off && note) note.remove();
    }
  };
  for (const id of ['calls', 'v-call', 'v-stats', 'v-build', 'ghosts']) if ($(id)) $(id).addEventListener('change', syncDeps);
  setTimeout(syncDeps, 0); setTimeout(syncDeps, 400);

  // switching a part on or off updates its preview straight away
  for (const id of ['calls', 'v-call', 'v-stats', 'v-build', 'ghosts']) if ($(id)) $(id).addEventListener('change', () => { readVis(); push(false); });
  $('st-reset').onclick = () => { st = Object.assign({}, S.DEFAULT_STYLE); render(); push(true); hj.invoke('settings:set', { style: Object.assign({}, S.DEFAULT_STYLE) }); };
  load();
})();
