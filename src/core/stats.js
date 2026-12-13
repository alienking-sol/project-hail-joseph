/*
 * Turns Riot's Live Client Data API payload (/liveclientdata/allgamedata)
 * into the numbers the overlay shows and the coach uses.
 */

// Objective spawn rules (seconds). Riot changes these between seasons:
// check the current patch notes and edit here if they drift.
const OBJECTIVE_RULES = {
  dragon: { first: 300, respawn: 300, event: 'DragonKill' },
  grubs: { first: 480, respawn: null, event: 'HordeKill', until: 885 },
  herald: { first: 900, respawn: null, event: 'HeraldKill', until: 1185 },
  baron: { first: 1200, respawn: 360, event: 'BaronKill' },
};

const DEFAULT_CS_TARGET = { TOP: 8, MIDDLE: 8, BOTTOM: 8.5, JUNGLE: 6, UTILITY: 1.2, '': 7 };

function nameOf(p) {
  return p.riotId || (p.riotIdGameName ? `${p.riotIdGameName}#${p.riotIdTagLine}` : p.summonerName);
}

function champKey(p) {
  // rawChampionName looks like "game_character_displayname_Kaisa"
  const raw = p.rawChampionName || '';
  const m = raw.match(/displayname_(.+)$/);
  return m ? m[1] : (p.championName || '').replace(/[^A-Za-z]/g, '');
}

function itemGold(p) {
  return (p.items || []).reduce((s, it) => s + (it.price || 0) * (it.count || 1), 0);
}

function hasSmite(p) {
  const s = p.summonerSpells || {};
  return [s.summonerSpellOne, s.summonerSpellTwo].some((x) => x && /smite/i.test(x.displayName || x.rawDisplayName || ''));
}

// Role, in the order the research recommends (26.x): Live Client position → Smite (role-locked
// to jungle since 25.09) → jungle pet → support quest item (World Atlas line) → mid-quest boots.
// Lane dwell on the minimap is the last resort (engine.learnedLane), then elimination.
const K = require('./knowledge');
function roleSource(p) {
  if (p.position) return ['position', p.position];
  if (hasSmite(p)) return ['smite', 'JUNGLE'];
  const items = p.items || [];
  if (items.some((i) => K.JUNGLE_PETS.has(i.itemID))) return ['jungle pet', 'JUNGLE'];
  if (items.some((i) => K.SUPPORT_ITEM_NAMES.test(i.displayName || ''))) return ['support item', 'UTILITY'];
  if (items.some((i) => K.MID_QUEST_BOOTS.test(i.displayName || ''))) return ['mid quest boots', 'MIDDLE'];
  return ['', ''];
}
function roleOf(p) { return roleSource(p)[1]; }
// When some roles are unknown, a team's missing roles can be filled by elimination
function fillByElimination(players) {
  const all = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
  const known = players.map(roleOf);
  const missing = all.filter((r) => !known.includes(r));
  const unknown = known.map((r, i) => (r ? -1 : i)).filter((i) => i >= 0);
  const out = known.slice();
  if (missing.length === 1 && unknown.length === 1) out[unknown[0]] = missing[0];
  return out;
}

const ROLE_TO_LANE = { TOP: 'TOP', MIDDLE: 'MID', BOTTOM: 'BOT', UTILITY: 'BOT', JUNGLE: null, '': null };

function objectiveTimers(gameTime, events) {
  const out = {};
  for (const [key, r] of Object.entries(OBJECTIVE_RULES)) {
    const kills = events.filter((e) => e.EventName === r.event);
    let next;
    if (r.until && gameTime > r.until) { next = null; }
    else if (!kills.length) next = r.first;
    else if (r.respawn == null) next = null; // one-time objective (simplified)
    else next = kills[kills.length - 1].EventTime + r.respawn;
    if (key === 'dragon' && events.some((e) => e.EventName === 'DragonKill' && /elder/i.test(e.DragonType || ''))) {
      // after Elder, Elder respawns every 6 min
      const last = kills[kills.length - 1];
      next = last.EventTime + 360;
    }
    out[key] = next == null ? null : { spawnAt: next, in: Math.max(0, next - gameTime), alive: next <= gameTime };
  }
  return out;
}

// Turret names look like "Turret_T2_L_03_A": T1 = blue/ORDER, T2 = red/CHAOS;
// L/C/R = top/mid/bot; 03 = outer, 02 = inner, 01 = inhibitor turret.
const TURRET_LANE = { L: 'TOP', C: 'MID', R: 'BOT' };
function towersDown(events) {
  const out = [];
  for (const e of events) {
    if (e.EventName !== 'TurretKilled') continue;
    const m = String(e.TurretKilled || '').match(/Turret_T(\d)_([LCR])_(\d\d)/);
    if (m) out.push({ team: m[1] === '1' ? 'ORDER' : 'CHAOS', lane: TURRET_LANE[m[2]], tier: Number(m[3]), t: e.EventTime });
  }
  return out;
}

// Laning phase ends at 14:00 (plates fall, waves speed up) or earlier
// once an outer turret in your lane is gone.
function phaseOf(t, lane, towers) {
  if (t >= 1500) return 'late';
  if (t >= 840) return 'mid';
  if (lane && towers.some((x) => x.lane === lane && x.tier === 3)) return 'mid';
  if (towers.filter((x) => x.tier === 3).length >= 3) return 'mid';
  return 'laning';
}

// Key game events the coach reacts to once each (Baron, Elder, Ace, inhibitors),
// tagged with whether my team got them. KillerName is the killer's game name (no tag).
function keyEvents(events, allies, myTeam) {
  const mine = new Set();
  for (const p of allies) for (const n of [p.riotIdGameName, p.summonerName, p.riotId, (p.riotId || '').split('#')[0]]) if (n) mine.add(n);
  const out = [];
  for (const e of events) {
    const id = e.EventID != null ? e.EventID : `${e.EventName}@${e.EventTime}`;
    if (e.EventName === 'BaronKill') out.push({ id, kind: 'baron', ours: mine.has(e.KillerName), t: e.EventTime });
    else if (e.EventName === 'DragonKill' && /elder/i.test(e.DragonType || '')) out.push({ id, kind: 'elder', ours: mine.has(e.KillerName), t: e.EventTime });
    else if (e.EventName === 'Ace') out.push({ id, kind: 'ace', ours: e.AcingTeam === myTeam, t: e.EventTime });
    else if (e.EventName === 'InhibKilled') {
      // "Barracks_T1_L1": T1 = ORDER's inhibitor
      const m = String(e.InhibKilled || '').match(/_T(\d)_/);
      if (m) out.push({ id, kind: 'inhib', ours: (m[1] === '1' ? 'ORDER' : 'CHAOS') !== myTeam, t: e.EventTime });
    }
  }
  return out;
}

function itemsOf(p) {
  return (p.items || []).map((i) => ({ itemID: i.itemID, name: i.displayName || '', price: i.price || 0 }));
}

function compute(data, settings) {
  settings = settings || {};
  const t = data.gameData ? data.gameData.gameTime : 0;
  const min = Math.max(t / 60, 0.25);
  const ap = data.activePlayer || {};
  const players = data.allPlayers || [];
  const events = (data.events && data.events.Events) || [];
  const myName = nameOf(ap) || ap.summonerName;
  const me = players.find((p) => nameOf(p) === myName || p.summonerName === ap.summonerName) || players[0];
  if (!me) return null;
  const myTeam = me.team;
  const allies = players.filter((p) => p.team === myTeam);
  const enemies = players.filter((p) => p.team !== myTeam);
  const myTeamPlayers = players.filter((p) => p.team === myTeam);
  const myIdx = myTeamPlayers.indexOf(me);
  let [roleSrc, role] = roleSource(me);
  if (!role && myIdx >= 0) { role = fillByElimination(myTeamPlayers)[myIdx]; if (role) roleSrc = 'elimination'; }
  const opp = role ? enemies.find((p) => roleOf(p) === role) : null;

  const sc = me.scores || {};
  const teamKills = allies.reduce((s, p) => s + ((p.scores || {}).kills || 0), 0);
  const cs = sc.creepScore || 0;
  const target = (settings.csTarget && settings.csTarget[role]) || DEFAULT_CS_TARGET[role] || 7;
  const myItems = itemGold(me);
  const gold = ap.currentGold || 0;
  const earned = myItems + gold; // approximation: ignores sold items and consumables used
  const cstats = ap.championStats || {};

  const allyGold = allies.reduce((s, p) => s + itemGold(p), 0);
  const enemyGold = enemies.reduce((s, p) => s + itemGold(p), 0);

  const enemyJungler = enemies.find((p) => roleOf(p) === 'JUNGLE') || null;

  return {
    gameTime: t,
    myTeam,
    me: {
      name: myName, champ: me.championName, champKey: champKey(me), skinID: me.skinID || 0, role, roleSrc, lane: ROLE_TO_LANE[role] || null,
      spells: [((me.summonerSpells || {}).summonerSpellOne || {}).displayName, ((me.summonerSpells || {}).summonerSpellTwo || {}).displayName].filter(Boolean),
      level: me.level, isDead: me.isDead, respawn: me.respawnTimer,
      hpPct: cstats.maxHealth ? cstats.currentHealth / cstats.maxHealth : 1,
      gold, earned, gpm: earned / min, itemGold: myItems,
      cs, csPerMin: cs / min, csTarget: target, csTargetNow: Math.round(target * Math.max(0, t - 65) / 60),
      kills: sc.kills || 0, deaths: sc.deaths || 0, assists: sc.assists || 0,
      kp: teamKills ? ((sc.kills || 0) + (sc.assists || 0)) / teamKills : 0,
      vision: sc.wardScore || 0,
      hasControlWard: (me.items || []).some((i) => i.itemID === 2055),
      items: itemsOf(me),
    },
    opp: opp ? {
      champ: opp.championName, champKey: champKey(opp), level: opp.level, isDead: opp.isDead, respawn: opp.respawnTimer,
      cs: (opp.scores || {}).creepScore || 0, itemGold: itemGold(opp), items: itemsOf(opp),
    } : null,
    allies: allies.map((p) => ({ champ: p.championName, champKey: champKey(p), skinID: p.skinID || 0, role: roleOf(p), isDead: p.isDead, respawn: p.respawnTimer, level: p.level })),
    enemies: enemies.map((p) => ({ champ: p.championName, champKey: champKey(p), skinID: p.skinID || 0, role: roleOf(p), isDead: p.isDead, respawn: p.respawnTimer, level: p.level, itemGold: itemGold(p), kills: (p.scores || {}).kills || 0, deaths: (p.scores || {}).deaths || 0, items: (p.items || []).map((i) => ({ itemID: i.itemID })) })),
    enemyJungler: enemyJungler ? { champ: enemyJungler.championName, champKey: champKey(enemyJungler), isDead: enemyJungler.isDead, level: enemyJungler.level, cs: (enemyJungler.scores || {}).creepScore || 0 } : null,
    teamGoldDiff: allyGold - enemyGold,
    enemiesDead: enemies.filter((p) => p.isDead).length,
    alliesDead: allies.filter((p) => p.isDead).length,
    objectives: objectiveTimers(t, events),
    towers: towersDown(events),
    keyEvents: keyEvents(events, allies, myTeam),
    gameMode: data.gameData ? data.gameData.gameMode : '',
  };
}

module.exports = { keyEvents, phaseOf, towersDown, compute, objectiveTimers, champKey, itemGold, roleOf, OBJECTIVE_RULES };
