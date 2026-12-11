/* Appearance settings: last-seen markers and overlay panels, with a live preview. */
(() => {
  const $ = (id) => document.getElementById(id);
  const S = HJStyle;
  let st = Object.assign({}, S.DEFAULT_STYLE);
  const map = new Image(); map.src = 'preview-map.png'; map.onload = draw;
  const SAMPLES = [{ champ: 'Lillia', x: 0.30, y: 0.30, age: 4 }, { champ: 'Gwen', x: 0.12, y: 0.55, age: 22 }, { champ: 'Jhin', x: 0.72, y: 0.84, age: 38 }];

  const fmt = { markerOpacity: (v) => Math.round(v * 100) + '%', panelOpacity: (v) => Math.round(v * 100) + '%', markerSize: (v) => Math.round(v * 100) + '%', panelScale: (v) => Math.round(v * 100) + '%', markerFade: (v) => v + ' s' };

  async function load() {
    const r = await hj.invoke('settings:get');
    st = S.sanitize(r.settings.style);
    render();
  }
  const save = (patch) => { Object.assign(st, patch); st = S.sanitize(st); render(); hj.invoke('settings:set', { style: patch }); };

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
    for (const k of ['markerOpacity', 'markerSize', 'markerFade', 'panelOpacity', 'panelScale']) {
      const el = $('st-' + k);
      el.value = st[k];
      el.nextElementSibling.textContent = fmt[k](st[k]);
      el.oninput = () => { el.nextElementSibling.textContent = fmt[k](+el.value); st[k] = +el.value; draw(); };
      el.onchange = () => save({ [k]: +el.value });
    }
    for (const k of ['markerStyle', 'markerLabel']) {
      for (const b of $('seg-' + k).querySelectorAll('button')) {
        b.classList.toggle('on', b.dataset.v === st[k]);
        b.onclick = () => save({ [k]: b.dataset.v });
      }
    }
    draw();
  }

  function draw() {
    const c = $('st-preview'), ctx = c.getContext('2d'), W = c.width;
    ctx.clearRect(0, 0, W, W);
    if (map.complete && map.naturalWidth) ctx.drawImage(map, 0, 0, W, W);
    else { ctx.fillStyle = '#1A2130'; ctx.fillRect(0, 0, W, W); }
    for (const g of SAMPLES) S.drawMarker(ctx, g, W, st);
    const ring = st.spotColor;
    ctx.strokeStyle = ring; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0.64 * W, 0.67 * W, 0.035 * W, 0, Math.PI * 2); ctx.stroke();
    const p = $('st-panel');
    p.style.background = `linear-gradient(180deg, rgba(22,26,36,${st.panelOpacity}), rgba(12,15,22,${st.panelOpacity}))`;
    p.style.transform = `scale(${st.panelScale})`; p.style.transformOrigin = 'top left';
  }

  $('st-reset').onclick = () => { st = Object.assign({}, S.DEFAULT_STYLE); render(); hj.invoke('settings:set', { style: Object.assign({}, S.DEFAULT_STYLE) }); };
  load();
})();
