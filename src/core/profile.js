/*
 * Profile analytics from Riot Match-V5 data: compact match rows, averages,
 * champion pool, roles, and wins-vs-losses insights.
 */

const QUEUES = {
  0: 'Custom', 400: 'Normal Draft', 420: 'Ranked Solo/Duo', 430: 'Normal Blind', 440: 'Ranked Flex', 450: 'ARAM',
  480: 'Swiftplay', 490: 'Quickplay', 700: 'Clash', 720: 'ARAM Clash', 830: 'Co-op vs AI', 840: 'Co-op vs AI', 850: 'Co-op vs AI',
  870: 'Co-op vs AI', 880: 'Co-op vs AI', 890: 'Co-op vs AI', 900: 'ARURF', 1020: 'One for All', 1300: 'Nexus Blitz',
  1700: 'Arena', 1710: 'Arena', 1900: 'URF', 2300: 'Brawl', 2400: 'ARAM Mayhem',
};
const ROLES = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' };

// Data Dragon image keys differ from Match-V5 championName for a few champions
const CHAMP_IMG_FIX = { FiddleSticks: 'Fiddlesticks' };

const round = (v, d) => Math.round(v * 10 ** (d || 0)) / 10 ** (d || 0);

function playerRow(p, teamKills, teamDmg, minutes) {
  const cs = (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0);
  return {
    puuid: p.puuid,
    name: p.riotIdGameName ? `${p.riotIdGameName}#${p.riotIdTagline || ''}` : p.summonerName || '',
    gameName: p.riotIdGameName || p.summonerName || '',
    champ: p.championName, champImg: CHAMP_IMG_FIX[p.championName] || p.championName,
    level: p.champLevel, team: p.teamId, win: !!p.win, position: p.teamPosition || p.individualPosition || '',
    k: p.kills || 0, d: p.deaths || 0, a: p.assists || 0,
    cs, csm: round(cs / minutes, 1), gold: p.goldEarned || 0, gpm: Math.round((p.goldEarned || 0) / minutes),
    dmg: p.totalDamageDealtToChampions || 0, dmgShare: teamDmg ? round((p.totalDamageDealtToChampions || 0) / teamDmg, 3) : 0,
    kp: teamKills ? round(((p.kills || 0) + (p.assists || 0)) / teamKills, 3) : 0,
    vision: p.visionScore || 0, vpm: round((p.visionScore || 0) / minutes, 2),
    wards: p.wardsPlaced || 0, controlWards: p.visionWardsBoughtInGame || p.detectorWardsPlaced || 0,
    items: [0, 1, 2, 3, 4, 5, 6].map((i) => p['item' + i] || 0),
    spells: [p.summoner1Id, p.summoner2Id],
    keystone: p.perks && p.perks.styles && p.perks.styles[0] && p.perks.styles[0].selections && p.perks.styles[0].selections[0] ? p.perks.styles[0].selections[0].perk : null,
    secondaryStyle: p.perks && p.perks.styles && p.perks.styles[1] ? p.perks.styles[1].style : null,
    multikill: p.pentaKills ? 'Penta kill' : p.quadraKills ? 'Quadra kill' : p.tripleKills ? 'Triple kill' : p.doubleKills ? 'Double kill' : null,
    firstBlood: !!(p.firstBloodKill || p.firstBloodAssist),
  };
}

function matchRow(m, puuid) {
  const info = m.info;
  const minutes = Math.max(1, (info.gameDuration > 100000 ? info.gameDuration / 1000 : info.gameDuration) / 60);
  const teams = {};
  for (const p of info.participants) {
    const t = teams[p.teamId] || (teams[p.teamId] = { kills: 0, dmg: 0, gold: 0 });
    t.kills += p.kills || 0; t.dmg += p.totalDamageDealtToChampions || 0; t.gold += p.goldEarned || 0;
  }
  const players = info.participants.map((p) => playerRow(p, teams[p.teamId].kills, teams[p.teamId].dmg, minutes));
  const me = players.find((p) => p.puuid === puuid) || players[0];
  const objectives = {};
  for (const t of info.teams || []) {
    const o = t.objectives || {};
    objectives[t.teamId] = { win: t.win, baron: (o.baron || {}).kills || 0, dragon: (o.dragon || {}).kills || 0, tower: (o.tower || {}).kills || 0, herald: (o.riftHerald || {}).kills || 0, grubs: (o.horde || {}).kills || 0, kills: teams[t.teamId] ? teams[t.teamId].kills : 0, gold: teams[t.teamId] ? teams[t.teamId].gold : 0 };
  }
  return {
    id: m.metadata.matchId,
    queueId: info.queueId, queue: QUEUES[info.queueId] || info.gameMode || `Queue ${info.queueId}`,
    start: info.gameStartTimestamp || info.gameCreation, end: info.gameEndTimestamp || null,
    minutes: round(minutes, 1),
    remake: minutes < 5 || !!(info.participants[0] && info.participants[0].gameEndedInEarlySurrender),
    win: me.win, me, myTeam: me.team,
    teams: [100, 200].map((id) => ({ id, players: players.filter((p) => p.team === id), ...(objectives[id] || {}) })),
  };
}

function avg(list, f) { return list.length ? list.reduce((s, x) => s + f(x), 0) / list.length : 0; }

function kdaRatio(k, d, a) { return d === 0 ? k + a : (k + a) / d; }

function summarize(rows) {
  const games = rows.filter((r) => !r.remake);
  const wins = games.filter((r) => r.win), losses = games.filter((r) => !r.win);
  const stat = (list) => ({
    games: list.length,
    k: round(avg(list, (r) => r.me.k), 1), d: round(avg(list, (r) => r.me.d), 1), a: round(avg(list, (r) => r.me.a), 1),
    kda: round(kdaRatio(avg(list, (r) => r.me.k), avg(list, (r) => r.me.d), avg(list, (r) => r.me.a)), 2),
    csm: round(avg(list, (r) => r.me.csm), 1), gpm: Math.round(avg(list, (r) => r.me.gpm)),
    kp: round(avg(list, (r) => r.me.kp), 3), vpm: round(avg(list, (r) => r.me.vpm), 2),
    dmgShare: round(avg(list, (r) => r.me.dmgShare), 3),
  });

  const champs = {};
  for (const r of games) {
    const c = champs[r.me.champ] || (champs[r.me.champ] = { champ: r.me.champ, champImg: r.me.champImg, list: [] });
    c.list.push(r);
  }
  const champions = Object.values(champs).map((c) => {
    const s = stat(c.list);
    const w = c.list.filter((r) => r.win).length;
    return { champ: c.champ, champImg: c.champImg, games: s.games, wins: w, wr: round(w / s.games, 3), kda: s.kda, k: s.k, d: s.d, a: s.a, csm: s.csm, kp: s.kp };
  }).sort((a, b) => b.games - a.games || b.wr - a.wr);

  const roles = {};
  for (const r of games) { const k = r.me.position || 'OTHER'; roles[k] = (roles[k] || 0) + 1; }
  const roleList = Object.entries(roles).map(([role, n]) => ({ role, label: ROLES[role] || 'Other', games: n, share: round(n / games.length, 3) })).sort((a, b) => b.games - a.games);

  const all = stat(games), W = stat(wins), L = stat(losses);
  const insights = [];
  if (wins.length >= 4 && losses.length >= 4) {
    if (L.d - W.d >= 1.5) insights.push({ tone: 'warn', text: `You die ${round(L.d - W.d, 1)} more times per game in losses (${L.d} vs ${W.d}). Staying alive is your biggest lever.` });
    if (W.csm - L.csm >= 0.6) insights.push({ tone: 'warn', text: `Your CS per minute drops from ${W.csm} in wins to ${L.csm} in losses. Farming through a bad game keeps you in it.` });
    if (W.vpm - L.vpm >= 0.25) insights.push({ tone: 'info', text: `Vision per minute is ${W.vpm} in wins and ${L.vpm} in losses. Warding more often lines up with winning.` });
    if (W.kp - L.kp >= 0.12) insights.push({ tone: 'info', text: `Kill participation falls from ${Math.round(W.kp * 100)}% to ${Math.round(L.kp * 100)}% in losses. Group with your team more when you're behind.` });
  }
  const best = champions.filter((c) => c.games >= 3).sort((a, b) => b.wr - a.wr || b.kda - a.kda)[0];
  if (best && best.wr >= 0.55) insights.push({ tone: 'good', text: `${best.champ} is your best pick lately: ${best.wins} wins in ${best.games} games, ${best.kda} KDA.` });
  const worst = champions.filter((c) => c.games >= 4).sort((a, b) => a.wr - b.wr)[0];
  if (worst && worst.wr <= 0.35 && worst !== best) insights.push({ tone: 'warn', text: `${worst.champ} is costing you games: ${worst.wins} wins in ${worst.games}. Consider benching it for now.` });
  if (games.length >= 8) {
    const recent = games.slice(0, 5).filter((r) => r.win).length;
    if (recent <= 1) insights.push({ tone: 'warn', text: `${5 - recent} losses in your last 5 games. A short break often helps more than another queue.` });
    if (recent >= 4) insights.push({ tone: 'good', text: `${recent} wins in your last 5 games. You're playing well right now.` });
  }

  return {
    games: games.length, wins: wins.length, losses: losses.length, wr: games.length ? round(wins.length / games.length, 3) : 0,
    avg: all, inWins: W, inLosses: L,
    form: games.slice(0, 20).map((r) => (r.win ? 'W' : 'L')),
    champions, roles: roleList, insights,
  };
}

function rankedView(entries) {
  const pick = (q) => (entries || []).find((e) => e.queueType === q) || null;
  const view = (e) => (e ? {
    tier: e.tier, division: e.rank, lp: e.leaguePoints, wins: e.wins, losses: e.losses, wr: round(e.wins / Math.max(1, e.wins + e.losses), 3),
    hotStreak: !!e.hotStreak, series: e.miniSeries || null, peak: e.peak || null, lastSeason: e.lastSeason || null, placementsLeft: e.placementsLeft || 0,
  } : null);
  return { solo: view(pick('RANKED_SOLO_5x5')), flex: view(pick('RANKED_FLEX_SR')) };
}

module.exports = { matchRow, summarize, rankedView, QUEUES, ROLES, kdaRatio };
