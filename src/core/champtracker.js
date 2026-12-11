/*
 * Champion tracker: one slot per enemy champion (the roster comes from the
 * Live Client), so each enemy owns exactly one last-seen marker.
 *
 * Every frame, minimap detections are assigned to champions by an optimal
 * assignment that weighs two things:
 *   - appearance: how well the icon matches each champion's portrait
 *   - movement:   a champion can only have moved so far since it was last seen
 * A marker therefore only moves when that champion is actually seen again,
 * and only disappears when the champion is seen or confirmed dead. Names
 * can't leak between enemies, and markers can't be "borrowed" by another icon.
 */
const MOVE_PER_SEC = 0.035;     // a fast champion crosses ~3.5% of the map per second
const BASE_REACH = 0.04;
const SKIP_COST = 0.6;          // leaving a detection unassigned (false positive) costs this much
const HOLD = 0.8;               // seconds a missed detection is still treated as visible (detector flicker)
const STACK_RADIUS = 0.08;      // icons closer than this overlap on the minimap
const STACK_MAX = 12;           // seconds a champion may be hidden under another icon
const FOUNTAIN = { ORDER: { x: 0.05, y: 0.95 }, CHAOS: { x: 0.95, y: 0.05 } };
// Re-spotting a champion who was in the fog needs a clear icon match (measured on
// Foster's games: correct matches have median cost 0.35; a partly covered icon
// scores ~0.8 for everyone). Two frames in a row must agree.
const REACQ_MAX_COST = 0.65;
const REACQ_MARGIN = 0.12;
const REACQ_CONFIRM = 0.7;       // seconds within which the second agreeing frame must arrive

class ChampionTracker {
  constructor() { this.slots = []; this.rosterKey = ''; this.enemyTeam = 'CHAOS'; }

  // keys: the five enemy champion keys; enemyTeam: 'ORDER' | 'CHAOS'
  setRoster(keys, enemyTeam) {
    const k = keys.slice().sort().join(',');
    if (enemyTeam) this.enemyTeam = enemyTeam;
    if (k === this.rosterKey) return;
    this.rosterKey = k;
    this.slots = keys.map((champ) => ({ champ, x: 0, y: 0, vx: 0, vy: 0, pending: null, lastSeen: -1, lastMatched: -1e9, visible: false, stacked: false, stackStart: 0, dead: false }));
  }

  ready() { return this.slots.length > 0; }

  reset() { this.slots = []; this.rosterKey = ''; }

  setDead(champ, dead, now) {
    const s = this.slots.find((x) => x.champ === champ);
    if (!s) return;
    if (dead && !s.dead) { s.dead = true; s.visible = false; s.stacked = false; }
    else if (!dead && s.dead) {
      // respawned: we know they're in their fountain right now
      s.dead = false;
      const f = FOUNTAIN[this.enemyTeam] || FOUNTAIN.CHAOS;
      s.x = f.x; s.y = f.y; s.lastSeen = now != null ? now : s.lastSeen; s.visible = false;
    }
  }

  // Is this detection a clear sighting of champion s?
  clearMatch(d, s) {
    if (!d.costs || d.costs[s.champ] == null) return false;
    const mine = d.costs[s.champ];
    const others = Object.entries(d.costs).filter(([k]) => k !== s.champ).map(([, v]) => v);
    const second = others.length ? Math.min(...others) : Infinity;
    return mine <= REACQ_MAX_COST && second - mine >= REACQ_MARGIN;
  }

  cost(d, s, now) {
    const tracking = s.visible || s.stacked;
    // a champion in the fog (or never seen) can only be picked up by a clear icon match
    if (!tracking && !this.clearMatch(d, s)) return Infinity;
    // appearance, relative to this icon's best match so a blurry frame doesn't punish everyone
    let app = 0.35;
    if (d.costs && d.costs[s.champ] != null) {
      const best = Math.min(...Object.values(d.costs));
      app = (d.costs[s.champ] - best) * 1.2 + d.costs[s.champ] * 0.15;
    }
    // movement
    let move = 0.1;
    if (s.lastSeen >= 0) {
      const dt = Math.max(0, now - s.lastSeen);
      const reach = Math.min(1, BASE_REACH + MOVE_PER_SEC * dt);
      // short gaps: expect them to keep moving the way they were going
      const k = s.visible && dt < 2 ? dt : 0;
      const dist = Math.hypot(d.x - (s.x + s.vx * k), d.y - (s.y + s.vy * k));
      move = dist <= reach ? 0.25 * (dist / reach) : 0.25 + 3 * (dist - reach);
      if ((s.visible || s.stacked) && dist < 0.05) move -= 0.15;      // continuing a visible track
    }
    return app + move;
  }

  // optimal assignment of detections to champions (each det → one champion or none)
  assign(dets, now) {
    const live = this.slots.map((s, j) => j).filter((j) => !this.slots[j].dead);
    const C = dets.map((d) => live.map((j) => this.cost(d, this.slots[j], now)));
    const INF = 1e9;
    for (const row of C) for (let k = 0; k < row.length; k++) if (!Number.isFinite(row[k])) row[k] = INF;
    const memo = new Map();
    const solve = (i, mask) => {
      if (i === dets.length) return { total: 0, pick: [] };
      const key = i * 64 + mask;
      if (memo.has(key)) return memo.get(key);
      let best = solve(i + 1, mask);
      best = { total: best.total + SKIP_COST, pick: [-1].concat(best.pick) };
      for (let k = 0; k < live.length; k++) {
        if (mask & (1 << k)) continue;
        const rest = solve(i + 1, mask | (1 << k));
        const total = C[i][k] + rest.total;
        if (total < best.total) best = { total, pick: [live[k]].concat(rest.pick) };
      }
      memo.set(key, best);
      return best;
    };
    return solve(0, 0).pick;
  }

  update(dets, now, allies) {
    dets = dets.slice(0, 8);
    const pick = this.assign(dets, now);
    const matched = new Set();
    pick.forEach((j, i) => {
      if (j < 0) return;
      const s = this.slots[j], d = dets[i];
      // coming back from the fog: wait for a second agreeing frame
      if (!s.visible && !s.stacked) {
        const p = s.pending;
        if (!p || now - p.t > REACQ_CONFIRM || Math.hypot(p.x - d.x, p.y - d.y) > 0.06) { s.pending = { x: d.x, y: d.y, t: now }; return; }
        s.pending = null;
      }
      const dt = now - s.lastMatched;
      if (s.visible && !s.stacked && dt > 0 && dt < 1.5) {
        const a = 0.5;   // smoothed velocity
        s.vx = s.vx * (1 - a) + ((d.x - s.x) / dt) * a;
        s.vy = s.vy * (1 - a) + ((d.y - s.y) / dt) * a;
      } else { s.vx = 0; s.vy = 0; }
      s.x = d.x; s.y = d.y; s.lastSeen = now; s.lastMatched = now; s.visible = true; s.stacked = false;
      matched.add(j);
    });
    const cover = dets.concat(allies || []);
    this.slots.forEach((s, j) => {
      if (matched.has(j) || s.dead) return;
      if (!s.visible && !s.stacked) return;
      if (now - s.lastMatched <= HOLD) { s.lastSeen = now; return; }                  // detector flicker
      const near = cover.some((c) => Math.hypot(c.x - s.x, c.y - s.y) < STACK_RADIUS);
      if (near && (!s.stacked || now - s.stackStart <= STACK_MAX)) {                // hidden under another icon
        if (!s.stacked) { s.stacked = true; s.stackStart = now; }
        s.lastSeen = now; s.visible = true;
        return;
      }
      s.visible = false; s.stacked = false;                                         // gone into fog: marker stays here
    });
  }

  visible() {
    return this.slots.filter((s) => s.visible && !s.dead).map((s) => ({ champ: s.champ, x: s.x, y: s.y, stacked: s.stacked }));
  }

  ghosts(now, maxAge) {
    return this.slots
      .filter((s) => !s.visible && !s.dead && s.lastSeen >= 0 && now - s.lastSeen <= maxAge)
      .map((s) => ({ champ: s.champ, x: s.x, y: s.y, age: Math.max(0, now - s.lastSeen) }));
  }
}

module.exports = { ChampionTracker, FOUNTAIN };
