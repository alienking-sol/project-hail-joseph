/*
 * Riot Data Dragon: champion icons (minimap recognition), champion.json
 * (tags/info for comp analysis), item.json and item icons (build panel).
 * Everything is cached on disk per patch so it works offline after first use.
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const CDN = 'https://ddragon.leagueoflegends.com';

function fetchBuf(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { timeout: 10000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(url + ' → ' + res.statusCode)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

class Icons {
  constructor(cacheDir) { this.dir = path.join(cacheDir, 'ddragon'); fs.mkdirSync(this.dir, { recursive: true }); this.version = null; this._json = {}; }

  async ensureVersion() {
    if (this.version) return this.version;
    try {
      const v = JSON.parse((await fetchBuf(`${CDN}/api/versions.json`)).toString());
      this.version = v[0];
    } catch (e) {
      const cached = fs.readdirSync(this.dir).filter((d) => /^\d/.test(d)).sort().pop();
      this.version = cached || null;
    }
    return this.version;
  }

  async _cached(rel, url) {
    const ver = await this.ensureVersion();
    if (!ver) return null;
    const file = path.join(this.dir, ver, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, await fetchBuf(url.replace('{ver}', ver)));
    return fs.readFileSync(file);
  }

  async json(name) {
    if (this._json[name]) return this._json[name];
    try {
      const buf = await this._cached(`${name}.json`, `${CDN}/cdn/{ver}/data/en_US/${name}.json`);
      this._json[name] = buf ? JSON.parse(buf.toString()) : null;
    } catch (e) { this._json[name] = null; }
    return this._json[name];
  }

  async champData() { const j = await this.json('champion'); return j ? j.data : {}; }
  async itemData() { return this.json('item'); }

  async _dataUrl(rel, url) {
    try { const b = await this._cached(rel, url); return b ? 'data:image/png;base64,' + b.toString('base64') : null; } catch (e) { return null; }
  }
  champIcon(key) { return key ? this._dataUrl(`champion/${key}.png`, `${CDN}/cdn/{ver}/img/champion/${key}.png`) : null; }
  itemIcon(id) { return this._dataUrl(`item/${id}.png`, `${CDN}/cdn/{ver}/img/item/${id}.png`); }

  async forTeams(st) {
    const load = async (list) => Promise.all(list.map(async (p) => ({ key: p.champKey, url: await this.champIcon(p.champKey) })));
    return { enemies: await load(st.enemies), allies: await load(st.allies), me: st.me.champKey };
  }
}

module.exports = { Icons };
