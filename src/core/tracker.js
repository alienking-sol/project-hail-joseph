/*
 * Enemy tracker: turns per-frame minimap detections into tracks with
 * "last seen" positions. If champion identities are known (icon matching),
 * tracks are keyed by champion name; otherwise they are anonymous and matched
 * by distance.
 */
const MOVE_PER_SEC = 0.03;   // ~max champion speed in map units per second
const BASE_RADIUS = 0.05;

class EnemyTracker {
  constructor() { this.tracks = []; this.nextId = 1; }

  reset() { this.tracks = []; }

  // dets: [{x,y,score,champ?}], now: seconds (game time or wall time)
  update(dets, now) {
    const used = new Set();
    // 1) identity matches
    for (const d of dets) {
      if (!d.champ) continue;
      let t = this.tracks.find((t) => t.champ === d.champ);
      if (!t) {
        // adopt an anonymous track nearby, else create
        t = this._nearestFree(d, now, used, true);
        if (t) t.champ = d.champ;
        else { t = this._new(d.champ); }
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
          // reuse the stalest unused track
          t = this.tracks.filter((x) => !used.has(x)).sort((a, b) => a.lastSeen - b.lastSeen)[0];
          if (!t) continue;
        }
      }
      this._see(t, d, now); used.add(t);
    }
    for (const t of this.tracks) if (!used.has(t)) t.visible = false;
    return this.tracks;
  }

  // mark a champion dead (from Live Client) so its ghost is cleared
  setDead(champ, dead) {
    const t = this.tracks.find((x) => x.champ === champ);
    if (t) t.dead = dead;
  }

  _new(champ) {
    const t = { id: this.nextId++, champ, x: 0, y: 0, lastSeen: -1, visible: false, dead: false };
    this.tracks.push(t);
    return t;
  }

  _see(t, d, now) {
    t.x = d.x; t.y = d.y; t.lastSeen = now; t.visible = true; t.dead = false;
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

module.exports = { EnemyTracker };
