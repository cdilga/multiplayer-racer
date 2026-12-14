# Self-review: forks read from the tile (br-654o.2.3) and the way back to a missed gate (br-654o.2.6)

DarkIsland, 2026-12-15. Build c8cb67da (the last still-bearing run), plus one CSS nudge after it (see "Defects found
and fixed"). Everything below was drawn by Playwright's Chromium on eris itself through ANGLE on Vulkan on the RTX 2080 Super
(`JJ_CHROMIUM_GPU=1`; each `summary.json` recorded `ANGLE (NVIDIA, Vulkan 1.4.341 (NVIDIA GeForce RTX 2080 SUPER))`).
Not a phone, not the owner's TV, not Safari. eris was busy (load 12 to 28 during the final run).

## What was captured

`web/tests/journeys/live-room-capture.mjs`: a real room, TV 1920x1080, nine bots and three phones through the Join page
(their cars on the sim's autopilot), one one-lap race on each of five tracks from `jj procgen --seed N --mix`:

| Track seed | Fork | Other features |
|---|---|---|
| 37 | right, dirt, 209 m against 240 m of road | bridge, 3 set pieces |
| 28 | right, gravel cut, 54 m against 68 m | 3 jumps, 2 loops, crests, creek dips |
| 32 | left, gravel cut, 55 m against 70 m (about 110 m ahead of the grid) | jump, 2 set pieces |
| 4 | right, dirt, 186 m against 230 m | 3 set pieces, crests |
| 39 | left, gravel, 249 m against 280 m | 2 set pieces |

Only track 37 has a bridge with its fork: seeds 1 to 44 were scanned and no other track has both. "A fork and a
crossing" on five seeds was not available; the five are every-fork-family tracks instead (left and right, fork and cut,
dirt and gravel).

Before: the same five races at 4019c7e5 (`before/`). After: at c8cb67da (`after/`). Stills are tiles at the TV's own
pixels (952x504 of a 2x2 grid). The missed gate is from `lap-lines.test.mjs` (two seats, TV 1920x1080), because no car
missed a gate by chance in sixteen live races: `../br-654o.2.6/`.

## Measured (`measurements.json`, from each round's `guide` in `summary.json`)

- **Fork cue lead.** 19 approaches by the three tiled cars. The 15 that came up to the fork at speed (15 to 44 m/s when
  the cue went up, 150 to 205 m out) had **4.4 to 11.6 s** between the cue going up and the car reaching the split
  (sim ticks at 120 Hz, logged by `Wayfinder.approaches`). Three more were the grid of track 32 (the fork is 110 to 125 m
  ahead of it): 9.0 to 9.8 s. **One was 2.9 s**: a car put back on the road 27 m before track 32's split; the cue went up
  with the respawn, and 1 s of that is the respawn's hold.
- At c1063bc6 (cue never nearer than 90 m) one car that boosted after its cue went up had 3.3 s. The least distance is
  150 m since c8cb67da.
- **Camera to the way on.** The rig logged 28 turns over the five races: **0.12 to 0.68 s** from the car first being
  spun (nose more than 75 degrees off the way on, under 9 m/s along its nose) to the chase facing within 25 degrees of
  the way on. Unit test: a half-turn spin in 0.25 s is faced inside 1 s with the car inside the tile throughout.
- **Missed gate.** `jj-sim` test: a car that missed a gate and drives on is put back on its anchor within
  `noProgressAfterS` (10 s) and still owes the gate. The tile counted 9 s then 8 s across the two stills.

## Looked at

- `after/t37-fork-cue-Davo.jpg`, `after/t4-fork-cue-Davo.jpg`, `after/t28-fork-cue-Kev.jpg` (150 to 220 m out): "Fork N m" at the top,
  ROAD at the left edge, SHORTCUT (orange, "dirt · 30 m shorter") at the right edge, arrows leaning apart. Readable at
  tile size. The fork itself is not in view yet on 37 and 4 (a bend, a crest): the cue is the only thing saying so.
- `after/t32-fork-cue-Davo.jpg`, `after/t39-fork-cue-Shazza.jpg`: the left-hand forks put SHORTCUT on the left. On 39 the road
  paint is in view (orange arrow bending left in the left lane, white straight on in the right).
- `after/t37-near_fork-Davo.jpg`, `after/t4-near_fork-Davo.jpg`, `after/t32-near_fork-Davo.jpg`, `after/t39-near_fork-Kev.jpg` (30 to 40 m):
  the road arrows fill the lanes; on 32 and 4 the gore board is in view behind them with the same two names on the same
  sides. The item callouts ("PIED #12!") float over the same part of the tile and cover the board in places.
- `after/t37-fork-cue-2s-Davo.jpg`, `after/t4-fork-cue-2s-Davo.jpg`: 2 s on, same cue, distance counted down.
- `after/t37-way-on-Shazza.jpg`, `after/t4-way-on-Kev.jpg`, `after/t32-way-on-Kev.jpg`, `after/t39-way-on-Davo.jpg`, `after/t28-way-on-Shazza.jpg`:
  a spun or knocked-off car is seen from the side or the front with road in the picture beyond it. On track 4 the car is
  on a ledge off the road and the road it must rejoin runs up the middle of the tile.
- `../br-654o.2.6/missed-gate-tv.jpg`, `../br-654o.2.6/missed-gate-4s-on-tv.jpg`: orange slab, an arrow turned down and right, "Missed
  gate! Turn round · gate 100 m behind you", "Or keep driving: back on the road in 9 s" (then 155 m, 8 s). In the
  second still the car sits in the tile's bottom-left corner, half out of it. That journey moves its cars by placing
  them every few ticks, so this may be the journey's; it was not checked with a driven car.
  Before: `../br-654o.2.6/before-missed-gate-tile.jpg` ("MISSED GATE! GO BACK" and a flat orange mark).
- `after/t37-near_bridge-Davo.jpg`, `after/t28-near_jump-Shazza.jpg`, `after/t32-near_jump-Davo.jpg`: **unchanged from before**. The
  bridge still reads as a bend and the jump as a ramp; this work marks forks only.

## Defects found and fixed

1. First stills (4247537d): the two pills sat at 30 % of the tile's height over the horizon and hid the gore board; the
   distance chip sat on the item callouts. Moved up and shrunk, the distance to the top row (c1063bc6).
2. `lap-lines` stills (c1063bc6): while the chase swung to face the gate the car was at the tile's edge or off it. The
   aim now rides the chase's heading in the swing (c893c927); re-stilled, the car is in the middle.
3. The rig's log (c1063bc6): runs of one-frame turns for cars tumbling over jumps and loops. Debounced 0.1 s and left to
   the air camera while the body is steep (c8cb67da).
4. Final stills (c8cb67da): the right-hand pill touches the gap chip under the place pill. Nudged down from 22 % to
   24.5 % of the tile. **This one nudge is not re-stilled.**

## Remaining defects

- **Track 28's fork approach is still a top-down view** (`before/t28-near_fork-Davo.jpg`, `after/t28-near_fork-Davo.jpg`):
  the chase stands close over the car in the hairpin and shows no road ahead. The car is cornering there, not spun, so
  the way-on camera does not apply. The cue and the road arrows now say which way is which; the camera fault is
  br-654o.2.10 (cause not confirmed).
## Not covered

- No still shows a spin within sight of a fork: the way-on turns happened where cars happened to be hit.
- A missed gate was seen only in the scripted journey, never in a live room, and the put-back at 0 s was not stilled
  (the journey ends first); the put-back itself is the `jj-sim` test.
- Seen only at a 2x2 grid of 952x504 tiles on a 1080p TV. Not seen: one full-screen tile, six or more tiles (the
  `compact` tile drops the small lines and the distance chip), a laptop, a real TV, first person, the Overview.
- The advance board (95 m out) is small at tile size until about 60 m; it was seen once, on track 37 at 4247537d.
- Phones are unchanged (their missed-gate banner is as it was).
