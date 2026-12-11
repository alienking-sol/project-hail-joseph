/*
 * Live coach: combines Live Client stats + minimap state into short calls.
 * Kept deliberately quiet: the main job is tracking the enemy jungler.
 * Every threshold lives in CONFIG so it can be tuned.
 */
const { zoneOf, relProgress, spotsFor, dist, OBJECTIVES } = require('./mapgeo');
const { nextArrivals } = require('./waveclock');

const CONFIG = {
  showSeconds: 6,
  minGap: 25,             // seconds between any two non-urgent calls
  cooldown: {             // seconds before the same kind of call can repeat
    jungler: 12, spotted: 90, unseen: 75, push: 45, take: 45, group: 120,
    back: 60, oppback: 90, cannon: 90, holdback: 90, spike: 20, level2: 9999, freeze: 150, behind: 180, slowpush: 120,
  },
  firstBackGold: 1100,     // first back: a real component, not a walk
  backGold: 1300,
  laningUntil: 840,        // 14:00 — plates fall, lanes break up
  junglerNearRadius: 0.22,
  junglerNearAge: 4,
  spottedFarDist: 0.45,
  unseenAge: 40,
  takeRange: 0.4,         // only call an objective take if you can actually get there
};

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const LANE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot' };
const ZONE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot', RIVER: 'in river', JUNGLE: 'in jungle', BLUE_BASE: 'in base', RED_BASE: 'in base' };

function laning0(st) { return !st.phase || st.phase === 'laning'; }
function sideOf(p) { return p.x + p.y < 1 ? 'top side' : 'bot side'; }

class Coach {
  constructor(cfg, feats) {
    this.feats = feats || require('./features').features();
    this.cfg = Object.assign({}, CONFIG, cfg || {});
    this.cfg.cooldown = Object.assign({}, CONFIG.cooldown, (cfg || {}).cooldown || {});
    this.last = {}; this.current = null; this.lastAny = -1e9; this.prevJgAge = null; this.spikes = new Set();
    this.jgNearSince = null; this.jgAwaySince = -1e9;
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
    const wave = mm && mm.waves && lane ? mm.waves[lane] : null;
    const jg = st.enemyJungler;
    const jgTrack = jg && !jg.isDead && mm ? findTrack(mm, jg.champKey) : null;
    const jgAge = jgTrack ? jgTrack.age : null;           // 0 = visible now
    // grouped with your team (2+ allies close): jungler alerts are noise in a fight
    const grouped = !!(myPos && mm && mm.allies && mm.allies.filter((a) => dist(a, myPos) < 0.15 && dist(a, myPos) > 0.01).length >= 2);
    const inLane = zone === 'TOP' || zone === 'MID' || zone === 'BOT';
    const justSpotted = jgAge === 0 && (this.prevJgAge == null || this.prevJgAge >= 10);
    this.prevJgAge = jg && !jg.isDead ? jgAge : null;

    // 1. Enemy jungler near me (urgent) — once when she arrives, not on repeat while she stays
    const jgNear = !!(jgTrack && myPos && jgAge <= c.junglerNearAge && dist(jgTrack, myPos) < c.junglerNearRadius);
    const arrived = jgNear && this.jgNearSince == null && now - this.jgAwaySince >= 12;
    if (jgNear) { if (this.jgNearSince == null) this.jgNearSince = now; }
    else if (this.jgNearSince != null) { this.jgNearSince = null; this.jgAwaySince = now; }
    // after laning only warn when you're alone in a side lane — mid-map she's always "near"
    if (arrived && !grouped && (laning0(st) || inLane)) {
      add('jungler', 100, `${jg.champ} near you${jgAge < 1 ? '' : ` (${Math.round(jgAge)}s ago)`}`, { level: 'danger', urgent: true });
    }
    // 2. Jungler just spotted far away → window to play
    const laning = !st.phase || st.phase === 'laning';
    if (justSpotted && laning && myPos && inLane && !grouped && dist(jgTrack, myPos) > c.spottedFarDist) {
      const z = zoneOf(jgTrack);
      const where = z === 'RIVER' ? `in ${sideOf(jgTrack).replace(' side', '')}-side river` : z === 'JUNGLE' ? `in the ${sideOf(jgTrack)} jungle` : ZONE_NAME[z] || sideOf(jgTrack);
      add('spotted', 70, `${jg.champ} spotted ${where} — safe to push ${LANE_NAME[lane]}`, { level: 'go' });
    }
    // 3. Jungler unseen a long time while I'm pushed up
    if (jg && !jg.isDead && !grouped && inLane && (jgAge == null ? st.gameTime > 210 : jgAge >= c.unseenAge) && prog != null && prog > 0.6) {
      const spot = pickWard(st.myTeam, lane, prog);
      add('unseen', 60, `${jg.champ} unseen${jgAge == null ? '' : ` ${Math.round(jgAge)}s`} — play safe${spot ? `, ward ${spot.name}` : ''}`, { level: 'warn', spot });
    }
    // 4. Lane opponent dead → push (laning phase only)
    if (laning && st.opp && st.opp.isDead && st.opp.respawn >= 12 && lane) {
      add('push', 80, `${st.opp.champ} dead (${Math.round(st.opp.respawn)}s) — push and hit the tower`, { level: 'go' });
    }
    // 5. Objectives
    const obj = st.objectives || {};
    for (const key of ['baron', 'dragon', 'herald', 'grubs']) {
      const o = obj[key];
      if (!o) continue;
      const name = OBJECTIVES[key].name;
      const near = !lane || OBJECTIVES[key].lanes.includes(lane) || me.role === 'JUNGLE' || me.role === 'UTILITY';
      const reach = me.role === 'JUNGLE' || (myPos && dist(myPos, OBJECTIVES[key]) <= c.takeRange);
      if (o.alive && reach && st.enemiesDead >= 2 && st.enemiesDead > st.alliesDead) {
        add('take', 85, `Take ${name} — ${st.enemiesDead} enemies dead`, { level: 'go', spot: OBJECTIVES[key] });
      } else if (!o.alive && o.in <= 45 && o.in > 5 && near) {
        add('group', 65, `${name} in ${fmt(o.in)} — get there`, { level: 'info', spot: OBJECTIVES[key] });
      }
    }

    // ---------- Laning (wave management + recall timing) ----------
    const laner = laning && ['TOP', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(me.role) && me.lane;
    const t = st.gameTime;
    const opp = st.opp;
    const myWave = mm && mm.waves && me.lane ? mm.waves[me.lane] : null;
    const ws = myWave ? myWave.state : 'unknown';
    if (laner) {
      const backGold = me.itemGold < 600 ? c.firstBackGold : c.backGold;
      const next = nextArrivals(t, me.lane, 2);
      const cannonSoon = next.find((w) => w.cannon && w.arrive - t <= 30);
      const oppTrack = opp && mm ? findTrack(mm, opp.champKey) : null;
      const enemyBase = st.myTeam === 'CHAOS' ? 'BLUE_BASE' : 'RED_BASE';

      // level 2 race (once)
      if (t >= 40 && t <= 75 && me.level === 1) {
        add('level2', 50, me.lane === 'BOT' ? 'Level 2 = first wave + 3 melee. Push to hit it first, then trade' : 'Level 2 = first wave + 1 melee. Push to hit it first, then trade', { level: 'info' });
      }
      // level spikes vs lane opponent (one call per milestone)
      if (opp && !opp.isDead) {
        for (const L of [2, 3, 6, 11]) {
          const tag = 'L' + L;
          if (this.spikes.has(tag)) continue;
          if (opp.level >= L && me.level < L) { this.spikes.add(tag); add('spike', 72, `${opp.champ} hit ${L} first — respect the all-in, back off`, { level: 'warn' }); break; }
          if (me.level >= L && opp.level < L) { this.spikes.add(tag); if (L === 2 || L === 6) add('spike', 72, `You hit ${L} first — trade now`, { level: 'go' }); break; }
        }
      }
      // opponent recalled → crash and back / take plates
      if (oppTrack && oppTrack.age === 0 && zoneOf(oppTrack) === enemyBase && !opp.isDead) {
        add('oppback', 78, me.gold >= backGold - 300 ? `${opp.champ} backed — crash this wave, then back too` : t < c.laningUntil ? `${opp.champ} backed — crash the wave and hit plates` : `${opp.champ} backed — crash the wave`, { level: 'go' });
      }
      // wave crashed on their tower → recall window
      if (ws === 'crashing' && (me.gold >= backGold || me.hpPct < 0.5)) {
        add('back', 75, `Wave crashed — back now (${me.gold.toLocaleString()}g)`, { level: 'go' });
      }
      // enemy wave on my tower: don't throw it away
      if ((ws === 'crashed-on-us' || ws === 'pushed') && me.hpPct < 0.45 && me.hpPct >= 0.2) {
        add('holdback', 58, 'Enemy wave on your tower — last-hit it under tower before you back', { level: 'warn' });
      }
      // cannon wave coming: shove it, then back
      if (cannonSoon && me.gold >= backGold - 200 && ws !== 'crashed-on-us' && t < 1500) {
        add('cannon', 55, 'Cannon wave next — shove it into their tower, then back', { level: 'info' });
      }
      // lane state
      if (opp && t < c.laningUntil && t > 180) {
        const csLead = me.cs - opp.cs, lvlLead = me.level - opp.level;
        // ahead = ahead in one and not behind in the other (Live Client CS moves in steps of 10)
        if (csLead >= 0 && lvlLead >= 0 && (csLead >= 12 || lvlLead >= 1) && (ws === 'pushed' || ws === 'even') && myWave && myWave.clash != null && myWave.clash < 0.48) {
          add('freeze', 45, "You're ahead — freeze outside your tower, only last-hit", { level: 'info' });
        } else if ((csLead <= -15 && lvlLead <= 0) || lvlLead <= -2) {
          add('behind', 40, 'Behind in lane — let the wave come to you and farm safely', { level: 'info' });
        }
      }
      // slow push into an objective
      const objs = st.objectives || {};
      for (const key of me.lane === 'BOT' ? ['dragon'] : me.lane === 'TOP' ? ['grubs', 'herald', 'baron'] : ['dragon', 'baron']) {
        const o = objs[key];
        if (o && !o.alive && o.in > 60 && o.in <= 100 && ws !== 'crashed-on-us') {
          add('slowpush', 50, `${OBJECTIVES[key].name} in ${fmt(o.in)} — slow push now so the wave crashes as it spawns`, { level: 'info' });
          break;
        }
      }
    }

    // drop calls whose feature is off in this edition
    const F = this.feats;
    const allowed = (x) => F.liveCalls !== false && (
      ['jungler', 'spotted', 'unseen'].includes(x.kind) ? F.junglerTracking
        : ['take', 'group'].includes(x.kind) ? F.objectiveCalls
          : F.laningCalls);
    for (let i = cands.length - 1; i >= 0; i--) if (!allowed(cands[i])) cands.splice(i, 1);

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
