/*
 * Glue: Live Client stats + minimap detections → overlay state + coach call.
 */
const stats = require('./stats');
const { EnemyTracker } = require('./tracker');
const { waveStates } = require('./waves');
const { Coach } = require('./coach');

class Engine {
  constructor(settings) {
    this.settings = settings || {};
    this.tracker = new EnemyTracker();
    this.coach = new Coach(this.settings.coach);
    this.st = null;
    this.det = null;
    this.detAt = 0;
    this.lastGameTime = 0;
  }

  reset() { this.tracker.reset(); this.coach = new Coach(this.settings.coach); this.st = null; this.det = null; }

  onLiveData(data) {
    const st = stats.compute(data, this.settings);
    if (st && st.gameTime + 5 < this.lastGameTime) this.reset(); // new game
    this.st = st;
    if (st) {
      this.lastGameTime = st.gameTime;
      for (const e of st.enemies) this.tracker.setDead(e.champKey, e.isDead);
    }
  }

  // det from detector (+ champ identities), wallNow in seconds
  onDetections(det, wallNow) {
    this.det = det;
    this.detAt = wallNow;
    this.tracker.update(det.enemies, this.clock(wallNow));
  }

  // game clock if we have it, else wall clock (test-video mode)
  clock(wallNow) {
    if (this.st && this._stAt != null) return this.st.gameTime + (wallNow - this._stAt);
    return wallNow;
  }

  markLiveDataTime(wallNow) { this._stAt = wallNow; }

  state(wallNow) {
    const now = this.clock(wallNow);
    const st = this.st;
    const det = this.det && wallNow - this.detAt < 3 ? this.det : null;
    let mm = null;
    if (det) {
      const myTeam = st ? st.myTeam : (this.settings.testTeam || 'ORDER');
      const meDet = st && det.allies.find((a) => a.champ && a.champ === st.me.champKey);
      mm = {
        me: meDet ? { x: meDet.x, y: meDet.y, src: 'icon' } : det.camera ? { x: det.camera.x, y: det.camera.y, src: 'camera' } : null,
        waves: waveStates(det, myTeam),
        visibleEnemies: det.enemies,
        ghosts: this.tracker.ghosts(now, this.settings.ghostMaxAge || 45),
        camera: det.camera,
      };
    }
    const call = this.settings.callsEnabled === false ? null : this.coach.evaluate(st || testStats(mm), mm, now);
    return { now, stats: st, minimap: mm, call };
  }
}

// Minimal stand-in when there's no Live Client (test-video mode)
function testStats(mm) {
  if (!mm) return null;
  return {
    gameTime: 0, myTeam: 'ORDER',
    me: { role: '', lane: null, isDead: false, hpPct: 1, gold: 0, cs: 0, csPerMin: 0, csTarget: 0, csTargetNow: 0 },
    opp: null, enemies: [], allies: [], enemyJungler: null, enemiesDead: 0, alliesDead: 0, objectives: {},
  };
}

module.exports = { Engine };
