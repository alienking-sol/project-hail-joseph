# Project Hail Joseph

A League of Legends live-coach overlay for Windows. It reads:

- **Riot's Live Client Data API** (`https://127.0.0.1:2999`, served by the game) for CS, gold, KDA, vision, levels, items, deaths and objective events.
- **The minimap, from screen capture** (pixels only, no game memory) for enemy and ally positions, enemy last-seen tracking, minion waves and your camera position.

It combines both into short coaching calls (push, slow push, shove and reset, group, back off, ward) plus a DPM-style stats panel.

## Using it

1. Run `Project Hail Joseph.exe`. The control window opens; the overlay appears automatically when a game starts.
2. Play in **Borderless** window mode.
3. First time: open **Preview my screen** during a game (or **Test on a recording…**) and check the preview shows only the minimap, edge to edge. Adjust X / Y / Size if not. Defaults are tuned for 2560x1440, HUD scale 17, minimap scale 207, minimap on the right.
4. Hotkeys: `Ctrl+Shift+L` unlocks the overlay so you can drag panels; `Ctrl+Shift+H` hides or shows it.

## Project layout

| Path | What it does |
|---|---|
| `src/core/detector.js` | Minimap reader: champion rings, minion dots, camera box, static-structure mask |
| `src/core/tracker.js` | Enemy tracks and last-seen ghosts |
| `src/core/waves.js` | Per-lane wave state from minion dots |
| `src/core/stats.js` | Live Client payload → stats, lane opponent, objective timers |
| `src/core/coach.js` | Rules engine that produces calls (all thresholds in `CONFIG`) |
| `src/core/mapgeo.js` | Lane paths, zones, ward spots, objective positions |
| `src/main/` | Electron main process: windows, Live Client polling, Data Dragon icons, settings |
| `src/renderer/` | Overlay, hidden capture window, control window |

## Development

```
npm install
npm test          # core tests, including the detector on real minimap frames
npm start         # run the app
npm run dist      # Windows installer (run on Windows, or let GitHub Actions do it)
```

Every push to `main` builds a Windows installer in GitHub Actions (**Actions → Build Windows installer → artifact**).

`node test/run-recording.js <folder of 320x320 minimap PNGs>` runs the minimap pipeline over frames cut from a recording, e.g.
`ffmpeg -i game.mp4 -vf "fps=2,crop=320:320:1584:743" frames/f_%04d.png` for a 1080p recording with this HUD setup.
