/* Hidden window: grabs the screen (or a test video), crops the minimap,
 * runs the detector, recognises champion icons, and sends results to main. */
const D = self.HJDetector;
const N = 320;          // detector works on a 320x320 minimap
const ICON = 24;        // icon comparison size
const video = document.getElementById('v');
const frame = document.createElement('canvas'); frame.width = N; frame.height = N;
const fctx = frame.getContext('2d', { willReadFrequently: true });
const icv = document.createElement('canvas'); icv.width = ICON; icv.height = ICON;
const ictx = icv.getContext('2d', { willReadFrequently: true });

let cfg = null, stream = null, timer = null, sm = null, templates = null, previewOn = false, lastPreview = 0, lastLogFrame = 0;

hj.on('capture:start', async (c) => {
  stop();
  cfg = c; previewOn = !!c.preview; sm = new D.StaticMask(N);
  try { await openSource(); loop(); }
  catch (e) { hj.send('capture:error', String(e && e.message || e)); }
});
hj.on('capture:stop', stop);
hj.on('capture:preview', (v) => { previewOn = v; });
hj.on('capture:icons', (ic) => { selfIcon = newSelf(); buildTemplates(ic).then((t) => { templates = t; }); });
hj.on('capture:self', (v) => { selfIcon.alive = !!(v && v.alive); });
// a snapshot of the minimap is saved whenever the coach makes a call, so each call can be checked
let snapTag = null;
hj.on('capture:snap', (tag) => { snapTag = String(tag || 'snap').replace(/[^a-z0-9-]/gi, ''); });
const perf = { frames: [] };

function stop() {
  clearTimeout(timer); timer = null;
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  video.pause(); video.removeAttribute('src'); video.srcObject = null;
}

async function openSource() {
  if (cfg.mode === 'video') {
    video.srcObject = null;
    video.src = 'file:///' + cfg.videoPath.replace(/\\/g, '/');
    video.muted = true;
  } else {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 10 }, audio: false });
    video.srcObject = stream;
  }
  await video.play();
  await new Promise((r) => (video.videoWidth ? r() : video.addEventListener('loadedmetadata', r, { once: true })));
}

function minimapRect() {
  // settings are in physical screen pixels; scale to the source's actual size
  const k = video.videoWidth / cfg.screen.w;
  const m = cfg.minimap;
  return { x: m.x * k, y: m.y * k, s: m.size * k };
}

function loop() {
  const t0 = performance.now();
  try { step(); } catch (e) { hj.send('capture:error', String(e && e.message || e)); }
  const wait = Math.max(10, 1000 / (cfg.fps || 5) - (performance.now() - t0));
  timer = setTimeout(loop, wait);
}

function step() {
  if (!video.videoWidth || video.paused && cfg.mode === 'video' && video.ended) return;
  const frameStart = performance.now();
  const r = minimapRect();
  fctx.drawImage(video, r.x, r.y, r.s, r.s, 0, 0, N, N);
  const img = fctx.getImageData(0, 0, N, N);
  const det = D.detect(img.data, { size: N, staticMask: sm.ready() ? sm.mask : null });
  if (!det.notMinimap) sm.update(det.cls);
  delete det.cls;
  if (!sm.ready()) { det.enemyMinions = []; det.allyMinions = []; }
  if (templates) {
    identify(det.enemies, templates.enemies);
    identify(det.allies, templates.allies);
    learnSelf(det);
  }
  // reader health for the game log: frames per second, time per frame, own-icon learning
  const tNow = performance.now();
  perf.frames.push(tNow); while (perf.frames.length && tNow - perf.frames[0] > 5000) perf.frames.shift();
  det.perf = { fps: Math.round((perf.frames.length / 5) * 10) / 10, ms: Math.round(tNow - frameStart) };
  det.selfIcon = selfIcon.groups.filter((g) => g.n >= 2).map((g) => g.n);
  det.exactIcons = templates ? templates.enemies.filter((t) => t.exact).length + templates.allies.filter((t) => t.exact).length : 0;
  hj.send('detections', det);
  if (cfg.mode === 'screen' && (performance.now() - lastLogFrame > 10000 || snapTag)) {
    // lossless: JPEG washes out the thin champion rings, which made snapshots useless for checking the reader
    lastLogFrame = performance.now();
    hj.send('logframe', { img: frame.toDataURL('image/png'), tag: snapTag });
    snapTag = null;
  }
  if (previewOn && performance.now() - lastPreview > 400) {
    lastPreview = performance.now();
    hj.send('preview', { img: frame.toDataURL('image/jpeg', 0.85), det, videoTime: cfg.mode === 'video' ? video.currentTime : null });
  }
}

/* ---------- champion icon recognition ---------- */

function loadImg(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}

async function buildTemplates(ic) {
  const make = async (list) => {
    const out = [];
    for (const it of list || []) {
      const variants = [], srcs = [];
      // the exact in-game minimap icons for this player's skin (and form changes) — best match
      for (const u of it.circles || []) {
        try {
          const img = await loadImg(u);
          for (const frac of [0.82, 0.92, 1.0]) {
            const w = img.width * frac, o = (img.width - w) / 2;
            ictx.clearRect(0, 0, ICON, ICON);
            ictx.drawImage(img, o, o, w, w, 0, 0, ICON, ICON);
            variants.push(ictx.getImageData(0, 0, ICON, ICON).data.slice()); srcs.push('skin');
          }
        } catch (e) { /* skip this file */ }
      }
      // Data Dragon's square portrait as a fallback
      if (it.url) {
        try {
          const img = await loadImg(it.url);
          for (const frac of [0.72, 0.82, 0.92]) {
            const w = img.width * frac, o = (img.width - w) / 2;
            ictx.clearRect(0, 0, ICON, ICON);
            ictx.drawImage(img, o, o, w, w, 0, 0, ICON, ICON);
            variants.push(ictx.getImageData(0, 0, ICON, ICON).data.slice()); srcs.push('portrait');
          }
        } catch (e) { /* skip */ }
      }
      if (variants.length) out.push({ key: it.key, variants, srcs, exact: (it.circles || []).length > 0 });
    }
    return out;
  };
  return { enemies: await make(ic.enemies), allies: await make(ic.allies), me: ic.me || null };
}

/*
 * Your own icon: the minimap shows your skin, and some champions' icons change during
 * the game (Kayle's does when she ascends), so Data Dragon's portrait often doesn't match.
 * We learn it while playing: when you're alive and the camera box has exactly one ally
 * icon near its centre (camera on you), sample that icon. Samples are grouped by how
 * alike they look; a group seen at least 4 times becomes one of your templates. The odd
 * sample of a teammate walking past forms its own small group and is never used, and
 * a sample that looks more like a teammate's portrait than yours is skipped.
 */
function newSelf() { return { alive: true, last: null, streak: 0, groups: [] }; }
let selfIcon = newSelf();
function learnSelf(det) {
  const L = selfIcon, me = templates && templates.me;
  if (!me) return;
  const cam = det.camera;
  const near = cam && L.alive ? det.allies.filter((a) => Math.hypot(a.x - cam.x, a.y - cam.y) < 0.06) : [];
  const a = near.length === 1 ? near[0] : null;
  const clear = a && (!a.champ || a.champ === me) && !det.allies.some((b) => b !== a && Math.hypot(b.x - a.x, b.y - a.y) < 0.09)
    && !det.enemies.some((b) => Math.hypot(b.x - a.x, b.y - a.y) < 0.09);
  if (!clear) { L.streak = 0; L.last = null; return; }
  if (L.last && Math.hypot(a.x - L.last.x, a.y - L.last.y) > 0.03) L.streak = 0;
  L.last = { x: a.x, y: a.y };
  L.streak++;
  if (L.streak < 10 || L.streak % 5) return;           // steady for ~2s, then a sample every ~1s
  const px = iconAt(a).slice();
  // skip samples that look like a teammate's portrait rather than ours
  const mine = templates.allies.find((x) => x.key === me);
  if (!mine) return;
  const costOf = (t) => Math.min(...t.variants.map((v) => cost(px, v)));
  const myCost = costOf(mine);
  if (templates.allies.some((t) => t.key !== me && costOf(t) < Math.min(0.5, myCost - 0.1))) return;
  // add to the closest group, or start a new one
  let g = null, best = 0.45;
  for (const x of L.groups) { const c = cost(px, x.avg); if (c < best) { best = c; g = x; } }
  if (!g) { g = { acc: new Float32Array(px.length), n: 0, avg: px }; L.groups.push(g); if (L.groups.length > 12) L.groups.sort((p, q) => q.n - p.n).pop(); }
  if (g.n < 30) {
    for (let i = 0; i < px.length; i++) g.acc[i] += px[i];
    g.n++;
    const v = new Uint8ClampedArray(px.length);
    for (let i = 0; i < px.length; i++) v[i] = g.acc[i] / g.n;
    g.avg = v;
  }
  const learned = L.groups.filter((x) => x.n >= 4).sort((p, q) => q.n - p.n).slice(0, 3).map((x) => x.avg);
  mine.base = mine.base || mine.variants;
  mine.baseSrcs = mine.baseSrcs || mine.srcs || [];
  mine.variants = mine.base.concat(learned);
  mine.srcs = mine.baseSrcs.concat(learned.map(() => 'learned'));
}

const MASK = (() => {
  const m = new Uint8Array(ICON * ICON), c = (ICON - 1) / 2, r = ICON * 0.42;
  for (let y = 0; y < ICON; y++) for (let x = 0; x < ICON; x++) m[y * ICON + x] = (x - c) ** 2 + (y - c) ** 2 <= r * r ? 1 : 0;
  return m;
})();

function iconAt(d) {
  const cx = d.x * N, cy = d.y * N, r = 11;
  ictx.clearRect(0, 0, ICON, ICON);
  ictx.drawImage(frame, cx - r, cy - r, 2 * r, 2 * r, 0, 0, ICON, ICON);
  return ictx.getImageData(0, 0, ICON, ICON).data;
}

// Zero-mean normalised cross-correlation per channel → 1 - ncc (0 = identical).
// Robust to brightness/contrast differences between Data Dragon art and the minimap.
function cost(a, b) {
  let sa = [0, 0, 0], sb = [0, 0, 0], n = 0;
  for (let i = 0; i < ICON * ICON; i++) { if (!MASK[i]) continue; const p = i * 4; for (let c = 0; c < 3; c++) { sa[c] += a[p + c]; sb[c] += b[p + c]; } n++; }
  const ma = sa.map((v) => v / n), mb = sb.map((v) => v / n);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < ICON * ICON; i++) {
    if (!MASK[i]) continue;
    const p = i * 4;
    for (let c = 0; c < 3; c++) { const x = a[p + c] - ma[c], y = b[p + c] - mb[c]; num += x * y; da += x * x; db += y * y; }
  }
  const ncc = num / Math.sqrt(da * db + 1e-6);
  // small colour term so two same-shaped but differently coloured icons still separate
  const col = (Math.abs(ma[0] - mb[0]) + Math.abs(ma[1] - mb[1]) + Math.abs(ma[2] - mb[2])) / 765;
  return (1 - ncc) + col;
}

const MAX_COST = 0.75;   // worse than this → don't name it
const MARGIN = 0.08;     // best must beat the runner-up by this much

function identify(dets, temps) {
  if (!dets.length || !temps.length) return;
  const table = dets.map((d) => {
    const px = iconAt(d);
    return temps.map((t) => { let best = Infinity, bi = 0; t.variants.forEach((v, k) => { const c = cost(px, v); if (c < best) { best = c; bi = k; } }); return best; });
  });
  // which kind of picture each detection's best match was (skin icon, portrait, learned) — for the game log
  const srcOf = (i, j) => { const t = temps[j]; const px = iconAt(dets[i]); let best = Infinity, bi = 0; t.variants.forEach((v, k) => { const c = cost(px, v); if (c < best) { best = c; bi = k; } }); return (t.srcs || [])[bi] || '?'; };
  // full appearance table: the tracker weighs it against movement to keep identities stable
  dets.forEach((d, i) => { d.costs = {}; temps.forEach((t, j) => { d.costs[t.key] = Math.round(table[i][j] * 1000) / 1000; }); });
  const pairs = [];
  table.forEach((row, i) => {
    const sorted = row.slice().sort((x, y) => x - y);
    const unambiguous = sorted.length < 2 || sorted[1] - sorted[0] >= MARGIN;
    row.forEach((c, j) => pairs.push({ i, j, c, ok: c <= MAX_COST && (c === sorted[0] ? unambiguous : true) }));
  });
  pairs.sort((a, b) => a.c - b.c);
  const usedD = new Set(), usedT = new Set();
  for (const p of pairs) {
    if (usedD.has(p.i) || usedT.has(p.j)) continue;
    if (!p.ok) { usedD.add(p.i); continue; }        // ambiguous → leave unnamed this frame
    dets[p.i].champ = temps[p.j].key;
    dets[p.i].matchCost = Math.round(p.c * 100) / 100;
    dets[p.i].matchSrc = srcOf(p.i, p.j);
    usedD.add(p.i); usedT.add(p.j);
  }
}
