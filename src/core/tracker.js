/*
 * Enemy tracker: per-frame minimap detections → stable tracks with
 * "last seen" positions.
 *
 * Matching is by position first (a champion can only move so far between
 * frames), identity second. Icon recognition is noisy for look-alike icons
 * (e.g. Vel'Koz vs Veigar), so a track only takes a champion name after
 * several consistent votes, and a single frame can't relabel it.
 *
 * Stacked icons: a track that vanishes right where another icon is still
 * visible is "stacked" (hidden underneath), not missing, for up to STACK_MAX s.
 *
 * Ghosts (last-seen markers) are hidden when a visible enemy icon is standing
 * on top of them — that's almost always the same champion, re-detected.
 */
const MOVE_PER_SEC = 0.03;   // ~max champion speed in map units per second
const BASE_RADIUS = 0.05;
const STACK_RADIUS = 0.08;
const STACK_MAX = 12;
const GHOST_CLEAR_RADIUS = 0.07;
const VOTES_KEEP = 8;        // identity votes remembered per track
const VOTES_NEED = 3;        // votes needed before a name sticks
const NAME_PENALTY = 0.08;   // extra "distance" for matching a det to a track with a different name

class EnemyTracker {
  constructor() { this.tracks = []; this.nextId = 1; }

  reset() { this.tracks = []; }

  update(dets, now, others) {
    const used = new Set();
    const pairs = [];
    dets.forEach((d, i) => {
      for (const t of this.tracks) {
        if (t.dead) continue;
        const dt = t.lastSeen < 0 ? 0 : Math.max(0, now - t.lastSeen);
        const reach = Math.min(0.7, BASE_RADIUS + MOVE_PER_SEC * dt);
        const dd = Math.hypot(t.x - d.x, t.y - d.y);
        if (dd > reach && t.lastSeen >= 0) continue;
        let cost = dd;
        if (d.champ && t.champ) cost += d.champ === t.champ ? -0.03 : NAME_PENALTY;
        if (t.stacked) cost += 0.03;                // a hidden-under-icon guess loses ties
        else if (t.visible) cost -= 0.02;           // prefer continuing a visible track
        pairs.push({ i, t, cost });
      }
    });
    pairs.sort((a, b) => a.cost - b.cost);
    const doneDet = new Set();
    for (const p of pairs) {
      if (doneDet.has(p.i) || used.has(p.t)) continue;
      this._see(p.t, dets[p.i], now); used.add(p.t); doneDet.add(p.i);
    }
    // unmatched detections → named hidden track (recall/teleport), else new, else stalest hidden track
    dets.forEach((d, i) => {
      if (doneDet.has(i)) return;
      let t = d.champ ? this.tracks.find((x) => !used.has(x) && x.champ === d.champ && !x.visible) : null;
      if (!t && this.tracks.length < 5) t = this._new();
      if (!t) t = this.tracks.filter((x) => !used.has(x) && !x.visible).sort((a, b) => a.lastSeen - b.lastSeen)[0];
      if (!t) return;
      this._see(t, d, now); used.add(t);
    });
    // unmatched tracks: stacked under another icon, or gone into fog
    const cover = dets.concat(others || []);
    for (const t of this.tracks) {
      if (used.has(t)) continue;
      if ((t.visible || t.stacked) && !t.dead) {
        const c = nearest(cover, t, STACK_RADIUS);
        const since = t.stacked ? now - t.stackStart : 0;
        if (c && since <= STACK_MAX) {
          if (!t.stacked) { t.stacked = true; t.stackStart = now; }
          t.x = c.x; t.y = c.y; t.lastSeen = now; t.visible = true;
          continue;
        }
      }
      t.visible = false; t.stacked = false;
    }
    return this.tracks;
  }

  setDead(champ, dead) {
    const t = this.tracks.find((x) => x.champ === champ);
    if (t) { t.dead = dead; if (dead) { t.visible = false; t.stacked = false; } }
  }

  visible() {
    return this.tracks.filter((t) => t.visible && !t.dead).map((t) => ({ id: t.id, champ: t.champ, x: t.x, y: t.y, stacked: !!t.stacked }));
  }

  ghosts(now, maxAge) {
    const vis = this.tracks.filter((t) => t.visible && !t.dead);
    return this.tracks
      .filter((t) => !t.visible && !t.dead && t.lastSeen >= 0 && now - t.lastSeen <= maxAge)
      .filter((t) => !vis.some((v) => Math.hypot(v.x - t.x, v.y - t.y) < GHOST_CLEAR_RADIUS))
      .map((t) => ({ id: t.id, champ: t.champ, x: t.x, y: t.y, age: now - t.lastSeen }));
  }

  _new() {
    const t = { id: this.nextId++, champ: null, votes: [], x: 0, y: 0, lastSeen: -1, visible: false, stacked: false, dead: false };
    this.tracks.push(t);
    return t;
  }

  _see(t, d, now) {
    t.x = d.x; t.y = d.y; t.lastSeen = now; t.visible = true; t.stacked = false;
    if (d.champ) {
      t.votes.push(d.champ);
      if (t.votes.length > VOTES_KEEP) t.votes.shift();
      const counts = {};
      for (const v of t.votes) counts[v] = (counts[v] || 0) + 1;
      const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
      const [best, n] = sorted[0];
      const second = sorted[1] ? sorted[1][1] : 0;
      if (n >= VOTES_NEED && n - second >= 2 && best !== t.champ) {
        // a name can only live on one track
        for (const o of this.tracks) if (o !== t && o.champ === best) { o.champ = null; o.votes = o.votes.filter((v) => v !== best); }
        t.champ = best;
        t.dead = false;
      }
    }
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
