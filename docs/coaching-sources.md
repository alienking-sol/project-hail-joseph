# What each coaching call is based on

Checked 13 Dec 2026 against patch 26.24. Each call is listed with the facts it uses, the
source for those facts, and which parts are judgement (no source; tuned from game logs).

**Sourced** = the rule or number comes from the reference listed.
**Judgement** = a threshold or rule chosen by us. Change these first if a call feels wrong.

## Game facts (timers and minions)

| Fact | Value in the app | Source |
|---|---|---|
| Minion waves | First wave 0:30, every 30s until 14:00, then every 25s, every 20s from 30:00 | expcarry wave guide (26.24) — https://expcarry.com/lol-wave-management-guide ; LoL Wiki Minion page |
| Cannon waves | Every 3rd wave (first 1:30) until 14:00, every 2nd until 25:00, every wave after | same |
| Level 2 | Solo lane: first wave + first melee of wave 2. Bot (shared XP): first wave + 3 melee of wave 2 | expcarry (26.24); Dignitas laning basics (280 XP) — https://dignitas.gg/articles/a-guide-to-understanding-the-basics-of-the-laning-phase-in-league-of-legends |
| Recall | 8s channel | expcarry (26.24) |
| Jungle camps | 0:55 buffs/wolves/raptors, 1:07 gromp/krugs; small camps 2:15, buffs 5:00 respawn | Patch 26.1 notes; LoL Wiki camp pages |
| Scuttle | 2:55, respawn 2:30 | LoL Wiki (Rift Scuttler) |
| Objectives | Dragon 5:00 (+5:00), Grubs 8:00, Herald 15:00, Baron 20:00 (+6:00) | Patch 26.1 notes; LoL Wiki |
| Clear pace | Full clear ~3:04 Gold, 2:56 Master | Fogbreak (188,054 games, 26.20–26.22) |

## Calls

| Call | When it fires | Sourced | Judgement |
|---|---|---|---|
| Level 2 race | 0:40–1:15, level 1, standing in your lane | Level-2 minion counts (expcarry); hitting 2 first gives lane pressure (Mobalytics early game — https://mobalytics.gg/blog/5-tips-to-have-a-strong-early-game-in-league-of-legends/) | — |
| You hit 2/6 first | You out-level your lane opponent, in lane | Same | Which levels to announce |
| Objective setup (laner) | 50–90s before spawn, **only while standing in your lane with a wave read** | 90-60-30 setup timeline; Dragon needs bot+mid pushed, Herald mid+top (Boostroom objective guide — https://boostroom.com/blog/objective-control-guide-dragons-herald-baron-and-setup-basics); push before you go (Dignitas objective timing — https://dignitas.gg/articles/blogs/League-of-Legends/14839/a-guide-on-timing-and-tracking-objectives-in-league-of-legends) | 50–90s window edges |
| Objective setup (jungler) | 50–90s before spawn | Keep Smite, ward, lanes shove first (Boostroom; Mobalytics dragons — https://mobalytics.gg/blog/lol-7-tips-to-secure-more-dragons/) | — |
| Objective (mid/late) | 5–60s before spawn | Push, then group (Boostroom) | — |
| Wave crashed — recall | Your wave hits their tower, you have gold or low HP, in lane | Recall as the wave crashes into their tower (Metabot recall guide — https://metabot.gg/en/league/guides/when-to-recall-back-timing-economy ; Red Bull advanced tips) | Gold trigger: 1,100 first back, 1,300 after (sources give ~800–1,300 for a first component) |
| Cannon wave — crash then recall | Cannon wave in lane or due within 30s, near your back gold | Don't recall on a cannon wave; crash it first (Mobalytics recall timers — https://mobalytics.gg/blog/lol-5-best-recall-timers/ ; Metabot) | 30s look-ahead |
| Catch the wave before recalling | Their wave on your tower, HP 20–45% | Never recall into a wave heading for your tower (Metabot) | HP band |
| Opponent dead — shove | Lane opponent dead ≥12s, in your lane | Crash if you can finish before they return (expcarry) | 12s minimum |
| Opponent backed — crash | Opponent seen in their base | Same; roam/crash when opponent recalls (Mobalytics mid skills — https://mobalytics.gg/blog/lol-essential-skills-mid-laners/) | — |
| You're ahead — freeze or plate | CS/level lead, wave on your side | Freeze near your tower when ahead to deny (expcarry; Mobalytics wave guide) | Lead size (12 CS or 1 level) |
| Behind in lane | Down 15+ CS or 2 levels | Farm under tower, avoid trading, don't push (Dignitas playing from behind — https://dignitas.gg/articles/tips-for-playing-from-behind-in-league-of-legends ; Mobalytics top/mid from behind) | Thresholds |
| Low HP — recall | Low HP with an enemy close | — | All of it |
| Roam (mid/support) | Your wave crashed into their tower while you're in your lane, an enemy is pushed up in a nearby lane, their jungler is far | Shove then roam (Dodge mid guide 2026 — https://www.dodge.gg/lol/news/mid-lane-guide-2026 ; loltheory roaming — https://blog.loltheory.gg/roaming-lol/) | Target choice |
| Control ward | Support/jungle in base without one, after 4:00 | Buy a control ward on early backs (Mobalytics support tips — https://mobalytics.gg/blog/lol-5-tips-to-impact-the-map-as-support/) | — |
| Enemy jungler near / spotted / unseen / first clear | From real minimap sightings only | Ward and play near tower when jungler is unaccounted for (general laning advice; first-clear time from Fogbreak) | Distances and timeouts |
| N enemies missing — back off | Deep in a side lane, 3+ enemies unseen | Back off when enemies are heading your way while split pushing (Mobalytics split push — https://mobalytics.gg/blog/how-to-split-push-in-league-of-legends/) | 3-enemy count |
| Side lane open | After laning, 4+ enemies seen elsewhere | Same | — |
| Enemies dead — take objective | Enemies dead ≥15s | Take objectives with a numbers advantage (Dignitas objective control — https://dignitas.gg/articles/blogs/Blog/14199/mastering-objective-control-in-league-of-legends) | 15s respawn minimum |
| Fight forming / don't fight / give objective | Numbers or gold difference from Live Client + minimap | Engage with a numbers advantage, let objectives go without one (Dignitas decision making — https://dignitas.gg/articles/a-guide-to-decision-making-in-lol ; Hotspawn teamfighting — https://www.hotspawn.com/league-of-legends/guide/how-to-teamfight-in-league-of-legends) | 8s respawn minimum, gold gap size |
| Jungle plan (start, route, finish side) | 0:15–0:55 | Routes and start side (LoL Recommender 26.24; lol-coaching.net, lolsuggest, Boostroom pathing) | Which champions count as CC / immobile |
| Jungle next camp, crab, pace, cross-map, dead jungler, hover | See src/core/jungle.js | Camp/crab times (Wiki), clear pace (Fogbreak) | Pace and distance thresholds; camp positions on the minimap (from one game log) |
| Own power spike | Your level/item spike | — | Per-champion spike table |
| Matchup note | Start of game | — | All of it |

## Removed on purpose

Enemy power-spike and enemy item alerts, and anything that tracks hidden cooldowns: Riot's
developer policy (11 Mar 2025) and Overwolf's Riot compliance page. Every call offers the
best option and an alternative instead of a single order, per the same policy.
