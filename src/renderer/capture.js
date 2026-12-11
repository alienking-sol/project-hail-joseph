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

let cfg = null, stream = null, timer = null, sm = null, templates = null, previewOn = false, lastPreview = 0;

hj.on('capture:start', async (c) => {
  stop();
  cfg = c; previewOn = !!c.preview; sm = new D.StaticMask(N);
  try { await openSource(); loop(); }
  catch (e) { hj.send('capture:error', String(e && e.message || e)); }
});
hj.on('capture:stop', stop);
hj.on('capture:preview', (v) => { previewOn = v; });
hj.on('capture:icons', (ic) => { buildTemplates(ic).then((t) => { templates = t; }); });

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
  const r = minimapRect();
  fctx.drawImage(video, r.x, r.y, r.s, r.s, 0, 0, N, N);
  const img = fctx.getImageData(0, 0, N, N);
  const det = D.detect(img.data, { size: N, staticMask: sm.ready() ? sm.mask : null });
  sm.update(det.cls);
  delete det.cls;
  if (!sm.ready()) { det.enemyMinions = []; det.allyMinions = []; }
  if (templates) {
    identify(det.enemies, templates.enemies);
    identify(det.allies, templates.allies);
  }
  hj.send('detections', det);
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
      if (!it.url) continue;
      try {
        const img = await loadImg(it.url);
        const variants = [];
        for (const frac of [0.72, 0.82, 0.92]) {
          const w = img.width * frac, o = (img.width - w) / 2;
          ictx.clearRect(0, 0, ICON, ICON);
          ictx.drawImage(img, o, o, w, w, 0, 0, ICON, ICON);
          variants.push(ictx.getImageData(0, 0, ICON, ICON).data.slice());
        }
        out.push({ key: it.key, variants });
      } catch (e) { /* skip */ }
    }
    return out;
  };
  return { enemies: await make(ic.enemies), allies: await make(ic.allies) };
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

function cost(a, b) {
  let s = 0, n = 0;
  for (let i = 0; i < ICON * ICON; i++) {
    if (!MASK[i]) continue;
    const p = i * 4;
    s += Math.abs(a[p] - b[p]) + Math.abs(a[p + 1] - b[p + 1]) + Math.abs(a[p + 2] - b[p + 2]);
    n++;
  }
  return s / (3 * n);
}

function identify(dets, temps) {
  if (!dets.length || !temps.length) return;
  const pairs = [];
  dets.forEach((d, i) => {
    const px = iconAt(d);
    temps.forEach((t, j) => {
      const c = Math.min(...t.variants.map((v) => cost(px, v)));
      pairs.push({ i, j, c });
    });
  });
  pairs.sort((a, b) => a.c - b.c);
  const usedD = new Set(), usedT = new Set();
  for (const p of pairs) {
    if (usedD.has(p.i) || usedT.has(p.j) || p.c > 60) continue;
    dets[p.i].champ = temps[p.j].key;
    dets[p.i].matchCost = Math.round(p.c);
    usedD.add(p.i); usedT.add(p.j);
  }
}
