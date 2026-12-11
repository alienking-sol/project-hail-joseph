/*
 * Feature switches per edition. Riot audits every feature of a registered
 * product. Anything Riot hasn't signed off for the public release can be
 * turned off here without touching the rest of the code.
 *
 * HJ_EDITION=public at build time selects the public set.
 */
const EDITIONS = {
  // Foster's own build: everything on
  personal: {
    liveCalls: true,          // spoken/on-screen coaching calls during the game
    junglerTracking: true,    // enemy jungler near / spotted / unseen calls
    lastSeenMarkers: true,    // enemy last-seen markers on the minimap
    laningCalls: true,        // wave, recall, level-spike calls
    objectiveCalls: true,     // objective timers and group/take calls
    statsPanel: true,         // own CS/min, gold/min, KDA, KP
    itemBuild: true,          // item build vs enemy comp
    profile: true,            // profile + match history (Riot API)
  },
  // Public release: only what Riot has approved. Flip to true as approvals come in.
  public: {
    liveCalls: false,
    junglerTracking: false,
    lastSeenMarkers: false,
    laningCalls: false,
    objectiveCalls: true,
    statsPanel: true,
    itemBuild: true,
    profile: true,
  },
};

function builtEdition() {
  try { return require('./edition.json').edition; } catch (e) { return null; } // written by the build for releases
}

function features(edition) {
  const e = edition || (typeof process !== 'undefined' && process.env && process.env.HJ_EDITION) || builtEdition() || 'personal';
  return Object.assign({}, EDITIONS[e] || EDITIONS.personal, { edition: EDITIONS[e] ? e : 'personal' });
}

module.exports = { features, EDITIONS };
