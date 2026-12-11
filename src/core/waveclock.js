/*
 * Minion wave clock for Summoner's Rift (2026 rules, LoL Wiki):
 *  - first wave 0:30, then every 30s until 14:00; cannon on every 3rd wave (first at 1:30)
 *  - 14:00–30:00 every 25s; cannon every 2nd wave (13:30, 14:25, 15:15, …)
 *  - from 25:15 a cannon on every wave; from 30:00 a wave every 20s
 * Travel time from spawn to the lane meeting point is approximate.
 */
const TRAVEL = { MID: 22, TOP: 32, BOT: 32 };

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

module.exports = { schedule, nextArrivals, TRAVEL };
