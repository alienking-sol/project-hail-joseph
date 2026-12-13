/*
 * Overlay appearance: defaults, limits, and a check that a marker colour can't
 * be mistaken by the minimap reader for an enemy (red) or ally (blue) icon.
 * Runs in Node (main, tests) and in the browser (settings page, overlay).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HJStyle = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULT_STYLE = {
    panelOpacity: 0.93,    // background of the stats / build / call panels
    panelScale: 1,         // size of those panels
    markerColor: '#F2B65A',
    markerOpacity: 1,      // opacity of a fresh marker; it fades as it ages
    markerSize: 1,
    markerStyle: 'dashed', // dashed | solid | dot
    markerLabel: 'both',   // both | name | time | none
    markerFade: 45,        // seconds a marker stays on the map
    spotColor: '#7CF0A0',  // ward / objective highlight for the current call
    // coach call banner
    callScale: 1,          // banner size on top of panelScale
    callSeconds: 6,        // how long a call stays up before it starts to fade
    callFade: 2.6,         // fade-out length (s)
    callCascade: true,     // the replaced call slides down and fades
    callBudget: 6,         // most calls in any 5 minutes
    kJungle: true, kLaning: true, kObjectives: true, kFights: true, kJunglePlan: true,   // which kinds of calls
    // stats panel
    statsCsm: true, statsGpm: true, statsKda: true,
    gpmMode: 'avg',        // avg (whole game) | recent (last minute)
    // item build panel
    buildCount: 6, buildReasons: true, buildComp: true,
  };
  const LIMITS = {
    panelOpacity: [0.3, 1], panelScale: [0.75, 1.5], markerOpacity: [0.3, 1], markerSize: [0.6, 1.8], markerFade: [10, 120],
    callScale: [0.75, 1.6], callSeconds: [3, 12], callFade: [0, 5], callBudget: [3, 8], buildCount: [3, 6],
  };
  const BOOLS = ['callCascade', 'kJungle', 'kLaning', 'kObjectives', 'kFights', 'kJunglePlan', 'statsCsm', 'statsGpm', 'statsKda', 'buildReasons', 'buildComp'];
  const SWATCHES = ['#F2B65A', '#FFE45C', '#FFFFFF', '#B7F171', '#7CF0A0', '#FFF3C4', '#E8C9FF'];

  function hexToRgb(hex) {
    const m = String(hex || '').trim().match(/^#?([0-9a-f]{6})$/i);
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  // Same rules the detector uses to call a pixel "enemy red" or "ally blue".
  // Checked for the colour itself and for its faded edges over dark map, lane and river.
  function readerSees(hex) {
    const c = hexToRgb(hex);
    if (!c) return 'invalid';
    const direct = pixelSees(c, true);
    if (direct) return direct;
    for (const a of [0.75, 0.5, 0.3]) for (const bg of [[20, 24, 30], [120, 110, 70], [40, 90, 120]]) {
      const seen = pixelSees([0, 1, 2].map((i) => c[i] * a + bg[i] * (1 - a)), false);
      if (seen) return seen;
    }
    return null;
  }

  function pixelSees(c, withMargin) {
    const [r, g, b] = c;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), s = mx === 0 ? 0 : (mx - mn) / mx;
    if (mx === r && s > 0.55 && mx > 150 && g < 0.45 * r + 25) return 'red';
    if (mx === b && s > 0.40 && mx > 150 && r < 0.6 * b) return 'blue';
    if (!withMargin) return null;
    // keep a margin: anything close to those hues also gets rejected
    if (mx === r && s > 0.45 && g < 0.55 * r + 30) return 'red';
    if (mx === b && s > 0.30 && r < 0.7 * b) return 'blue';
    return null;
  }

  function sanitize(style) {
    const out = Object.assign({}, DEFAULT_STYLE, style || {});
    for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
      const v = Number(out[k]);
      out[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : DEFAULT_STYLE[k];
    }
    for (const k of ['markerColor', 'spotColor']) if (readerSees(out[k])) out[k] = DEFAULT_STYLE[k];
    if (!['dashed', 'solid', 'dot'].includes(out.markerStyle)) out.markerStyle = DEFAULT_STYLE.markerStyle;
    if (!['both', 'name', 'time', 'none'].includes(out.markerLabel)) out.markerLabel = DEFAULT_STYLE.markerLabel;
    if (!['avg', 'recent'].includes(out.gpmMode)) out.gpmMode = DEFAULT_STYLE.gpmMode;
    for (const k of BOOLS) out[k] = typeof out[k] === 'boolean' ? out[k] : DEFAULT_STYLE[k];
    out.callBudget = Math.round(out.callBudget); out.buildCount = Math.round(out.buildCount);
    if (!out.statsCsm && !out.statsGpm && !out.statsKda) out.statsCsm = true;   // keep at least one tile
    return out;
  }

  // One last-seen marker. Shared by the overlay and the settings preview so they always match.
  function drawMarker(ctx, g, W, st) {
    const fade = Math.max(0.3, 1 - g.age / st.markerFade);
    // A champion icon's ring is ~0.044 of the minimap wide. The marker ring always sits
    // outside it, so when "hide from screen capture" is off and the minimap reader sees our
    // marker, it never paints over the ring of an enemy standing on that spot.
    const x = g.x * W, y = g.y * W, r = W * 0.058 * Math.max(1, st.markerSize);
    ctx.save();
    ctx.globalAlpha = fade * st.markerOpacity;
    ctx.strokeStyle = st.markerColor; ctx.fillStyle = st.markerColor;
    ctx.lineWidth = Math.max(1.5, (W / 220) * st.markerSize);
    if (st.markerStyle === 'dot') {
      ctx.beginPath(); ctx.arc(x, y, r * 0.35, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.stroke();
    } else {
      if (st.markerStyle === 'dashed') ctx.setLineDash([3 * st.markerSize, 3 * st.markerSize]);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    const parts = [];
    if (g.champ && (st.markerLabel === 'both' || st.markerLabel === 'name')) parts.push(g.champ.slice(0, 7));
    if (st.markerLabel === 'both' || st.markerLabel === 'time') parts.push(`${Math.round(g.age)}s`);
    if (parts.length) {
      const fs = Math.round((W / 26) * Math.min(1.3, Math.max(0.8, st.markerSize)));
      ctx.font = `600 ${fs}px "Segoe UI", sans-serif`;
      const label = parts.join(' ');
      const tw = ctx.measureText(label).width;
      const ty = y + (st.markerStyle === 'dot' ? r * 0.35 : r) + fs;
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(label, x - tw / 2, ty);
      ctx.fillStyle = st.markerColor;
      ctx.fillText(label, x - tw / 2, ty);
    }
    ctx.restore();
  }

  return { DEFAULT_STYLE, LIMITS, SWATCHES, readerSees, sanitize, drawMarker, hexToRgb };
});
