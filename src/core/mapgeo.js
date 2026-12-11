/*
 * Summoner's Rift geometry in normalised minimap coordinates.
 * (0,0) = top-left, (1,1) = bottom-right. Blue base is bottom-left.
 * All spots are approximations tuned on a 1080p/1440p minimap; edit freely.
 */

const LANES = {
  // paths from blue base to red base; corners are rounded like the real lanes
  // (traced from 1440p minimap snapshots)
  TOP: [[0.08, 0.80], [0.08, 0.22], [0.13, 0.13], [0.22, 0.08], [0.80, 0.08]],
  MID: [[0.22, 0.78], [0.78, 0.22]],
  BOT: [[0.20, 0.92], [0.78, 0.92], [0.87, 0.87], [0.92, 0.78], [0.92, 0.20]],
};
const LANE_BAND = 0.065;   // how far from the lane path a minion can be

// Distance from a point to a lane's path
function laneDistance(lane, p) {
  const path = LANES[lane];
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, ay] = path[i], [bx, by] = path[i + 1];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy)));
  }
  return best;
}

// Which lane a minion dot is on, or null if it isn't on a lane (river glow, jungle icons, bases)
function laneOf(p) {
  if ((p.x < 0.2 && p.y > 0.8) || (p.x > 0.8 && p.y < 0.2)) return null;  // inside a base
  let bestLane = null, bestD = LANE_BAND;
  for (const lane of ['TOP', 'MID', 'BOT']) {
    const d = laneDistance(lane, p);
    if (d < bestD) { bestD = d; bestLane = lane; }
  }
  return bestLane;
}

// Where the outer/inner turrets roughly sit, as lane progress (0 blue base → 1 red base)
const TURRETS = {
  blueOuter: 0.36, blueInner: 0.24, redInner: 0.76, redOuter: 0.64,
};

const OBJECTIVES = {
  dragon: { x: 0.67, y: 0.70, name: 'Dragon', lanes: ['BOT', 'MID'] },
  baron: { x: 0.33, y: 0.30, name: 'Baron', lanes: ['TOP', 'MID'] },
  grubs: { x: 0.33, y: 0.30, name: 'Voidgrubs', lanes: ['TOP', 'MID'] },
  herald: { x: 0.33, y: 0.30, name: 'Herald', lanes: ['TOP', 'MID'] },
};

// Ward spots. side = which team's half the spot is on ('blue'|'red'|'river').
const WARD_SPOTS = [
  { id: 'top-river', name: 'top river bush', x: 0.24, y: 0.22, lanes: ['TOP', 'MID'], side: 'river' },
  { id: 'bot-river', name: 'bot river bush', x: 0.77, y: 0.78, lanes: ['BOT', 'MID'], side: 'river' },
  { id: 'baron-pit', name: 'Baron pit entrance', x: 0.36, y: 0.33, lanes: ['TOP', 'MID'], side: 'river' },
  { id: 'dragon-pit', name: 'Dragon pit entrance', x: 0.64, y: 0.67, lanes: ['BOT', 'MID'], side: 'river' },
  { id: 'blue-top-tri', name: 'top tri-bush', x: 0.16, y: 0.30, lanes: ['TOP'], side: 'blue' },
  { id: 'red-top-tri', name: 'enemy top tri-bush', x: 0.30, y: 0.14, lanes: ['TOP'], side: 'red' },
  { id: 'blue-bot-tri', name: 'bot tri-bush', x: 0.70, y: 0.86, lanes: ['BOT'], side: 'blue' },
  { id: 'red-bot-tri', name: 'enemy bot tri-bush', x: 0.85, y: 0.70, lanes: ['BOT'], side: 'red' },
  { id: 'blue-mid-left', name: 'mid side bush (top side)', x: 0.40, y: 0.48, lanes: ['MID'], side: 'blue' },
  { id: 'blue-mid-right', name: 'mid side bush (bot side)', x: 0.52, y: 0.60, lanes: ['MID'], side: 'blue' },
  { id: 'red-mid-left', name: 'enemy mid bush (top side)', x: 0.48, y: 0.40, lanes: ['MID'], side: 'red' },
  { id: 'red-mid-right', name: 'enemy mid bush (bot side)', x: 0.60, y: 0.52, lanes: ['MID'], side: 'red' },
  { id: 'red-raptors', name: 'enemy raptors entrance', x: 0.55, y: 0.33, lanes: ['MID', 'TOP'], side: 'red' },
  { id: 'blue-raptors', name: 'raptors entrance', x: 0.45, y: 0.67, lanes: ['MID', 'BOT'], side: 'blue' },
];

function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function zoneOf(p) {
  const { x, y } = p;
  if (x < 0.2 && y > 0.8) return 'BLUE_BASE';
  if (x > 0.8 && y < 0.2) return 'RED_BASE';
  const lane = laneOf(p);
  if (lane) return lane;
  if (Math.abs(x - y) < 0.07) return 'RIVER';
  return 'JUNGLE';
}

// Progress of a point along a lane path, 0 = blue base, 1 = red base.
function laneProgress(lane, p) {
  const path = LANES[lane];
  if (!path) return null;
  let total = 0;
  const segs = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    segs.push({ a, b, len, start: total });
    total += len;
  }
  let best = null;
  for (const s of segs) {
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1];
    let t = ((p.x - s.a[0]) * dx + (p.y - s.a[1]) * dy) / (s.len * s.len);
    t = Math.max(0, Math.min(1, t));
    const qx = s.a[0] + t * dx, qy = s.a[1] + t * dy;
    const d = Math.hypot(p.x - qx, p.y - qy);
    if (!best || d < best.d) best = { d, prog: (s.start + t * s.len) / total };
  }
  return best.prog;
}

// Team-relative progress: 0 = my base, 1 = enemy base.
function relProgress(lane, p, myTeam) {
  const pr = laneProgress(lane, p);
  if (pr == null) return null;
  return myTeam === 'CHAOS' ? 1 - pr : pr;
}

// Mirror a blue-side ward spot for a red-side player ("enemy" ↔ "my").
function spotsFor(myTeam) {
  return WARD_SPOTS.map((s) => {
    let own = s.side === 'river' ? 'river' : (s.side === 'blue') === (myTeam !== 'CHAOS') ? 'mine' : 'theirs';
    let name = s.name.replace(/^enemy /, '');
    if (own === 'theirs') name = 'enemy ' + name;
    return Object.assign({}, s, { own, name });
  });
}

module.exports = { laneOf, laneDistance, LANE_BAND, LANES, TURRETS, OBJECTIVES, WARD_SPOTS, zoneOf, laneProgress, relProgress, spotsFor, dist };
