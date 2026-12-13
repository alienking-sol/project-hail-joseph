/*
 * Per-game debug log: one folder per game under <userData>/logs. See README below
 * (also written into every folder). Only the last 5 games are kept.
 */
const README = `GankAlert game log — zip this folder and send it over for tuning.

meta.json        App version, patch, screen, minimap position, settings, your team, every
                 player's champion, skin and role, and how many exact skin icons loaded.
state.jsonl      One line per second of game time:
  t              game time (s)
  me / opp       your champion, level, HP, gold, CS; your lane opponent
  en             every enemy: [champion, dead 0/1, respawn s, level]
  aDead          allies dead
  mm.me          your position from your own icon (null = icon not readable this second)
  mm.visible     enemies on the minimap (stacked = hidden under another icon,
                 inferred = identity guessed from a partly hidden ring, age = s since really read)
  mm.ghosts      last-seen markers shown on your overlay
  mm.waves       minion wave per lane (s = smoothed state, a/e = ally/enemy minion dots)
  det            raw icons found this second: position, matched champion, match cost,
                 src = which picture matched (skin = exact skin icon, portrait, learned),
                 costs = 3 closest champions
  stacked        partly hidden icon rings found under other icons
  call           the call on screen
  wouldSay       with coaching calls switched off: what the coach would have said
  junglePlan     (jungle only, once) the opening plan: route, start camp, finish side, why
  why            every call the coach considered and why it was said or not
                 (said, gap = too soon after the last call, budget = calls-per-5-min limit,
                 cooldown, showing = another call on screen, off = switched off, fighting)
  every 10 s:    build (item panel + what it was based on), enemyItems, obj (objective timers),
                 reader (frames per second, ms per frame, own-icon learning groups,
                 how many exact skin icons are in use)
  ev             new key events (Baron, Elder, Ace, inhibitors), once each
minimap_MM-SS.png            what the minimap reader saw, every 10 s (lossless)
minimap_MM-SS_call-KIND.png  the minimap at the moment each call was made
icons/           the exact minimap icons the reader matched against
`;
const fs = require('fs');
const path = require('path');

const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const pt = (p) => (p ? { x: r2(p.x), y: r2(p.y) } : null);
const stamp = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}-${String(Math.floor(t % 60)).padStart(2, '0')}`;

class GameLog {
  constructor(root) { this.root = path.join(root, 'logs'); fs.mkdirSync(this.root, { recursive: true }); this.dir = null; this.lastT = -1; }

  // Save the minimap icons the reader is matching against (so a log shows exactly what it used)
  saveIcons(ic) {
    if (!this.dir || !ic) return;
    try {
      const d = path.join(this.dir, 'icons'); fs.mkdirSync(d, { recursive: true });
      const summary = {};
      for (const team of ['allies', 'enemies']) {
        for (const p of ic[team] || []) {
          summary[p.key] = { team, exactSkinIcons: (p.circles || []).length };
          (p.circles || []).forEach((u, i) => fs.writeFileSync(path.join(d, `${team}_${p.key}_${i}.png`), Buffer.from(u.split(',')[1], 'base64')));
        }
      }
      fs.writeFileSync(path.join(d, 'icons.json'), JSON.stringify(summary, null, 1));
    } catch (e) { /* logging only */ }
  }

  meta(m) { if (this.dir) try { fs.writeFileSync(path.join(this.dir, 'meta.json'), JSON.stringify(m, null, 1)); } catch (e) { /* logging only */ } }

  start() {
    const d = new Date();
    const name = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}`;
    this.dir = path.join(this.root, name);
    fs.mkdirSync(this.dir, { recursive: true });
    this.lastT = -1; this.evSeen = new Set(); this.planLogged = false;
    try { fs.writeFileSync(path.join(this.dir, 'README.txt'), README); } catch (e) { /* logging only */ }
    const games = fs.readdirSync(this.root).filter((f) => /^\d{4}-/.test(f)).sort();
    for (const old of games.slice(0, Math.max(0, games.length - 5))) fs.rmSync(path.join(this.root, old), { recursive: true, force: true });
  }

  stop() { this.dir = null; }

  write(s, rawDet) {
    if (!this.dir || !s.stats) return;
    const t = Math.floor(s.stats.gameTime);
    if (t === this.lastT) return;
    this.lastT = t;
    const st = s.stats, mm = s.minimap;
    const line = {
      t,
      calls: s.callsOn !== false,
      hideCap: s.hideCap,
      team: st.myTeam,
      phase: st.phase,
      me: { champ: st.me.champKey, role: st.me.role, roleSrc: st.me.roleSrc, lane: st.me.lane, laneLearned: !!st.me.laneLearned, lvl: st.me.level, hp: r2(st.me.hpPct), gold: Math.round(st.me.gold), cs: st.me.cs, dead: st.me.isDead },
      opp: st.opp ? { champ: st.opp.champKey, lvl: st.opp.level, cs: st.opp.cs, dead: st.opp.isDead } : null,
      jungler: st.enemyJungler ? st.enemyJungler.champKey : null,
      mm: mm ? {
        me: mm.me ? Object.assign(pt(mm.me), { src: mm.me.src }) : null,
        waves: Object.fromEntries(Object.entries(mm.waves || {}).map(([k, w]) => [k, { s: w.state, raw: w.raw, a: w.allyCount, e: w.enemyCount, clash: r2(w.clash) }])),
        visible: mm.visibleEnemies.map((v) => Object.assign(pt(v), { champ: v.champ, stacked: v.stacked || undefined, inferred: v.inferred || undefined, age: v.age ? Math.round(v.age) : undefined })),
        allies: (mm.allies || []).map((a) => Object.assign(pt(a), { champ: a.champ || undefined })),
        ghosts: mm.ghosts.map((g) => Object.assign(pt(g), { champ: g.champ, age: Math.round(g.age) })),
      } : null,
      notMinimap: rawDet && rawDet.notMinimap ? true : undefined,
      en: (st.enemies || []).map((e) => [e.champKey, e.isDead ? 1 : 0, Math.round(e.respawn || 0), e.level]),
      aDead: (st.allies || []).filter((a) => a.isDead).length,
      det: rawDet ? rawDet.enemies.map((e) => Object.assign(pt(e), { champ: e.champ, cost: e.matchCost, src: e.matchSrc, score: r2(e.score),
        costs: e.costs ? Object.fromEntries(Object.entries(e.costs).sort((a, b) => a[1] - b[1]).slice(0, 3)) : undefined })) : null,
      stacked: rawDet && rawDet.enemyStacked && rawDet.enemyStacked.length ? rawDet.enemyStacked.map(pt) : undefined,
      call: s.call ? { kind: s.call.kind, text: s.call.text } : null,
      why: s.coachDebug && s.coachDebug.length ? s.coachDebug : undefined,
      wouldSay: s.wouldSay ? { kind: s.wouldSay.kind, text: s.wouldSay.text } : undefined,
    };
    if (s.junglePlan && !this.planLogged) { this.planLogged = true; line.junglePlan = s.junglePlan; }
    const ev = (st.keyEvents || []).filter((e) => !this.evSeen.has(e.id));
    if (ev.length) { for (const e of ev) this.evSeen.add(e.id); line.ev = ev.map((e) => ({ kind: e.kind, ours: e.ours, t: Math.round(e.t) })); }
    // every 10s: the item build and what it was based on, plus enemy items, so builds can be checked later
    if (t % 10 === 0) {
      if (s.build) line.build = { items: s.build.items.map((i) => i.name + (i.reason !== 'core' ? ` (${i.reason})` : '')), comp: { ad: s.build.comp.adPct, cc: s.build.comp.cc, heal: s.build.comp.healers, tanks: s.build.comp.tanks, fed: s.build.comp.fed && s.build.comp.fed.champ } };
      line.enemyItems = Object.fromEntries((st.enemies || []).map((e) => [e.champKey, (e.items || []).map((i) => i.itemID)]));
      line.obj = Object.fromEntries(Object.entries(st.objectives || {}).map(([k, o]) => [k, o && (o.alive ? 'up' : Math.round(o.in))]));
      if (rawDet) line.reader = { fps: rawDet.perf && rawDet.perf.fps, ms: rawDet.perf && rawDet.perf.ms, selfIcon: rawDet.selfIcon, exactIcons: rawDet.exactIcons };
    }
    fs.appendFile(path.join(this.dir, 'state.jsonl'), JSON.stringify(line) + '\n', () => {});
  }

  frame(gameTime, dataUrl, tag) {
    if (!this.dir || !dataUrl || typeof dataUrl !== 'string') return;
    const b64 = dataUrl.split(',')[1];
    const ext = dataUrl.startsWith('data:image/png') ? 'png' : 'jpg';
    fs.writeFile(path.join(this.dir, `minimap_${stamp(gameTime)}${tag ? '_' + tag : ''}.${ext}`), Buffer.from(b64, 'base64'), () => {});
  }
}

module.exports = { GameLog };
