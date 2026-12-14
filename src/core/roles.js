/*
 * Role-specific coaching windows. Each function looks at the same inputs as the
 * coach (Live Client stats + minimap) and returns candidate calls; the coach
 * picks at most one under its shared budget, so adding roles never adds noise.
 *
 * All calls name a window the data shows ("gank window", "roam window"),
 * they don't order the player around (Riot policy: highlight, don't dictate).
 */
const { zoneOf, relProgress, dist, OBJECTIVES } = require('./mapgeo');

const LANE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot' };
const LANE_ROLE = { TOP: 'TOP', MID: 'MIDDLE', BOT: 'BOTTOM' };
function side(p) { return p.x + p.y < 1 ? 'top side' : 'bot side'; }
function where(p) {
  const z = zoneOf(p);
  if (LANE_NAME[z]) return LANE_NAME[z];
  if (z === 'RIVER') return `${side(p).replace(' side', '')}-side river`;
  if (z === 'JUNGLE') return `${side(p)} jungle`;
  return 'in base';
}

// Enemy laner of a lane, where we last saw them, and whether they're on our half.
function laneTarget(ctx, lane) {
  const { st, mm } = ctx;
  const role = LANE_ROLE[lane];
  const e = (st.enemies || []).find((x) => x.role === role && !x.isDead);
  if (!e) return null;
  const v = (mm.visibleEnemies || []).find((x) => x.champ === e.champKey && !x.inferred && !(x.age > 2));
  if (!v) return null;
  const prog = relProgress(lane, v, st.myTeam);
  const wave = mm.waves && mm.waves[lane];
  const ws = wave ? wave.state : 'unknown';
  // overextended: standing on our half of the lane, or their wave is pushing into our tower
  const over = (prog != null && prog < 0.45) || ws === 'pushed' || ws === 'crashed-on-us';
  const allyAlive = (st.allies || []).some((a) => a.role === role && !a.isDead);
  return over && allyAlive && zoneOf(v) === lane ? { enemy: e, pos: v, lane } : null;
}

// Enemy jungler seen recently and far from a point (so a play there is safer)
function jgFarFrom(ctx, p, maxAge, minDist) {
  const t = ctx.jgTrack;
  return !!(t && !t.inferred && t.age <= maxAge && dist(t, p) >= minDist);
}

function jungleCalls(ctx) {
  const { st, mm, myPos, laning, t } = ctx;
  const out = [];
  const jg = st.enemyJungler;
  if (!mm || !myPos) return out;
  // gank window: enemy laner overextended and their jungler shown far away
  if (laning && t >= 150) {
    for (const lane of ['TOP', 'MID', 'BOT']) {
      const tgt = laneTarget(ctx, lane);
      if (!tgt) continue;
      const known = jg && !jg.isDead ? jgFarFrom(ctx, tgt.pos, 15, 0.45) : true;
      if (!known || dist(myPos, tgt.pos) > 0.6) continue;
      const jgNote = jg && !jg.isDead ? `, ${jg.champ} shown ${where(ctx.jgTrack)}` : '';
      out.push({ kind: 'gank', priority: 71, text: `${tgt.enemy.champ} pushed up ${LANE_NAME[lane]}${jgNote} — gank ${LANE_NAME[lane]} now, or keep farming`, level: 'go', spot: tgt.pos });
      break;
    }
  }
  // objective window: their jungler just shown far from an objective that's up and close to you
  if (jg && !jg.isDead && ctx.jgTrack && !ctx.jgTrack.inferred && ctx.jgTrack.age <= 3) {
    for (const key of ['dragon', 'grubs', 'herald', 'baron']) {
      const o = (st.objectives || {})[key];
      if (!o || !o.alive) continue;
      const spot = OBJECTIVES[key];
      if (dist(myPos, spot) <= 0.3 && dist(ctx.jgTrack, spot) >= 0.5) {
        out.push({ kind: 'jgobj', priority: 73, text: `${jg.champ} shown ${where(ctx.jgTrack)} — start ${spot.name} now, or take their camps`, level: 'go', spot });
        break;
      }
    }
  }
  // scuttle reminder, once
  if (t >= 160 && t <= 172) out.push({ kind: 'scuttle', priority: 48, text: 'Scuttles spawn at 2:55 — the side with lane priority is the safer contest', level: 'info', onceKey: 'scuttle' });
  return out;
}

// Mid and support: roam windows when your own wave is crashed into their tower.
function roamCalls(ctx) {
  const { st, mm, me, laning, myWave } = ctx;
  const out = [];
  if (!laning || !mm || !myWave || myWave.state !== 'crashing') return out;
  if (!ctx.zone || ctx.zone !== me.lane) return out;   // you have to be in your lane to leave it
  const targets = me.role === 'MIDDLE' ? ['TOP', 'BOT'] : me.role === 'UTILITY' ? ['MID'] : [];
  for (const lane of targets) {
    const tgt = laneTarget(ctx, lane);
    if (!tgt) continue;
    const jg = st.enemyJungler;
    if (jg && !jg.isDead && !jgFarFrom(ctx, tgt.pos, 20, 0.35)) continue;
    out.push({ kind: 'roam', priority: 68, text: `Wave crashed, ${tgt.enemy.champ} pushed up ${LANE_NAME[lane]} — roam ${LANE_NAME[lane]}, or ward and plate`, level: 'go', spot: tgt.pos });
    break;
  }
  return out;
}

// Support and jungle: control ward check while shopping in base
function visionCalls(ctx) {
  const { st, me, zone } = ctx;
  const myBase = st.myTeam === 'CHAOS' ? 'RED_BASE' : 'BLUE_BASE';
  if (!['UTILITY', 'JUNGLE'].includes(me.role) || zone !== myBase || me.hasControlWard || me.gold < 75 || st.gameTime < 240) return [];
  return [{ kind: 'controlward', priority: 46, text: 'No control ward — buy one before you leave base', level: 'info' }];
}

module.exports = { jungleCalls, roamCalls, visionCalls, laneTarget };
