// Small slice of Data Dragon champion.json / item.json for tests.
const C = (tags, attack, magic, defense) => ({ tags, info: { attack, magic, defense, difficulty: 5 } });
const champData = {
  Kayle: C(['Fighter', 'Support'], 6, 7, 6), Darius: C(['Fighter', 'Tank'], 9, 1, 5), Khazix: C(['Assassin'], 9, 3, 4),
  Fizz: C(['Assassin', 'Fighter'], 6, 7, 4), Kaisa: C(['Marksman'], 8, 3, 5), Nautilus: C(['Tank', 'Support'], 4, 6, 6),
  Soraka: C(['Support', 'Mage'], 2, 7, 5), Aatrox: C(['Fighter', 'Tank'], 8, 3, 4), Malphite: C(['Tank', 'Fighter'], 5, 7, 9),
  Lux: C(['Mage', 'Support'], 2, 9, 4), Jinx: C(['Marksman'], 9, 4, 2), Ornn: C(['Tank', 'Fighter'], 5, 3, 9),
  Ahri: C(['Mage', 'Assassin'], 3, 8, 4), Leona: C(['Tank', 'Support'], 4, 3, 8), Zed: C(['Assassin'], 9, 1, 2), Talon: C(['Assassin'], 9, 1, 3),
};
const names = {
  3031: 'Infinity Edge', 3046: 'Phantom Dancer', 3072: 'Bloodthirster', 6655: "Luden's Companion", 4645: 'Shadowflame', 3089: "Rabadon's Deathcap",
  3115: "Nashor's Tooth", 4633: 'Riftmaker', 3157: "Zhonya's Hourglass", 3102: "Banshee's Veil", 3165: 'Morellonomicon', 3135: 'Void Staff',
  3111: "Mercury's Treads", 3047: 'Plated Steelcaps', 3020: "Sorcerer's Shoes", 3006: "Berserker's Greaves", 3091: "Wit's End",
  3033: 'Mortal Reminder', 3036: "Lord Dominik's Regards", 3026: 'Guardian Angel', 3139: 'Mercurial Scimitar', 6609: 'Chempunk Chainsword',
  3071: 'Black Cleaver', 3053: "Sterak's Gage", 6333: "Death's Dance", 3143: "Randuin's Omen", 3156: 'Maw of Malmortius', 3075: 'Thornmail',
  4401: 'Force of Nature', 3068: 'Sunfire Aegis', 6665: "Jak'Sho, The Protean", 2502: 'Unending Despair', 3158: 'Ionian Boots of Lucidity',
  3142: "Youmuu's Ghostblade", 6696: 'Axiom Arc', 3814: 'Edge of Night', 6653: "Liandry's Torment",
};
const data = {};
for (const [id, name] of Object.entries(names)) data[id] = { name, gold: { total: 3000, purchasable: true }, maps: { 11: true }, stats: {} };
data[3089].stats = { FlatMagicDamageMod: 130 };
data[3031].stats = { FlatPhysicalDamageMod: 65, FlatCritChanceMod: 0.25 };
data[223031] = { name: 'Infinity Edge', gold: { total: 3000, purchasable: true }, maps: { 11: false, 30: true }, stats: {} };
module.exports = { champData, itemJson: { data } };
