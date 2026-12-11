/*
 * Profile page backend. Everything comes from the League client running on
 * this PC: whoever is signed in, their ranked standing, mastery and recent
 * match history. No API key and no linking. The last profile is saved so it
 * still shows when the client is closed.
 */
const fs = require('fs');
const path = require('path');
const { readLockfile, lcuGet, lcuAsset } = require('./lcu');
const { convertGame, convertRanked } = require('../core/lcuconvert');
const P = require('../core/profile');

const PAGE = 20;

class ProfileService {
  constructor(settings, icons, cacheDir) {
    this.settings = settings;
    this.icons = icons;
    this.cacheFile = path.join(cacheDir, 'profile-cache.json');
    this.gameDir = path.join(cacheDir, 'lcu-games');
    fs.mkdirSync(this.gameDir, { recursive: true });
    this.rows = [];
    this.loaded = 0;
    this.static = null;
    this.me = null;
  }

  lock() {
    const lock = readLockfile(this.settings.data.leagueDir);
    if (!lock) throw Object.assign(new Error('Open the League client to load your profile.'), { code: 'NO_CLIENT' });
    return lock;
  }

  async staticData() {
    if (this.static && this.static.ddVersion) return this.static;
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
    return this.static;
  }

  // Full game (all 10 players). Finished games never change, so cache them.
  async game(lock, gameId, st) {
    const file = path.join(this.gameDir, `${gameId}.json`);
    let raw = null;
    if (fs.existsSync(file)) { try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { raw = null; } }
    if (!raw) {
      raw = await lcuGet(lock, `/lol-match-history/v1/games/${gameId}`);
      if (raw && raw.participants && raw.participants.length >= 10) fs.writeFileSync(file, JSON.stringify(raw));
    }
    return convertGame(raw, st.champById, this.me.puuid);
  }

  async history(lock, st, beg, end) {
    const r = await lcuGet(lock, `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=${beg}&endIndex=${end - 1}`);
    const list = (r && r.games && r.games.games) || [];
    list.sort((a, b) => b.gameCreation - a.gameCreation);
    const out = [];
    for (const g of list) {
      let m = null;
      try { m = await this.game(lock, g.gameId, st); } catch (e) { m = null; }
      if (!m) m = convertGame(g, st.champById, this.me.puuid);   // fall back to the summary (just you)
      if (m) out.push(P.matchRow(m, this.me.puuid));
    }
    return { rows: out, more: list.length >= end - beg };
  }

  async load() {
    let lock;
    try { lock = this.lock(); } catch (e) {
      const cached = this.cached();
      if (cached) return Object.assign(cached, { offline: true });
      throw e;
    }
    const st = await this.staticData();
    const s = await lcuGet(lock, '/lol-summoner/v1/current-summoner');
    this.me = { gameName: s.gameName || s.displayName, tagLine: s.tagLine || '', puuid: s.puuid, level: s.summonerLevel, icon: s.profileIconId };
    const [ranked, mastery, masteryScore, honor, iconUrl] = await Promise.all([
      lcuGet(lock, '/lol-ranked/v1/current-ranked-stats').catch(() => null),
      lcuGet(lock, '/lol-champion-mastery/v1/local-player/champion-mastery').catch(() => null),
      lcuGet(lock, '/lol-champion-mastery/v1/local-player/champion-mastery-score').catch(() => null),
      lcuGet(lock, '/lol-honor-v2/v1/profile').catch(() => null),
      lcuAsset(lock, `/lol-game-data/assets/v1/profile-icons/${s.profileIconId}.jpg`).catch(() => null),
    ]);
    const h = await this.history(lock, st, 0, PAGE);
    this.rows = h.rows; this.loaded = PAGE;
    const payload = {
      account: { gameName: this.me.gameName, tagLine: this.me.tagLine },
      summoner: { level: this.me.level, icon: this.me.icon, iconUrl },
      masteryScore: typeof masteryScore === 'number' ? masteryScore : (masteryScore && masteryScore.score) || null,
      honor: honor && honor.honorLevel != null ? { level: honor.honorLevel, checkpoint: honor.checkpoint || 0 } : null,
      levelProgress: s.percentCompleteForNextLevel != null ? s.percentCompleteForNextLevel : null,
      ranked: P.rankedView(convertRanked(ranked)),
      mastery: (Array.isArray(mastery) ? mastery : []).sort((a, b) => b.championPoints - a.championPoints).slice(0, 8)
        .map((m) => ({ ...(st.champById[m.championId] || { key: String(m.championId), name: String(m.championId) }), level: m.championLevel, points: m.championPoints })),
      summary: P.summarize(this.rows), rows: this.rows, more: h.more,
      ddVersion: st.ddVersion, spellImg: st.spellImg, runeImg: st.runeImg, fetchedAt: Date.now(),
    };
    try { fs.writeFileSync(this.cacheFile, JSON.stringify(payload)); } catch (e) { /* not critical */ }
    return payload;
  }

  async more() {
    const lock = this.lock();
    const st = await this.staticData();
    const h = await this.history(lock, st, this.loaded, this.loaded + 10);
    this.loaded += 10;
    this.rows = this.rows.concat(h.rows);
    return { rows: h.rows, summary: P.summarize(this.rows), more: h.more };
  }

  cached() {
    try { return JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')); } catch (e) { return null; }
  }
}

module.exports = { ProfileService };
