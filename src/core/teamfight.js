/*
 * Teamfight windows from live data. A fight is "forming" when you (your actual icon)
 * have 2+ allies near you and 3+ enemies are shown close by, or when 3+ enemies and
 * 2+ allies are converging on a live objective. The call then names the one thing
 * that decides it, in this order (the order guides teach: numbers first, then gold,
 * then the threat you can't see):
 *   1. numbers: who has more champions alive, and for how long
 *   2. gold: team item-gold difference
 *   3. a fed enemy or a big engager that isn't shown on the map (a flank)
 * Plus: lost-fight and enemy-carry-dead windows after a fight.
 */
const { dist, OBJECTIVES } = require('./mapgeo');
const { HIGH_CC } = require('./itembuild');

const k = (g) => (Math.abs(g) >= 1000 ? `${(Math.abs(g) / 1000).toFixed(1)}k` : `${Math.round(Math.abs(g))}`);

function fedEnemy(enemies) {
  if (!enemies.length) return null;
  const avg = enemies.reduce((a, e) => a + (e.itemGold || 0), 0) / enemies.length;
  let best = null, bestScore = 0;
  for (const e of enemies) {
    if (e.role === 'UTILITY') continue;
    const sc = ((e.kills || 0) - (e.deaths || 0)) * 250 + ((e.itemGold || 0) - avg);
    if (sc >= 1500 && sc > bestScore) { best = e; bestScore = sc; }
  }
  return best;
}

function teamfightCalls(ctx) {
  const { st, mm, myPos, laning, t } = ctx;
  const out = [];
  const enemies = st.enemies || [], allies = st.allies || [];
  const eAlive = enemies.filter((e) => !e.isDead), aAlive = allies.filter((a) => !a.isDead);
  const visible = (mm && mm.visibleEnemies) || [];
  const shown = (e) => visible.some((v) => v.champ === e.champKey && !v.inferred);   // a guessed position doesn't count
  const fed = fedEnemy(enemies);

  // ---- a fight is forming ----
  let where = null;
  if (mm && myPos) {
    const alliesNear = (mm.allies || []).filter((a) => dist(a, myPos) < 0.15 && dist(a, myPos) > 0.01).length;
    const enemiesNear = visible.filter((v) => dist(v, myPos) < 0.25).length;
    if (alliesNear >= 2 && enemiesNear >= 3) where = 'here';
  }
  if (!where && mm) {
    for (const key of ['baron', 'dragon', 'herald', 'grubs']) {
      const o = (st.objectives || {})[key];
      if (!o || (!o.alive && o.in > 30)) continue;
      const spot = OBJECTIVES[key];
      const en = visible.filter((v) => dist(v, spot) < 0.22).length;
      const al = (mm.allies || []).filter((a) => dist(a, spot) < 0.22).length;
      if (en >= 3 && al >= 2) { where = spot.name; break; }
    }
  }
  if (where && !laning && t >= 600) {
    const at = where === 'here' ? 'Fight forming' : `Fight forming at ${where}`;
    const diff = aAlive.length - eAlive.length;
    const deadE = enemies.filter((e) => e.isDead), deadA = allies.filter((a) => a.isDead);
    const missingEngager = eAlive.find((e) => HIGH_CC.has(e.champKey) && !shown(e) && ['TOP', 'JUNGLE', 'UTILITY'].includes(e.role));
    let text = null, level = 'info';
    const eBack = deadE.length ? Math.min(...deadE.map((e) => e.respawn || 0)) : 0;
    const aBack = deadA.length ? Math.min(...deadA.map((a) => a.respawn || 0)) : 0;
    // a numbers edge only counts if it lasts long enough to fight with (8s+)
    if (diff >= 1 && eBack >= 8) { text = `${at}: ${aAlive.length}v${eAlive.length}, ${Math.round(Math.min(...deadE.map((e) => e.respawn || 0)))}s before they're back — numbers advantage`; level = 'go'; }
    else if (diff <= -1 && aBack >= 8) { text = `${at}: ${aAlive.length}v${eAlive.length} for ${Math.round(Math.min(...deadA.map((a) => a.respawn || 0)))}s — numbers disadvantage`; level = 'warn'; }
    else if (Math.abs(st.teamGoldDiff || 0) >= 2500) {
      const ahead = st.teamGoldDiff > 0;
      text = `${at}: your team is ${k(st.teamGoldDiff)} gold ${ahead ? 'ahead — the 5v5 favours you' : 'behind — the 5v5 favours them'}`;
      level = ahead ? 'go' : 'warn';
    } else if (fed && !fed.isDead && !shown(fed)) { text = `${at}: fed ${fed.champ} isn't shown — expect a flank`; level = 'warn'; }
    else if (missingEngager) { text = `${at}: ${missingEngager.champ} isn't shown — watch for the engage`; level = 'warn'; }
    if (text) out.push({ kind: 'fight', priority: 83, text, level });
  }

  // ---- after a fight ----
  if (!laning) {
    const deadA = allies.filter((a) => a.isDead), deadE = enemies.filter((e) => e.isDead);
    if (deadA.length >= 3 && deadA.length - deadE.length >= 2) {
      const back = Math.round(Math.min(...deadA.map((a) => a.respawn || 0)));
      if (back >= 12) out.push({ kind: 'lostfight', priority: 86, text: `${deadA.length} of your team dead for ${back}s — towers and objectives are exposed, fights favour them`, level: 'danger' });
    }
    if (fed && fed.isDead && (fed.respawn || 0) >= 15 && deadE.length < 2) {
      out.push({ kind: 'carrydead', priority: 80, text: `Fed ${fed.champ} dead for ${Math.round(fed.respawn)}s — fight window`, level: 'go' });
    }
  }
  return out;
}

module.exports = { teamfightCalls, fedEnemy };
