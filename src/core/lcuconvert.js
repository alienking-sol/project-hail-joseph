/*
 * The League client's match history uses Riot's older match format
 * (participants + participantIdentities + stats). Convert it to the newer
 * Match-V5 shape so the profile analytics work on either source.
 */

const POSITION = (tl) => {
  if (!tl) return '';
  if (tl.role === 'DUO_SUPPORT' || tl.role === 'SUPPORT') return 'UTILITY';
  if (tl.lane === 'MIDDLE' || tl.lane === 'MID') return 'MIDDLE';
  if (tl.lane === 'BOTTOM' || tl.lane === 'BOT') return 'BOTTOM';
  if (tl.lane === 'TOP') return 'TOP';
  if (tl.lane === 'JUNGLE') return 'JUNGLE';
  return '';
};

function convertGame(g, champById, myPuuid) {
  if (!g || !Array.isArray(g.participants)) return null;
  const ids = {};
  for (const pi of g.participantIdentities || []) ids[pi.participantId] = pi.player || {};
  const participants = g.participants.map((p) => {
    const s = p.stats || {};
    const who = ids[p.participantId] || {};
    const champ = champById[String(p.championId)] || { key: String(p.championId), name: String(p.championId) };
    const out = {
      puuid: who.puuid || `p${p.participantId}`,
      riotIdGameName: who.gameName || who.summonerName || '', riotIdTagline: who.tagLine || '',
      championId: p.championId, championName: champ.key, teamId: p.teamId, win: !!s.win,
      teamPosition: s.teamPosition || p.teamPosition || POSITION(p.timeline),
      champLevel: s.champLevel, kills: s.kills, deaths: s.deaths, assists: s.assists,
      totalMinionsKilled: s.totalMinionsKilled, neutralMinionsKilled: s.neutralMinionsKilled,
      goldEarned: s.goldEarned, totalDamageDealtToChampions: s.totalDamageDealtToChampions,
      visionScore: s.visionScore, wardsPlaced: s.wardsPlaced, visionWardsBoughtInGame: s.visionWardsBoughtInGame,
      summoner1Id: p.spell1Id, summoner2Id: p.spell2Id,
      perks: { styles: [{ style: s.perkPrimaryStyle, selections: [{ perk: s.perk0 }] }, { style: s.perkSubStyle }] },
      doubleKills: s.doubleKills, tripleKills: s.tripleKills, quadraKills: s.quadraKills, pentaKills: s.pentaKills,
      firstBloodKill: s.firstBloodKill, firstBloodAssist: s.firstBloodAssist,
      gameEndedInEarlySurrender: s.gameEndedInEarlySurrender,
    };
    for (let i = 0; i <= 6; i++) out['item' + i] = s['item' + i] || 0;
    return out;
  });
  const minutesMs = (g.gameDuration > 100000 ? g.gameDuration : g.gameDuration * 1000);
  const teams = (g.teams || []).map((t) => ({
    teamId: t.teamId, win: t.win === 'Win' || t.win === true,
    objectives: { baron: { kills: t.baronKills || 0 }, dragon: { kills: t.dragonKills || 0 }, tower: { kills: t.towerKills || 0 }, riftHerald: { kills: t.riftHeraldKills || 0 }, horde: { kills: t.hordeKills || t.voidGrubKills || 0 } },
  }));
  return {
    metadata: { matchId: `${g.platformId || 'LCU'}_${g.gameId}`, participants: participants.map((p) => p.puuid) },
    info: {
      gameCreation: g.gameCreation, gameStartTimestamp: g.gameCreation, gameEndTimestamp: g.gameCreation + minutesMs,
      gameDuration: g.gameDuration, queueId: g.queueId, gameMode: g.gameMode, participants, teams,
    },
    _complete: participants.length >= 10 || participants.some((p) => p.puuid === myPuuid) && participants.length > 1,
  };
}

const realTier = (t) => t && t !== 'NONE' && t !== '' ? t : null;
const realDiv = (d) => (d && d !== 'NA' ? d : '');

// /lol-ranked/v1/current-ranked-stats → Riot API league-entry shape,
// plus what the client knows beyond that (peak this season, last season, placements)
function convertRanked(r) {
  const queues = (r && (r.queues || Object.values(r.queueMap || {}))) || [];
  return queues
    .filter((q) => q && q.queueType && (realTier(q.tier) || realTier(q.previousSeasonEndTier) || q.isProvisional))
    .map((q) => ({
      queueType: q.queueType, tier: realTier(q.tier), rank: realDiv(q.division), leaguePoints: q.leaguePoints || 0,
      wins: q.wins || 0, losses: q.losses || 0, hotStreak: false,
      peak: realTier(q.highestTier) ? { tier: q.highestTier, division: realDiv(q.highestDivision) } : null,
      lastSeason: realTier(q.previousSeasonEndTier) ? { tier: q.previousSeasonEndTier, division: realDiv(q.previousSeasonEndDivision) } : null,
      placementsLeft: q.isProvisional ? (q.provisionalGamesRemaining || 0) : 0,
    }));
}

module.exports = { convertGame, convertRanked, POSITION };
