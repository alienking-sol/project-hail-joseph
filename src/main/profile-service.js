/*
 * Profile page backend: linked account, ranked, mastery, match history.
 * Pulls from the Riot Web API with your own key; the League client is only
 * used to auto-fill which account to link.
 */
const { RiotApi, PLATFORMS } = require('./riotapi');
const { detectAccount } = require('./lcu');
const P = require('../core/profile');

class ProfileService {
  constructor(settings, icons, cacheDir) {
    this.settings = settings;
    this.icons = icons;
    this.api = new RiotApi(cacheDir, () => this.settings.data.riotApiKey);
    this.rows = [];
    this.loadedIds = [];
    this.static = null;
  }

  account() { return this.settings.data.account || null; }

  async state() {
    return {
      account: this.account(), hasKey: !!(this.settings.data.riotApiKey || '').trim(), platforms: PLATFORMS,
    };
  }

  async detect() {
    try { return await detectAccount(this.settings.data.leagueDir); } catch (e) { return null; }
  }

  setKey(key) { this.settings.set({ riotApiKey: String(key || '').trim() }); return true; }

  async link({ gameName, tagLine, platform }) {
    gameName = String(gameName || '').trim(); tagLine = String(tagLine || '').replace(/^#/, '').trim();
    if (!gameName || !tagLine) throw new Error('Enter your Riot ID as name and tag, for example Foster and NA1.');
    const acc = await this.api.account(gameName, tagLine, platform);
    if (!acc) throw new Error(`No account called ${gameName}#${tagLine} in that region.`);
    this.settings.set({ account: { gameName: acc.gameName, tagLine: acc.tagLine, puuid: acc.puuid, platform } });
    this.rows = []; this.loadedIds = [];
    return this.account();
  }

  unlink() { this.settings.set({ account: null }); this.rows = []; this.loadedIds = []; return true; }

  async staticData() {
    if (this.static) return this.static;
    const [ver, champs, summ, runes] = await Promise.all([
      this.icons.ensureVersion().catch(() => null), this.icons.champData().catch(() => ({})),
      this.icons.json('summoner').catch(() => null), this.icons.json('runesReforged').catch(() => null),
    ]);
    const champById = {};
    for (const c of Object.values(champs || {})) champById[c.key] = { key: c.id, name: c.name };
    const spellImg = {};
    for (const s of Object.values((summ && summ.data) || {})) spellImg[s.key] = s.image && s.image.full;
    const runeImg = {};
    for (const style of runes || []) {
      runeImg[style.id] = style.icon;
      for (const slot of style.slots || []) for (const r of slot.runes || []) runeImg[r.id] = r.icon;
    }
    this.static = { ddVersion: ver, champById, spellImg, runeImg };
    if (!ver) this.static = null;           // retry next time
    return this.static || { ddVersion: null, champById, spellImg, runeImg };
  }

  async load(force) {
    const acc = this.account();
    if (!acc) throw new Error('Link your account first.');
    const st = await this.staticData();
    const [summoner, ranked, mastery, ids] = await Promise.all([
      this.api.summoner(acc.puuid, acc.platform),
      this.api.ranked(acc.puuid, acc.platform),
      this.api.mastery(acc.puuid, acc.platform, 8),
      this.api.matchIds(acc.puuid, acc.platform, 0, 20),
    ]);
    if (force || !this.rows.length || (ids && ids[0] !== this.loadedIds[0])) {
      const matches = await this.api.matches(ids || [], acc.platform);
      this.rows = matches.map((m) => P.matchRow(m, acc.puuid));
      this.loadedIds = ids || [];
    }
    return this.payload(acc, summoner, ranked, mastery, st);
  }

  async more() {
    const acc = this.account();
    const ids = await this.api.matchIds(acc.puuid, acc.platform, this.loadedIds.length, 10);
    const matches = await this.api.matches(ids || [], acc.platform);
    const rows = matches.map((m) => P.matchRow(m, acc.puuid));
    this.rows = this.rows.concat(rows);
    this.loadedIds = this.loadedIds.concat(ids || []);
    return { rows, summary: P.summarize(this.rows), more: (ids || []).length === 10 };
  }

  payload(acc, summoner, ranked, mastery, st) {
    return {
      account: acc,
      summoner: summoner ? { level: summoner.summonerLevel, icon: summoner.profileIconId } : null,
      ranked: P.rankedView(ranked),
      mastery: (mastery || []).map((m) => ({ ...(st.champById[m.championId] || { key: String(m.championId), name: String(m.championId) }), level: m.championLevel, points: m.championPoints, lastPlay: m.lastPlayTime })),
      summary: P.summarize(this.rows),
      rows: this.rows,
      more: this.loadedIds.length >= 20,
      ddVersion: st.ddVersion, spellImg: st.spellImg, runeImg: st.runeImg,
      fetchedAt: Date.now(),
    };
  }
}

module.exports = { ProfileService };
