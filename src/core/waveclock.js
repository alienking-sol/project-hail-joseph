/*
 * Minion wave clock for Summoner's Rift (2026 rules, LoL Wiki):
 *  - first wave 0:30, then every 30s until 14:00; cannon on every 3rd wave (first at 1:30)
 *  - 14:00–30:00 every 25s; cannon every 2nd wave (13:30, 14:25, 15:15, …)
 *  - from 25:15 a cannon on every wave; from 30:00 a wave every 20s
 * Travel time from spawn to the lane meeting point: side waves get a spawn-speed buff
 * until 14:00 so they meet about when mid does; measured from game logs (first top/bot
 * wave at the middle of the lane ~25s after spawning).
 */
const TRAVEL = { MID: 19, TOP: 26, BOT: 26 };

function schedule(until) {
  const waves = [];
  let t = 30, k = 0;
  while (t <= until) {
    let cannon;
    if (t < 840) cannon = k % 3 === 2;
    else if (t < 1515) cannon = Math.round((t - 865) / 25) % 2 === 0; // 14:25, 15:15, …
    else cannon = true;
    waves.push({ spawn: t, cannon });
    k++;
    t = t < 810 ? t + 30 : t < 1790 ? (t === 810 ? 840 : t + 25) : t + 20;
  }
  return waves;
}

// Next wave(s) reaching a lane after `now`
function nextArrivals(now, lane, count) {
  const travel = TRAVEL[lane] || 30;
  return schedule(now + 200)
    .map((w) => ({ arrive: w.spawn + travel, cannon: w.cannon, spawn: w.spawn }))
    .filter((w) => w.arrive > now)
    .slice(0, count || 3);
}

// The cannon wave relevant right now in a lane: one already fighting there (met up to
// `inLaneFor` seconds ago) or the next one, with seconds until it arrives (<= 0 = here).
function cannonWave(now, lane, inLaneFor) {
  const travel = TRAVEL[lane] || 30;
  const w = schedule(now + 200).map((x) => ({ arrive: x.spawn + travel, cannon: x.cannon }))
    .find((x) => x.cannon && x.arrive > now - (inLaneFor == null ? 12 : inLaneFor));
  return w ? { arrive: w.arrive, in: w.arrive - now } : null;
}

module.exports = { schedule, nextArrivals, cannonWave, TRAVEL };
