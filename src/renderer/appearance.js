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
  const push = (replay) => { for (const f of previews()) if (f.contentWindow) f.contentWindow.postMessage({ type: 'style', style: st, replay: replay && f.id === 'pv-call' }, '*'); draw(); };

  async function load() {
    const r = await hj.invoke('settings:get');
    st = S.sanitize(r.settings.style);
    render();
    for (const f of previews()) f.addEventListener('load', () => push(f.id === 'pv-call'));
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
    if ($('ghosts') && !$('ghosts').checked) ctx.globalAlpha = 0.25;
    for (const g of SAMPLES) S.drawMarker(ctx, g, W, st);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = st.spotColor; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0.64 * W, 0.67 * W, 0.035 * W, 0, Math.PI * 2); ctx.stroke();
  }

  $('pv-replay').onclick = () => { const f = $('pv-call'); if (f && f.contentWindow) f.contentWindow.postMessage({ type: 'play' }, '*'); };
  $('ghosts') && $('ghosts').addEventListener('change', draw);
  $('st-reset').onclick = () => { st = Object.assign({}, S.DEFAULT_STYLE); render(); push(true); hj.invoke('settings:set', { style: Object.assign({}, S.DEFAULT_STYLE) }); };
  load();
})();
