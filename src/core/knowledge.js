/*
 * Game knowledge the coach is allowed to rely on — every number here comes from the
 * research report of 13 Dec 2026 (patch 26.x), with its source. The coach must not use
 * timings, routes or benchmarks that aren't in this file. Update this file per patch.
 */
const PATCH = '26.24';

// ---- Jungle camps (Summoner's Rift draft/ranked) ----
// Spawns: patch 26.1 notes. Respawns: LoL wiki camp infoboxes (26.1's 120s/270s lines are Swiftplay only).
const CAMPS = {
  blue:   { name: 'Blue',   first: 55, respawn: 300, buff: true },
  gromp:  { name: 'Gromp',  first: 67, respawn: 135 },
  wolves: { name: 'Wolves', first: 55, respawn: 135 },
  raptors:{ name: 'Raptors',first: 55, respawn: 135 },
  red:    { name: 'Red',    first: 55, respawn: 300, buff: true },
  krugs:  { name: 'Krugs',  first: 67, respawn: 135 },
};
const SCUTTLE_FIRST = 175;          // 2:55 (26.1)
const SCUTTLE_RESPAWN = 150;        // after both initial crabs die (wiki)

// Camp positions on the minimap (0..1, x right, y down). Blue side (ORDER) = bottom-left base:
// its blue buff is on the top side of the map, its red buff on the bot side (lolvalue map, lol-coaching.net).
// Red side (CHAOS) camps are the point mirror (1-x, 1-y).
const CAMP_POS_ORDER = {
  blue: { x: 0.25, y: 0.47 }, gromp: { x: 0.15, y: 0.43 }, wolves: { x: 0.26, y: 0.56 },
  raptors: { x: 0.48, y: 0.63 }, red: { x: 0.53, y: 0.74 }, krugs: { x: 0.57, y: 0.82 },
};
function campPos(team, camp) {
  const p = CAMP_POS_ORDER[camp];
  return team === 'CHAOS' ? { x: 1 - p.x, y: 1 - p.y } : p;
}
// which half of the map a camp is on, for each side
function campSide(team, camp) {
  const p = campPos(team, camp);
  return p.x + p.y < 1 ? 'top' : 'bot';
}

// ---- Full-clear routes (lol-coaching.net, lolsuggest, boostroom) ----
// Expected finish times are derived from a 0:55 start and the Gold-median full clear (3:04, Fogbreak,
// 188,054 games), ±15s. Rank offsets: Master+ −8s, Iron +11s.
const ROUTES = {
  'FC-B': { name: 'Blue-start full clear', camps: ['blue', 'gromp', 'wolves', 'raptors', 'red', 'krugs'], done: [75, 97, 122, 145, 168, 186] },
  'FC-R': { name: 'Red-start full clear',  camps: ['red', 'krugs', 'raptors', 'wolves', 'blue', 'gromp'], done: [75, 97, 122, 145, 168, 186] },
};
const FULL_CLEAR_MEDIAN = { iron: 195, bronze: 191, silver: 188, gold: 184, plat: 182, emerald: 180, diamond: 179, master: 176 };

// ---- Jungler archetypes (LoL Recommender clear-time data 26.24; lol-coaching.net) ----
const JUNGLE_ARCHETYPE = {
  farmer: ['Karthus', 'Shyvana', 'Lillia', 'Graves', 'MasterYi', 'Kayn', 'Udyr', 'Taliyah', 'Belveth', 'Kindred', 'Diana', 'Hecarim', 'Ekko', 'Brand', 'Zyra'],
  ganker: ['LeeSin', 'Elise', 'XinZhao', 'Vi', 'JarvanIV', 'Rammus', 'Poppy', 'Naafiri', 'Pantheon', 'Qiyana'],
  spike6: ['Nocturne', 'Evelynn', 'Rengar', 'Khazix', 'Shaco', 'Fiddlesticks'],
  duelist: ['Olaf', 'Volibear', 'Warwick', 'Nidalee', 'Briar', 'Trundle', 'Viego', 'RekSai', 'Wukong', 'MonkeyKing'],
  tank: ['Sejuani', 'Skarner', 'Chogath', 'Malphite', 'Zac', 'Maokai', 'Amumu', 'Nunu', 'Ivern', 'Shen', 'Rell'],
};
function archetypeOf(key) {
  for (const [k, list] of Object.entries(JUNGLE_ARCHETYPE)) if (list.includes(key)) return k;
  return null;
}

// Hard crowd control that makes a lane gankable (point-and-click or reliable CC). Editorial list.
const LANE_CC = new Set(['Leona', 'Nautilus', 'Thresh', 'Blitzcrank', 'Pyke', 'Rell', 'Alistar', 'Rakan', 'Pantheon', 'Morgana', 'Lux', 'Zyra',
  'Taric', 'Braum', 'Maokai', 'Ashe', 'Varus', 'Xayah', 'Neeko', 'Annie', 'Syndra', 'Ahri', 'Lissandra', 'Twisted Fate', 'TwistedFate', 'Malzahar',
  'Galio', 'Renekton', 'Sett', 'Darius', 'Garen', 'Malphite', 'Ornn', 'Poppy', 'Shen', 'Sion', 'Jax', 'Irelia', 'Ryze', 'Veigar', 'Vex', 'Annie', 'Seraphine']);
// Laners with little or no escape, so a gank converts (editorial list).
const IMMOBILE = new Set(['Jhin', 'MissFortune', 'Ashe', 'Varus', 'Jinx', 'Seraphine', 'Sona', 'Swain', 'Karthus', 'Xerath', 'Velkoz', 'Lux', 'Ziggs',
  'Brand', 'Zyra', 'Senna', 'Nasus', 'Mordekaiser', 'Garen', 'Darius', 'Sion', 'Malphite', 'Chogath', 'Veigar', 'Annie', 'Orianna', 'Viktor', 'Anivia', 'Kayle']);

// ---- Objectives (26.1) ----
const OBJ = { dragonFirst: 300, dragonRespawn: 300, grubsFirst: 480, grubsLeave: 885, heraldFirst: 900, heraldLeave: 1185, baronFirst: 1200, baronRespawn: 360, elderAfterSoul: 360, baronBuff: 180, elderBuff: 150 };

// ---- Benchmarks to sanity-check calls (Gamercraft, EloAscend, Fogbreak) ----
const BENCH = {
  jungleCsAt4min: 28,                 // after a full clear (LoL Recommender)
  csPerMinGold: { TOP: 6.2, JUNGLE: 6.3, MIDDLE: 6.1, BOTTOM: 6.3, UTILITY: 1.4 },
  csAt10Gold: 66,
};

// ---- Role detection items (patch 25.09 / 26.1) ----
const JUNGLE_PETS = new Set([1101, 1102, 1103]);         // Scorchclaw Pup, Gustwalker Hatchling, Mosstomper Seedling
const SUPPORT_ITEM_NAMES = /World Atlas|Runic Compass|Bounty of Worlds|Zaz'Zak|Solstice Sleigh|Bloodsong|Dream Maker|Celestial Opposition/i;
const MID_QUEST_BOOTS = /Crimson Lucidity|Swiftmarch|Spellslinger's Shoes|Gunmetal Greaves|Chainlaced Crushers|Armored Advance/i;

const SOURCES = [
  'Patch 26.1 notes — leagueoflegends.com/en-us/news/game-updates/patch-26-1-notes/',
  'LoL wiki camp infoboxes (Blue Sentinel, Red Brambleback, Murk Wolf, Raptor, Gromp, Krug, Rift Scuttler)',
  'Fogbreak — jungle full clear time by rank (188,054 games, 26.20–26.22)',
  'LoL Recommender — jungle clear times (26.24)',
  'lol-coaching.net — jungle pathing; lolsuggest — jungle pathing guide; boostroom — clear routes',
  'Riot developer policy (11 Mar 2025); Overwolf Riot compliance page',
  'expcarry — wave management, minion schedule, level 2, recall (checked for 26.24)',
  'Boostroom — objective control 90-60-30 setup; Dignitas — objective timing, objective control, decision making',
  'Metabot — recall timing and gold; Mobalytics — recall timers, wave management, split push, support, playing from behind',
  'Dodge.gg mid lane guide 2026; loltheory roaming; Hotspawn teamfighting',
  'Full call-by-call list: docs/coaching-sources.md',
];

module.exports = { PATCH, CAMPS, SCUTTLE_FIRST, SCUTTLE_RESPAWN, campPos, campSide, ROUTES, FULL_CLEAR_MEDIAN, JUNGLE_ARCHETYPE, archetypeOf,
  LANE_CC, IMMOBILE, OBJ, BENCH, JUNGLE_PETS, SUPPORT_ITEM_NAMES, MID_QUEST_BOOTS, SOURCES };
