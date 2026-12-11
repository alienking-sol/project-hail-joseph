// Synthetic Match-V5 payloads (same shape as Riot's /lol/match/v5/matches/{id}).
const ME = 'puuid-foster';
const POOL = ['Kayle', 'Darius', 'Garen', 'Malphite', 'Ahri', 'Jinx', 'Thresh', 'LeeSin', 'Zed', 'Lux', 'Ornn', 'Kaisa', 'Nautilus', 'Viego', 'Sett', 'Orianna', 'Ezreal', 'Leona', 'Graves', 'Fiora'];
const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

function rnd(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

function makeMatch(i, o) {
  o = o || {};
  const r = rnd(1000 + i * 7);
  const minutes = o.minutes || 22 + Math.floor(r() * 16);
  const win = o.win != null ? o.win : r() > 0.45;
  const participants = [];
  for (let t = 0; t < 2; t++) for (let p = 0; p < 5; p++) {
    const isMe = t === 0 && p === 0;
    const teamWins = t === 0 ? win : !win;
    const champ = isMe ? (o.champ || 'Kayle') : POOL[(i * 3 + t * 5 + p + 1) % POOL.length];
    const k = isMe && o.k != null ? o.k : Math.floor(r() * (teamWins ? 10 : 6));
    const d = isMe && o.d != null ? o.d : Math.floor(r() * (teamWins ? 5 : 9));
    participants.push({
      puuid: isMe ? ME : `p-${i}-${t}-${p}`, riotIdGameName: isMe ? 'Foster' : `Player${t}${p}`, riotIdTagline: isMe ? 'NA1' : '0000',
      championName: champ, championId: 10 + p, teamId: t === 0 ? 100 : 200, win: teamWins, teamPosition: isMe ? (o.pos || 'TOP') : POS[p],
      champLevel: 12 + Math.floor(r() * 6), kills: k, deaths: d, assists: Math.floor(r() * 12),
      totalMinionsKilled: isMe && o.cs != null ? o.cs : Math.floor(minutes * (p === 4 ? 1 : 5 + r() * 3)), neutralMinionsKilled: p === 1 ? 120 : 4,
      goldEarned: Math.floor(minutes * (330 + r() * 120)), totalDamageDealtToChampions: Math.floor(minutes * (600 + r() * 700)),
      visionScore: isMe && o.vision != null ? o.vision : Math.floor(minutes * (p === 4 ? 2.2 : 0.7 + r() * 0.6)),
      wardsPlaced: 8, visionWardsBoughtInGame: 2,
      item0: 3115, item1: 4633, item2: 3006, item3: 3089, item4: 0, item5: 3157, item6: 3340,
      summoner1Id: 4, summoner2Id: p === 1 ? 11 : 12,
      perks: { styles: [{ style: 8000, selections: [{ perk: 8010 }] }, { style: 8400 }] },
      doubleKills: k > 5 ? 1 : 0, tripleKills: 0, quadraKills: 0, pentaKills: 0, firstBloodKill: false,
      gameEndedInEarlySurrender: !!o.remake,
    });
  }
  const start = Date.UTC(2026, 11, 11, 20, 0, 0) - i * 3600 * 1000 * 5;
  return {
    metadata: { matchId: `NA1_${5000000000 + i}`, participants: participants.map((p) => p.puuid) },
    info: {
      gameCreation: start, gameStartTimestamp: start, gameEndTimestamp: start + minutes * 60000, gameDuration: o.remake ? 200 : minutes * 60,
      queueId: o.queueId || (i % 4 === 3 ? 440 : 420), gameMode: 'CLASSIC', participants,
      teams: [100, 200].map((id) => ({ teamId: id, win: id === 100 ? win : !win, objectives: { baron: { kills: 1 }, dragon: { kills: 2 }, tower: { kills: 6 }, riftHerald: { kills: 1 }, horde: { kills: 3 } } })),
    },
  };
}

function sampleHistory(n) {
  const champs = ['Kayle', 'Kayle', 'Darius', 'Kayle', 'Malphite', 'Garen', 'Kayle', 'Darius'];
  return Array.from({ length: n || 20 }, (_, i) => makeMatch(i, { champ: champs[i % champs.length] }));
}

const sampleRanked = [
  { queueType: 'RANKED_SOLO_5x5', tier: 'EMERALD', rank: 'II', leaguePoints: 54, wins: 61, losses: 52, hotStreak: true },
  { queueType: 'RANKED_FLEX_SR', tier: 'PLATINUM', rank: 'I', leaguePoints: 12, wins: 14, losses: 11 },
];

module.exports = { makeMatch, sampleHistory, sampleRanked, ME };
