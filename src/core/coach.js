/*
 * Live coach: combines Live Client stats + minimap state into short calls.
 * Pure rules for v1 — every threshold lives in CONFIG so it can be tuned.
 */
const { zoneOf, relProgress, spotsFor, dist, OBJECTIVES } = require('./mapgeo');

const CONFIG = {
  showSeconds: 7,
  cooldown: {            // seconds before the same kind of call can repeat
    danger: 12, jungler: 15, lowhp: 25, push: 30, group: 30, take: 25,
    slowpush: 45, reset: 45, hold: 40, ward: 60, cs: 120,
  },
  lowHpPct: 0.3,
  resetGold: 1300,
  wardIfJunglerUnseen: 30,
  dangerMissing: 3,
  junglerNearRadius: 0.22,
  junglerNearAge: 8,
};

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const LANE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot' };

class Coach {
  constructor(cfg) { this.cfg = Object.assign({}, CONFIG, cfg || {}); this.last = {}; this.current = null; }

  // st: stats.compute() output; mm: { me:{x,y}|null, waves, visibleEnemies:[{champ,x,y}], ghosts:[{champ,x,y,age}] }
  evaluate(st, mm, now) {
    if (!st) return null;
    const c = this.cfg;
    const cands = [];
    const add = (kind, priority, text, extra) => cands.push(Object.assign({ kind, priority, text }, extra || {}));
    const me = st.me;
    if (me.isDead) { this.current = null; return null; }

    const myPos = mm && mm.me;
    const zone = myPos ? zoneOf(myPos) : null;
    const lane = zone && ['TOP', 'MID', 'BOT'].includes(zone) ? zone : me.lane;
    const prog = myPos && lane ? relProgress(lane, myPos, st.myTeam) : null;
    const wave = mm && mm.waves && lane ? mm.waves[lane] : null;
    const enemiesAlive = 5 - st.enemiesDead;
    const visible = mm ? mm.visibleEnemies.length : 0;
    const missing = mm ? Math.max(0, enemiesAlive - visible) : 0;
    const jg = st.enemyJungler;
    const jgTrack = jg && mm ? findTrack(mm, jg.champKey) : null;
    const jgAge = jgTrack ? jgTrack.age : null;           // 0 if visible
    const ln = LANE_NAME[lane] || 'your lane';

    // 1. Danger: overextended with many enemies missing
    if (mm && prog != null && prog > 0.55 && ['TOP', 'BOT'].includes(lane) && missing >= c.dangerMissing) {
      add('danger', 100, `Back off — ${missing} enemies missing`, { level: 'danger' });
    }
    // 2. Enemy jungler seen near me
    if (jg && !jg.isDead && jgTrack && myPos && jgAge <= c.junglerNearAge && dist(jgTrack, myPos) < c.junglerNearRadius) {
      add('jungler', 95, `${jg.champ} near you (${jgAge < 1 ? 'now' : Math.round(jgAge) + 's ago'})`, { level: 'danger' });
    }
    // 3. Low HP
    if (me.hpPct < c.lowHpPct) {
      const shove = wave && (wave.state === 'pushing' || wave.state === 'even');
      add('lowhp', 90, shove ? 'Low HP — shove the wave, then back' : 'Low HP — back now', { level: 'warn' });
    }
    // 4. Lane opponent dead → push
    if (st.opp && st.opp.isDead && st.opp.respawn >= 10 && lane) {
      add('push', 80, `Push ${ln} — ${st.opp.champ} dead (${Math.round(st.opp.respawn)}s). Hit the tower`, { level: 'go' });
    } else if (st.enemiesDead >= 2 && lane && st.alliesDead <= st.enemiesDead - 2) {
      add('push', 70, `${st.enemiesDead} enemies dead — push ${ln} and take plates`, { level: 'go' });
    }
    // 5. Objectives
    const obj = st.objectives || {};
    for (const key of ['baron', 'dragon', 'herald', 'grubs']) {
      const o = obj[key];
      if (!o) continue;
      const name = OBJECTIVES[key].name;
      const near = !lane || OBJECTIVES[key].lanes.includes(lane) || me.role === 'JUNGLE' || me.role === 'UTILITY';
      if (o.alive && st.enemiesDead >= 2 && st.enemiesDead > st.alliesDead) {
        add('take', 85, `Take ${name} now — ${st.enemiesDead} enemies dead`, { level: 'go', spot: OBJECTIVES[key] });
      } else if (!o.alive && o.in <= 60 && near) {
        add('group', 75, `Group for ${name} — spawns in ${fmt(o.in)}`, { level: 'info', spot: OBJECTIVES[key] });
      } else if (!o.alive && o.in > 60 && o.in <= 120 && near && wave && wave.state !== 'crashed-on-us') {
        add('slowpush', 60, `Slow push ${ln} — ${name} in ${fmt(o.in)}`, { level: 'info' });
      }
    }
    // 6. Reset with gold
    if (me.gold >= c.resetGold && wave && ['pushing', 'even', 'crashing'].includes(wave.state)) {
      add('reset', 55, wave.state === 'crashing' ? `Wave crashing — back now (${me.gold}g)` : `Shove into tower, then back (${me.gold}g)`, { level: 'info' });
    }
    // 7. Wave coming to me
    if (wave && (wave.state === 'pushed' || wave.state === 'crashed-on-us') && (jgAge == null || jgAge > 15)) {
      add('hold', 40, `Wave pushing to you — farm under tower, don't step up`, { level: 'info' });
    }
    // 8. Ward
    if (lane && (jgAge == null || jgAge >= c.wardIfJunglerUnseen) && prog != null && prog > 0.4) {
      const spot = pickWard(st.myTeam, lane, prog);
      if (spot) add('ward', 35, `Ward ${spot.name}${jg ? ` — ${jg.champ} unseen ${jgAge == null ? '' : Math.round(jgAge) + 's'}` : ''}`, { level: 'info', spot });
    }
    // 9. CS
    if (st.gameTime > 300 && me.role !== 'UTILITY' && me.csPerMin < me.csTarget - 1) {
      add('cs', 20, `CS ${me.cs} vs ${me.csTargetNow} target — focus last hits`, { level: 'info' });
    }

    // choose
    if (this.current && now - this.current.at < c.showSeconds) {
      const better = cands.find((x) => x.priority >= 90 && x.priority > this.current.priority && this._ready(x, now));
      if (!better) return this.current;
    }
    cands.sort((a, b) => b.priority - a.priority);
    const pick = cands.find((x) => this._ready(x, now));
    if (!pick) { this.current = null; return null; }
    pick.at = now;
    this.last[pick.kind] = now;
    this.current = pick;
    return pick;
  }

  _ready(x, now) {
    const cd = this.cfg.cooldown[x.kind] || 30;
    return this.last[x.kind] == null || now - this.last[x.kind] >= cd;
  }
}

function findTrack(mm, champKey) {
  const v = mm.visibleEnemies.find((e) => e.champ === champKey);
  if (v) return { x: v.x, y: v.y, age: 0 };
  const g = mm.ghosts.find((e) => e.champ === champKey);
  return g ? { x: g.x, y: g.y, age: g.age } : null;
}

function pickWard(myTeam, lane, prog) {
  const spots = spotsFor(myTeam).filter((s) => s.lanes.includes(lane));
  // pushed up → ward deeper (river/their side); otherwise river/own side
  const prefer = prog > 0.6 ? ['theirs', 'river'] : ['river', 'mine'];
  for (const p of prefer) {
    const s = spots.find((x) => x.own === p);
    if (s) return s;
  }
  return spots[0] || null;
}

module.exports = { Coach, CONFIG, pickWard, fmt };
