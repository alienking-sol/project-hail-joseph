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
const { buildFor } = require('../src/core/itembuild');
const { ChampionTracker } = require('../src/core/champtracker');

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

// standing in top lane (blue side) with our wave even
const TOP_LANE_MM = () => ({ me: { x: 0.1, y: 0.2, src: 'icon' }, waves: { TOP: { state: 'even', clash: 0.5 } }, visibleEnemies: [], ghosts: [], allies: [] });

test('coach: lane opponent dead → push call', () => {
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const c = new Coach().evaluate(st, TOP_LANE_MM(), 100);
  assert.strictEqual(c.kind, 'push');
  const away = new Coach().evaluate(st, { ...TOP_LANE_MM(), me: { x: 0.08, y: 0.92, src: 'icon' } }, 100);   // in base
  assert.ok(!away || away.kind !== 'push', away && away.text);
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
  assert.match(c.text, /Kha'Zix shown .* top is safe: push and plate/);
  assert.ok(!coach.evaluate(st, far, 110) || coach.evaluate(st, far, 110).kind === 'spotted'); // no new call within gap
});

// standing in bot lane with our wave pushing — the situation a "shove before Dragon" call needs
const BOT_LANE_MM = (state = 'pushing') => ({ me: { x: 0.6, y: 0.93, src: 'icon' }, waves: { BOT: { state, clash: 0.5 } }, visibleEnemies: [], ghosts: [], allies: [] });

test('coach: non-urgent calls are spaced by minGap', () => {
  const coach = new Coach();
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const a = coach.evaluate(st, TOP_LANE_MM(), 0);
  assert.strictEqual(a.kind, 'push');
  const st2 = stats.compute(game({ time: 230 })); st2.me.lane = 'BOT'; st2.me.role = 'BOTTOM';
  assert.strictEqual(coach.evaluate(st2, BOT_LANE_MM(), 10), null);   // dragon call held back
  assert.strictEqual(coach.evaluate(st2, BOT_LANE_MM(), 26).kind, 'objective');
});

test('coach: enemy jungler seen near me', () => {
  const st = stats.compute(game());
  const mm = { me: { x: 0.09, y: 0.4 }, waves: {}, visibleEnemies: [{ x: 0.15, y: 0.35, champ: 'Khazix' }, { x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }, { x: 0.7, y: 0.9 }, { x: 0.8, y: 0.9 }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'jungler');
});

test('coach: dragon soon → slow-push setup call, once per spawn', () => {
  const st = stats.compute(game({ time: 230 }));
  st.me.lane = 'BOT'; st.me.role = 'BOTTOM';
  const coach = new Coach();
  const c = coach.evaluate(st, BOT_LANE_MM(), 0);
  assert.strictEqual(c.kind, 'objective');
  assert.match(c.text, /Dragon in 1:10/);
  const again = coach.evaluate(stats.compute(game({ time: 240 })), null, 100);
  assert.ok(!again || again.kind !== 'objective');
});

test('coach: calls respect cooldowns', () => {
  const coach = new Coach();
  const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
  const a = coach.evaluate(st, TOP_LANE_MM(), 0);
  const b = coach.evaluate(st, TOP_LANE_MM(), 3);
  assert.ok(a && a === b);                  // still showing
  const c = coach.evaluate(st, TOP_LANE_MM(), 10);   // shown 6s, push on cooldown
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
  assert.match(c.text, /recall now/);
});

test('coach: lane opponent seen in base → crash and back', () => {
  const st = stats.compute(game({ time: 400, gold: 1200 }));
  const mm = { me: { x: 0.09, y: 0.3 }, waves: { TOP: { state: 'even' } }, visibleEnemies: [{ x: 0.9, y: 0.1, champ: 'Darius' }, { x: 0.5, y: 0.5, champ: 'Khazix' }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'oppback');
  assert.match(c.text, /Darius backed/);
});

test('coach: enemy power spikes are never announced (Riot/Overwolf policy)', () => {
  const coach = new Coach();
  const st = stats.compute(game({ time: 500, opp: { level: 6 } }));
  st.me.level = 5;
  const c = coach.evaluate(st, null, 100);
  assert.ok(!c || !/hit 6 first/.test(c.text), c && c.text);
});

test('coach: no "ahead — freeze" when behind in CS but up a level', () => {
  const st = stats.compute(game({ time: 400 }));
  st.me.level = st.opp.level + 1; st.me.cs = st.opp.cs - 10;
  for (const k of Object.keys(st.objectives || {})) delete st.objectives[k];
  const mm = { me: { x: 0.09, y: 0.6 }, waves: { TOP: { state: 'pushed', clash: 0.3 } }, visibleEnemies: [{ x: 0.5, y: 0.5, champ: 'Khazix' }], ghosts: [] };
  const coach = new Coach(); coach.spikes = new Set(['L2', 'L3', 'L6', 'L11']);
  const c = coach.evaluate(st, mm, 100);
  assert.ok(!c || c.kind !== 'freeze', c && c.text);
  st.me.cs = st.opp.cs + 20;
  const c2 = new Coach(); c2.spikes = coach.spikes;
  assert.strictEqual(c2.evaluate(st, mm, 100).kind, 'freeze');
});

test('coach: no "take Baron" call when you are across the map', () => {
  const st = stats.compute(game({ time: 1500 }));
  st.enemiesDead = 2; st.alliesDead = 0; st.me.role = 'TOP';
  st.enemies[0].isDead = true; st.enemies[0].respawn = 30; st.enemies[1].isDead = true; st.enemies[1].respawn = 25;
  st.objectives = { baron: { alive: true } };
  const far = new Coach().evaluate(st, { me: { x: 0.85, y: 0.85 }, visibleEnemies: [], ghosts: [] }, 100);
  assert.ok(!far || far.kind !== 'take');
  const near = new Coach().evaluate(st, { me: { x: 0.4, y: 0.35 }, visibleEnemies: [], ghosts: [] }, 100);
  assert.strictEqual(near.kind, 'take');
});

/* ---------- v0.16: research-based coaching ---------- */
const { markFinished } = require('../src/core/engine');
const quietMM = (me) => ({ me, waves: {}, visibleEnemies: [], ghosts: [], allies: [] });

test('stats: Baron/Elder/Ace/inhib events are tagged with my team', () => {
  const st = stats.compute(game({ time: 1300, events: [
    { EventID: 5, EventName: 'BaronKill', EventTime: 1290, KillerName: 'E2' },
    { EventID: 6, EventName: 'Ace', EventTime: 1295, AcingTeam: 'ORDER' },
    { EventID: 7, EventName: 'InhibKilled', EventTime: 1296, InhibKilled: 'Barracks_T2_L1' },
  ] }));
  assert.deepStrictEqual(st.keyEvents.map((e) => [e.kind, e.ours]), [['baron', false], ['ace', true], ['inhib', true]]);
});

test('coach: enemy Baron is called once, while it is fresh', () => {
  const ev = [{ EventID: 5, EventName: 'BaronKill', EventTime: 1290, KillerName: 'E2' }];
  const coach = new Coach();
  const a = coach.evaluate(stats.compute(game({ time: 1295, events: ev })), quietMM({ x: 0.5, y: 0.5 }), 100);
  assert.match(a.text, /Enemy Baron/);
  const b = coach.evaluate(stats.compute(game({ time: 1300, events: ev })), quietMM({ x: 0.5, y: 0.5 }), 200);
  assert.ok(!b || b.kind !== 'event');
  const late = new Coach().evaluate(stats.compute(game({ time: 1340, events: ev })), quietMM({ x: 0.5, y: 0.5 }), 100);
  assert.ok(!late || late.kind !== 'event');   // 50s old: too stale to say
});

test('coach: finished item → one power-spike call; items owned at start are not announced', () => {
  const dd = { itemJson: { data: { 3115: { name: "Nashor's Tooth", gold: { total: 2900 }, tags: [] }, 1055: { name: "Doran's Blade", gold: { total: 450 }, into: [] } } } };
  const mk = (items) => { const st = stats.compute(game({ time: 900 })); st.me.items = items; markFinished(st.me.items, dd); return st; };
  const coach = new Coach();
  coach.evaluate(mk([{ itemID: 1055 }]), quietMM({ x: 0.5, y: 0.5 }), 0);
  const c = coach.evaluate(mk([{ itemID: 1055 }, { itemID: 3115 }]), quietMM({ x: 0.5, y: 0.5 }), 100);
  assert.strictEqual(c.text, "Nashor's Tooth done — first-item power spike");
  const again = coach.evaluate(mk([{ itemID: 1055 }, { itemID: 3115 }]), quietMM({ x: 0.5, y: 0.5 }), 200);
  assert.ok(!again || again.kind !== 'item');
  const fresh = new Coach().evaluate(mk([{ itemID: 3115 }]), quietMM({ x: 0.5, y: 0.5 }), 0);
  assert.ok(!fresh || fresh.kind !== 'item');
});

test('coach: deep in a side lane with 3+ enemies missing after laning', () => {
  const st = stats.compute(game({ time: 1200 })); st.phase = 'mid';
  const mm = { me: { x: 0.4, y: 0.08 }, waves: {}, visibleEnemies: [{ champ: 'Kaisa', x: 0.9, y: 0.9 }], ghosts: [], allies: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'missing');
  assert.match(c.text, /4 enemies missing, you're deep top — back off/);
});

test('coach: Kayle level 6/11/16 milestones replace the generic level call', () => {
  const st = stats.compute(game({ time: 560 })); st.me.level = 6; st.opp.level = 5;
  const c = new Coach().evaluate(st, quietMM({ x: 0.09, y: 0.6 }), 100);
  assert.match(c.text, /Level 6 — you're ranged now/);
});

test('coach: call budget — no more than 6 non-urgent calls in 5 minutes', () => {
  const coach = new Coach({ cooldown: { push: 0 } });
  let n = 0;
  for (let now = 0; now < 300; now += 1) {
    const st = stats.compute(game({ opp: { isDead: true, respawn: 25 } }));
    const c = coach.evaluate(st, TOP_LANE_MM(), now);
    if (c && c.at === now) n++;
  }
  assert.ok(n <= 6, `got ${n}`);
});

/* ---------- v0.17: every role and champion ---------- */
const K = require('../src/core/champknowledge');
const noOnce = (coach, ...keys) => { for (const k of keys) coach.once.add(k); return coach; };

test('jungle: enemy laner pushed up + their jungler shown far → gank window', () => {
  const st = stats.compute(game({ time: 400 })); st.me.role = 'JUNGLE'; st.me.lane = null; st.phase = 'laning';
  const mm = { me: { x: 0.25, y: 0.5 }, waves: { TOP: { state: 'pushed' } }, allies: [], ghosts: [],
    visibleEnemies: [{ champ: 'Darius', x: 0.08, y: 0.5 }, { champ: 'Khazix', x: 0.9, y: 0.85 }] };
  const c = noOnce(new Coach(), 'matchup', 'obj:grubs@480', 'jg-plan').evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'gank');
  assert.match(c.text, /Darius pushed up top, Kha'Zix shown .* — gank top now/);
  // their jungler unseen → no gank call (could be waiting there)
  const mm2 = Object.assign({}, mm, { visibleEnemies: [mm.visibleEnemies[0]] });
  const c2 = noOnce(new Coach(), 'matchup', 'obj:grubs@480', 'jg-plan').evaluate(st, mm2, 100);
  assert.ok(!c2 || c2.kind !== 'gank');
});

test('jungle: their jungler shown top while you are at Dragon → Dragon window', () => {
  const st = stats.compute(game({ time: 400 })); st.me.role = 'JUNGLE'; st.me.lane = null; st.phase = 'laning';
  const mm = { me: { x: 0.65, y: 0.68 }, waves: {}, allies: [], ghosts: [], visibleEnemies: [{ champ: 'Khazix', x: 0.3, y: 0.2 }] };
  const c = noOnce(new Coach(), 'matchup', 'obj:grubs@480', 'jg-plan').evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'jgobj');
  assert.match(c.text, /start Dragon now/);
});

test('mid: wave crashed + bot laner pushed up → roam window', () => {
  const st = stats.compute(game({ time: 300 })); st.me.role = 'MIDDLE'; st.me.lane = 'MID'; st.phase = 'laning';
  const mm = { me: { x: 0.6, y: 0.4 }, waves: { MID: { state: 'crashing' }, BOT: { state: 'pushed' } }, allies: [], ghosts: [],
    visibleEnemies: [{ champ: 'Kaisa', x: 0.5, y: 0.92 }, { champ: 'Khazix', x: 0.2, y: 0.2 }] };
  const c = noOnce(new Coach(), 'matchup').evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'roam');
  assert.match(c.text, /Kai'Sa pushed up bot — roam bot/);
});

test('support: shopping in base without a control ward', () => {
  const st = stats.compute(game({ time: 600, gold: 300 })); st.me.role = 'UTILITY'; st.me.lane = 'BOT';
  const c = noOnce(new Coach(), 'matchup').evaluate(st, quietMM({ x: 0.05, y: 0.95 }), 100);
  assert.strictEqual(c.kind, 'controlward');
});

test('matchup note: late-game champion vs early-game lane opponent', () => {
  assert.strictEqual(K.matchupNote('Kayle', 'Darius', 'Darius'), 'Darius is stronger early — you outscale later');
  assert.strictEqual(K.matchupNote('Kayle', 'Nasus', 'Nasus'), null);
  const st = stats.compute(game({ time: 20 }));
  const c = new Coach().evaluate(st, quietMM({ x: 0.1, y: 0.7 }), 100);
  assert.strictEqual(c.kind, 'matchup');
});

test('item spikes follow the class: a marksman\'s first item is not called, the second is', () => {
  const dd = require('./fixtures/ddragon');
  assert.deepStrictEqual(K.itemSpikeCounts('Kaisa', dd.champData), [2, 3]);
  assert.deepStrictEqual(K.itemSpikeCounts('Kayle', dd.champData).length > 0, true);
});

test('your own level 6 uses your champion note', () => {
  const st = stats.compute(game({ time: 400 })); st.me.level = 6; st.opp.level = 6;
  const c = noOnce(new Coach(), 'matchup', 'firstclear', 'obj:grubs@480').evaluate(st, null, 100);
  assert.match(c.text, /^Level 6 — you're ranged now/);
});

test('champion notes: every entry is well-formed', () => {
  for (const [k, v] of Object.entries(K.CHAMPS)) {
    assert.ok(['early', 'mid', 'late'].includes(v.scale), k);
    for (const txt of [...Object.values(v.own), ...Object.values(v.vs)]) assert.ok(txt.length <= 80 && !/[.!]$/.test(txt), `${k}: ${txt}`);
  }
  assert.ok(Object.keys(K.CHAMPS).length >= 140);
});

/* ---------- v0.18: teamfights, tracking, items ---------- */



test('teamfight: fight forming with a numbers advantage', () => {
  const st = stats.compute(game({ time: 1300, e4: { isDead: true, respawn: 30 } })); st.phase = 'mid';
  const mm = { me: { x: 0.5, y: 0.5 }, waves: {}, ghosts: [], allies: [{ x: 0.52, y: 0.5 }, { x: 0.48, y: 0.52 }],
    visibleEnemies: [{ champ: 'Darius', x: 0.6, y: 0.4 }, { champ: 'Fizz', x: 0.62, y: 0.42 }, { champ: 'Khazix', x: 0.6, y: 0.45 }] };
  const c = noOnce(new Coach(), 'matchup').evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'fight');
  assert.match(c.text, /Fight forming: 5v4 for 30s — take the fight/);
});

test('teamfight: lost fight warning', () => {
  const dead = { isDead: true, respawn: 25 };
  const g = game({ time: 1500 });
  for (const p of g.allPlayers.filter((p) => p.team === 'ORDER' && !/Foster/.test(p.riotId)).slice(0, 3)) { p.isDead = true; p.respawnTimer = 25; }
  const st = stats.compute(g); st.phase = 'mid';
  const c = noOnce(new Coach(), 'matchup').evaluate(st, quietMM({ x: 0.2, y: 0.8 }), 100);
  assert.strictEqual(c.kind, 'lostfight');
  void dead;
});

test('tracker: a respawned enemy gets no fountain marker on the overlay', () => {
  const tr = new ChampionTracker(); tr.setRoster(['Briar'], 'CHAOS');
  tr.setDead('Briar', true, 10); tr.setDead('Briar', false, 40);
  const g = tr.ghosts(41, 45);
  assert.ok(g.length === 0 || g[0].fountain === true);
});

test('tracker: an enemy hidden under another enemy icon stops being a stale "last seen" marker', () => {
  const tr = new ChampionTracker(); tr.setRoster(['Katarina', 'Briar'], 'CHAOS');
  const det = (champ, x, y) => ({ x, y, costs: { Katarina: champ === 'Katarina' ? 0.2 : 0.9, Briar: champ === 'Briar' ? 0.2 : 0.9 } });
  for (let t = 0; t < 2; t += 0.2) tr.update([det('Katarina', 0.5, 0.6), det('Briar', 0.3, 0.7)], t);
  // Katarina walks under Briar's icon at our base; only a sliver of her ring shows
  for (let t = 10; t < 12; t += 0.2) tr.update([det('Briar', 0.3, 0.7)], t, [], [{ x: 0.29, y: 0.71 }]);
  assert.ok(!tr.ghosts(12, 45).some((g) => g.champ === 'Katarina'), JSON.stringify(tr.ghosts(12, 45)));
});

test('detector: partly hidden icons in a stack are found (37:32 snapshot)', () => {
  const im = png('minimap_stack.png');
  const r = D.detect(im.data, { size: im.width });
  assert.ok(r.enemyStacked.length >= 1, JSON.stringify(r.enemyStacked));
});

test('item build changes with the enemy comp and who is fed', () => {
  const dd = require('./fixtures/ddragon');
  const me = { champKey: 'Kayle', items: [] };
  const E = (k, o) => Object.assign({ champ: k, champKey: k, items: [], itemGold: 3000, kills: 1, deaths: 1 }, o || {});
  const a = buildFor(me, ['Darius', 'Khazix', 'Fizz', 'Kaisa', 'Nautilus'].map((k) => E(k)), dd.champData, dd.itemJson);
  const b = buildFor(me, ['Darius', 'Soraka', 'Aatrox', 'Kaisa', 'Nautilus'].map((k) => E(k)), dd.champData, dd.itemJson);
  assert.notDeepStrictEqual(a.items.map((i) => i.name), b.items.map((i) => i.name));
  const c = buildFor(me, ['Darius', 'Khazix', 'Fizz', 'Kaisa', 'Nautilus'].map((k) => E(k, k === 'Fizz' ? { kills: 9, deaths: 1, itemGold: 9000 } : {})), dd.champData, dd.itemJson);
  assert.ok(c.items.some((i) => /fed Fizz/.test(i.reason)), JSON.stringify(c.items));
});

test('coach: an enemy item bought minutes ago is never announced late', () => {
  const dd = { itemJson: { data: { 6672: { name: 'Kraken Slayer', gold: { total: 3000 }, tags: [] } } } };
  const coach = noOnce(new Coach(), 'matchup');
  const mk = (t, items) => { const st = stats.compute(game({ time: t })); st.opp.items = items; markFinished(st.opp.items, dd); st.phase = 'mid'; return st; };
  coach.evaluate(mk(880, []), quietMM({ x: 0.9, y: 0.9 }), 0);
  coach.evaluate(mk(890, [{ itemID: 6672 }]), quietMM({ x: 0.9, y: 0.9 }), 10);       // bought while you're away from lane
  const late = coach.evaluate(mk(1190, [{ itemID: 6672 }]), quietMM({ x: 0.09, y: 0.4 }), 300);
  assert.ok(!late || late.kind !== 'item', late && late.text);
});

/* ---------- v0.21: game-5 fixes ---------- */
const { cannonWave } = require('../src/core/waveclock');

test('wave clock: at 5:00 the 4:30 cannon wave is already in top lane', () => {
  const w = cannonWave(300, 'TOP', 12);
  assert.ok(w.in <= 0, JSON.stringify(w));
  assert.ok(cannonWave(280, 'TOP', 12).in > 4);     // at 4:40 it's still on its way
});

test('coach: cannon call says "in lane now" when you are standing in it', () => {
  const st = stats.compute(game({ time: 300, gold: 1500 }));
  const mm = { me: { x: 0.08, y: 0.4 }, waves: { TOP: { state: 'even', clash: 0.45 } }, visibleEnemies: [{ champ: 'Khazix', x: 0.8, y: 0.8 }], ghosts: [], allies: [] };
  const coach = noOnce(new Coach(), 'matchup', 'firstclear'); coach.spikes = new Set(['L2', 'L3', 'L6', 'L11']);
  coach.prevJgAge = 0;
  const c = coach.evaluate(st, mm, 100);
  assert.strictEqual(c.kind, 'cannon');
  assert.match(c.text, /^Cannon wave in lane — crash it, then recall$/);
});

test('detector: red in a single champion portrait is not a hidden stacked icon (Garen, 6:08)', () => {
  const im = png('minimap_single_red.png');
  const r = D.detect(im.data, { size: im.width });
  assert.ok(!r.enemyStacked.some((p) => p.x < 0.3 && p.y < 0.4), JSON.stringify(r.enemyStacked));
});

test('tracker: a partly hidden ring is never given to someone last really seen long ago', () => {
  const tr = new ChampionTracker(); tr.setRoster(['Khazix', 'Garen'], 'CHAOS');
  const det = (champ, x, y) => ({ x, y, costs: { Khazix: champ === 'Khazix' ? 0.2 : 0.9, Garen: champ === 'Garen' ? 0.2 : 0.9 } });
  for (let t = 0; t < 2; t += 0.2) tr.update([det('Khazix', 0.85, 0.85), det('Garen', 0.1, 0.25)], t);
  for (let t = 2; t < 40; t += 0.5) tr.update([det('Garen', 0.1, 0.25)], t);
  tr.update([det('Garen', 0.1, 0.25)], 40, [], [{ x: 0.12, y: 0.23 }]);
  assert.ok(!tr.visible().some((v) => v.champ === 'Khazix'));
});

test('coach: a guessed (inferred) jungler position never triggers "near you"', () => {
  const st = stats.compute(game({ time: 400 }));
  const mm = { me: { x: 0.08, y: 0.3, src: 'icon' }, waves: {}, ghosts: [], allies: [], visibleEnemies: [{ champ: 'Khazix', x: 0.1, y: 0.28, stacked: true, inferred: true, age: 20 }] };
  const c = noOnce(new Coach(), 'matchup', 'firstclear').evaluate(st, mm, 100);
  assert.ok(!c || c.kind !== 'jungler', c && c.text);
});

test('coach: the camera box is never used as your position for jungler calls', () => {
  const st = stats.compute(game({ time: 400 }));
  const mm = { me: { x: 0.08, y: 0.3, src: 'camera' }, waves: {}, ghosts: [], allies: [], visibleEnemies: [{ champ: 'Khazix', x: 0.1, y: 0.28 }] };
  const c = noOnce(new Coach(), 'matchup', 'firstclear').evaluate(st, mm, 100);
  assert.ok(!c || c.kind !== 'jungler', c && c.text);
});

test('build panel does not flip back and forth; a new build shows after holding 30s', () => {
  const { Engine } = require('../src/core/engine');
  const dd = require('./fixtures/ddragon');
  const e = new Engine({ coach: {}, style: {} }); e.dd = dd;
  const E = (k, o) => Object.assign({ champ: k, champKey: k, items: [], itemGold: 3000, kills: 1, deaths: 1 }, o || {});
  const A = { me: { champKey: 'Kayle', items: [] }, enemies: ['Darius', 'Khazix', 'Fizz', 'Kaisa', 'Nautilus'].map((k) => E(k)) };
  const B = { me: { champKey: 'Kayle', items: [] }, enemies: ['Darius', 'Soraka', 'Aatrox', 'Kaisa', 'Nautilus'].map((k) => E(k)) };
  const names = (b) => b.items.map((i) => i.name).join(',');
  const a = names(e._build(A, 0));
  assert.strictEqual(names(e._build(B, 10)), a);   // one different reading: keep showing A
  assert.strictEqual(names(e._build(A, 20)), a);
  e._build(B, 30); e._build(B, 40);
  assert.notStrictEqual(names(e._build(B, 50)), a); // held for three checks: switch
});

test('icons: base minimap icons first, then the equipped skin\'s (chromas use the parent skin)', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { Icons } = require('../src/main/icons');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-icons-'));
  const v = path.join(root, 'ddragon', '99.1.1');
  const put = (rel, data) => { const f = path.join(v, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  put('champion.json', JSON.stringify({ data: { Kayle: { key: '10' } } }));
  // real file names from CommunityDragon's kayle/hud listing
  put('cdragon/hud/kayle.json', JSON.stringify(['kayle_circle_0.png', 'kayle_circle_0_lvl11.png', 'kayle_circle_1.png', 'kayle_circle_15.png', 'kayle_circle_15_lvl11.png', 'kayle_circle_1_lvl11.png', 'kayle_square.png'].map((name) => ({ type: 'file', name }))));
  put('cdragon/champions/10.json', JSON.stringify({ skins: [{ id: 10000 }, { id: 10001 }, { id: 10015, chromas: [{ id: 10020 }] }] }));
  for (const f of ['kayle_circle_0.png', 'kayle_circle_0_lvl11.png', 'kayle_circle_15.png', 'kayle_circle_15_lvl11.png']) put(`cdragon/hud/kayle/${f}`, f);
  const ic = new Icons(root); ic.version = '99.1.1';
  const dec = (u) => Buffer.from(u.split(',')[1], 'base64').toString();
  assert.deepStrictEqual((await ic.circleIcons('Kayle', 20)).map(dec), ['kayle_circle_0.png', 'kayle_circle_0_lvl11.png', 'kayle_circle_15.png', 'kayle_circle_15_lvl11.png']);   // base first, then chroma 20 → skin 15
  assert.deepStrictEqual((await ic.circleIcons('Kayle', 7)).map(dec), ['kayle_circle_0.png', 'kayle_circle_0_lvl11.png']);      // no own icon → base
});

test('game log: README, meta, enemies, coach reasons, events and snapshots are recorded', async () => {
  const os = require('os'), fs = require('fs'), path = require('path');
  const { GameLog } = require('../src/main/gamelog');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-log-'));
  const g = new GameLog(root); g.start(); g.meta({ app: 'x', team: 'ORDER' });
  const st = stats.compute(game({ time: 600, e4: { isDead: true, respawn: 30 }, events: [{ EventID: 9, EventName: 'BaronKill', EventTime: 590, KillerName: 'E2' }] }));
  const s = { stats: st, minimap: null, call: { kind: 'event', text: 'Enemy Baron' }, coachDebug: ['event:88:said', 'back:79:showing'],
    build: { items: [{ name: 'A', reason: 'core' }], comp: { adPct: 50, cc: 1, healers: 0, tanks: 1, fed: null } } };
  g.write(s, { enemies: [{ x: 0.5, y: 0.5, champ: 'Fizz', matchCost: 0.3, matchSrc: 'skin', score: 0.8 }], perf: { fps: 5, ms: 12 }, selfIcon: [6], exactIcons: 10 });
  g.frame(600, 'data:image/png;base64,AAAA', 'call-event');
  await new Promise((r) => setTimeout(r, 150));     // writes are asynchronous
  const line = JSON.parse(fs.readFileSync(path.join(g.dir, 'state.jsonl'), 'utf8').trim());
  assert.ok(fs.existsSync(path.join(g.dir, 'README.txt')));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(g.dir, 'meta.json'))).team, 'ORDER');
  assert.ok(line.en.some((e) => e[1] === 1 && e[2] === 30));
  assert.deepStrictEqual(line.why, ['event:88:said', 'back:79:showing']);
  assert.strictEqual(line.ev[0].kind, 'baron');
  assert.strictEqual(line.det[0].src, 'skin');
  assert.strictEqual(line.reader.exactIcons, 10);
  assert.ok(fs.existsSync(path.join(g.dir, 'minimap_10-00_call-event.png')));
});

test('game 6 fixes: every objective gets its setup call, not just the first', () => {
  const coach = noOnce(new Coach(), 'matchup', 'firstclear', 'scuttle');
  const mm = { me: { x: 0.1, y: 0.2, src: 'icon' }, waves: { TOP: { state: 'even', clash: 0.5 } }, visibleEnemies: [], ghosts: [], allies: [] };
  const a = coach.evaluate(stats.compute(game({ time: 400 })), mm, 100);                    // Voidgrubs at 8:00
  assert.strictEqual(a.kind, 'objective');
  const st = stats.compute(game({ time: 830 })); st.phase = 'laning';                       // Herald at 15:00, in 70s
  const b = coach.evaluate(st, mm, 600);
  assert.ok(b && b.kind === 'objective' && /Herald/.test(b.text), b && b.text);
});

test('game 6 fixes: an enemy about to respawn does not count toward a "dead for" window', () => {
  const st = stats.compute(game({ time: 1440 })); st.phase = 'mid'; st.me.role = 'TOP';
  st.enemies.forEach((e, i) => { e.isDead = i < 4; e.respawn = i === 0 ? 3 : 25; }); st.enemiesDead = 4;
  st.objectives = {};
  const c = noOnce(new Coach(), 'matchup').evaluate(st, { me: { x: 0.67, y: 0.92, src: 'icon' }, waves: {}, visibleEnemies: [], ghosts: [], allies: [] }, 100);
  assert.strictEqual(c.kind, 'take');
  assert.match(c.text, /^3 enemies dead 25s/);
});

test('game 6 fixes: your lane opponent standing next to you is not a fight', () => {
  const st = stats.compute(game({ time: 300 }));
  const mm = { me: { x: 0.08, y: 0.4, src: 'icon' }, waves: {}, visibleEnemies: [{ champ: 'Darius', x: 0.09, y: 0.42 }], ghosts: [], allies: [] };
  const coach = noOnce(new Coach(), 'matchup', 'firstclear'); coach.spikes = new Set(['L2', 'L3', 'L6', 'L11']);
  coach.evaluate(st, mm, 100);
  assert.ok(!coach.debug.some((d) => d.endsWith(':fighting')), coach.debug.join(' '));
});

/* ---------- v0.26: jungle coaching, role detection ---------- */
const jungleMod = require('../src/core/jungle');
const mkJg = (team, me, allies, enemies) => ({ myTeam: team, me: { role: 'JUNGLE', champKey: me, champ: me },
  allies: allies.map(([c, r]) => ({ champKey: c, champ: c, role: r })), enemies: enemies.map(([c, r]) => ({ champKey: c, champ: c, role: r })),
  enemyJungler: { champKey: enemies.find((e) => e[1] === 'JUNGLE')[0], champ: enemies.find((e) => e[1] === 'JUNGLE')[0] } });

test('jungle plan: the Zac game (blue side) — start Blue, finish bot into Jhin/Miss Fortune', () => {
  const p = jungleMod.makePlan(mkJg('ORDER', 'Zac', [['Neeko', 'TOP'], ['Ryze', 'MIDDLE'], ['Xayah', 'BOTTOM'], ['Pantheon', 'UTILITY']],
    [['Mordekaiser', 'TOP'], ['Ezreal', 'JUNGLE'], ['Yone', 'MIDDLE'], ['Jhin', 'BOTTOM'], ['MissFortune', 'UTILITY']]));
  assert.strictEqual(p.route, 'FC-B'); assert.strictEqual(p.finish, 'bot'); assert.strictEqual(p.startCamp, 'blue');
  assert.match(p.text, /^Start Blue, full clear, finish bot — bot has setup into Jhin\/MissFortune/);
});

test('jungle plan: red side mirrors — finishing bot means starting Red (red side\'s red buff is top side)', () => {
  const p = jungleMod.makePlan(mkJg('CHAOS', 'Zac', [['Neeko', 'TOP'], ['Ryze', 'MIDDLE'], ['Xayah', 'BOTTOM'], ['Pantheon', 'UTILITY']],
    [['Mordekaiser', 'TOP'], ['Ezreal', 'JUNGLE'], ['Yone', 'MIDDLE'], ['Jhin', 'BOTTOM'], ['MissFortune', 'UTILITY']]));
  assert.strictEqual(p.finish, 'bot'); assert.strictEqual(p.startCamp, 'red'); assert.strictEqual(p.route, 'FC-R');
});

test('jungle plan: a level-3 ganker with a gankable lane takes three camps; a duelist warns of invades', () => {
  const g = jungleMod.makePlan(mkJg('ORDER', 'LeeSin', [['Garen', 'TOP'], ['Ahri', 'MIDDLE'], ['Ashe', 'BOTTOM'], ['Leona', 'UTILITY']],
    [['Darius', 'TOP'], ['Olaf', 'JUNGLE'], ['Zed', 'MIDDLE'], ['Jhin', 'BOTTOM'], ['Sona', 'UTILITY']]));
  assert.ok(g.threeCamp, g.text);
  const t = jungleMod.makePlan(mkJg('ORDER', 'Sejuani', [['Garen', 'TOP'], ['Ahri', 'MIDDLE'], ['Ashe', 'BOTTOM'], ['Leona', 'UTILITY']],
    [['Darius', 'TOP'], ['Olaf', 'JUNGLE'], ['Zed', 'MIDDLE'], ['Jhin', 'BOTTOM'], ['Sona', 'UTILITY']]));
  assert.ok(t.invadeThreat); assert.match(t.text, /Olaf can invade/);
});

test('role detection: Smite or a support item decide the role when position is empty', () => {
  const g = game({ time: 300 });
  const me = g.allPlayers.find((p) => p.riotId === g.activePlayer.riotId);
  me.position = ''; me.summonerSpells = { summonerSpellOne: { displayName: 'Smite' }, summonerSpellTwo: { displayName: 'Flash' } };
  let st = stats.compute(g); assert.strictEqual(st.me.role, 'JUNGLE'); assert.strictEqual(st.me.roleSrc, 'smite');
  me.summonerSpells = { summonerSpellOne: { displayName: 'Flash' }, summonerSpellTwo: { displayName: 'Ignite' } };
  me.items = [{ itemID: 3865, displayName: 'World Atlas' }];
  st = stats.compute(g); assert.strictEqual(st.me.role, 'UTILITY'); assert.strictEqual(st.me.roleSrc, 'support item');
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

/* ---------- v0.14: one marker per enemy champion ---------- */

const ROSTER = ['Sett', 'Lillia', 'Lux', 'Kalista', 'Blitzcrank'];
const det = (x, y, best, sure) => {               // detection whose icon looks most like `best`
  const costs = {}; for (const k of ROSTER) costs[k] = 0.8;
  if (best) costs[best] = sure === false ? 0.74 : 0.25;
  return { x, y, costs };
};
const newTracker = () => { const t = new ChampionTracker(); t.setRoster(ROSTER, 'CHAOS'); return t; };
// first sightings need two agreeing frames
const spot = (t, dets, time) => { t.update(dets, time - 0.2); t.update(dets, time); };

test('champ tracker: each enemy has exactly one, correctly named marker after going into fog', () => {
  const t = newTracker();
  spot(t, [det(0.2, 0.2, 'Lillia'), det(0.5, 0.5, 'Lux')], 0);
  t.update([det(0.5, 0.5, 'Lux')], 2);                       // Lillia walks into fog
  for (let s = 3; s <= 30; s++) t.update([det(0.5, 0.5, 'Lux')], s);
  const g = t.ghosts(30, 45);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].champ, 'Lillia');
  assert.deepStrictEqual([g[0].x, g[0].y], [0.2, 0.2]);      // marker never moved
  assert.strictEqual(g[0].age, 30);
});

test('champ tracker: two look-alike icons crossing keep their names (movement wins)', () => {
  const t = newTracker();
  spot(t, [det(0.30, 0.50, 'Lux'), det(0.70, 0.50, 'Lillia')], 0);
  for (let s = 1; s <= 10; s++) {
    const a = 0.30 + s * 0.02, b = 0.70 - s * 0.02;
    t.update([det(a, 0.5, null), det(b, 0.5, null)], s * 0.2);   // icons ambiguous while crossing
  }
  const v = t.visible();
  assert.strictEqual(v.find((x) => x.champ === 'Lux').x.toFixed(2), '0.50');
  assert.strictEqual(v.find((x) => x.champ === 'Lillia').x.toFixed(2), '0.50');
  t.update([det(0.52, 0.5, null), det(0.48, 0.5, null)], 2.2);
  const v2 = t.visible();
  assert.ok(v2.find((x) => x.champ === 'Lux').x > v2.find((x) => x.champ === 'Lillia').x);
});

test('champ tracker: a single misread icon does not teleport a marker', () => {
  const t = newTracker();
  spot(t, [det(0.1, 0.1, 'Sett'), det(0.9, 0.9, 'Kalista')], 0);
  t.update([det(0.1, 0.1, 'Kalista', false), det(0.9, 0.9, 'Kalista')], 0.2);  // Sett's icon briefly looks a bit like Kalista
  const v = t.visible();
  assert.deepStrictEqual(v.find((x) => x.champ === 'Sett'), { champ: 'Sett', x: 0.1, y: 0.1, stacked: false, inferred: false, age: 0 });
  assert.strictEqual(v.find((x) => x.champ === 'Kalista').x, 0.9);
});

test('champ tracker: reappearing far away after a while is picked up by the icon', () => {
  const t = newTracker();
  spot(t, [det(0.2, 0.2, 'Lillia')], 0);
  t.update([], 1);
  t.update([det(0.8, 0.8, 'Lillia')], 40);
  assert.strictEqual(t.ghosts(40, 45).length, 1);           // one frame isn't enough to move the marker
  t.update([det(0.8, 0.8, 'Lillia')], 40.2);
  assert.strictEqual(t.ghosts(40, 45).length, 0);
  assert.strictEqual(t.visible()[0].champ, 'Lillia');
});

test('champ tracker: detector flicker does not flash a marker', () => {
  const t = newTracker();
  spot(t, [det(0.4, 0.4, 'Lux')], 0);
  t.update([], 0.2);                                          // one missed frame
  assert.strictEqual(t.ghosts(0.2, 45).length, 0);
  t.update([det(0.41, 0.4, 'Lux')], 0.4);
  assert.strictEqual(t.visible().length, 1);
});

test('champ tracker: hidden under an ally icon is not "missing"', () => {
  const t = newTracker();
  spot(t, [det(0.4, 0.4, 'Sett')], 0);
  for (let s = 1; s <= 8; s++) t.update([], s, [{ x: 0.42, y: 0.41 }]);
  assert.strictEqual(t.ghosts(8, 45).length, 0);
  for (let s = 9; s <= 14; s++) t.update([], s, [{ x: 0.42, y: 0.41 }]);
  assert.strictEqual(t.ghosts(14, 45).length, 1);             // after 12s we stop assuming
});

test('champ tracker: dead → no marker; respawn → marker at their fountain', () => {
  const t = newTracker();
  spot(t, [det(0.3, 0.3, 'Lux')], 0);
  t.update([], 2);
  t.setDead('Lux', true, 3);
  assert.strictEqual(t.ghosts(4, 45).length, 0);
  t.setDead('Lux', false, 30);
  const g = t.ghosts(31, 45);
  assert.deepStrictEqual([g[0].champ, g[0].x, g[0].y, g[0].age], ['Lux', 0.95, 0.05, 1]);
});

test('champ tracker: a junk detection cannot steal a champion', () => {
  const t = newTracker();
  spot(t, [det(0.2, 0.2, 'Lillia')], 0);
  t.update([], 1.5);
  spot(t, [det(0.9, 0.1, null)], 3);                         // unrecognisable blob far away
  const g = t.ghosts(3, 45);
  assert.strictEqual(g.length, 1);
  assert.deepStrictEqual([g[0].x, g[0].y], [0.2, 0.2]);
});

test('champ tracker: a covered icon that matches nobody well cannot "spot" an unseen champion (Poppy-in-mid bug)', () => {
  const t = newTracker();
  spot(t, [det(0.48, 0.5, 'Lux')], 0);
  // Lux's icon partly covered: poor match for everyone, slightly "best" for unseen Lillia
  const blur = { x: 0.48, y: 0.5, costs: { Sett: 0.95, Lillia: 0.79, Lux: 0.97, Kalista: 0.9, Blitzcrank: 0.82 } };
  for (let k = 1; k <= 10; k++) t.update([blur], k * 0.2);
  assert.ok(!t.visible().some((v) => v.champ === 'Lillia'), JSON.stringify(t.visible()));
  assert.ok(t.visible().some((v) => v.champ === 'Lux'));
});

test('loading screen is not read as a minimap (no bogus markers at game start)', () => {
  const n = 320;
  const loading = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { loading[i * 4] = 140; loading[i * 4 + 1] = 40; loading[i * 4 + 2] = 50; loading[i * 4 + 3] = 255; }  // red splash art
  const r = D.detect(loading, { size: n });
  assert.strictEqual(r.notMinimap, true);
  assert.strictEqual(r.enemies.length, 0);
  const real = png('minimap_kayle_1.png');
  assert.ok(!D.detect(real.data, { size: real.width }).notMinimap);
});

test('engine ignores detections before 0:03 and on non-minimap frames', () => {
  const e = new Engine({});
  e.onLiveData(game({ time: 1 })); e.markLiveDataTime(100);
  e.onDetections({ enemies: [{ x: 0.15, y: 0.05, costs: { Darius: 0.2 } }], allies: [], enemyMinions: [], allyMinions: [], camera: null }, 100);
  assert.strictEqual(e.state(100.1).minimap, null);
  e.onLiveData(game({ time: 60 })); e.markLiveDataTime(160);
  e.onDetections({ notMinimap: true, enemies: [], allies: [], enemyMinions: [], allyMinions: [], camera: null }, 160);
  assert.strictEqual(e.state(160.1).minimap, null);
});

test('coach: no jungler alert while grouped with your team in a fight', () => {
  const st = stats.compute(game());
  const mm = { me: { x: 0.5, y: 0.5 }, allies: [{ x: 0.52, y: 0.5 }, { x: 0.48, y: 0.52 }, { x: 0.5, y: 0.5 }], waves: {},
    visibleEnemies: [{ x: 0.55, y: 0.5, champ: 'Khazix' }], ghosts: [] };
  const c = new Coach().evaluate(st, mm, 100);
  assert.ok(!c || c.kind !== 'jungler');
  const alone = Object.assign({}, mm, { allies: [] });
  assert.strictEqual(new Coach().evaluate(st, alone, 100).kind, 'jungler');
});

/* ---------- v0.14: appearance settings ---------- */
const S = require('../src/core/style');
test('appearance: every preset colour is invisible to the minimap reader, even faded over the map', () => {
  for (const hex of S.SWATCHES) {
    assert.strictEqual(S.readerSees(hex), null, hex);
    const [r, g, b] = S.hexToRgb(hex);
    const px = new Uint8Array(4 * 4 * 4 * 4);
    let i = 0;
    for (const a of [1, 0.75, 0.5, 0.3]) for (const bg of [[20, 24, 30], [120, 110, 70], [40, 90, 120], [150, 60, 60]]) {
      px[i++] = Math.round(r * a + bg[0] * (1 - a)); px[i++] = Math.round(g * a + bg[1] * (1 - a)); px[i++] = Math.round(b * a + bg[2] * (1 - a)); px[i++] = 255;
    }
    const cls = D.classify(px, 4);
    for (let k = 0; k < 16; k++) {
      const bgIdx = k % 4;
      if (bgIdx === 3) continue;   // blending over an actual red icon can stay red; that's the icon, not the marker
      assert.ok(cls[k] !== D.RED && cls[k] !== D.BLUE, `${hex} blend #${k} read as ${cls[k]}`);
    }
  }
});

test('appearance: unsafe or out-of-range values are corrected', () => {
  const s = S.sanitize({ markerColor: '#E84057', spotColor: '#4C8DFF', markerOpacity: 5, markerFade: 2, markerStyle: 'laser', panelScale: '1.2' });
  assert.strictEqual(s.markerColor, S.DEFAULT_STYLE.markerColor);
  assert.strictEqual(s.spotColor, S.DEFAULT_STYLE.spotColor);
  assert.strictEqual(s.markerOpacity, 1);
  assert.strictEqual(s.markerFade, 10);
  assert.strictEqual(s.markerStyle, 'dashed');
  assert.strictEqual(s.panelScale, 1.2);
});

test('objective setup: no "shove" call from base or the jungle — only in your lane with a wave', () => {
  const mk = () => { const st = stats.compute(game({ time: 230 })); st.me.lane = 'BOT'; st.me.role = 'BOTTOM'; return st; };
  const inBase = { me: { x: 0.08, y: 0.92, src: 'icon' }, waves: { BOT: { state: 'pushing', clash: 0.5 } }, visibleEnemies: [], ghosts: [], allies: [] };
  const c1 = noOnce(new Coach(), 'matchup').evaluate(mk(), inBase, 0);
  assert.ok(!c1 || c1.kind !== 'objective', c1 && c1.text);
  const c2 = noOnce(new Coach(), 'matchup').evaluate(mk(), null, 0);                    // position unknown
  assert.ok(!c2 || c2.kind !== 'objective', c2 && c2.text);
  const coach = noOnce(new Coach(), 'matchup');
  coach.evaluate(mk(), inBase, 0);
  const c3 = coach.evaluate(mk(), BOT_LANE_MM(), 40);                                     // reached lane: now it fires
  assert.ok(c3 && c3.kind === 'objective' && /shove this wave/.test(c3.text), c3 && c3.text);
  const c4 = noOnce(new Coach(), 'matchup').evaluate(mk(), BOT_LANE_MM('pushed'), 0);    // their wave on us
  assert.ok(c4 && /clear this wave first/.test(c4.text), c4 && c4.text);
});
