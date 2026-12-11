// CI check: every champion key in the coach's notes must be a real Data Dragon id.
const https = require('https');
const { CHAMPS } = require('../src/core/champknowledge');
const get = (u) => new Promise((res, rej) => https.get(u, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res(JSON.parse(b))); }).on('error', rej));
(async () => {
  const [v] = await get('https://ddragon.leagueoflegends.com/api/versions.json');
  const data = (await get(`https://ddragon.leagueoflegends.com/cdn/${v}/data/en_US/champion.json`)).data;
  const bad = Object.keys(CHAMPS).filter((k) => !data[k]);
  const missing = Object.keys(data).filter((k) => !CHAMPS[k]);
  console.log(`Data Dragon ${v}: ${Object.keys(data).length} champions, ${Object.keys(CHAMPS).length} with notes`);
  if (missing.length) console.log('No notes yet (generic rules apply):', missing.join(', '));
  if (bad.length) { console.error('Unknown champion keys:', bad.join(', ')); process.exit(1); }
})().catch((e) => { console.error('Data Dragon check skipped:', e.message); });
