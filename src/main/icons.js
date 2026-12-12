/*
 * Riot Data Dragon: champion icons (minimap recognition), champion.json
 * (tags/info for comp analysis), item.json and item icons (build panel).
 * Everything is cached on disk per patch so it works offline after first use.
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const CDN = 'https://ddragon.leagueoflegends.com';
// CommunityDragon mirrors the game's own files, including the minimap ("circle") icon of
// every skin: game/assets/characters/<champ>/hud/<champ>_circle_<skin>.png, plus form
// variants such as kayle_circle_0_lvl11.png (Kayle after ascending at 11).
const CDRAGON = 'https://raw.communitydragon.org';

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

  // CommunityDragon files are cached next to the Data Dragon files of the same patch
  async _cd(rel, url) { return this._cached(path.join('cdragon', rel), url); }
  async _cdJson(rel, url) { try { const b = await this._cd(rel, url); return b ? JSON.parse(b.toString()) : null; } catch (e) { return null; } }

  // The skin number whose minimap icon this skin uses (a chroma uses its parent skin's icon)
  async _skinParent(champKey, skinNum) {
    const cd = (await this.champData())[champKey];
    const id = cd && Number(cd.key);
    if (!id || !skinNum) return skinNum || 0;
    const j = await this._cdJson(`champions/${id}.json`, `${CDRAGON}/latest/plugins/rcp-be-lol-game-data/global/default/v1/champions/${id}.json`);
    const full = id * 1000 + skinNum;
    for (const sk of (j && j.skins) || []) {
      if (sk.id === full) return skinNum;
      if ((sk.chromas || []).some((c) => c.id === full)) return sk.id % 1000;
    }
    return skinNum;
  }

  // Minimap icons for a champion: the base circle icon and its form variants (e.g. Kayle's
  // level-11 icon), then the equipped skin's circle icons.
  async circleIcons(champKey, skinNum) {
    if (!champKey) return [];
    const folder = champKey.toLowerCase();
    const listing = await this._cdJson(`hud/${folder}.json`, `${CDRAGON}/json/latest/game/assets/characters/${folder}/hud/`);
    const files = (Array.isArray(listing) ? listing : []).filter((e) => e.type === 'file' && /\.png$/.test(e.name)).map((e) => e.name);
    const esc = folder.replace(/[^a-z0-9]/g, '');
    const parent = await this._skinParent(champKey, Number(skinNum) || 0);
    const forSkin = (n) => files.filter((f) => new RegExp(`^${esc}_circle_${n}(?:_[^.]*)?\\.png$`).test(f));
    // The base skin's circle icons always come first: game logs show the minimap drawing the
    // default icon even when a player has a skin equipped (Mordekaiser skin 39, Ahri skin 28 and
    // Ezreal skin 31 all appeared with their default icons). The skin's own icons are added too.
    let base = forSkin(0);
    if (!base.length) base = files.filter((f) => new RegExp(`^${esc}_circle(?:_(?!\\d)[^.]*)?\\.png$`).test(f));
    const skin = parent ? forSkin(parent) : [];
    const pick = [...new Set([...base.slice(0, 3), ...skin.slice(0, 3)])];
    const urls = [];
    for (const f of pick) {
      const u = await this._dataUrlAbs(`hud/${folder}/${f}`, `${CDRAGON}/latest/game/assets/characters/${folder}/hud/${f}`);
      if (u) urls.push(u);
    }
    return urls;
  }
  async _dataUrlAbs(rel, url) {
    try { const b = await this._cd(rel, url); return b ? 'data:image/png;base64,' + b.toString('base64') : null; } catch (e) { return null; }
  }

  // Templates for the minimap reader: each champion's exact in-game minimap icon(s) for the
  // skin they're using (from the Live Client's skinID), plus the Data Dragon portrait as a fallback.
  async forTeams(st) {
    const load = async (list) => Promise.all(list.map(async (p) => ({
      key: p.champKey,
      url: await this.champIcon(p.champKey),
      circles: await this.circleIcons(p.champKey, p.skinID).catch(() => []),
    })));
    return { enemies: await load(st.enemies), allies: await load(st.allies), me: st.me.champKey };
  }
}

module.exports = { Icons };
