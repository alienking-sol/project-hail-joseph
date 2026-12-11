/*
 * Champion icons from Riot's Data Dragon, used to recognise which champion
 * a minimap icon belongs to. Cached on disk per patch.
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

function fetchBuf(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(url + ' → ' + res.statusCode)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

class Icons {
  constructor(cacheDir) { this.dir = path.join(cacheDir, 'icons'); fs.mkdirSync(this.dir, { recursive: true }); this.version = null; }

  async ensureVersion() {
    if (this.version) return this.version;
    try {
      const v = JSON.parse((await fetchBuf('https://ddragon.leagueoflegends.com/api/versions.json')).toString());
      this.version = v[0];
    } catch (e) {
      const cached = fs.readdirSync(this.dir).filter((d) => /^\d/.test(d)).sort().pop();
      this.version = cached || null;
    }
    return this.version;
  }

  // key = Data Dragon champion id, e.g. "Kaisa", "MonkeyKing"
  async dataUrl(key) {
    const ver = await this.ensureVersion();
    if (!ver || !key) return null;
    const dir = path.join(this.dir, ver);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, key + '.png');
    try {
      if (!fs.existsSync(file)) fs.writeFileSync(file, await fetchBuf(`https://ddragon.leagueoflegends.com/cdn/${ver}/img/champion/${key}.png`));
      return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
    } catch (e) { return null; }
  }

  async forTeams(st) {
    const load = async (list) => Promise.all(list.map(async (p) => ({ key: p.champKey, url: await this.dataUrl(p.champKey) })));
    return { enemies: await load(st.enemies), allies: await load(st.allies) };
  }
}

module.exports = { Icons };
