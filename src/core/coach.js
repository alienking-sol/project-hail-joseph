/*
 * Live coach: combines Live Client stats + minimap state into short calls.
 * Kept deliberately quiet: the main job is tracking the enemy jungler.
 * Every threshold lives in CONFIG so it can be tuned.
 */
const { zoneOf, relProgress, spotsFor, dist, OBJECTIVES } = require('./mapgeo');

const CONFIG = {
  showSeconds: 6,
  minGap: 25,             // seconds between any two non-urgent calls
  cooldown: {             // seconds before the same kind of call can repeat
    jungler: 20, spotted: 45, unseen: 75, push: 45, take: 45, group: 120,
  },
  junglerNearRadius: 0.22,
  junglerNearAge: 4,
  spottedFarDist: 0.45,
  unseenAge: 40,
};

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const LANE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot' };
const ZONE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot', RIVER: 'in river', JUNGLE: 'in jungle', BLUE_BASE: 'in base', RED_BASE: 'in base' };

function sideOf(p) { return p.x + p.y < 1 ? 'top side' : 'bot side'; }

class Coach {
  constructor(cfg) {
    this.cfg = Object.assign({}, CONFIG, cfg || {});
    this.cfg.cooldown = Object.assign({}, CONFIG.cooldown, (cfg || {}).cooldown || {});
    this.last = {}; this.current = null; this.lastAny = -1e9; this.prevJgAge = null;
  }

  // st: stats.compute() output; mm: { me:{x,y}|null, visibleEnemies:[{champ,x,y}], ghosts:[{champ,x,y,age}] }
  evaluate(st, mm, now) {
    if (!st) return null;
    const c = this.cfg;
    const cands = [];
    const add = (kind, priority, text, extra) => cands.push(Object.assign({ kind, priority, text }, extra || {}));
    const me = st.me;
    if (me.isDead) { this.current = null; return null; }

    const myPos = mm && mm.me;
    const zone = myPos ? zoneOf(myPos) : null;
    const lane = zone && LANE_NAME[zone] ? zone : me.lane;
    const prog = myPos && lane ? relProgress(lane, myPos, st.myTeam) : null;
    const jg = st.enemyJungler;
    const jgTrack = jg && !jg.isDead && mm ? findTrack(mm, jg.champKey) : null;
    const jgAge = jgTrack ? jgTrack.age : null;           // 0 = visible now
    const justSpotted = jgAge === 0 && (this.prevJgAge == null || this.prevJgAge >= 10);
    this.prevJgAge = jg && !jg.isDead ? jgAge : null;

    // 1. Enemy jungler near me (urgent)
    if (jgTrack && myPos && jgAge <= c.junglerNearAge && dist(jgTrack, myPos) < c.junglerNearRadius) {
      add('jungler', 100, `${jg.champ} near you${jgAge < 1 ? '' : ` (${Math.round(jgAge)}s ago)`}`, { level: 'danger', urgent: true });
    }
    // 2. Jungler just spotted far away → window to play
    if (justSpotted && myPos && dist(jgTrack, myPos) > c.spottedFarDist) {
      const where = ZONE_NAME[zoneOf(jgTrack)] || sideOf(jgTrack);
      add('spotted', 70, `${jg.champ} spotted ${where === 'in jungle' ? sideOf(jgTrack) : where} — safe to push ${LANE_NAME[lane] || 'your lane'}`, { level: 'go' });
    }
    // 3. Jungler unseen a long time while I'm pushed up
    if (jg && !jg.isDead && (jgAge == null ? st.gameTime > 210 : jgAge >= c.unseenAge) && prog != null && prog > 0.6) {
      const spot = pickWard(st.myTeam, lane, prog);
      add('unseen', 60, `${jg.champ} unseen${jgAge == null ? '' : ` ${Math.round(jgAge)}s`} — play safe${spot ? `, ward ${spot.name}` : ''}`, { level: 'warn', spot });
    }
    // 4. Lane opponent dead → push
    if (st.opp && st.opp.isDead && st.opp.respawn >= 12 && lane) {
      add('push', 80, `${st.opp.champ} dead (${Math.round(st.opp.respawn)}s) — push and hit the tower`, { level: 'go' });
    }
    // 5. Objectives
    const obj = st.objectives || {};
    for (const key of ['baron', 'dragon', 'herald', 'grubs']) {
      const o = obj[key];
      if (!o) continue;
      const name = OBJECTIVES[key].name;
      const near = !lane || OBJECTIVES[key].lanes.includes(lane) || me.role === 'JUNGLE' || me.role === 'UTILITY';
      if (o.alive && st.enemiesDead >= 2 && st.enemiesDead > st.alliesDead) {
        add('take', 85, `Take ${name} — ${st.enemiesDead} enemies dead`, { level: 'go', spot: OBJECTIVES[key] });
      } else if (!o.alive && o.in <= 45 && o.in > 5 && near) {
        add('group', 65, `${name} in ${fmt(o.in)} — get there`, { level: 'info', spot: OBJECTIVES[key] });
      }
    }

    // keep the current call on screen; only an urgent call can interrupt it
    if (this.current && now - this.current.at < c.showSeconds) {
      const urgent = cands.find((x) => x.urgent && x.kind !== this.current.kind && this._ready(x, now));
      if (!urgent) return this.current;
    }
    cands.sort((a, b) => b.priority - a.priority);
    const pick = cands.find((x) => this._ready(x, now) && (x.urgent || now - this.lastAny >= c.minGap));
    if (!pick) { this.current = null; return null; }
    pick.at = now;
    this.last[pick.kind] = now;
    if (!pick.urgent) this.lastAny = now;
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
  if (!lane) return null;
  const spots = spotsFor(myTeam).filter((s) => s.lanes.includes(lane));
  const prefer = prog > 0.6 ? ['theirs', 'river'] : ['river', 'mine'];
  for (const p of prefer) {
    const s = spots.find((x) => x.own === p);
    if (s) return s;
  }
  return spots[0] || null;
}

module.exports = { Coach, CONFIG, pickWard, fmt };
