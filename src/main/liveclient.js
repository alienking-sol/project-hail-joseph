/*
 * Polls Riot's Live Client Data API (served by the game on localhost:2999
 * while you're in a game). The game uses a self-signed Riot certificate, so
 * we skip verification for this localhost-only request.
 */
const https = require('https');
const { EventEmitter } = require('events');

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

function get(path) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host: '127.0.0.1', port: 2999, path, agent, timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('status ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

class LiveClient extends EventEmitter {
  constructor(intervalMs) { super(); this.intervalMs = intervalMs || 1000; this.inGame = false; this.timer = null; }
  start() {
    const tick = async () => {
      try {
        const data = await get('/liveclientdata/allgamedata');
        if (!data || !data.gameData) throw new Error('loading');
        if (!this.inGame) { this.inGame = true; this.emit('gamestart', data); }
        this.emit('data', data);
      } catch (e) {
        if (this.inGame) { this.inGame = false; this.emit('gameend'); }
      }
      this.timer = setTimeout(tick, this.inGame ? this.intervalMs : 3000);
    };
    tick();
  }
  stop() { clearTimeout(this.timer); }
}

module.exports = { LiveClient, get };
