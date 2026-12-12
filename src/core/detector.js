/*
 * Minimap detector. Pure JS, no dependencies: runs in the Electron capture
 * window and in Node tests.
 *
 * Input: an RGBA buffer of the minimap map area, already cropped and resized
 * to a square of `size` px (default 320). Positions are returned normalised
 * 0..1 with (0,0) = top-left of the map and (1,1) = bottom-right.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HJDetector = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULTS = {
    size: 320,
    ringRadius: 14,        // champion icon ring radius at size=320
    ringSamples: 48,
    enemyRingMin: 0.45,    // fraction of the ring that must be red
    allyRingMin: 0.5,
    minionMinArea: 3,
    minionMaxArea: 40,
    minionMaxSide: 8,
    cameraMinRun: 0.10,    // white run length, fraction of size
  };

  // Pixel classes
  const NONE = 0, RED = 1, BLUE = 2, WHITE = 3;

  function classify(rgba, n) {
    const cls = new Uint8Array(n * n);
    for (let i = 0, p = 0; i < n * n; i++, p += 4) {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const s = mx === 0 ? 0 : (mx - mn) / mx;
      if (mx === r && s > 0.55 && mx > 150 && g < 0.45 * r + 25) cls[i] = RED;
      else if (mx === b && s > 0.40 && mx > 150 && r < 0.6 * b) cls[i] = BLUE;
      else if (mn > 225 && s < 0.12) cls[i] = WHITE;
    }
    return cls;
  }

  function integral(cls, n, val) {
    const I = new Int32Array((n + 1) * (n + 1));
    for (let y = 0; y < n; y++) {
      let row = 0;
      for (let x = 0; x < n; x++) {
        row += cls[y * n + x] === val ? 1 : 0;
        I[(y + 1) * (n + 1) + x + 1] = I[y * (n + 1) + x + 1] + row;
      }
    }
    return I;
  }
  function boxSum(I, n, x0, y0, x1, y1) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0);
    x1 = Math.min(n, x1); y1 = Math.min(n, y1);
    if (x1 <= x0 || y1 <= y0) return 0;
    const w = n + 1;
    return I[y1 * w + x1] - I[y0 * w + x1] - I[y1 * w + x0] + I[y0 * w + x0];
  }

  // Of the ring points of a partly hidden icon that lie OUTSIDE every full enemy icon,
  // enough must be red: a real ring peeking out, not portrait colours inside an icon.
  function exposedArc(cls, n, c, covers, R) {
    let exposed = 0, hit = 0;
    for (let k = 0; k < 48; k++) {
      const a = (2 * Math.PI * k) / 48;
      const px = c.cx + R * Math.cos(a), py = c.cy + R * Math.sin(a);
      if (covers.some((e) => (e.cx - px) ** 2 + (e.cy - py) ** 2 <= (R + 1.5) ** 2)) continue;
      exposed++;
      let red = false;
      for (const r of [R - 1, R, R + 1]) {
        const x = Math.round(c.cx + r * Math.cos(a)), y = Math.round(c.cy + r * Math.sin(a));
        if (x >= 0 && y >= 0 && x < n && y < n && cls[y * n + x] === RED) { red = true; break; }
      }
      if (red) hit++;
    }
    return exposed >= 10 && hit >= 8 && hit / exposed >= 0.6;
  }

  function findRings(cls, n, val, o, minScore, maxOut, nms) {
    const R = o.ringRadius, K = o.ringSamples;
    const offs = [];
    for (let k = 0; k < K; k++) {
      const a = (2 * Math.PI * k) / K;
      const pts = [];
      for (const r of [R - 1, R, R + 1]) pts.push([Math.round(r * Math.cos(a)), Math.round(r * Math.sin(a))]);
      offs.push(pts);
    }
    const I = integral(cls, n, val);
    const minPix = 0.25 * 2 * Math.PI * R;
    const cands = [];
    for (let cy = 2; cy < n - 2; cy++) {
      for (let cx = 2; cx < n - 2; cx++) {
        if (boxSum(I, n, cx - R - 2, cy - R - 2, cx + R + 3, cy + R + 3) < minPix) continue;
        let hit = 0;
        for (let k = 0; k < K; k++) {
          const pts = offs[k];
          for (let j = 0; j < 3; j++) {
            const x = cx + pts[j][0], y = cy + pts[j][1];
            if (x >= 0 && y >= 0 && x < n && y < n && cls[y * n + x] === val) { hit++; break; }
          }
        }
        const score = hit / K;
        const need = minScore != null ? minScore : (val === RED ? o.enemyRingMin : o.allyRingMin);
        if (score >= need) cands.push({ cx, cy, score });
      }
    }
    // non-max suppression
    cands.sort((a, b) => b.score - a.score);
    const out = [];
    for (const c of cands) {
      const sep = nms || R;
      if (out.every((d) => (d.cx - c.cx) ** 2 + (d.cy - c.cy) ** 2 > sep * sep)) out.push(c);
      if (out.length >= (maxOut || 5)) break; // at most 5 per team
    }
    return out;
  }

  function findDots(cls, n, val, exclude, o, staticMask) {
    const seen = new Uint8Array(n * n);
    const dots = [];
    const R2 = (o.ringRadius + 3) ** 2;
    const stack = [];
    for (let i = 0; i < n * n; i++) {
      if (seen[i] || cls[i] !== val) continue;
      let area = 0, sx = 0, sy = 0, x0 = n, y0 = n, x1 = 0, y1 = 0;
      stack.push(i); seen[i] = 1;
      while (stack.length) {
        const j = stack.pop();
        const x = j % n, y = (j / n) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const d of [-1, 1, -n, n]) {
          const k = j + d;
          if (k < 0 || k >= n * n || seen[k] || cls[k] !== val) continue;
          if ((d === -1 && x === 0) || (d === 1 && x === n - 1)) continue;
          seen[k] = 1; stack.push(k);
        }
      }
      if (area < o.minionMinArea) continue;
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
      // a line of touching minion dots: thin, not too big → split into dots along its length
      const chain = (cw > o.minionMaxSide || ch > o.minionMaxSide || area > o.minionMaxArea) &&
        Math.min(cw, ch) <= 7 && area <= 160 && Math.max(cw, ch) <= 40;
      if (!chain && (area > o.minionMaxArea || cw > o.minionMaxSide || ch > o.minionMaxSide)) continue;
      if (chain) {
        const k = Math.max(2, Math.round(area / 13));
        for (let q = 0; q < k; q++) {
          const f = (q + 0.5) / k;
          const px = cw >= ch ? x0 + f * cw : sx / area, py = cw >= ch ? sy / area : y0 + f * ch;
          if (exclude.some((c) => (c.cx - px) ** 2 + (c.cy - py) ** 2 < R2)) continue;
          if (staticMask && staticMask[Math.round(py) * n + Math.round(px)]) continue;
          dots.push({ cx: px, cy: py });
        }
        continue;
      }
      const cx = sx / area, cy = sy / area;
      if (exclude.some((c) => (c.cx - cx) ** 2 + (c.cy - cy) ** 2 < R2)) continue;
      if (staticMask && staticMask[Math.round(cy) * n + Math.round(cx)]) continue;
      // minions are small, solid, roughly round dots on plain ground;
      // pieces of champion portraits are ragged and sit among other coloured pixels
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (area / (w * h) < 0.45) continue;
      if (Math.max(w, h) > 2.2 * Math.min(w, h) + 1) continue;
      let busy = 0, tot = 0;
      const rr = Math.max(w, h) / 2 + 2.5;
      for (let k = 0; k < 16; k++) {
        const a = (Math.PI * 2 * k) / 16;
        const x = Math.round(cx + rr * Math.cos(a)), y = Math.round(cy + rr * Math.sin(a));
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        tot++;
        const c = cls[y * n + x];
        if (c !== NONE && c !== val) busy++;          // the other team's colour right next to it: part of an icon
      }
      if (tot && busy / tot > 0.25) continue;
      dots.push({ cx, cy });
    }
    return dots;
  }

  function findCamera(cls, n, o) {
    const minRun = Math.round(o.cameraMinRun * n);
    let x0 = n, y0 = n, x1 = -1, y1 = -1, found = false;
    for (let y = 0; y < n; y++) {
      let run = 0;
      for (let x = 0; x <= n; x++) {
        if (x < n && cls[y * n + x] === WHITE) run++;
        else {
          if (run >= minRun) {
            found = true;
            if (x - run < x0) x0 = x - run; if (x - 1 > x1) x1 = x - 1;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
          run = 0;
        }
      }
    }
    for (let x = 0; x < n; x++) {
      let run = 0;
      for (let y = 0; y <= n; y++) {
        if (y < n && cls[y * n + x] === WHITE) run++;
        else {
          if (run >= minRun) {
            found = true;
            if (y - run < y0) y0 = y - run; if (y - 1 > y1) y1 = y - 1;
            if (x < x0) x0 = x; if (x > x1) x1 = x;
          }
          run = 0;
        }
      }
    }
    if (!found) return null;
    return { x: (x0 + x1) / 2 / n, y: (y0 + y1) / 2 / n, w: (x1 - x0) / n, h: (y1 - y0) / n };
  }

  // Share of the crop's outer frame that is near-black. A real minimap has its
  // dark border (0.87+ in Foster's games); loading and end-of-game screens don't (0.84 and lower).
  function borderDark(rgba, n) {
    let dark = 0, tot = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (x >= 4 && x < n - 4 && y >= 4 && y < n - 4) continue;
      const p = (y * n + x) * 4;
      if ((rgba[p] + rgba[p + 1] + rgba[p + 2]) / 3 < 45) dark++;
      tot++;
    }
    return dark / tot;
  }

  function detect(rgba, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const n = o.size;
    const frame = borderDark(rgba, n);
    if (frame < (o.minBorderDark || 0.86)) {
      return { notMinimap: true, frame, enemies: [], enemyStacked: [], allies: [], enemyMinions: [], allyMinions: [], camera: null, cls: new Uint8Array(n * n) };
    }
    const cls = classify(rgba, n);
    const enemies = findRings(cls, n, RED, o);
    const allies = findRings(cls, n, BLUE, o);
    // faint rings (partly covered icons) aren't reported as champions, but their
    // insides must not be counted as minions either
    const faintRed = findRings(cls, n, RED, o, 0.22, 12);
    const faint = faintRed.concat(findRings(cls, n, BLUE, o, 0.22, 12));
    const champs = enemies.concat(allies, faint);
    const sm = o.staticMask || null;
    const enemyMinions = findDots(cls, n, RED, champs, o, sm);
    const allyMinions = findDots(cls, n, BLUE, champs, o, sm);
    const norm = (c) => ({ x: c.cx / n, y: c.cy / n, score: c.score });
    return {
      enemies: enemies.map(norm),
      // enemy icons partly hidden under another enemy icon (a stack): a weaker ring
      // close beside a full one. Used to keep stacked champions from turning into ghosts.
      // The part of its ring that sticks out from under the covering icon must itself be red
      // ring: red in a champion portrait (Garen's armour, Katarina's hair) doesn't count.
      enemyStacked: findRings(cls, n, RED, o, 0.3, 20, o.ringRadius * 0.5).filter((c) => !enemies.some((e) => (e.cx - c.cx) ** 2 + (e.cy - c.cy) ** 2 <= (o.ringRadius * 0.5) ** 2)
        && enemies.some((e) => (e.cx - c.cx) ** 2 + (e.cy - c.cy) ** 2 <= (o.ringRadius * 1.6) ** 2)
        && exposedArc(cls, n, c, enemies, o.ringRadius)).map(norm),
      allies: allies.map(norm),
      enemyMinions: enemyMinions.map(norm),
      allyMinions: allyMinions.map(norm),
      camera: findCamera(cls, n, o),
      cls,
    };
  }

  /*
   * Structures (turrets, inhibitors, nexus) are red/blue icons that never
   * move. We learn them over time: any pixel that is red/blue in most recent
   * frames is "static" and ignored by the minion-dot finder. Minions move, so
   * they never become static. Dilated by 1px (2px swallowed minions at towers).
   */
  class StaticMask {
    constructor(n, opts) {
      opts = opts || {};
      this.n = n;
      this.decay = opts.decay || 0.97;     // ~30 samples memory
      this.threshold = opts.threshold || 0.6;
      this.acc = new Float32Array(n * n);
      this.samples = 0;
      this.mask = new Uint8Array(n * n);
    }
    update(cls) {
      const n = this.n, a = this.acc, d = this.decay;
      for (let i = 0; i < n * n; i++) a[i] = a[i] * d + (cls[i] === RED || cls[i] === BLUE ? 1 - d : 0);
      this.samples++;
      // normalise for warm-up: expected max after k samples is 1 - d^k
      const norm = 1 - Math.pow(d, this.samples);
      const t = this.threshold * norm;
      const m = this.mask;
      m.fill(0);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (a[y * n + x] < t) continue;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < n && yy < n) m[yy * n + xx] = 1;
        }
      }
      return m;
    }
    ready() { return this.samples >= 5; }
  }

  return { detect, classify, borderDark, StaticMask, DEFAULTS, RED, BLUE, WHITE };
});
