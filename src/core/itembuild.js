/*
 * Situational item build from the enemy team comp.
 *
 * Inputs come from the Live Client (enemy champions + their current items)
 * and Riot's Data Dragon (champion tags/info, item names/stats). Item names
 * are matched against the current patch's item.json, so an item Riot removes
 * is skipped instead of being recommended.
 */

const HIGH_CC = new Set(['Leona', 'Nautilus', 'Thresh', 'Blitzcrank', 'Alistar', 'Rell', 'Rakan', 'Amumu', 'Sejuani', 'Zac',
  'Malphite', 'Ornn', 'Maokai', 'Lissandra', 'Ashe', 'Morgana', 'Lux', 'Varus', 'Sion', 'Annie', 'Veigar', 'Galio', 'Taric',
  'Braum', 'Poppy', 'Vi', 'JarvanIV', 'Warwick', 'Skarner', 'Nunu', 'Zyra', 'Neeko', 'Seraphine', 'Janna', 'Cassiopeia',
  'Swain', 'Syndra', 'Xerath', 'Pantheon', 'MonkeyKing', 'Diana', 'Gragas', 'Lillia', 'Rammus', 'Shen', 'Taliyah', 'Ahri',
  'Fiddlesticks', 'Yasuo', 'Yone', 'Kennen', 'Malzahar', 'Nami', 'Gnar', 'Camille', 'TahmKench', 'Bard', 'Vex', 'Hwei',
  'KSante', 'Aurora', 'Mel', 'Renata', 'Sylas', 'Jinx', 'Leblanc', 'Volibear', 'Hecarim', 'Rell']);

const HEALERS = new Set(['Soraka', 'Aatrox', 'Vladimir', 'Sylas', 'Yuumi', 'DrMundo', 'Warwick', 'Briar', 'Fiddlesticks',
  'Swain', 'Nami', 'Sona', 'Seraphine', 'Senna', 'Olaf', 'Illaoi', 'Fiora', 'Samira', 'Gwen', 'Maokai', 'Zac', 'Volibear',
  'Trundle', 'Nidalee', 'Milio', 'Ivern', 'Taric', 'Kayn', 'Udyr', 'Viego', 'Belveth', 'Nasus', 'Renata', 'Irelia', 'Vayne']);

// Champions whose Data Dragon numbers mislead (damage type or build style).
const MY_CLASS_OVERRIDE = {
  Kayle: 'AP_ONHIT', Teemo: 'AP_ONHIT', Azir: 'MAGE', Kaisa: 'MARKSMAN', KogMaw: 'MARKSMAN', Varus: 'MARKSMAN',
  Mordekaiser: 'AP_BRUISER', Gwen: 'AP_BRUISER', Rumble: 'AP_BRUISER', Sylas: 'AP_BRUISER', Lillia: 'AP_BRUISER',
  Diana: 'AP_ASSASSIN', Ekko: 'AP_ASSASSIN', Fizz: 'AP_ASSASSIN', Akali: 'AP_ASSASSIN', Evelynn: 'AP_ASSASSIN',
  Kassadin: 'AP_ASSASSIN', Katarina: 'AP_ASSASSIN', Leblanc: 'AP_ASSASSIN', Elise: 'AP_ASSASSIN', Nidalee: 'AP_ASSASSIN',
  Pyke: 'AD_ASSASSIN', Senna: 'MARKSMAN', Shaco: 'AD_ASSASSIN', Graves: 'MARKSMAN', Quinn: 'MARKSMAN', Kindred: 'MARKSMAN',
  Nilah: 'MARKSMAN', Yasuo: 'BRUISER', Yone: 'BRUISER', Gragas: 'TANK', Galio: 'TANK', Shen: 'TANK',
};
const ENEMY_AP_OVERRIDE = { Kayle: 0.65, Kaisa: 0.45, Corki: 0.7, Ezreal: 0.2, KogMaw: 0.4, Varus: 0.3, Gragas: 0.8, Galio: 0.8,
  Shyvana: 0.6, Katarina: 0.75, Jax: 0.35, Udyr: 0.4, Akshan: 0, Teemo: 1, Elise: 1, Nidalee: 0.9, Diana: 1, Ekko: 1, Sylas: 1,
  Mordekaiser: 1, Gwen: 1, Rumble: 1, Lillia: 1, Amumu: 0.8, Sejuani: 0.6, Zac: 0.8, Maokai: 0.7, Malphite: 0.7, Nautilus: 0.6,
  Leona: 0.6, Rell: 0.6, Alistar: 0.6, Braum: 0.3, Thresh: 0.6, Blitzcrank: 0.6, Ornn: 0.4, Sion: 0.3, Shen: 0.3, Poppy: 0.2 };

const CORE = {
  MARKSMAN: ['Infinity Edge', 'Phantom Dancer', 'Bloodthirster'],
  MAGE: ["Luden's Companion", 'Shadowflame', "Rabadon's Deathcap"],
  AP_ASSASSIN: ['Lich Bane', 'Shadowflame', "Rabadon's Deathcap"],
  AD_ASSASSIN: ["Youmuu's Ghostblade", 'Axiom Arc', 'Edge of Night'],
  BRUISER: ['Black Cleaver', "Sterak's Gage", "Death's Dance"],
  AP_BRUISER: ['Riftmaker', "Liandry's Torment", "Rabadon's Deathcap"],
  AP_ONHIT: ["Nashor's Tooth", 'Riftmaker', "Rabadon's Deathcap"],
  TANK: ['Sunfire Aegis', "Jak'Sho, The Protean", 'Unending Despair'],
  ENCHANTER: ['Moonstone Renewer', 'Ardent Censer', 'Redemption'],
};
const BOOTS = {
  MARKSMAN: "Berserker's Greaves", MAGE: "Sorcerer's Shoes", AP_ASSASSIN: "Sorcerer's Shoes", AD_ASSASSIN: 'Ionian Boots of Lucidity',
  BRUISER: 'Plated Steelcaps', AP_BRUISER: "Sorcerer's Shoes", AP_ONHIT: "Berserker's Greaves", TANK: 'Plated Steelcaps', ENCHANTER: 'Ionian Boots of Lucidity',
};
// situational options per class, in preference order
const SITUATIONAL = {
  antiheal: { MARKSMAN: 'Mortal Reminder', MAGE: 'Morellonomicon', AP_ASSASSIN: 'Morellonomicon', AD_ASSASSIN: 'Chempunk Chainsword',
    BRUISER: 'Chempunk Chainsword', AP_BRUISER: 'Morellonomicon', AP_ONHIT: 'Morellonomicon', TANK: 'Thornmail', ENCHANTER: null },
  tanks: { MARKSMAN: "Lord Dominik's Regards", MAGE: 'Void Staff', AP_ASSASSIN: 'Void Staff', AD_ASSASSIN: "Serylda's Grudge",
    BRUISER: 'Black Cleaver', AP_BRUISER: 'Void Staff', AP_ONHIT: 'Void Staff', TANK: null, ENCHANTER: null },
  heavyAD: { MARKSMAN: 'Guardian Angel', MAGE: "Zhonya's Hourglass", AP_ASSASSIN: "Zhonya's Hourglass", AD_ASSASSIN: 'Guardian Angel',
    BRUISER: "Randuin's Omen", AP_BRUISER: "Zhonya's Hourglass", AP_ONHIT: "Zhonya's Hourglass", TANK: "Randuin's Omen", ENCHANTER: "Knight's Vow" },
  heavyAP: { MARKSMAN: 'Mercurial Scimitar', MAGE: "Banshee's Veil", AP_ASSASSIN: "Banshee's Veil", AD_ASSASSIN: 'Maw of Malmortius',
    BRUISER: 'Maw of Malmortius', AP_BRUISER: "Banshee's Veil", AP_ONHIT: "Wit's End", TANK: 'Force of Nature', ENCHANTER: 'Mikael\'s Blessing' },
  cc: { MARKSMAN: 'Mercurial Scimitar', MAGE: "Banshee's Veil", AP_ASSASSIN: "Banshee's Veil", AD_ASSASSIN: 'Mercurial Scimitar',
    BRUISER: "Sterak's Gage", AP_BRUISER: "Banshee's Veil", AP_ONHIT: "Banshee's Veil", TANK: null, ENCHANTER: "Mikael's Blessing" },
  burst: { MARKSMAN: 'Immortal Shieldbow', MAGE: "Zhonya's Hourglass", AP_ASSASSIN: "Zhonya's Hourglass", AD_ASSASSIN: 'Edge of Night',
    BRUISER: "Sterak's Gage", AP_BRUISER: "Zhonya's Hourglass", AP_ONHIT: "Zhonya's Hourglass", TANK: null, ENCHANTER: 'Locket of the Iron Solari' },
  autos: { TANK: 'Thornmail', BRUISER: "Randuin's Omen", ENCHANTER: null },
};
const FILLER = {
  MARKSMAN: ["Lord Dominik's Regards", 'Guardian Angel', 'Kraken Slayer'], MAGE: ['Void Staff', "Zhonya's Hourglass", "Banshee's Veil"],
  AP_ASSASSIN: ['Void Staff', "Zhonya's Hourglass"], AD_ASSASSIN: ["Serylda's Grudge", 'Guardian Angel'],
  BRUISER: ['Spirit Visage', 'Guardian Angel'], AP_BRUISER: ['Void Staff', "Zhonya's Hourglass"], AP_ONHIT: ['Void Staff', "Zhonya's Hourglass"],
  TANK: ['Thornmail', 'Force of Nature', "Randuin's Omen"], ENCHANTER: ["Mikael's Blessing", "Staff of Flowing Water", "Knight's Vow"],
};

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Data Dragon item.json → lookup by normalised name (Summoner's Rift, purchasable)
function indexItems(itemJson) {
  const byName = new Map(), byId = new Map();
  for (const [id, it] of Object.entries((itemJson && itemJson.data) || {})) {
    byId.set(Number(id), it);
    if (Number(id) >= 10000) continue;                       // mode-specific copies
    if (it.maps && it.maps['11'] === false) continue;
    if (it.gold && it.gold.purchasable === false) continue;
    const k = norm(it.name);
    if (!byName.has(k)) byName.set(k, Object.assign({ id: Number(id) }, it));
  }
  return { byName, byId };
}

function classOf(key, champ) {
  if (MY_CLASS_OVERRIDE[key]) return MY_CLASS_OVERRIDE[key];
  const tags = (champ && champ.tags) || [];
  const info = (champ && champ.info) || { attack: 5, magic: 5 };
  const ap = info.magic > info.attack;
  if (tags[0] === 'Tank') return 'TANK';
  if (tags.includes('Marksman')) return 'MARKSMAN';
  if (tags[0] === 'Support') return ap ? 'ENCHANTER' : 'TANK';
  if (tags[0] === 'Assassin') return ap ? 'AP_ASSASSIN' : 'AD_ASSASSIN';
  if (tags[0] === 'Mage') return 'MAGE';
  if (tags[0] === 'Fighter') return ap ? 'AP_BRUISER' : 'BRUISER';
  return ap ? 'MAGE' : 'BRUISER';
}

function apShareFromItems(items, idx) {
  let ad = 0, ap = 0;
  for (const it of items || []) {
    const d = idx.byId.get(it.itemID);
    if (!d || !d.stats || !(d.gold && d.gold.total >= 900)) continue;
    const s = d.stats;
    ap += (s.FlatMagicDamageMod || 0);
    ad += (s.FlatPhysicalDamageMod || 0) * 1.6 + (s.PercentAttackSpeedMod || 0) * 100 + (s.FlatCritChanceMod || 0) * 120;
  }
  return ad + ap > 0 ? { share: ap / (ad + ap), weight: Math.min(1, (ad + ap) / 150) } : null;
}

function analyzeEnemies(enemies, champData, idx) {
  let adW = 0, apW = 0;
  const out = { list: [], cc: 0, healers: 0, tanks: 0, assassins: 0, autos: 0 };
  for (const e of enemies) {
    const c = champData[e.champKey] || {};
    const tags = c.tags || [];
    const info = c.info || { attack: 5, magic: 5, defense: 5 };
    let apShare = ENEMY_AP_OVERRIDE[e.champKey] != null ? ENEMY_AP_OVERRIDE[e.champKey] : info.magic / Math.max(1, info.attack + info.magic);
    const fromItems = apShareFromItems(e.items, idx);
    if (fromItems) apShare = apShare * (1 - 0.6 * fromItems.weight) + fromItems.share * 0.6 * fromItems.weight;
    const isTank = tags[0] === 'Tank' || (tags.includes('Tank') && info.defense >= 7);
    const isSupport = tags[0] === 'Support' || e.role === 'UTILITY';
    const w = isTank || isSupport ? 0.6 : 1;          // tanks/supports deal less of the damage
    apW += apShare * w; adW += (1 - apShare) * w;
    if (HIGH_CC.has(e.champKey)) out.cc++;
    if (HEALERS.has(e.champKey)) out.healers++;
    if (isTank) out.tanks++;
    if (tags[0] === 'Assassin') out.assassins++;
    if (tags.includes('Marksman') || ['Fiora', 'Jax', 'Yasuo', 'Yone', 'Tryndamere', 'MasterYi', 'Irelia', 'Belveth', 'Nilah', 'Kayle'].includes(e.champKey)) out.autos++;
    out.list.push({ champ: e.champ, key: e.champKey, ap: apShare, tank: isTank });
  }
  const tot = adW + apW || 1;
  out.adPct = Math.round((adW / tot) * 100);
  out.apPct = 100 - out.adPct;
  out.ccLevel = out.cc >= 4 ? 'High' : out.cc >= 2 ? 'Medium' : 'Low';
  return out;
}

function buildFor(me, enemies, champData, itemJson) {
  const idx = indexItems(itemJson);
  const my = champData[me.champKey] || {};
  const cls = classOf(me.champKey, my);
  const comp = analyzeEnemies(enemies, champData, idx);
  const owned = new Set((me.items || []).map((i) => i.itemID));
  const picks = [];
  const add = (name, reason) => {
    if (!name || picks.length >= 6) return;
    const it = idx.byName.get(norm(name));
    if (!it || picks.some((p) => p.id === it.id)) return;
    picks.push({ id: it.id, name: it.name, reason, owned: owned.has(it.id) });
  };

  // boots
  let boots = BOOTS[cls], bootsWhy = 'boots';
  if (comp.ccLevel === 'High' || comp.apPct >= 62) { boots = "Mercury's Treads"; bootsWhy = comp.ccLevel === 'High' ? `vs ${comp.cc} CC champs` : `vs ${comp.apPct}% AP`; }
  else if (comp.adPct >= 62 && comp.autos >= 2 && cls !== 'MAGE') { boots = 'Plated Steelcaps'; bootsWhy = `vs ${comp.autos} auto-attackers`; }

  const core = CORE[cls] || [];
  add(core[0], 'core');
  add(core[1], 'core');
  if (cls !== 'ENCHANTER') add(boots, bootsWhy); else core.length && add(core[2], 'core');

  // situational, most urgent first
  const sit = [];
  if (comp.healers >= 2) sit.push([SITUATIONAL.antiheal[cls], `anti-heal · ${comp.healers} healers`, comp.healers]);
  if (comp.tanks >= 2) sit.push([SITUATIONAL.tanks[cls], `vs ${comp.tanks} tanks`, comp.tanks + 0.5]);
  if (comp.adPct >= 65) sit.push([SITUATIONAL.heavyAD[cls], `vs ${comp.adPct}% AD`, (comp.adPct - 50) / 10]);
  if (comp.apPct >= 60) sit.push([SITUATIONAL.heavyAP[cls], `vs ${comp.apPct}% AP`, (comp.apPct - 45) / 10]);
  if (comp.ccLevel === 'High') sit.push([SITUATIONAL.cc[cls], `vs ${comp.cc} CC champs`, comp.cc - 1]);
  if (comp.assassins >= 2) sit.push([SITUATIONAL.burst[cls], `vs ${comp.assassins} assassins`, comp.assassins + 0.5]);
  if (comp.autos >= 3 && SITUATIONAL.autos[cls]) sit.push([SITUATIONAL.autos[cls], `vs ${comp.autos} auto-attackers`, comp.autos - 1]);
  sit.sort((a, b) => b[2] - a[2]);
  if (cls === 'ENCHANTER') add(boots, bootsWhy);
  for (const [name, why] of sit) add(name, why);
  for (const name of core.slice(2)) add(name, 'core');
  for (const name of FILLER[cls] || []) add(name, 'flex');

  return { cls, comp, boots, items: picks };
}

module.exports = { buildFor, analyzeEnemies, classOf, indexItems, HIGH_CC, HEALERS, CORE };
