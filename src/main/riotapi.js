/*
 * Riot Web API client (developer.riotgames.com) for the profile page.
 *
 * - Your own API key, stored only in settings on this PC.
 * - Personal/dev keys allow 20 requests/s and 100 requests/2 min, so requests
 *   are queued under those limits and 429s are retried after Retry-After.
 * - Finished matches never change, so each one is cached on disk forever.
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const PLATFORM_TO_REGION = {
  na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas',
  euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe', me1: 'europe',
  kr: 'asia', jp1: 'asia',
  oc1: 'sea', sg2: 'sea', tw2: 'sea', vn2: 'sea', ph2: 'sea',
};
const PLATFORMS = [
  ['na1', 'North America'], ['euw1', 'Europe West'], ['eun1', 'Europe Nordic & East'], ['kr', 'Korea'], ['br1', 'Brazil'],
  ['la1', 'Latin America North'], ['la2', 'Latin America South'], ['oc1', 'Oceania'], ['tr1', 'Turkey'], ['ru', 'Russia'],
  ['jp1', 'Japan'], ['sg2', 'Southeast Asia'], ['tw2', 'Taiwan'], ['vn2', 'Vietnam'], ['me1', 'Middle East'],
];

class RiotError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

class RateLimiter {
  constructor(limits) { this.limits = limits; this.stamps = []; this.chain = Promise.resolve(); this.pausedUntil = 0; }
  take() {
    const run = async () => {
      for (;;) {
        const now = Date.now();
        if (now < this.pausedUntil) { await sleep(this.pausedUntil - now); continue; }
        this.stamps = this.stamps.filter((t) => now - t < 120000);
        let wait = 0;
        for (const [count, windowMs] of this.limits) {
          const inWin = this.stamps.filter((t) => now - t < windowMs);
          if (inWin.length >= count) wait = Math.max(wait, inWin[0] + windowMs - now + 5);
        }
        if (!wait) { this.stamps.push(now); return; }
        await sleep(wait);
      }
    };
    this.chain = this.chain.then(run, run);
    return this.chain;
  }
  pause(ms) { this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function defaultGet(url, headers) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 12000 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

class RiotApi {
  constructor(cacheDir, getKey, opts) {
    opts = opts || {};
    this.dir = path.join(cacheDir, 'riot-cache');
    fs.mkdirSync(path.join(this.dir, 'matches'), { recursive: true });
    this.getKey = getKey;
    this.get = opts.get || defaultGet;
    this.limiter = new RateLimiter(opts.limits || [[19, 1000], [98, 120000]]);
  }

  async req(host, p, attempt) {
    const key = (this.getKey() || '').trim();
    if (!key) throw new RiotError(401, 'Add your Riot API key first.');
    await this.limiter.take();
    const res = await this.get(`https://${host}.api.riotgames.com${p}`, { 'X-Riot-Token': key });
    if (res.status === 200) return JSON.parse(res.body);
    if (res.status === 404) return null;
    if (res.status === 429 && (attempt || 0) < 3) {
      const ra = Number((res.headers || {})['retry-after']) || 5;
      this.limiter.pause(ra * 1000);
      return this.req(host, p, (attempt || 0) + 1);
    }
    if (res.status === 401 || res.status === 403) throw new RiotError(res.status, 'Riot rejected the API key. Development keys expire every 24 hours, so you may need a new one.');
    if (res.status >= 500 && (attempt || 0) < 2) { await sleep(1500); return this.req(host, p, (attempt || 0) + 1); }
    throw new RiotError(res.status, `Riot API error ${res.status}`);
  }

  region(platform) { return PLATFORM_TO_REGION[platform] || 'americas'; }

  account(gameName, tagLine, platform) {
    return this.req(this.region(platform), `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`);
  }
  accountByPuuid(puuid, platform) { return this.req(this.region(platform), `/riot/account/v1/accounts/by-puuid/${puuid}`); }
  summoner(puuid, platform) { return this.req(platform, `/lol/summoner/v4/summoners/by-puuid/${puuid}`); }
  ranked(puuid, platform) { return this.req(platform, `/lol/league/v4/entries/by-puuid/${puuid}`); }
  mastery(puuid, platform, count) { return this.req(platform, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=${count || 8}`); }
  matchIds(puuid, platform, start, count) {
    return this.req(this.region(platform), `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=${start || 0}&count=${count || 20}`);
  }

  async match(id, platform) {
    const file = path.join(this.dir, 'matches', id.replace(/[^A-Za-z0-9_]/g, '') + '.json');
    if (fs.existsSync(file)) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* refetch */ } }
    const m = await this.req(this.region(platform), `/lol/match/v5/matches/${id}`);
    if (m && m.info && m.info.gameEndTimestamp) fs.writeFileSync(file, JSON.stringify(m));
    return m;
  }

  async matches(ids, platform) {
    const out = [];
    for (const id of ids) { const m = await this.match(id, platform); if (m) out.push(m); }
    return out;
  }
}

module.exports = { RiotApi, RiotError, RateLimiter, PLATFORMS, PLATFORM_TO_REGION };
