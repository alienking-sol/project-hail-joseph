/*
 * Reads the signed-in account from the League client (LCU) on this PC, so
 * linking needs no typing. The client writes a "lockfile" with its local
 * port and password while it's running. No Riot API key is needed for this.
 */
const fs = require('fs');
const https = require('https');
const path = require('path');

const LOCKFILE_PATHS = [
  'C:\\Riot Games\\League of Legends\\lockfile',
  'D:\\Riot Games\\League of Legends\\lockfile',
  'C:\\Program Files\\Riot Games\\League of Legends\\lockfile',
  'C:\\Program Files (x86)\\Riot Games\\League of Legends\\lockfile',
];

// Client region code → Riot API platform
const REGION_TO_PLATFORM = {
  NA: 'na1', EUW: 'euw1', EUNE: 'eun1', KR: 'kr', BR: 'br1', LAN: 'la1', LAS: 'la2', OCE: 'oc1', OC1: 'oc1',
  TR: 'tr1', RU: 'ru', JP: 'jp1', SG: 'sg2', PH: 'sg2', TW: 'tw2', VN: 'vn2', ME: 'me1', TH: 'sg2',
};

function readLockfile(extra) {
  for (const p of [extra, ...LOCKFILE_PATHS].filter(Boolean)) {
    const file = p.endsWith('lockfile') ? p : path.join(p, 'lockfile');
    try {
      const [, , port, password, protocol] = fs.readFileSync(file, 'utf8').trim().split(':');
      if (port && password) return { port: Number(port), password, protocol: protocol || 'https' };
    } catch (e) { /* not here */ }
  }
  return null;
}

function lcuGet(lock, p) {
  return new Promise((resolve, reject) => {
    const req = https.get({
      host: '127.0.0.1', port: lock.port, path: p, rejectUnauthorized: false, timeout: 3000,
      headers: { Authorization: 'Basic ' + Buffer.from('riot:' + lock.password).toString('base64') },
    }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(body)) : reject(new Error('LCU ' + res.statusCode))));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// Binary assets the client serves (e.g. your profile icon), as a data URL
function lcuAsset(lock, p) {
  return new Promise((resolve, reject) => {
    const req = https.get({
      host: '127.0.0.1', port: lock.port, path: p, rejectUnauthorized: false, timeout: 4000,
      headers: { Authorization: 'Basic ' + Buffer.from('riot:' + lock.password).toString('base64') },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('LCU ' + res.statusCode));
        resolve(`data:${res.headers['content-type'] || 'image/jpeg'};base64,` + Buffer.concat(chunks).toString('base64'));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function detectAccount(installDir) {
  const lock = readLockfile(installDir);
  if (!lock) return null;
  const s = await lcuGet(lock, '/lol-summoner/v1/current-summoner');
  let platform = null;
  try {
    const r = await lcuGet(lock, '/riotclient/region-locale');
    platform = REGION_TO_PLATFORM[String(r.region || '').toUpperCase()] || null;
  } catch (e) { /* older clients */ }
  if (!s || !s.gameName) return null;
  return { gameName: s.gameName, tagLine: s.tagLine, puuid: s.puuid, platform, profileIconId: s.profileIconId, summonerLevel: s.summonerLevel };
}

module.exports = { detectAccount, readLockfile, lcuGet, lcuAsset, REGION_TO_PLATFORM };
