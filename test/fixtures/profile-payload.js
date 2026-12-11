// Dev-only: a full profile payload for UI screenshots (HJ_PROFILE_FIXTURE).
const P = require('../../src/core/profile');
const MF = require('./matches');
function payload() {
  const rows = MF.sampleHistory(20).map((m) => P.matchRow(m, MF.ME));
  return {
    account: { gameName: 'Foster', tagLine: 'NA1', platform: 'na1', puuid: MF.ME },
    summoner: { level: 312, icon: 5367 }, levelProgress: 64, honor: { level: 4, checkpoint: 0 }, masteryScore: 1286,
    ranked: P.rankedView(MF.sampleRanked.map((e, i) => Object.assign({}, e, i === 0 ? { peak: { tier: 'DIAMOND', division: 'IV' }, lastSeason: { tier: 'EMERALD', division: 'I' } } : { lastSeason: { tier: 'GOLD', division: 'II' } }))),
    mastery: [['Kayle', 7, 412000], ['Darius', 7, 233000], ['Malphite', 6, 98000], ['Garen', 5, 61000], ['Ahri', 5, 44000]].map(([key, level, points]) => ({ key, name: key, level, points })),
    summary: P.summarize(rows), rows, more: true, ddVersion: null, spellImg: {}, runeImg: {}, fetchedAt: Date.now(),
  };
}
module.exports = { payload };
