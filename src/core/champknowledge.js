/*
 * Champion knowledge for the coach.
 *
 * Two layers:
 *  1. Rules that cover every champion automatically, from Data Dragon's class tags:
 *     which finished-item count is the big spike (a marksman's 2nd and 3rd item,
 *     a mage's or bruiser's 1st and 2nd, a tank's 1st) and which champions have
 *     no level-6 ultimate spike (their ult is learned at level 1).
 *  2. Hand-written notes for the most-played champions:
 *     scale  — when the champion is strongest: 'early', 'mid' or 'late'
 *     own    — what to say when YOU hit a level (level → text)
 *     vs     — what to say when an ENEMY hits a level (level → text)
 *
 * Notes describe the champion; they don't tell the player what to do. Only
 * long-standing kit facts are used, so patches rarely break them. Keys are
 * Data Dragon ids (e.g. "MonkeyKing" for Wukong, "Khazix" for Kha'Zix).
 */
const { classOf } = require('./itembuild');

// Ultimate (or form swap) available from level 1: no level-6 spike to call.
const NO_LEVEL6 = new Set(['Elise', 'Jayce', 'Nidalee', 'Karma', 'Udyr', 'Hwei']);

// Finished legendary counts that are real spikes, by class.
const ITEM_SPIKES = {
  MARKSMAN: [2, 3], MAGE: [1, 2], AP_ASSASSIN: [1, 2], AD_ASSASSIN: [1, 2],
  BRUISER: [1, 2], AP_BRUISER: [1, 2], TANK: [1], ENCHANTER: [1],
};

const N = (scale, own, vs) => ({ scale, own: own || {}, vs: vs || {} });

const CHAMPS = {
  // ---------- top ----------
  Aatrox: N('mid', { 6: 'Level 6 — World Ender: more damage and healing, fight window' }, { 6: 'Aatrox has ult — his healing spikes, long fights favour him' }),
  Camille: N('mid', {}, { 6: 'Camille has ult — she can lock one target in' }),
  Chogath: N('late', {}, { 6: "Cho'Gath has ult — it executes at low HP" }),
  Darius: N('early', { 6: 'Level 6 — your ult resets on kills, all-in window at 5 stacks' }, { 6: 'Darius has ult — the dunk executes at low HP, 5 stacks is his all-in' }),
  DrMundo: N('late', {}, { 6: 'Mundo has ult — he heals back most of a trade' }),
  Fiora: N('late', { 6: 'Level 6 — Grand Challenge, duel window' }, { 6: 'Fiora has ult — long duels favour her' }),
  Gangplank: N('late'),
  Garen: N('mid', {}, { 6: 'Garen has ult — it executes at low HP' }),
  Gnar: N('mid', {}, { 6: 'Gnar has ult — Mega Gnar can stun you into walls' }),
  Gwen: N('late', { 6: 'Level 6 — Needlework, trade window' }),
  Illaoi: N('mid', {}, { 6: 'Illaoi has ult — fighting inside her tentacles favours her' }),
  Irelia: N('mid', {}, { 6: 'Irelia has ult — her all-in is strongest with a full passive' }),
  Jax: N('late', { 6: 'Level 6 — Grandmaster at Arms, duel window' }, { 6: 'Jax has ult — his E blocks auto attacks, trade after it' }),
  Jayce: N('early'),
  KSante: N('mid', {}, { 6: "K'Sante has ult — he can knock you out of your team" }),
  Kayle: N('late',
    { 6: "Level 6 — you're ranged now, trade window", 11: 'Level 11 — your waves clear fast, push window', 16: 'Level 16 — full power, group and fight' },
    { 6: 'Kayle is ranged now — she gets much stronger at 11 and 16', 11: 'Kayle hit 11 — her waves clear fast now', 16: 'Kayle hit 16 — she is at full power' }),
  Kennen: N('mid', {}, { 6: 'Kennen has ult — grouped teams get stunned together' }),
  Kled: N('early'),
  Malphite: N('mid', { 6: 'Level 6 — Unstoppable Force, engage window' }, { 6: 'Malphite has ult — he can engage from long range' }),
  Mordekaiser: N('mid', { 6: 'Level 6 — Realm of Death, 1v1 window' }, { 6: 'Mordekaiser has ult — he can pull one target into a 1v1' }),
  Nasus: N('late', { 6: 'Level 6 — Fury of the Sands, trade window while it lasts' }, { 6: 'Nasus has ult — avoid fighting him while it lasts' }),
  Olaf: N('early', {}, { 6: "Olaf has ult — he can't be slowed or stunned while it's up" }),
  Ornn: N('late'),
  Pantheon: N('early'),
  Poppy: N('mid'),
  Quinn: N('early'),
  Renekton: N('early', {}, { 6: 'Renekton has ult — his all-in is strongest early' }),
  Riven: N('mid', { 6: 'Level 6 — Blade of the Exile, all-in window' }, { 6: 'Riven has ult — her damage spikes on all-ins' }),
  Rumble: N('mid', {}, { 6: 'Rumble has ult — spread out in fights' }),
  Sett: N('mid'),
  Shen: N('mid', { 6: 'Level 6 — Stand United, you can shield an ally anywhere' }, { 6: 'Shen has ult — he can join any fight, his lane is open when he does' }),
  Sion: N('late'),
  Singed: N('mid'),
  Teemo: N('mid', {}, { 6: 'Teemo has ult — his mushrooms make bushes unsafe' }),
  Trundle: N('mid', {}, { 6: 'Trundle has ult — he steals tankiness from his target' }),
  Tryndamere: N('mid', {}, { 6: "Tryndamere has ult — he can't die for 5 seconds" }),
  Urgot: N('mid', {}, { 6: 'Urgot has ult — it executes below a quarter HP' }),
  Volibear: N('early'),
  Yorick: N('late'),
  Yasuo: N('mid'),
  Yone: N('mid', {}, { 6: 'Yone has ult — it knocks up everyone in a line' }),
  Vladimir: N('late'),
  Gragas: N('mid'),
  Sylas: N('mid'),
  Warwick: N('early', {}, { 6: 'Warwick has ult — it suppresses, low HP draws him in' }),
  MonkeyKing: N('mid', {}, { 6: 'Wukong has ult — it knocks up everyone around him' }),
  // ---------- jungle ----------
  Amumu: N('mid', { 6: 'Level 6 — Curse of the Sad Mummy, engage window' }, { 6: 'Amumu has ult — grouped teams get stunned together' }),
  Belveth: N('late'),
  Briar: N('early'),
  Diana: N('mid', {}, { 6: 'Diana has ult — she pulls in everyone near her' }),
  Ekko: N('mid', {}, { 6: 'Ekko has ult — he rewinds to safety, burst him after' }),
  Elise: N('early'),
  Evelynn: N('mid', { 6: 'Level 6 — you camouflage now, gank window' }, { 6: 'Evelynn hit 6 — she is invisible, control wards find her' }),
  Fiddlesticks: N('mid', {}, { 6: 'Fiddlesticks has ult — he engages from fog, ward around fights' }),
  Graves: N('mid'),
  Hecarim: N('mid', {}, { 6: 'Hecarim has ult — he charges in from long range' }),
  JarvanIV: N('early', {}, { 6: 'Jarvan has ult — he can trap you in terrain' }),
  Karthus: N('late', { 6: 'Level 6 — Requiem hits everyone, check low-HP enemies' }, { 6: 'Karthus has ult — it hits everyone on the map at low HP' }),
  Kayn: N('mid'),
  Khazix: N('mid', { 6: 'Level 6 — you can go invisible, gank window' }, { 6: "Kha'Zix has ult — he can go invisible, isolated targets are his" }),
  Kindred: N('late'),
  LeeSin: N('early'),
  Lillia: N('mid', {}, { 6: 'Lillia has ult — it puts her targets to sleep' }),
  MasterYi: N('late', {}, { 6: 'Master Yi has ult — he ignores slows, kills reset him' }),
  Nidalee: N('early'),
  Nocturne: N('mid', { 6: 'Level 6 — Paranoia, dive window' }, { 6: 'Nocturne has ult — he dives from far and removes vision' }),
  Nunu: N('mid'),
  Rammus: N('mid'),
  RekSai: N('early'),
  Rengar: N('mid', { 6: 'Level 6 — Thrill of the Hunt, gank window' }, { 6: 'Rengar has ult — he can leap from invisibility, stay near allies' }),
  Sejuani: N('mid', {}, { 6: 'Sejuani has ult — it stuns from long range' }),
  Shaco: N('early'),
  Shyvana: N('late'),
  Skarner: N('mid', {}, { 6: 'Skarner has ult — he can drag a target to his team' }),
  Taliyah: N('mid'),
  Udyr: N('mid'),
  Vi: N('mid', { 6: 'Level 6 — Cease and Desist, gank window' }, { 6: "Vi has ult — she can't be stopped reaching one target" }),
  Viego: N('mid'),
  XinZhao: N('early'),
  Zac: N('mid', {}, { 6: 'Zac has ult — it knocks up and bounces him in' }),
  // ---------- mid ----------
  Ahri: N('mid', { 6: 'Level 6 — Spirit Rush, all-in and roam window' }, { 6: 'Ahri has ult — three dashes, her all-in got stronger' }),
  Akali: N('mid', { 6: 'Level 6 — Perfect Execution, all-in window' }, { 6: 'Akali has ult — she can dash in from range' }),
  Anivia: N('late'),
  Annie: N('mid', { 6: 'Level 6 — Tibbers, all-in window with stun up' }, { 6: 'Annie has ult — watch her stun stacks' }),
  AurelionSol: N('late'),
  Azir: N('late'),
  Cassiopeia: N('late'),
  Corki: N('mid'),
  Fizz: N('mid', { 6: 'Level 6 — Chum the Waters, all-in window' }, { 6: 'Fizz has ult — his shark knocks up' }),
  Galio: N('mid', { 6: 'Level 6 — Hero\'s Entrance, you can join fights across the map' }, { 6: 'Galio has ult — he can join fights across the map' }),
  Hwei: N('mid'),
  Kassadin: N('late', { 6: 'Level 6 — Riftwalk, trade window', 16: 'Level 16 — full power' }, { 6: 'Kassadin has ult — he gets much stronger at 16', 16: 'Kassadin hit 16 — he is at full power' }),
  Katarina: N('mid', { 6: 'Level 6 — Death Lotus, all-in window' }, { 6: 'Katarina has ult — save stuns to stop it' }),
  Leblanc: N('early'),
  Lux: N('mid', {}, { 6: 'Lux has ult — it hits from very long range' }),
  Malzahar: N('mid', { 6: 'Level 6 — Nether Grasp, all-in window' }, { 6: 'Malzahar has ult — it suppresses' }),
  Naafiri: N('mid'),
  Orianna: N('late'),
  Qiyana: N('mid'),
  Ryze: N('late'),
  Syndra: N('mid', { 6: 'Level 6 — Unleashed Power, all-in window' }, { 6: 'Syndra has ult — big burst at low HP' }),
  Talon: N('mid', { 6: 'Level 6 — Shadow Assault, roam window' }, { 6: 'Talon has ult — his roams and all-ins got stronger' }),
  TwistedFate: N('mid', { 6: 'Level 6 — Destiny, roam window to side lanes' }, { 6: 'Twisted Fate has ult — he can teleport to any lane' }),
  Veigar: N('late', {}, { 6: 'Veigar has ult — it executes at low HP' }),
  Velkoz: N('mid'),
  Viktor: N('late'),
  Vex: N('mid'),
  Xerath: N('mid'),
  Zed: N('mid', { 6: 'Level 6 — Death Mark, all-in window' }, { 6: 'Zed has ult — he can all-in from range' }),
  Ziggs: N('mid'),
  Zoe: N('mid'),
  Smolder: N('late'),
  Aurora: N('mid'),
  // ---------- bot ----------
  Aphelios: N('late'),
  Ashe: N('mid'),
  Caitlyn: N('early'),
  Draven: N('early'),
  Ezreal: N('mid'),
  Jhin: N('mid'),
  Jinx: N('late'),
  Kaisa: N('late'),
  Kalista: N('early'),
  KogMaw: N('late'),
  Lucian: N('early'),
  MissFortune: N('mid', {}, { 6: 'Miss Fortune has ult — her cone shreds grouped teams' }),
  Nilah: N('late'),
  Samira: N('mid'),
  Sivir: N('mid'),
  Tristana: N('late'),
  Twitch: N('late', {}, { 6: 'Twitch has ult — he shoots through lines from invisibility' }),
  Varus: N('mid'),
  Vayne: N('late'),
  Xayah: N('mid'),
  Zeri: N('late'),
  // ---------- support ----------
  Alistar: N('early'),
  Bard: N('mid'),
  Blitzcrank: N('early'),
  Braum: N('mid'),
  Janna: N('mid'),
  Karma: N('early'),
  Leona: N('early', { 6: 'Level 6 — Solar Flare, engage window' }, { 6: 'Leona has ult — it stuns everyone in the middle' }),
  Lulu: N('mid'),
  Milio: N('mid'),
  Morgana: N('mid'),
  Nami: N('mid'),
  Nautilus: N('early', { 6: 'Level 6 — Depth Charge, engage window' }, { 6: 'Nautilus has ult — it knocks up from range' }),
  Pyke: N('mid', { 6: 'Level 6 — Death from Below executes low-HP targets' }, { 6: 'Pyke has ult — it executes low-HP targets' }),
  Rakan: N('mid'),
  Rell: N('early'),
  Renata: N('mid'),
  Seraphine: N('late'),
  Sona: N('late'),
  Soraka: N('mid'),
  TahmKench: N('mid'),
  Taric: N('mid'),
  Thresh: N('mid'),
  Yuumi: N('late'),
  Zilean: N('late'),
  Zyra: N('mid'),
  // ---------- added after the Data Dragon check ----------
  Akshan: N('mid'),
  Ambessa: N('mid'),
  Brand: N('mid', {}, { 6: 'Brand has ult — it bounces between grouped targets' }),
  Heimerdinger: N('early'),
  Ivern: N('mid'),
  Lissandra: N('mid', {}, { 6: 'Lissandra has ult — it can stun one target' }),
  Maokai: N('mid'),
  Neeko: N('mid', {}, { 6: 'Neeko has ult — it stuns everyone around her' }),
  Senna: N('late'),
  Swain: N('mid'),
  // newest champions: no notes yet, 'mid' keeps them out of early/late matchup calls
  Locke: N('mid'),
  Mel: N('mid'),
  Yunara: N('mid'),
  Zaahen: N('mid'),
};

function infoFor(key) { return CHAMPS[key] || null; }

// Finished-item counts worth calling for this champion
function itemSpikeCounts(key, champData) {
  const cls = classOf(key, champData && champData[key]);
  return ITEM_SPIKES[cls] || [1, 2];
}

// One-line matchup note when one side is an early-game champion and the other late-game.
function matchupNote(myKey, oppKey, oppName) {
  const a = CHAMPS[myKey], b = CHAMPS[oppKey];
  if (!a || !b) return null;
  if (a.scale === 'late' && b.scale === 'early') return `${oppName} is stronger early — you outscale later`;
  if (a.scale === 'early' && b.scale === 'late') return `You're stronger early vs ${oppName} — they outscale you later`;
  return null;
}

module.exports = { CHAMPS, NO_LEVEL6, ITEM_SPIKES, infoFor, itemSpikeCounts, matchupNote };
