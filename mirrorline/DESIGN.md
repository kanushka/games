# Mirrorline design notes

The core rule: above the line you're black and fall down, below it you're white and fall up.
A slope steeper than about 17° can't be climbed from a standstill (momentum gets you further),
and a hill on one side is a valley on the other.

## First play

No practice track: the first run is a real run. Until the first push a hint says "Hold → to roll",
and the first time the ball stalls pushing up a hill too steep to climb, a hint says to flip under.
The first few energy and flip pickups also show a short hint. The ? card lists the controls.

## Feel

All render-only, so a seed plus input log still replays to the same run (`tests/sim.test.mjs`).

- **Camera:** eases ahead of the ball and zooms out up to 10% with speed; shakes on flips, near misses and deaths.
- **Depth:** two faint copies of the line drift behind each world at 55% and 30% speed.
- **Particles:** dust falls in the white world and rises in the black one; sparks on crossing; a burst on pop and boom.
  Visuals use `Math.random`, never `world.rng`, which builds the track.
- **Flip juice:** stretch along the dive, squash on landing, a short trail, a ripple in the drawn line.
- **Sound:** synthesised in `audio.js`, no files. Music is a slow pulse, muffled and an octave down below the line.
- **Settings** (pause card): sound (M), music, shake off/low/full, motion. Reduced motion follows the OS at first
  and turns off shake, zoom, dust, parallax and the flip juice.

## Endless run

A seeded run built from chunks, harder as distance grows.

- **Energy:** the arrows drain it; rolling faster downhill under gravity refills it. Shards top it up.
- **Flip tokens:** start with 8 (max 10); each flip costs one; token pickups give them back. Early on most pickups are flips, and each hill or pit in the first 1000 m pays one back. Difficulty tops out at 2500 m.
- **Fail:** touch a hazard on your side, get flung off by a swap zone, stall with no energy, or get nowhere for 6 s with no flips left.
- **Score:** distance. The best run shows as a dashed ghost line.
- **Physics version:** `PHYSICS` in game.js is stored with each score. Bump it whenever a change alters how a run plays
  (2 = the 0.28 s flip), and re-record the goldens in `tests/sim.test.mjs`.

| Hazard | Behaviour |
|---|---|
| Cactus | Above the line only; the ball pops (blast) on contact |
| Saw blade | Half sunk into the line, one-sided, spinning; blast on contact |
| Bomb | One-sided, fuse lit; blows up on contact |
| Swap zone | The worlds swap colours, so gravity pushes away from the line on both sides; the ball flies in an arc, and too slow it falls up (or down) and is lost. A dashed preview shows the arc ahead |
| Run-up hill | Too steep to push up, with a saw underneath so you can't flip past |
| Rolling rock | Released down a slope toward you; flip out of its world. Flattens the ball (air out) |
| Timed shutter | Doors open and close on a beat; closed = wall |
| Toll gate | Costs one flip token to pass; none left = wall |
| Turnstile | Forces a free flip as you pass |

## Share card

Runs of 1 km or more get a Share button on the game-over banner. It draws a 1080×1350 (4:5) card in `share.js`:
distance on white, the line where the run ended with the ball, time and URL on black. Portrait fills the screen in
the phone apps Web Share hands the file to; desktop falls back to downloading the PNG and copying the link.
