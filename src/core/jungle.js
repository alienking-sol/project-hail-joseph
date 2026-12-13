/*
 * Jungle coaching: a first-clear plan built at loading from both team comps, then
 * camp-by-camp guidance, the scuttle decision, clear-pace checks, cross-map reads of the
 * enemy jungler, and objective/Smite setup. All timings and routes come from knowledge.js
 * (patch 26.x research). Calls name the best option and an alternative (Riot policy:
 * highlight decisions, don't dictate them).
 */
const K = require('./knowledge');
const { zoneOf, dist } = require('./mapgeo');

const SIDE_LANES = { top: ['TOP'], bot: ['BOTTOM', 'UTILITY'] };
const NICE = { TOP: 'top', MIDDLE: 'mid', BOTTOM: 'bot', UTILITY: 'bot' };

// How gankable a side is: our crowd control there + their immobile laners there.
function sideScore(st, side) {
  let ours = 0, theirs = 0;
  for (const a of st.allies || []) if (SIDE_LANES[side].includes(a.role) && K.LANE_CC.has(a.champKey)) ours++;
  for (const e of st.enemies || []) if (SIDE_LANES[side].includes(e.role) && K.IMMOBILE.has(e.champKey)) theirs++;
  const names = (st.enemies || []).filter((e) => SIDE_LANES[side].includes(e.role)).map((e) => e.champ);
  return { score: ours + theirs, ours, theirs, names };
}

// The opening plan (decision table J1–J6 from the research). Returns null if not a jungler.
function makePlan(st) {
  if (!st || st.me.role !== 'JUNGLE') return null;
  const team = st.myTeam;
  const mine = K.archetypeOf(st.me.champKey) || 'flex';
  const theirJg = st.enemyJungler;
  const theirs = theirJg ? K.archetypeOf(theirJg.champKey) : null;
  const top = sideScore(st, 'top'), bot = sideScore(st, 'bot');
  // finish on the side that can convert a gank; ties go bot (drake side)
  const finish = top.score > bot.score ? 'top' : 'bot';
  const fin = finish === 'top' ? top : bot;
  // start on the buff on the OTHER side: blue side's blue buff is top side, red side's is bot side
  const blueSide = K.campSide(team, 'blue');
  const startCamp = blueSide === finish ? 'red' : 'blue';
  const route = startCamp === 'blue' ? 'FC-B' : 'FC-R';
  const R = K.ROUTES[route];
  const plan = { mine, theirs, finish, startCamp, route, camps: R.camps, done: R.done, finishNames: fin.names, threeCamp: false, invadeThreat: false, invadeWindow: false };
  if (mine === 'ganker' && fin.score >= 2) plan.threeCamp = true;                                   // J4
  if (theirs === 'duelist' && (mine === 'farmer' || mine === 'tank')) plan.invadeThreat = true;      // J6
  if (mine === 'duelist' && theirs === 'farmer') plan.invadeWindow = true;                          // J5
  const vs = fin.names.length ? ` into ${fin.names.join('/')}` : '';
  const why = fin.score >= 2 ? `${finish} has setup${vs}` : `${finish} side for the drake-side scuttle`;
  const startName = K.CAMPS[startCamp].name;
  if (plan.threeCamp) plan.text = `Start ${startName}, three camps, then ${finish} at ~2:30 — ${why}; skip it if their wave isn't on our side`;
  else if (plan.invadeWindow) plan.text = `${theirJg.champ} is a farmer — invade their ${finish === 'top' ? 'bot' : 'top'}-side buff, or full clear ${startName} start`;
  else plan.text = `Start ${startName}, full clear, finish ${finish} — ${why}${plan.invadeThreat ? `; ${theirJg.champ} can invade, ward your other buff` : ''}`;
  return plan;
}

// Which camp of the route you should be on at time t (derived ladder, ±15s)
function expectedStep(plan, t) {
  const i = plan.done.findIndex((d) => t < d);
  return i < 0 ? plan.camps.length : i;
}

function jungleCalls(ctx, state) {
  const { st, mm, t } = ctx;
  const me = st.me;
  if (me.role !== 'JUNGLE') return [];
  const out = [];
  const plan = state.plan || (state.plan = makePlan(st));
  if (!plan) return out;
  const myPos = ctx.myPos;
  const jg = st.enemyJungler;
  const jgT = ctx.jgTrack;

  // 1. the opening plan, before camps spawn (0:55)
  if (t >= 15 && t < 55) out.push({ kind: 'jgplan', priority: 82, text: plan.text, level: 'info', onceKey: 'jg-plan' });

  // 2. the second half of the clear: name the next camps and the decision after Krugs/Gromp
  if (!plan.threeCamp && t >= 150 && t < 172) {
    const last = K.CAMPS[plan.camps[plan.camps.length - 1]].name;
    const lane = plan.finish;
    const w = mm && mm.waves ? mm.waves[lane === 'top' ? 'TOP' : 'BOT'] : null;
    const onOurSide = w && w.clash != null && w.clash < 0.45;
    out.push({ kind: 'jgnext', priority: 80, level: 'go', onceKey: 'jg-next',
      text: onOurSide ? `${last} next — ${lane} wave is on our side: gank ${lane} at ~3:05, or take ${lane} crab`
        : `${last} next — then ${lane} crab at 2:55, or recall if their wave is shoved to our tower` });
  }

  // 3. clear pace at 3:30 (Fogbreak: a fight-free full clear ends ~3:04 in Gold; ~5 camps = CS 20)
  if (t >= 210 && t < 225 && (me.kills || 0) + (me.assists || 0) === 0 && me.cs < 20) {
    out.push({ kind: 'jgpace', priority: 66, level: 'warn', onceKey: 'jg-pace',
      text: `Clear is behind pace (CS ${me.cs} at 3:30) — finish your camps before ganking` });
  }

  // 4. their jungler shown on the other side of the map → cross-map value (J8)
  if (jg && !jg.isDead && jgT && !jgT.inferred && jgT.age === 0 && myPos && t >= 120) {
    const theirSide = jgT.x + jgT.y < 1 ? 'top' : 'bot';
    const mySide = myPos.x + myPos.y < 1 ? 'top' : 'bot';
    if (theirSide !== mySide && dist(jgT, myPos) > 0.4) {
      out.push({ kind: 'jgcross', priority: 69, level: 'go',
        text: `${jg.champ} shown ${theirSide} — their ${mySide} side is free: take crab or their camps, or counter-gank ${theirSide}` });
    }
  }

  // 5. their jungler dead → free jungle / objective
  if (jg && jg.isDead && (jg.respawn || 0) >= 25) {
    out.push({ kind: 'jgdead', priority: 81, level: 'go',
      text: `${jg.champ} dead ${Math.round(jg.respawn)}s — take Dragon or Voidgrubs if up, or their camps` });
  }

  // 6. hovering: in your own jungle, CS flat for 45s, nobody near, after 4:00
  state.csHist = (state.csHist || []).filter((h) => t - h.t <= 45); state.csHist.push({ t, cs: me.cs });
  const flat = state.csHist[0].cs === me.cs && t - state.csHist[0].t >= 40;
  const enemyNear = myPos && ((mm && mm.visibleEnemies) || []).some((e) => dist(e, myPos) < 0.2);
  // not when a recall makes more sense (low HP or a full item's worth of gold)
  if (t >= 300 && flat && myPos && zoneOf(myPos) === 'JUNGLE' && !enemyNear && me.hpPct > 0.5 && me.gold < 1100) {
    out.push({ kind: 'jghover', priority: 60, level: 'info', text: 'CS hasn\'t moved in 45s — clear camps instead of hovering, unless a play is about to happen' });
  }
  return out;
}

module.exports = { makePlan, jungleCalls, expectedStep, sideScore };
