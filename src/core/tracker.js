/*
 * Enemy tracker: turns per-frame minimap detections into tracks with
 * "last seen" positions. If champion identities are known (icon matching),
 * tracks are keyed by champion name; otherwise they are anonymous and matched
 * by distance.
 *
 * Stacked icons: in fights, icons sit on top of each other and the detector
 * only sees the top one. A track that disappears right where another icon
 * (enemy or ally) is still visible is treated as "stacked", not missing: it
 * stays visible and follows that icon until it reappears, or until
 * STACK_MAX seconds pass.
 */
const MOVE_PER_SEC = 0.03;   // ~max champion speed in map units per second
const BASE_RADIUS = 0.05;
const STACK_RADIUS = 0.08;   // icons closer than this overlap on the minimap
const STACK_MAX = 12;        // seconds a track may stay hidden under another icon

class EnemyTracker {
  constructor() { this.tracks = []; this.nextId = 1; }

  reset() { this.tracks = []; }

  // dets: enemy detections [{x,y,score,champ?}]; others: ally detections (can cover enemies too)
  update(dets, now, others) {
    const used = new Set();
    // 1) identity matches
    for (const d of dets) {
      if (!d.champ) continue;
      let t = this.tracks.find((t) => t.champ === d.champ);
      if (!t) {
        t = this._nearestFree(d, now, used, true);
        if (t) t.champ = d.champ;
        else t = this._new(d.champ);
      }
      this._see(t, d, now); used.add(t);
    }
    // 2) distance matches for anonymous detections
    for (const d of dets) {
      if (d.champ) continue;
      let t = this._nearestFree(d, now, used, false);
      if (!t) {
        if (this.tracks.length < 5) t = this._new(null);
        else {
          t = this.tracks.filter((x) => !used.has(x)).sort((a, b) => a.lastSeen - b.lastSeen)[0];
          if (!t) continue;
        }
      }
      this._see(t, d, now); used.add(t);
    }
    // 3) unmatched tracks: stacked under another icon, or gone into fog
    const cover = dets.concat(others || []);
    for (const t of this.tracks) {
      if (used.has(t)) continue;
      if (t.visible || t.stacked) {
        const c = nearest(cover, t, STACK_RADIUS);
        const since = t.stacked ? now - t.stackStart : 0;
        if (c && !t.dead && since <= STACK_MAX) {
          if (!t.stacked) { t.stacked = true; t.stackStart = now; }
          t.x = c.x; t.y = c.y; t.lastSeen = now; t.visible = true;
          continue;
        }
      }
      t.visible = false; t.stacked = false;
    }
    return this.tracks;
  }

  // mark a champion dead (from Live Client) so its ghost is cleared
  setDead(champ, dead) {
    const t = this.tracks.find((x) => x.champ === champ);
    if (t) { t.dead = dead; if (dead) { t.visible = false; t.stacked = false; } }
  }

  visible() { return this.tracks.filter((t) => t.visible && !t.dead).map((t) => ({ id: t.id, champ: t.champ, x: t.x, y: t.y, stacked: !!t.stacked })); }

  _new(champ) {
    const t = { id: this.nextId++, champ, x: 0, y: 0, lastSeen: -1, visible: false, stacked: false, dead: false };
    this.tracks.push(t);
    return t;
  }

  _see(t, d, now) {
    t.x = d.x; t.y = d.y; t.lastSeen = now; t.visible = true; t.stacked = false; t.dead = false;
  }

  _nearestFree(d, now, used, anonOnly) {
    let best = null, bestD = Infinity;
    for (const t of this.tracks) {
      if (used.has(t)) continue;
      if (anonOnly && t.champ) continue;
      if (!anonOnly && t.champ && d.champ && t.champ !== d.champ) continue;
      const dt = t.lastSeen < 0 ? 0 : Math.max(0, now - t.lastSeen);
      const r = Math.min(0.6, BASE_RADIUS + MOVE_PER_SEC * dt);
      const dd = Math.hypot(t.x - d.x, t.y - d.y);
      if (dd <= r && dd < bestD) { best = t; bestD = dd; }
    }
    return best;
  }

  ghosts(now, maxAge) {
    return this.tracks
      .filter((t) => !t.visible && !t.dead && t.lastSeen >= 0 && now - t.lastSeen <= maxAge)
      .map((t) => ({ id: t.id, champ: t.champ, x: t.x, y: t.y, age: now - t.lastSeen }));
  }
}

function nearest(list, p, r) {
  let best = null, bd = r;
  for (const c of list) {
    const d = Math.hypot(c.x - p.x, c.y - p.y);
    if (d <= bd) { best = c; bd = d; }
  }
  return best;
}

module.exports = { EnemyTracker, STACK_MAX };
