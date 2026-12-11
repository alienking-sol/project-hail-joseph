/*
 * Wave state per lane from minion dots on the minimap.
 * Progress is team-relative: 0 = my base, 1 = enemy base.
 */
const { zoneOf, relProgress } = require('./mapgeo');

function laneOfDot(p) {
  const z = zoneOf(p);
  return z === 'TOP' || z === 'MID' || z === 'BOT' ? z : null;
}

function waveStates(det, myTeam) {
  const out = {};
  for (const lane of ['TOP', 'MID', 'BOT']) out[lane] = { lane, ally: [], enemy: [] };
  for (const m of det.allyMinions || []) {
    const l = laneOfDot(m); if (l) out[l].ally.push(relProgress(l, m, myTeam));
  }
  for (const m of det.enemyMinions || []) {
    const l = laneOfDot(m); if (l) out[l].enemy.push(relProgress(l, m, myTeam));
  }
  for (const lane of Object.keys(out)) {
    const w = out[lane];
    const a = w.ally, e = w.enemy;
    w.allyCount = a.length; w.enemyCount = e.length;
    w.allyFront = a.length ? Math.max(...a) : null;
    w.enemyFront = e.length ? Math.min(...e) : null;
    if (a.length && e.length) w.clash = (w.allyFront + w.enemyFront) / 2;
    else if (a.length) w.clash = w.allyFront;
    else if (e.length) w.clash = w.enemyFront;
    else w.clash = null;
    // direction: who's winning the wave
    const diff = w.allyCount - w.enemyCount;
    if (w.clash == null) w.state = 'unknown';
    else if (w.clash >= 0.62 && w.allyCount >= 2 && w.enemyCount <= 2) w.state = 'crashing';    // our wave hitting their tower
    else if (w.clash <= 0.38 && w.enemyCount >= 2 && w.allyCount <= 2) w.state = 'crashed-on-us';
    else if (diff >= 3) w.state = 'pushing';      // our wave bigger, moving toward them
    else if (diff <= -3) w.state = 'pushed';      // their wave bigger, moving toward us
    else w.state = 'even';
    delete w.ally; delete w.enemy;
  }
  return out;
}

module.exports = { waveStates, laneOfDot };
