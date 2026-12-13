/*
 * Glue: Live Client stats + minimap detections → overlay state + coach call.
 */
const stats = require('./stats');
const { EnemyTracker } = require('./tracker');
const { ChampionTracker } = require('./champtracker');
const { waveStates } = require('./waves');
const { Coach } = require('./coach');
const { buildFor } = require('./itembuild');
const { zoneOf } = require('./mapgeo');
const { features } = require('./features');
const HJStyle = require('./style');

class Engine {
  constructor(settings) {
    this.settings = settings || {};
    this.tracker = new EnemyTracker();          // fallback: anonymous tracks when champion icons aren't available
    this.champs = new ChampionTracker();        // main: one slot per enemy champion
    this.sawCosts = false;
    this.feats = features();
    this.coach = new Coach(this.settings.coach, this.feats);
    this.st = null;
    this.det = null;
    this.detAt = 0;
    this.lastGameTime = 0;
  }

  reset() { this.tracker.reset(); this.champs.reset(); this.sawCosts = false; this.coach = new Coach(this.settings.coach, this.feats); this.st = null; this.det = null; this.goldHist = []; this.waveHist = null; this.waves = null; this.laneVotes = null; this.buildCache = null; this.lastMe = null; }

  // Gold you're generating right now: change in (current gold + item value) over the last 60s
  _gpm(st) {
    const h = this.goldHist || (this.goldHist = []);
    h.push({ t: st.gameTime, g: st.me.earned });
    while (h.length > 2 && st.gameTime - h[1].t >= 60) h.shift();
    const a = h[0], dt = st.gameTime - a.t;
    st.me.gpmNow = dt >= 10 ? Math.max(0, (st.me.earned - a.g) / dt * 60) : st.me.gpm;
  }

  onLiveData(data) {
    const st = stats.compute(data, this.settings);
    if (st && st.gameTime + 5 < this.lastGameTime) this.reset(); // new game
    this.st = st;
    if (st) this._gpm(st);
    if (st) {
      this.lastGameTime = st.gameTime;
      for (const e of st.enemies) this.tracker.setDead(e.champKey, e.isDead);
      if (st.enemies.length) this.champs.setRoster(st.enemies.map((e) => e.champKey), st.myTeam === 'ORDER' ? 'CHAOS' : 'ORDER');
      for (const e of st.enemies) this.champs.setDead(e.champKey, e.isDead, st.gameTime);
    }
  }

  // det from detector (+ champ identities), wallNow in seconds
  onDetections(det, wallNow) {
    // Loading screen, end-of-game screen, or the first seconds before the map is up:
    // reading them created bogus markers at game start.
    if (this.st && this.st.gameTime < 3) return;
    this.det = det;
    this.detAt = wallNow;
    if (det.notMinimap) return;
    const now = this.clock(wallNow);
    if (det.enemies.some((d) => d.costs)) this.sawCosts = true;
    if (this.useChamps()) this.champs.update(det.enemies, now, det.allies, det.enemyStacked);
    else this.tracker.update(det.enemies, now, det.allies);
    const myTeam = this.st ? this.st.myTeam : (this.settings.testTeam || 'ORDER');
    this.waves = this._smoothWaves(waveStates(det, myTeam));
    this._learnLane(det);
  }

  // Normal/practice games often leave "position" empty in the Live Client.
  // Learn the lane from where you spend the early game (1:30–8:00).
  _learnLane(det) {
    const st = this.st;
    if (!st || st.gameTime < 90 || st.gameTime > 480) return;
    const meDet = det.allies.find((a) => a.champ && a.champ === st.me.champKey);
    const p = meDet;                 // your icon only — the camera box is wherever you're looking
    if (!p) return;
    const z = zoneOf(p);
    const c = this.laneVotes || (this.laneVotes = {});
    if (z === 'TOP' || z === 'MID' || z === 'BOT') c[z] = (c[z] || 0) + 1;
    else if (z === 'JUNGLE' || z === 'RIVER') c.JUNGLE = (c.JUNGLE || 0) + 1;
  }

  learnedLane() {
    const c = this.laneVotes || {};
    const tot = Object.values(c).reduce((a, b) => a + b, 0);
    if (tot < 25) return null;
    const [best, n] = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
    return n / tot >= 0.5 && best !== 'JUNGLE' ? best : null;
  }

  useChamps() { return this.champs.ready() && this.sawCosts; }

  // game clock if we have it, else wall clock (test-video mode)
  clock(wallNow) {
    if (this.st && this._stAt != null) return this.st.gameTime + (wallNow - this._stAt);
    return wallNow;
  }

  markLiveDataTime(wallNow) { this._stAt = wallNow; }

  setGameData(dd) { this.dd = dd; this.buildCache = null; }

  // Recompute the item build every 10s (enemy items change it). The panel only switches to a
  // different build once the new one has held for 3 checks in a row (30s), so it doesn't
  // flip back and forth as kills and gold swing — except right after you buy something.
  _build(st, wallNow) {
    if (!st || !this.dd || !this.dd.champData) return this.buildCache ? this.buildCache.value : null;
    if (this.buildCache && wallNow - this.buildCache.at < 10) return this.buildCache.value;
    let fresh = null;
    try { fresh = buildFor(st.me, st.enemies, this.dd.champData, this.dd.itemJson); } catch (e) { fresh = null; }
    const sig = (b) => (b ? b.items.map((i) => i.id).join(',') : '');
    const owned = (st.me.items || []).map((i) => i.itemID).sort().join(',');
    const prev = this.buildCache;
    let value = fresh, streak = 0;
    if (prev && prev.value && fresh && prev.owned === owned && sig(fresh) !== sig(prev.value)) {
      streak = prev.pendingSig === sig(fresh) ? prev.streak + 1 : 1;
      value = streak >= 3 ? fresh : Object.assign({}, prev.value, { comp: fresh.comp });   // keep showing the old picks for now
      if (streak >= 3) streak = 0;
    }
    this.buildCache = { at: wallNow, value, owned, pendingSig: streak ? sig(fresh) : '', streak };
    return value;
  }

  // Minion dots are noisy: take the most common known state over the last ~2s of frames
  _smoothWaves(w) {
    const h = this.waveHist || (this.waveHist = { TOP: [], MID: [], BOT: [] });
    for (const lane of Object.keys(w)) {
      h[lane].push(w[lane].state);
      if (h[lane].length > 10) h[lane].shift();
      const counts = {};
      for (const s of h[lane]) if (s !== 'unknown') counts[s] = (counts[s] || 0) + 1;
      const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      w[lane].raw = w[lane].state;
      w[lane].state = best && best[1] >= Math.max(3, h[lane].length * 0.4) ? best[0] : 'unknown';
    }
    return w;
  }

  state(wallNow) {
    const now = this.clock(wallNow);
    const st = this.st;
    const det = this.det && wallNow - this.detAt < 3 && !this.det.notMinimap ? this.det : null;
    let mm = null;
    if (det) {
      const myTeam = st ? st.myTeam : (this.settings.testTeam || 'ORDER');
      const meDet = st && det.allies.find((a) => a.champ && a.champ === st.me.champKey);
      if (meDet) this.lastMe = { x: meDet.x, y: meDet.y, t: now };
      mm = {
        // your position = your own icon on the minimap (held 3s through flicker). The camera box
        // is never used as your position: if your icon can't be read, position-based calls wait.
        me: meDet ? { x: meDet.x, y: meDet.y, src: 'icon' }
          : this.lastMe && now - this.lastMe.t < 3 ? { x: this.lastMe.x, y: this.lastMe.y, src: 'icon' } : null,
        waves: this.waves || waveStates(det, myTeam),
        visibleEnemies: (this.useChamps() ? this.champs : this.tracker).visible(),
        allies: det.allies || [],
        ghosts: this.feats.lastSeenMarkers ? (this.useChamps() ? this.champs : this.tracker).ghosts(now, this.settings.ghostMaxAge || 45).filter((g) => !g.fountain) : [],
        camera: det.camera,
      };
    }
    if (st && !st.me.lane) {
      const l = this.learnedLane();
      if (l) { st.me.lane = l; st.me.role = st.me.role || { TOP: 'TOP', MID: 'MIDDLE', BOT: 'BOTTOM' }[l]; st.me.laneLearned = true; }
    }
    if (st) {
      st.phase = stats.phaseOf(st.gameTime, st.me.lane, st.towers || []);
      markFinished(st.me.items, this.dd);
      if (st.opp) markFinished(st.opp.items, this.dd);
    }
    this.coach.champData = this.dd && this.dd.champData;
    // the user's call settings (Coaching & overlay page)
    const sty = HJStyle.sanitize(this.settings.style);
    this.coach.cfg.showSeconds = sty.callSeconds;
    this.coach.cfg.budget = sty.callBudget;
    this.coach.kinds = { jungle: sty.kJungle, laning: sty.kLaning, objectives: sty.kObjectives, fights: sty.kFights, junglePlan: sty.kJunglePlan };
    // The coach always runs, so the game log shows what it would have said even with calls off
    const would = this.coach.evaluate(st || testStats(mm), mm, now);
    const callsOn = this.settings.callsEnabled !== false;
    const call = callsOn ? would : null;
    return { now, callsOn, wouldSay: callsOn ? null : would, junglePlan: this.coach.jg && this.coach.jg.plan, stats: st, minimap: mm, call, coachDebug: this.coach.debug || [], build: this.feats.itemBuild ? this._build(st, wallNow) : null, features: this.feats };
  }
}

// Flag finished legendary items (Data Dragon: no further build path, 2200g+, not boots)
function markFinished(items, dd) {
  const data = dd && dd.itemJson && dd.itemJson.data;
  if (!data || !items) return;
  for (const it of items) {
    const d = data[String(it.itemID)];
    it.done = !!(d && d.gold && d.gold.total >= 2200 && !(d.into && d.into.length) && !(d.tags || []).includes('Boots'));
    if (d && !it.name) it.name = d.name;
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

module.exports = { Engine, markFinished };
