const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const D = require('../src/core/detector');
const stats = require('../src/core/stats');
const { Coach } = require('../src/core/coach');
const { EnemyTracker } = require('../src/core/tracker');
const { zoneOf, relProgress } = require('../src/core/mapgeo');
const { waveStates } = require('../src/core/waves');
const { Engine } = require('../src/core/engine');
const { game } = require('./fixtures/livegame');

const png = (f) => PNG.sync.read(fs.readFileSync(path.join(__dirname, 'fixtures', f)));

test('detector finds champion icons on a real minimap (Kayle game, ~0:20)', () => {
  const im = png('minimap_kayle_1.png');
  const r = D.detect(im.data, { size: im.width });
  assert.strictEqual(r.enemies.length, 2);
  assert.ok(r.allies.length >= 3 && r.allies.length <= 5, 'allies ' + r.allies.length);
  // enemy in mid river and enemy bot near our Kayle
  assert.ok(r.enemies.some((e) => Math.abs(e.x - 0.52) < 0.05 && Math.abs(e.y - 0.48) < 0.05), JSON.stringify(r.enemies));
  assert.ok(r.enemies.some((e) => e.x > 0.8 && e.y > 0.8));
  assert.ok(r.camera, 'camera box found');
});

test('static mask removes turret icons from minion dots', () => {
  const a = png('minimap_kayle_1.png'), b = png('minimap_kayle_2.png');
  const n = a.width;
  const sm = new D.StaticMask(n);
  for (let i = 0; i < 8; i++) sm.update(D.classify((i % 2 ? a : b).data, n));
  const raw = D.detect(a.data, { size: n });
  const masked = D.detect(a.data, { size: n, staticMask: sm.mask });
  assert.ok(masked.allyMinions.length + masked.enemyMinions.length < raw.allyMinions.length + raw.enemyMinions.length);
});

test('map zones and lane progress', () => {
  assert.strictEqual(zoneOf({ x: 0.05, y: 0.5 }), 'TOP');
  assert.strictEqual(zoneOf({ x: 0.5, y: 0.95 }), 'BOT');
  assert.strictEqual(zoneOf({ x: 0.5, y: 0.5 }), 'MID');
  assert.ok(relProgress('MID', { x: 0.7, y: 0.3 }, 'ORDER') > 0.8);
  assert.ok(relProgress('MID', { x: 0.7, y: 0.3 }, 'CHAOS') < 0.2);
});

test('waves: bigger ally wave deep in bot lane is crashing', () => {
  const ally = [0.88, 0.89, 0.9, 0.91, 0.92].map((y) => ({ x: 0.91, y: 1 - y + 0.25 }));
  const w = waveStates({ allyMinions: ally, enemyMinions: [] }, 'ORDER');
  assert.strictEqual(w.BOT.allyCount, 5);
  assert.ok(['crashing', 'pushing'].includes(w.BOT.state), w.BOT.state);
});

test('stats from live client payload', () => {
  const st = stats.compute(game({ time: 600, cs: 70 }));
  assert.strictEqual(st.me.champ, 'Kayle');
  assert.strictEqual(st.me.role, 'TOP');
  assert.strictEqual(st.opp.champ, 'Darius');
  assert.strictEqual(st.enemyJungler.champKey, 'Khazix');
  assert.ok(Math.abs(st.me.csPerMin - 7) < 0.01);
  assert.strictEqual(st.objectives.dragon.in, 0);         // first dragon at 5:00, now 10:00
  assert.strictEqual(st.objectives.baron.in, 600);
});

test('objective timers follow kill events', () => {
  const st = stats.compute(game({ time: 700, events: [{ EventName: 'DragonKill', EventTime: 650, DragonType: 'Fire' }] }));
  assert.strictEqual(Math.round(st.objectives.dragon.in), 250);
});

test('coach: lane opponent dead → push call', () => {
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const c = new Coach().evaluate(st, null, 100);
  assert.strictEqual(c.kind, 'push');
  assert.match(c.text, /Darius dead/);
});

test('coach: missing enemies alone does not trigger a call', () => {
  const st = stats.compute(game());
  const mm = { me: { x: 0.25, y: 0.07 }, waves: {}, visibleEnemies: [{ x: 0.5, y: 0.5 }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.ok(!c || !/missing/.test(c.text));
});

test('coach: jungler spotted far away → push window, then quiet', () => {
  const st = stats.compute(game());
  const coach = new Coach();
  const far = { me: { x: 0.09, y: 0.3 }, waves: {}, visibleEnemies: [{ x: 0.85, y: 0.7, champ: 'Khazix' }], ghosts: [] };
  const c = coach.evaluate(st, far, 100);
  assert.strictEqual(c.kind, 'spotted');
  assert.match(c.text, /Kha'Zix spotted/);
  assert.ok(!coach.evaluate(st, far, 110) || coach.evaluate(st, far, 110).kind === 'spotted'); // no new call within gap
});

test('coach: non-urgent calls are spaced by minGap', () => {
  const coach = new Coach();
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const a = coach.evaluate(st, null, 0);
  assert.strictEqual(a.kind, 'push');
  const st2 = stats.compute(game({ time: 260 })); st2.me.lane = 'BOT'; st2.me.role = 'BOTTOM';
  assert.strictEqual(coach.evaluate(st2, null, 10), null);   // dragon call held back
  assert.strictEqual(coach.evaluate(st2, null, 26).kind, 'group');
});

test('coach: enemy jungler seen near me', () => {
  const st = stats.compute(game());
  const mm = { me: { x: 0.09, y: 0.4 }, waves: {}, visibleEnemies: [{ x: 0.15, y: 0.35, champ: 'Khazix' }, { x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }, { x: 0.7, y: 0.9 }, { x: 0.8, y: 0.9 }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'jungler');
});

test('coach: dragon soon → group', () => {
  const st = stats.compute(game({ time: 260 }));
  st.me.lane = 'BOT'; st.me.role = 'BOTTOM';
  const c = new Coach().evaluate(st, null, 0);
  assert.strictEqual(c.kind, 'group');
  assert.match(c.text, /Dragon/);
});

test('coach: calls respect cooldowns', () => {
  const coach = new Coach();
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const a = coach.evaluate(st, null, 0);
  const b = coach.evaluate(st, null, 3);
  assert.strictEqual(a, b);                 // still showing
  const c = coach.evaluate(st, null, 10);   // shown 6s, push on cooldown
  assert.ok(!c || c.kind !== 'push');
});

test('tracker keeps last-seen ghosts; names need consistent votes', () => {
  const t = new EnemyTracker();
  for (let k = 0; k < 3; k++) t.update([{ x: 0.2, y: 0.2 + k * 0.005, champ: 'Khazix' }, { x: 0.8, y: 0.8 }], 8 + k);
  t.update([{ x: 0.81, y: 0.8 }], 15);
  const g = t.ghosts(20, 45);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].champ, 'Khazix');
  assert.strictEqual(g[0].age, 10);
  t.setDead('Khazix', true);
  assert.strictEqual(t.ghosts(20, 45).length, 0);
});

test('tracker: one wrong icon match cannot relabel a track (Vel\'Koz vs Veigar)', () => {
  const t = new EnemyTracker();
  for (let k = 0; k < 4; k++) t.update([{ x: 0.5, y: 0.5, champ: 'Veigar' }, { x: 0.2, y: 0.8, champ: 'Velkoz' }], k);
  t.update([{ x: 0.5, y: 0.5, champ: 'Velkoz' }, { x: 0.2, y: 0.8 }], 4);   // misread
  const v = t.visible();
  assert.strictEqual(v.find((x) => x.x === 0.5).champ, 'Veigar');
  assert.strictEqual(v.find((x) => x.x === 0.2).champ, 'Velkoz');
});

test('tracker: no ghost drawn on top of a visible enemy', () => {
  const t = new EnemyTracker();
  t.update([{ x: 0.5, y: 0.5 }, { x: 0.9, y: 0.1 }], 0);
  t.update([{ x: 0.9, y: 0.1 }], 1);                 // first goes into fog
  assert.strictEqual(t.ghosts(1, 45).length, 1);
  t.update([{ x: 0.9, y: 0.1 }, { x: 0.53, y: 0.5 }], 30); // someone shows up on that spot (new track)
  assert.strictEqual(t.ghosts(30, 45).length, 0);
});

test('tracker: icons stacked in a fight are not marked missing', () => {
  const t = new EnemyTracker();
  t.update([{ x: 0.5, y: 0.5 }, { x: 0.53, y: 0.52 }], 0, []);
  t.update([{ x: 0.51, y: 0.5 }], 1, [{ x: 0.52, y: 0.51 }]);     // one enemy hidden under icons
  assert.strictEqual(t.visible().length, 2);
  assert.strictEqual(t.ghosts(1, 45).length, 0);
  t.update([], 2, []);                                              // whole fight goes into fog
  assert.strictEqual(t.ghosts(2, 45).length, 2);
});

test('tracker: stacking times out', () => {
  const t = new EnemyTracker();
  t.update([{ x: 0.5, y: 0.5 }, { x: 0.53, y: 0.52 }], 0, []);
  for (let s = 1; s <= 14; s++) t.update([{ x: 0.51 + s * 0.02, y: 0.5 }], s, []);   // hidden longer than STACK_MAX
  assert.strictEqual(t.visible().length, 1);
});

test('engine end-to-end with real minimap + fake live data', () => {
  const e = new Engine({});
  e.onLiveData(game({ time: 300 }));
  e.markLiveDataTime(1000);
  const im = png('minimap_kayle_1.png');
  const det = D.detect(im.data, { size: im.width });
  delete det.cls;
  e.onDetections(det, 1000);
  const s = e.state(1000.5);
  assert.ok(s.stats && s.minimap);
  assert.strictEqual(s.minimap.visibleEnemies.length, 2);
  assert.ok(s.minimap.waves.BOT);
});

/* ---------- v0.3: item builds ---------- */
const { buildFor } = require('../src/core/itembuild');
const dd = require('./fixtures/ddragon');
const en = (keys, extra) => keys.map((k) => Object.assign({ champ: k, champKey: k, role: '', items: [] }, (extra || {})[k] || {}));

test('build: Kayle vs heavy AD comp with healers gets Zhonya + anti-heal', () => {
  const b = buildFor({ champKey: 'Kayle', items: [] }, en(['Darius', 'Khazix', 'Aatrox', 'Kaisa', 'Soraka']), dd.champData, dd.itemJson);
  assert.strictEqual(b.cls, 'AP_ONHIT');
  const names = b.items.map((i) => i.name);
  assert.strictEqual(names[0], "Nashor's Tooth");
  assert.ok(names.includes('Morellonomicon'), names.join(', '));
  assert.ok(names.includes("Zhonya's Hourglass"), names.join(', '));
  assert.ok(b.comp.adPct >= 60, String(b.comp.adPct));
  assert.strictEqual(b.items.length, 6);
});

test('build: marksman vs tanky CC comp gets Mercs, LDR, QSS item', () => {
  const b = buildFor({ champKey: 'Jinx', items: [] }, en(['Malphite', 'Ornn', 'Leona', 'Lux', 'Ahri']), dd.champData, dd.itemJson);
  const names = b.items.map((i) => i.name);
  assert.ok(names.includes("Mercury's Treads"), names.join(', '));
  assert.ok(names.includes("Lord Dominik's Regards"), names.join(', '));
  assert.ok(names.includes('Mercurial Scimitar'), names.join(', '));
});

test('build: owned items are flagged and mode-only item copies are ignored', () => {
  const b = buildFor({ champKey: 'Jinx', items: [{ itemID: 3031 }] }, en(['Zed', 'Talon', 'Darius', 'Kaisa', 'Leona']), dd.champData, dd.itemJson);
  const ie = b.items.find((i) => i.name === 'Infinity Edge');
  assert.strictEqual(ie.id, 3031);
  assert.strictEqual(ie.owned, true);
});

test('build: enemy items shift AD/AP read (Kaisa building AP)', () => {
  const ad = buildFor({ champKey: 'Kayle', items: [] }, en(['Kaisa']), dd.champData, dd.itemJson).comp.apPct;
  const ap = buildFor({ champKey: 'Kayle', items: [] }, en(['Kaisa'], { Kaisa: { items: [{ itemID: 3089 }, { itemID: 3089 }] } }), dd.champData, dd.itemJson).comp.apPct;
  assert.ok(ap > ad + 15, `${ad} → ${ap}`);
});

/* ---------- v0.3: laning calls ---------- */
const { schedule } = require('../src/core/waveclock');

test('wave clock matches 2026 rules', () => {
  const w = schedule(1600);
  assert.deepStrictEqual(w.slice(0, 4).map((x) => [x.spawn, x.cannon]), [[30, false], [60, false], [90, true], [120, false]]);
  assert.ok(w.find((x) => x.spawn === 865).cannon);   // 14:25
  assert.ok(w.find((x) => x.spawn === 1540).cannon);  // 25:40
});

test('coach: wave crashed + gold → back now', () => {
  const st = stats.compute(game({ time: 400, gold: 1400 }));
  st.me.itemGold = 1000;
  const mm = { me: { x: 0.09, y: 0.2 }, waves: { TOP: { state: 'crashing', clash: 0.7 } }, visibleEnemies: [{ x: 0.5, y: 0.5, champ: 'Khazix' }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'back');
  assert.match(c.text, /back now/);
});

test('coach: lane opponent seen in base → crash and back', () => {
  const st = stats.compute(game({ time: 400, gold: 1200 }));
  const mm = { me: { x: 0.09, y: 0.3 }, waves: { TOP: { state: 'even' } }, visibleEnemies: [{ x: 0.9, y: 0.1, champ: 'Darius' }, { x: 0.5, y: 0.5, champ: 'Khazix' }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'oppback');
  assert.match(c.text, /Darius backed/);
});

test('coach: opponent hits 6 first → one warning only', () => {
  const coach = new Coach();
  const st = stats.compute(game({ time: 500, opp: { level: 6 } }));
  st.me.level = 5;
  const c = coach.evaluate(st, null, 100);
  assert.strictEqual(c.kind, 'spike');
  assert.match(c.text, /hit 6 first/);
  const later = coach.evaluate(st, null, 200);
  assert.ok(!later || later.kind !== 'spike');
});

/* ---------- v0.4: Piper voice ---------- */
const os = require('os');
const { PiperVoice, speakable } = require('../src/main/voice');

test('speakable: numbers, times and dashes read naturally', () => {
  assert.strictEqual(speakable('Wave crashed — back now (1,350g)', 'none'), 'Wave crashed. back now (1350 gold).');
  assert.strictEqual(speakable('Dragon in 0:45 — get there', 'none'), 'Dragon in 45 seconds. get there.');
  assert.match(speakable("Kha'Zix near you", 'jungler'), /^(Careful|Watch out|Heads up), Kha'Zix near you\.$/);
});

test('PiperVoice: one long-running process, clips cached by text', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-piper-'));
  fs.mkdirSync(path.join(dir, 'voices'));
  fs.writeFileSync(path.join(dir, 'voices', 'en_US-ryan-high.onnx'), '');
  // fake piper: each stdin line → a wav file in --output_dir, path printed to stdout
  fs.writeFileSync(path.join(dir, 'piper'), `#!/usr/bin/env node
const a = process.argv; const out = a[a.indexOf('--output_dir') + 1]; let n = 0;
fs = require('fs'); fs.appendFileSync(${JSON.stringify(path.join(dir, 'starts.log'))}, 'x');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const f = out + '/' + (n++) + '.wav'; fs.writeFileSync(f, l); console.log(f); });
`, { mode: 0o755 });
  const v = new PiperVoice(dir, dir);
  v.configure('en_US-ryan-high', 1.1);
  const a = await v.say('Wave crashed — back now (1,350g)', 'none');
  const b = await v.say('Dragon in 0:45 — get there', 'none');
  const c = await v.say('Wave crashed — back now (1,350g)', 'none');
  assert.strictEqual(a, c);                                    // cached
  assert.notStrictEqual(a, b);
  assert.strictEqual(fs.readFileSync(b, 'utf8'), 'Dragon in 45 seconds. get there.');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'starts.log'), 'utf8'), 'x'); // one process
  v._stop();
});

/* ---------- v0.6: laning phase ---------- */
test('phase: laning ends at 14:00 or when my lane outer turret falls', () => {
  const ev = [{ EventName: 'TurretKilled', EventTime: 600, TurretKilled: 'Turret_T2_L_03_A' }];
  const towers = stats.towersDown(ev);
  assert.deepStrictEqual(towers[0], { team: 'CHAOS', lane: 'TOP', tier: 3, t: 600 });
  assert.strictEqual(stats.phaseOf(620, 'TOP', towers), 'mid');
  assert.strictEqual(stats.phaseOf(620, 'BOT', towers), 'laning');
  assert.strictEqual(stats.phaseOf(860, 'BOT', []), 'mid');
  assert.strictEqual(stats.phaseOf(1600, 'BOT', []), 'late');
});

test('coach: no laning tips after laning phase', () => {
  const st = stats.compute(game({ time: 1700, gold: 1500, opp: { isDead: true, respawn: 30 } }));
  st.phase = 'late';
  const mm = { me: { x: 0.09, y: 0.2 }, waves: { TOP: { state: 'crashing', clash: 0.7 } }, visibleEnemies: [{ x: 0.9, y: 0.1, champ: 'Darius' }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.ok(!c || !['back', 'oppback', 'push', 'cannon', 'freeze', 'spike'].includes(c.kind), c && c.kind);
});

/* ---------- v0.7: profile ---------- */
const P = require('../src/core/profile');
const MF = require('./fixtures/matches');

test('matchRow: my stats, teams and objectives from a Match-V5 payload', () => {
  const r = P.matchRow(MF.makeMatch(1, { champ: 'Kayle', k: 8, d: 2, cs: 200, minutes: 25, win: true }), MF.ME);
  assert.strictEqual(r.me.champ, 'Kayle');
  assert.strictEqual(r.win, true);
  assert.strictEqual(r.me.k, 8);
  assert.strictEqual(r.me.cs, 204);                         // minions + neutral
  assert.strictEqual(r.me.csm, 8.2);
  assert.strictEqual(r.queue, 'Ranked Solo/Duo');
  assert.strictEqual(r.teams[0].players.length, 5);
  assert.ok(r.me.kp > 0 && r.me.kp <= 1);
  assert.strictEqual(r.teams[0].dragon, 2);
});

test('summarize: remakes excluded, champion pool, insights from wins vs losses', () => {
  const ms = [];
  for (let i = 0; i < 6; i++) ms.push(MF.makeMatch(i, { win: true, d: 2, cs: 220, minutes: 28, champ: 'Kayle' }));
  for (let i = 6; i < 12; i++) ms.push(MF.makeMatch(i, { win: false, d: 7, cs: 150, minutes: 28, champ: i % 2 ? 'Darius' : 'Kayle' }));
  ms.push(MF.makeMatch(12, { remake: true }));
  const s = P.summarize(ms.map((m) => P.matchRow(m, MF.ME)));
  assert.strictEqual(s.games, 12);
  assert.strictEqual(s.wins, 6);
  assert.strictEqual(s.champions[0].champ, 'Kayle');
  assert.ok(s.insights.some((x) => /die 5 more times/.test(x.text)), JSON.stringify(s.insights));
  assert.ok(s.insights.some((x) => /CS per minute drops/.test(x.text)));
  assert.ok(s.insights.some((x) => /Kayle is your best pick/.test(x.text)));
});

test('rankedView picks solo and flex', () => {
  const r = P.rankedView(MF.sampleRanked);
  assert.strictEqual(r.solo.tier, 'EMERALD');
  assert.strictEqual(r.solo.division, 'II');
  assert.strictEqual(r.flex.lp, 12);
});

/* ---------- v0.8: editions ---------- */
const { features } = require('../src/core/features');
test('public edition switches off unapproved in-game calls', () => {
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const mm = { me: { x: 0.09, y: 0.4 }, waves: {}, visibleEnemies: [{ x: 0.15, y: 0.35, champ: 'Khazix' }], ghosts: [] };
  assert.ok(new Coach({}, features('personal')).evaluate(st, mm, 100));
  assert.strictEqual(new Coach({}, features('public')).evaluate(st, mm, 100), null);
  assert.strictEqual(features('public').itemBuild, true);
});

/* ---------- v0.9: from Foster's first game log ---------- */
test('lanes: corner minions count as top/bot, river glow does not', () => {
  const { laneOf } = require('../src/core/mapgeo');
  assert.strictEqual(laneOf({ x: 0.13, y: 0.17 }), 'TOP');     // red wave in the top corner (11:37 snapshot)
  assert.strictEqual(laneOf({ x: 0.87, y: 0.86 }), 'BOT');
  assert.strictEqual(laneOf({ x: 0.5, y: 0.5 }), 'MID');
  assert.strictEqual(laneOf({ x: 0.30, y: 0.30 }), null);       // river
  assert.strictEqual(laneOf({ x: 0.9, y: 0.1 }), null);         // inside a base
});

test('coach: enemy jungler hanging around → one alert, not one every few seconds', () => {
  const coach = new Coach();
  const st = stats.compute(game());
  const near = { me: { x: 0.09, y: 0.4 }, waves: {}, visibleEnemies: [{ x: 0.12, y: 0.38, champ: 'Khazix' }], ghosts: [] };
  const kinds = [];
  for (let t = 100; t < 160; t++) { const c = coach.evaluate(st, near, t); if (c && c.at === t) kinds.push(c.kind); }
  assert.strictEqual(kinds.filter((k) => k === 'jungler').length, 1);
});

/* ---------- v0.12: profile from the League client ---------- */
const { convertGame, convertRanked } = require('../src/core/lcuconvert');
function lcuGame(win) {
  const participants = [], ids = [];
  for (let i = 1; i <= 10; i++) {
    participants.push({ participantId: i, teamId: i <= 5 ? 100 : 200, championId: i === 1 ? 10 : 86, spell1Id: 4, spell2Id: 12,
      timeline: { lane: i === 1 ? 'TOP' : 'MIDDLE', role: 'SOLO' },
      stats: { win: i <= 5 ? win : !win, kills: i === 1 ? 7 : 2, deaths: 3, assists: 5, champLevel: 15, totalMinionsKilled: 180, neutralMinionsKilled: 6,
        goldEarned: 11000, totalDamageDealtToChampions: 21000, visionScore: 20, item0: 3115, item6: 3340, perk0: 8010, perkPrimaryStyle: 8000, perkSubStyle: 8400 } });
    ids.push({ participantId: i, player: { gameName: i === 1 ? 'Foster' : 'P' + i, tagLine: 'NA1', puuid: i === 1 ? 'me' : 'p' + i } });
  }
  return { gameId: 5123, platformId: 'NA1', gameCreation: 1765400000000, gameDuration: 1800, queueId: 420, gameMode: 'CLASSIC', participants, participantIdentities: ids,
    teams: [{ teamId: 100, win: win ? 'Win' : 'Fail', baronKills: 1, dragonKills: 3, towerKills: 8 }, { teamId: 200, win: win ? 'Fail' : 'Win', towerKills: 2 }] };
}

test('League client match → profile row', () => {
  const m = convertGame(lcuGame(true), { 10: { key: 'Kayle', name: 'Kayle' }, 86: { key: 'Garen', name: 'Garen' } }, 'me');
  const r = P.matchRow(m, 'me');
  assert.strictEqual(r.me.champ, 'Kayle');
  assert.strictEqual(r.me.position, 'TOP');
  assert.strictEqual(r.win, true);
  assert.strictEqual(r.me.cs, 186);
  assert.strictEqual(r.minutes, 30);
  assert.strictEqual(r.teams[0].dragon, 3);
  assert.strictEqual(r.queue, 'Ranked Solo/Duo');
});

test('League client ranked stats → solo and flex', () => {
  const v = P.rankedView(convertRanked({ queues: [
    { queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', division: 'II', leaguePoints: 40, wins: 10, losses: 8 },
    { queueType: 'RANKED_FLEX_SR', tier: '', division: 'NA', leaguePoints: 0, wins: 0, losses: 0 }] }));
  assert.strictEqual(v.solo.tier, 'GOLD');
  assert.strictEqual(v.flex, null);
});

test('League client ranked: peak, last season and placements come through', () => {
  const v = P.rankedView(convertRanked({ queueMap: {
    RANKED_SOLO_5x5: { queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', division: 'II', leaguePoints: 40, wins: 10, losses: 8, highestTier: 'PLATINUM', highestDivision: 'IV', previousSeasonEndTier: 'SILVER', previousSeasonEndDivision: 'I' },
    RANKED_FLEX_SR: { queueType: 'RANKED_FLEX_SR', tier: 'NONE', division: 'NA', isProvisional: true, provisionalGamesRemaining: 3, wins: 2, losses: 0 } } }));
  assert.deepStrictEqual(v.solo.peak, { tier: 'PLATINUM', division: 'IV' });
  assert.deepStrictEqual(v.solo.lastSeason, { tier: 'SILVER', division: 'I' });
  assert.strictEqual(v.flex.tier, null);
  assert.strictEqual(v.flex.placementsLeft, 3);
});
