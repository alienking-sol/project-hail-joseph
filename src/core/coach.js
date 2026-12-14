/*
 * Live coach: combines Live Client stats + minimap state into short calls.
 *
 * Riot's developer policy: apps "should not remove game decisions, but may
 * highlight decisions that are important", and must not "dictate player
 * decisions". So every call states what the game data shows and names the
 * window it opens ("recall window", "gank window"); the player decides.
 *
 * Kept deliberately quiet:
 *  - one call at a time, 25s minimum gap, and a rolling budget per 5 minutes
 *  - every call kind has its own cooldown; event calls fire once per event
 *  - mid-fight (an enemy right on top of you) only the top-priority calls get through
 *
 * Rules and timings follow the 2026 season (first wave 0:30, Baron 20:00,
 * no Atakhan). Every threshold lives in CONFIG so it can be tuned.
 */
const { zoneOf, relProgress, spotsFor, dist, OBJECTIVES } = require('./mapgeo');
const { cannonWave } = require('./waveclock');
const K = require('./champknowledge');
const roles = require('./roles');
const { teamfightCalls } = require('./teamfight');
const jungle = require('./jungle');

const CONFIG = {
  showSeconds: 6,
  minGap: 25,             // seconds between any two non-urgent calls
  budget: 6,              // at most this many calls in any 5-minute window (~1 per 50s)
  budgetWindow: 300,
  fightRadius: 0.07,      // an enemy this close on the minimap = you're probably fighting
  fightMinPriority: 85,   // only these get through mid-fight
  cooldown: {             // seconds before the same kind of call can repeat
    jungler: 12, spotted: 90, unseen: 75, push: 45, take: 45, objective: 30, event: 0,
    back: 60, oppback: 90, cannon: 90, holdback: 90, spike: 20, level2: 9999, freeze: 150, behind: 180,
    firstclear: 9999, lowhp: 60, missing: 60, sideopen: 120, item: 30,
    jgplan: 0, jgnext: 0, jgpace: 0, jgcross: 60, jgdead: 60, jghover: 120,
    fight: 45, lostfight: 60, carrydead: 60, gank: 60, jgobj: 60, scuttle: 9999, roam: 90, controlward: 300, matchup: 9999, respect: 20,
  },
  firstBackGold: 1100,     // first back: a real component, not a walk
  backGold: 1300,
  laningUntil: 840,        // 14:00 — lanes break up, waves speed up
  junglerNearRadius: 0.22,
  junglerNearAge: 4,
  spottedFarDist: 0.45,
  unseenAge: 40,
  takeRange: 0.4,          // only call an objective take if you can actually get there
  missingAge: 10,
};

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const LANE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot' };
const ZONE_NAME = { TOP: 'top', MID: 'mid', BOT: 'bot', RIVER: 'in river', JUNGLE: 'in jungle', BLUE_BASE: 'in base', RED_BASE: 'in base' };
const OBJ_LANES = { BOT: ['dragon'], TOP: ['grubs', 'herald', 'baron'], MID: ['dragon', 'grubs', 'herald', 'baron'] };

function laning0(st) { return !st.phase || st.phase === 'laning'; }
function sideOf(p) { return p.x + p.y < 1 ? 'top side' : 'bot side'; }

class Coach {
  constructor(cfg, feats) {
    this.feats = feats || require('./features').features();
    this.cfg = Object.assign({}, CONFIG, cfg || {});
    this.cfg.cooldown = Object.assign({}, CONFIG.cooldown, (cfg || {}).cooldown || {});
    this.last = {}; this.current = null; this.lastAny = -1e9; this.prevJgAge = null; this.spikes = new Set();
    this.jgNearSince = null; this.jgAwaySince = -1e9;
    this.once = new Set();        // one-shot keys: events, objective spawns, items, milestones
    this.history = [];            // times of spoken calls, for the budget
    this.itemBase = false;
  }

  // st: stats.compute() output; mm: { me:{x,y}|null, visibleEnemies:[{champ,x,y}], ghosts:[{champ,x,y,age}] }
  evaluate(st, mm, now) {
    if (!st) return null;
    const c = this.cfg;
    const cands = [];
    const add = (kind, priority, text, extra) => cands.push(Object.assign({ kind, priority, text }, extra || {}));
    const me = st.me;
    this.debug = [];
    const skipNotes = [];   // candidate calls held back by a situation check (for the game log)
    if (me.isDead) { this.current = null; return null; }

    const myPos = mm && mm.me;
    // the camera box is where you're looking, not where you are: calls about how far
    // you've pushed or what's around you need your actual icon
    const posSure = !!(myPos && myPos.src !== 'camera');
    const zone = posSure ? zoneOf(myPos) : null;     // where you are — never from the camera box
    const lane = zone && LANE_NAME[zone] ? zone : me.lane;
    const prog = posSure && lane ? relProgress(lane, myPos, st.myTeam) : null;
    const jg = st.enemyJungler;
    const jgTrack = jg && !jg.isDead && mm ? findTrack(mm, jg.champKey) : null;
    const jgAge = jgTrack ? jgTrack.age : null;           // 0 = visible now
    // grouped with your team (2+ allies close): jungler alerts are noise in a fight
    const grouped = !!(posSure && mm && mm.allies && mm.allies.filter((a) => dist(a, myPos) < 0.15 && dist(a, myPos) > 0.01).length >= 2);
    const inLane = zone === 'TOP' || zone === 'MID' || zone === 'BOT';
    const laning = laning0(st);
    const t = st.gameTime;
    const visible = (mm && mm.visibleEnemies) || [];
    // fighting = an enemy right on you AND (2+ enemies close, or your HP dropping fast).
    // A lane opponent standing near you in lane isn't a fight and mustn't mute laning tips.
    this.hpHist = (this.hpHist || []).filter((h) => now - h.t <= 3); this.hpHist.push({ t: now, hp: me.hpPct });
    const hpDrop = this.hpHist.length ? Math.max(...this.hpHist.map((h) => h.hp)) - me.hpPct : 0;
    const close = posSure ? visible.filter((e) => !e.inferred && dist(e, myPos) < c.fightRadius).length : 0;
    const fighting = close >= 1 && (close >= 2 || hpDrop >= 0.12);
    const once = (key) => !this.once.has(key);
    const enemies = st.enemies || [];
    const nameOf = (key) => (enemies.find((e) => e.champKey === key) || {}).champ || key;

    const justSpotted = jgAge === 0 && !jgTrack.inferred && (this.prevJgAge == null || this.prevJgAge >= 10);
    this.prevJgAge = jg && !jg.isDead ? jgAge : null;

    // ---------- Survival ----------
    // 1. Enemy jungler near me (urgent) — once when she arrives, not on repeat while she stays
    const jgNear = !!(jgTrack && posSure && !jgTrack.inferred && jgAge <= c.junglerNearAge && dist(jgTrack, myPos) < c.junglerNearRadius);
    const arrived = jgNear && this.jgNearSince == null && now - this.jgAwaySince >= 12;
    if (jgNear) { if (this.jgNearSince == null) this.jgNearSince = now; }
    else if (this.jgNearSince != null) { this.jgNearSince = null; this.jgAwaySince = now; }
    // after laning only warn when you're alone in a side lane — mid-map she's always "near"
    if (arrived && !grouped && (laning || inLane)) {
      add('jungler', 100, me.role === 'JUNGLE' ? `${jg.champ} near you — fight if you're ahead, or back off` : `${jg.champ} near you — back off${jgAge < 1 ? '' : ` (seen ${Math.round(jgAge)}s ago)`}`, { level: 'danger', urgent: true });
    }
    // 2. Deep in a side lane after laning with most of their team off the map
    if (!laning && posSure && (zone === 'TOP' || zone === 'BOT') && prog != null && prog > 0.55 && !grouped && mm) {
      const alive = enemies.filter((e) => !e.isDead);
      const missing = alive.filter((e) => {
        if (visible.some((v) => v.champ === e.champKey && !v.inferred)) return false;
        const g = (mm.ghosts || []).find((x) => x.champ === e.champKey);
        return !g || g.age >= c.missingAge;
      });
      if (alive.length >= 3 && missing.length >= 3) {
        add('missing', 90, `${missing.length} enemies missing, you're deep ${LANE_NAME[zone]} — back off or join your team`, { level: 'danger' });
      }
    }
    // 3. Low HP with a threat close
    if (me.hpPct < 0.35 && posSure && !fighting && !grouped) {
      const close = visible.find((e) => !e.inferred && dist(e, myPos) < 0.15);
      if (close || (posSure && inLane && prog != null && prog > 0.5)) {
        add('lowhp', 78, close ? `Low HP, ${nameOf(close.champ)} close — recall now` : 'Low HP and pushed up — recall now, or walk back to tower', { level: 'warn' });
      }
    }
    // 4. First clear ending: the first gank window of the game (once)
    if (laning && jg && !jg.isDead && t >= 170 && t <= 230 && once('firstclear') && (inLane || (!posSure && !!me.lane)) && jgAge !== 0 && ((jg.level || 0) >= 3 || t >= 190)) {
      add('firstclear', 66, me.role === 'JUNGLE' ? `${jg.champ}'s first clear ends about now — expect them at a scuttle` : `${jg.champ}'s first clear ends about now — ward river, or play near your tower`, { level: 'warn', onceKey: 'firstclear' });
    }
    // 5. Jungler just spotted far away → window to play (laning only)
    if (justSpotted && t >= 120 && laning && posSure && inLane && !grouped && dist(jgTrack, myPos) > c.spottedFarDist) {
      const z = zoneOf(jgTrack);
      const where = z === 'RIVER' ? `in ${sideOf(jgTrack).replace(' side', '')}-side river` : z === 'JUNGLE' ? `in the ${sideOf(jgTrack)} jungle` : ZONE_NAME[z] || sideOf(jgTrack);
      add('spotted', 70, `${jg.champ} shown ${where} — ${LANE_NAME[lane]} is safe: push and plate, or trade`, { level: 'go' });
    }
    // 6. Jungler unseen a long time while I'm pushed up
    const unseenGap = laning ? c.cooldown.unseen : c.cooldown.unseen * 2;   // after laning it's mostly noise
    if (jg && !jg.isDead && (st.enemiesDead || 0) < 3 && posSure && !grouped && inLane && (this.last.unseen == null || now - this.last.unseen >= unseenGap) && (jgAge == null ? t > 210 : jgAge >= c.unseenAge) && prog != null && prog > 0.6) {
      const spot = pickWard(st.myTeam, lane, prog);
      add('unseen', 60, `${jg.champ} not seen${jgAge == null ? '' : ` for ${Math.round(jgAge)}s`}, you're pushed up — ${spot ? `ward ${spot.name}, or back off` : 'back off or ward'}`, { level: 'warn', spot });
    }

    // ---------- Events: Baron, Elder, Ace, inhibitors (once each) ----------
    const minEnemyRespawn = Math.min(...enemies.filter((e) => e.isDead).map((e) => e.respawn || 0), 999);
    const enemyInhibDown = (st.keyEvents || []).some((e) => e.kind === 'inhib' && e.ours && t - e.t < 300);
    for (const e of st.keyEvents || []) {
      const key = 'ev' + e.id;
      if (!once(key) || t - e.t > 20) continue;   // say it within 20s or not at all
      const ok = { onceKey: key };
      if (e.kind === 'baron') add('event', 88, e.ours ? 'Baron buff 3:00 — group and siege a tower now' : 'Enemy Baron 3:00 — clear waves under tower, don\'t fight', { level: e.ours ? 'go' : 'warn', ...ok });
      else if (e.kind === 'elder') add('event', 88, e.ours ? 'Elder 2:30 — force the fight now' : 'Enemy Elder 2:30 — don\'t fight, wait it out', { level: e.ours ? 'go' : 'warn', ...ok });
      else if (e.kind === 'ace' && e.ours) {
        const secs = minEnemyRespawn < 999 ? ` — ${Math.round(minEnemyRespawn)}s until they're back` : '';
        add('event', 89, enemyInhibDown && minEnemyRespawn >= 30 ? `Ace${secs} — end now: inhib is down` : `Ace${secs} — take Baron or a tower, then recall`, { level: 'go', ...ok });
      }
    }

    // ---------- Fights won / lane opponent dead ----------
    if (laning && st.opp && st.opp.isDead && st.opp.respawn >= 12 && me.lane && posSure && zone === me.lane) {
      const backGold = me.itemGold < 600 ? c.firstBackGold : c.backGold;
      add('push', 80, `${st.opp.champ} dead ${Math.round(st.opp.respawn)}s — ${me.gold >= backGold ? 'shove, then recall' : 'shove and hit the tower'}`, { level: 'go' });
    }
    const obj = st.objectives || {};
    // enemies who stay dead long enough to use (one about to respawn doesn't count)
    const longDead = enemies.filter((e) => e.isDead && (e.respawn || 0) >= 15);
    const longFor = Math.min(...longDead.map((e) => e.respawn || 0), 999);
    const up = longDead.length - (st.alliesDead || 0);
    if (longDead.length >= 2 && up >= 1) {
      let target = null;
      for (const key of ['baron', 'dragon', 'herald', 'grubs']) {
        const o = obj[key];
        const reach = me.role === 'JUNGLE' || (posSure && dist(myPos, OBJECTIVES[key]) <= c.takeRange);
        if (o && o.alive && reach) { target = OBJECTIVES[key].name; break; }
      }
      if (target) add('take', 85, `${longDead.length} enemies dead ${Math.round(longFor)}s — take ${target} now`, { level: 'go', spot: OBJECTIVES[Object.keys(OBJECTIVES).find((k) => OBJECTIVES[k].name === target)] });
      else if (!laning && up >= 2) add('take', 75, `${longDead.length} enemies dead ${Math.round(longFor)}s — take a tower now`, { level: 'go' });
    }

    // ---------- Objective setup: one call per spawn ----------
    for (const key of ['baron', 'dragon', 'herald', 'grubs']) {
      const o = obj[key];
      if (!o || o.alive) continue;
      const tag = `obj:${key}@${Math.round(o.spawnAt)}`;
      if (!once(tag)) continue;
      const mine = me.role === 'JUNGLE' || me.role === 'UTILITY' || (me.lane && (OBJ_LANES[me.lane] || []).includes(key));
      if (!mine) continue;
      const name = OBJECTIVES[key].name;
      // a laner only gets "shove first" while actually in their own lane with a wave to shove —
      // never from base, the jungle or while walking back. The once-key is only spent when the
      // call is said, so it can still fire if they reach lane inside the window.
      const inMyLane = posSure && inLane && zone === me.lane;
      const myWave = mm && mm.waves && me.lane ? mm.waves[me.lane] : null;
      const waveHere = !!(myWave && myWave.state && myWave.state !== 'unknown');
      if (laning && me.role === 'JUNGLE' && o.in > 50 && o.in <= 90) {
        add('objective', 76, `${name} in ${fmt(o.in)} — keep a Smite charge, ward it, and have ${key === 'dragon' ? 'bot and mid' : 'top and mid'} shove first`, { level: 'info', spot: OBJECTIVES[key], onceKey: tag });
      } else if (laning && me.lane && o.in > 50 && o.in <= 90) {
        if (!inMyLane) { skipNotes.push(`objective:${key}:not-in-lane`); }
        else if (!waveHere) { skipNotes.push(`objective:${key}:no-wave`); }
        else if (myWave.state === 'pushed' || myWave.state === 'crashed-on-us') {
          add('objective', 76, `${name} in ${fmt(o.in)} — clear this wave first, then shove the next one and move`, { level: 'info', spot: OBJECTIVES[key], onceKey: tag });
        } else {
          add('objective', 76, `${name} in ${fmt(o.in)} — shove this wave so you're there first, or crash it and recall`, { level: 'info', spot: OBJECTIVES[key], onceKey: tag });
        }
      } else if (!laning && o.in > 5 && o.in <= 60) {
        const txt = me.role === 'JUNGLE' ? `${name} in ${fmt(o.in)} — ward it, keep Smite up, and call your lanes to shove`
          : (posSure && inLane) ? `${name} in ${fmt(o.in)} — push your wave, then group`
          : `${name} in ${fmt(o.in)} — group with your team at it`;
        add('objective', 76, txt, { level: 'info', spot: OBJECTIVES[key], onceKey: tag });
      }
    }

    // ---------- Power spikes ----------
    const info = K.infoFor(me.champKey);
    const spikeTable = info && Object.keys(info.own).length ? info.own : null;
    if (spikeTable) {
      for (const L of [6, 11, 16]) {
        const tag = 'own' + L;
        if (!spikeTable[L] || !once(tag) || me.level < L) continue;
        if (me.level === L && !(L === 6 && K.NO_LEVEL6.has(me.champKey))) add('spike', 70, spikeTable[L], { level: 'go', onceKey: tag });
        else this.once.add(tag);
      }
    }
    // matchup note at the start of the game (once, only for clear early-vs-late matchups)
    if (st.opp && t >= 5 && t <= 60 && once('matchup')) {
      const note = K.matchupNote(me.champKey, st.opp.champKey, st.opp.champ);
      if (note) add('matchup', 47, note, { level: 'info', onceKey: 'matchup' });
      else this.once.add('matchup');
    }
    // finished items: only the counts that are real spikes for that champion's class
    // (a marksman's 2nd and 3rd item, a mage's 1st and 2nd…). Items owned at the first look are not announced.
    const itemKey = (who, i) => `item:${who}:${i.itemID}`;
    // (wait until item data is loaded, so items already owned aren't announced as new)
    if (!this.itemBase && (!(me.items || []).length || (me.items || []).some((i) => i.done !== undefined))) {
      this.itemBase = true;
      for (const i of me.items || []) if (i.done) this.once.add(itemKey('me', i));
      for (const i of (st.opp && st.opp.items) || []) if (i.done) this.once.add(itemKey('opp', i));
    }
    const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
    this.itemSeen = this.itemSeen || new Map();
    const itemCall = (who, champKey, items, make, canSay) => {
      const doneItems = (items || []).filter((i) => i.done);
      for (const i of doneItems) if (!this.itemSeen.has(itemKey(who, i))) this.itemSeen.set(itemKey(who, i), t);
      const fresh = doneItems.find((i) => once(itemKey(who, i)));
      if (!fresh) return;
      // only news while it's news: an item bought minutes ago is never announced
      if (!canSay || t - this.itemSeen.get(itemKey(who, fresh)) > 20) { this.once.add(itemKey(who, fresh)); return; }
      const spikes = K.itemSpikeCounts(champKey, this.champData);
      if (spikes.includes(doneItems.length)) make(fresh, ORD[doneItems.length] || doneItems.length);
      else this.once.add(itemKey(who, fresh));     // not a spike: remember it silently
    };
    itemCall('me', me.champKey, me.items, (it, n) => add('item', 62, `${it.name} done — ${n}-item power spike`, { level: 'go', onceKey: itemKey('me', it) }), true);
    // enemy item spikes aren't announced (power-spike notifications are prohibited by Riot/Overwolf policy)

    // ---------- Role windows: jungle ganks/objectives, mid & support roams, vision ----------
    const myWaveR = mm && mm.waves && me.lane ? mm.waves[me.lane] : null;
    const ctx = { st, mm, me, myPos: posSure ? myPos : null, laning, t, jgTrack, myWave: myWaveR, zone: posSure ? zone : null };
    this.jg = this.jg || {};
    const roleCands = me.role === 'JUNGLE' ? roles.jungleCalls(ctx).concat(jungle.jungleCalls(ctx, this.jg)) : roles.roamCalls(ctx);
    for (const x of roleCands.concat(roles.visionCalls(ctx), teamfightCalls(ctx))) if (!x.onceKey || once(x.onceKey)) cands.push(x);

    // ---------- Laning (wave management + recall timing) ----------
    const laner = laning && ['TOP', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(me.role) && me.lane;
    const opp = st.opp;
    const myWave = mm && mm.waves && me.lane ? mm.waves[me.lane] : null;
    const ws = myWave ? myWave.state : 'unknown';
    // wave/trade/recall calls are about the lane you're standing in: never from base, the
    // jungle, the river or while your icon isn't found
    const atLane = !!(posSure && me.lane && zone === me.lane);
    if (laner && !atLane) skipNotes.push('laning:not-in-lane');
    if (laner) {
      const backGold = me.itemGold < 600 ? c.firstBackGold : c.backGold;
      // the cannon wave that's in lane now (met within the last 12s) or arriving within 30s
      const cw = cannonWave(t, me.lane, 12);
      const cannonSoon = cw && cw.in <= 30 ? cw : null;
      const oppTrack = opp && mm ? findTrack(mm, opp.champKey) : null;
      const enemyBase = st.myTeam === 'CHAOS' ? 'BLUE_BASE' : 'RED_BASE';

      // level 2 race (once)
      if (atLane && t >= 40 && t <= 75 && me.level === 1) {
        add('level2', 50, me.lane === 'BOT' ? 'Level 2 race: first wave + 3 melee — push it and trade first' : 'Level 2 race: first wave + 1 melee — push it and trade first', { level: 'info' });
      }
      // level spikes vs lane opponent (one call per milestone)
      if (opp && !opp.isDead) {
        for (const L of [2, 3, 6, 11]) {
          const tag = 'L' + L;
          if (this.spikes.has(tag)) continue;
          const vsNote = (K.infoFor(opp.champKey) || { vs: {} }).vs[L];
          if (opp.level >= L && me.level < L) { this.spikes.add(tag); break; }   // enemy power spikes aren't announced (Riot/Overwolf policy)
          if (me.level >= L && opp.level < L) { this.spikes.add(tag); if (atLane && (L === 2 || (L === 6 && !K.NO_LEVEL6.has(me.champKey))) && !(spikeTable && spikeTable[L])) add('spike', 72, `You hit ${L} first — trade window`, { level: 'go' }); break; }
        }
      }
      // opponent recalled → crash and back / take plates
      if (atLane && oppTrack && oppTrack.age === 0 && zoneOf(oppTrack) === enemyBase && !opp.isDead) {
        add('oppback', 78, me.gold >= backGold - 300 ? `${opp.champ} backed — crash this wave, then recall` : `${opp.champ} backed — free plates if you crash the wave`, { level: 'go' });
      }
      // wave crashed on their tower → recall window
      if (atLane && ws === 'crashing' && (me.gold >= backGold || me.hpPct < 0.5)) {
        add('back', 79, `Wave crashed, ${me.gold.toLocaleString()}g — recall now`, { level: 'go' });
      }
      // enemy wave on my tower: don't throw it away
      if (atLane && (ws === 'crashed-on-us' || ws === 'pushed') && me.hpPct < 0.45 && me.hpPct >= 0.2) {
        add('holdback', 58, 'Enemy wave on your tower — catch it before you recall', { level: 'warn' });
      }
      // cannon wave coming: the best wave to crash before a recall
      if (atLane && cannonSoon && me.gold >= backGold - 200 && ws !== 'crashed-on-us') {
        add('cannon', 55, cannonSoon.in <= 4 ? 'Cannon wave in lane — crash it, then recall'
          : `Cannon wave in ${Math.round(cannonSoon.in / 5) * 5 || 5}s — crash it, then recall`, { level: 'info' });
      }
      // lane state
      if (opp && t > 180) {
        const csLead = me.cs - opp.cs, lvlLead = me.level - opp.level;
        // ahead = ahead in one and not behind in the other (Live Client CS moves in steps of 10)
        if (atLane && csLead >= 0 && lvlLead >= 0 && (csLead >= 12 || lvlLead >= 1) && (ws === 'pushed' || ws === 'even') && myWave && myWave.clash != null && myWave.clash < 0.48) {
          add('freeze', 45, "You're ahead — freeze by your tower, or shove and plate", { level: 'info' });
        } else if ((csLead <= -15 && lvlLead <= 0) || lvlLead <= -2) {
          add('behind', 40, 'Behind in lane — farm under tower, trade only with your jungler near', { level: 'info' });
        }
      }
    }

    // ---------- After laning: side lane open ----------
    if (!laning && posSure && (zone === 'TOP' || zone === 'BOT') && !grouped && visible.length >= 4) {
      const far = visible.filter((e) => dist(e, myPos) > 0.5);
      const objSoon = Object.values(obj).some((o) => o && !o.alive && o.in <= 60);
      if (far.length >= 4 && !objSoon) add('sideopen', 50, `${far.length} enemies ${sideOf(far[0]).replace(' side', '')} side — push ${LANE_NAME[zone]}, or join them`, { level: 'go' });
    }

    // drop calls whose feature is off in this edition
    const F = this.feats;
    const U = this.kinds || {};
    const FIGHT = ['fight', 'lostfight', 'carrydead', 'take', 'event', 'missing', 'sideopen'];
    const JUNGLE = ['jungler', 'spotted', 'unseen', 'firstclear', 'respect'];
    const OBJ = ['objective'];
    const JPLAN = ['jgplan', 'jgnext', 'jgpace', 'jgcross', 'jgdead', 'jghover', 'gank', 'jgobj', 'scuttle'];
    const userOk = (x) => JPLAN.includes(x.kind) ? U.junglePlan !== false : FIGHT.includes(x.kind) ? U.fights !== false : JUNGLE.includes(x.kind) ? U.jungle !== false
      : OBJ.includes(x.kind) ? U.objectives !== false : U.laning !== false;
    const allowed = (x) => userOk(x) && F.liveCalls !== false && (
      ['jungler', 'spotted', 'unseen', 'firstclear', 'missing', 'gank', 'scuttle'].includes(x.kind) ? F.junglerTracking
        : ['take', 'objective', 'event', 'jgobj', 'fight', 'lostfight', 'carrydead'].includes(x.kind) ? F.objectiveCalls
          : F.laningCalls);
    // debug record for the game log: every candidate this tick and why it was or wasn't said
    const dbg = skipNotes.slice();
    for (let i = cands.length - 1; i >= 0; i--) {
      const x = cands[i];
      const why = !allowed(x) ? 'off' : (fighting && x.priority < c.fightMinPriority && !x.urgent) ? 'fighting' : null;
      if (why) { dbg.push(`${x.kind}:${x.priority}:${why}`); cands.splice(i, 1); }
    }
    this.debug = dbg;

    // keep the current call on screen; only an urgent call can interrupt it
    if (this.current && now - this.current.at < c.showSeconds) {
      const urgent = cands.find((x) => x.urgent && x.kind !== this.current.kind && this._ready(x, now));
      if (!urgent) { for (const x of cands) if (x.kind !== this.current.kind) dbg.push(`${x.kind}:${x.priority}:showing`); return this.current; }
    }
    while (this.history.length && now - this.history[0] >= c.budgetWindow) this.history.shift();
    // tiered budget: low-value calls can't use up the slots the important ones need
    const used = this.history.length;
    // tiers (from the research ranking): survival/objective/recall windows (75+) can use the whole
    // budget; nice-to-know calls (jungler spotted far away, level races, matchup notes…) only the
    // first budget-2 slots, so they never crowd out an objective or recall window later on
    const underBudget = (x) => used < (x.priority >= 85 ? c.budget + 1 : x.priority >= 75 ? c.budget : c.budget - 2);
    cands.sort((a, b) => b.priority - a.priority);
    const pick = cands.find((x) => this._ready(x, now) && (x.urgent || (underBudget(x) && now - this.lastAny >= c.minGap)));
    for (const x of cands) {
      if (x === pick) { dbg.push(`${x.kind}:${x.priority}:said`); continue; }
      dbg.push(`${x.kind}:${x.priority}:${!this._ready(x, now) ? 'cooldown' : x.urgent ? 'lower' : !underBudget(x) ? 'budget' : now - this.lastAny < c.minGap ? 'gap' : 'lower'}`);
    }
    if (!pick) { this.current = null; return null; }
    pick.at = now;
    this.last[pick.kind] = now;
    if (!pick.urgent) this.lastAny = now;
    this.history.push(now);
    if (pick.onceKey) this.once.add(pick.onceKey);
    this.current = pick;
    return pick;
  }

  _ready(x, now) {
    const cd = this.cfg.cooldown[x.kind] == null ? 30 : this.cfg.cooldown[x.kind];
    return this.last[x.kind] == null || now - this.last[x.kind] >= cd;
  }
}

function findTrack(mm, champKey) {
  const v = mm.visibleEnemies.find((e) => e.champ === champKey);
  // a champion hidden under another icon (or guessed from a partly hidden ring) isn't a
  // fresh sighting: its age is the time since its icon was actually read
  if (v) return { x: v.x, y: v.y, age: v.stacked || v.inferred ? (v.age || 0) : 0, inferred: !!v.inferred };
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
