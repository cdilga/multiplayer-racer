# br-8h3u.1 self-review: the car stays in the tile when it jumps (2026-12-05)

Owner, 2026-12-05: "change the camera follow of the cars so the car remains more in the screen when jumping". The
2026-10-31 fix (ec15f263) passed its synthetic test while real jumps still lost the car. This pass reproduces the failure
on the real default build and fixes the causes.

## What the real build does (before)

`before-live-preview.jpg`: the live preview build v02-79327ff6 (HEAD), Chromium headless on the Mac (Apple silicon,
Metal ANGLE), one 1280x720 tile, mid preset, real time (120 Hz sim, about 120 fps render). The test surface places a
Cruz 40 m before the procgen seed 1 set-piece (a 13 m gap over a 6.4 m pit, 2.03 m lip) at 26 m/s with the throttle held.
The keyboard-helper panel covers the tile's left side.

- f006-f011: on the approach the car already sits with its rear bumper on the tile's bottom edge. Over the last 0.6 s
  before the lip the chase rises 0.5 m (`gapM` 9.48 -> 9.96) and the car sinks: its rear is cut off from the ramp onwards
  (f011-f023).
- f023-f025: the held throttle raises the nose (air.json) past vertical. The chase heading came from the body's flattened
  forward, which reverses past vertical: the camera swings round and the car leaves the tile (f025: no car).
- f027-f034: the reversing camera reads the flight as driving backwards (`reverse.reversing` true, yaw up to 180
  degrees), so after the crash landing the view looks back up the road (f034: no car).

## Root causes

1. **The lift sank the car.** The chase's pitch was fixed, so every metre the chase stood above its preset height moved
   the car down the tile (1 m at the mid preset: about 0.16 NDC). On a real jump the relief look-ahead (0.8 s, about
   24 m) sees the pit after the lip and raises the chase for the line of sight over the lip edge; the `inFlight` cap
   (1 m) still leaves the raise, plus 1 m of headroom. The raise then decays only on the slow settle spring (2.5 rad/s),
   so it lasts through the whole flight. The synthetic test missed it: flat ground to the lip, no ramp outside
   `groundAt`, and no look-ahead over a pit.
2. **The car already sits at the bottom edge.** Grounded, the mid preset puts the Cruz's rear bumper at about -0.87
   NDC; a nose-up body on the ramp, or any lift, pushes it past -1.
3. **The chase heading flips with the body.** Heading = the car's forward flattened. Pitched past 50 degrees there is
   almost none left; past vertical it points backwards. Over-rotation is normal play: a throttle held through the lip
   raises the nose (air.json, "a long jump over-rotates").
4. **The reversing camera misreads flips.** Signed speed was measured along the body's forward, so a flipped car
   "drove backwards" and the chase swung round to look back.

## What changed

- `web/host/src/camera/rig.ts`
  - The chase pitch tips by exactly the extra angle the body's middle is seen at, compared with the preset
    (`rig.aimHold`, `rig.bodyUpM`). Upright on flat ground at the preset height the extra is 0, so the framing is
    unchanged (checked: flat-ground screen heights are identical before and after for near, mid and far).
  - Keep-in: if any corner of a car-sized box (`keepIn`) would sit below `keepIn.ndc` (-0.96), the pitch tips just
    enough to hold it there. Exact in one step, because a pitch about the camera's level right axis moves every point's
    vertical angle equally.
  - The chase heading turns from the body's to the flat travel direction as the body pitches past 30-50 degrees or
    overturns (`air.*`). Travel direction smoothed over 0.12 s; the blend turns on in 0.05 s and off in 0.35 s.
    Reverse detection uses this heading, so a flip is never read as reversing.
  - `inspect()` also reports `travelBlend` and `liftM` (R90).
- `assets/profiles/camera.json`: `rig.aimHold`, `rig.aimHoldMinM`, `rig.bodyUpM`, the `air` block and the `keepIn` block,
  each documented.
- `web/host/tests/air-camera.test.mjs`: the old synthetic flights unchanged; new tests replay the three recorded real
  flights in near, mid and far and five tile shapes; adds a 20 m cliff fall and a pit fall.
- `web/host/tests/fixtures/real-flights.json`: the recorded flights (60 Hz poses, terrain crop, route flags).
  `replay-table.md`: before and after numbers for every flight, preset and tile.

## Numbers (from replay-table.md, mid preset; vertical NDC does not depend on aspect)

| flight | before: level drift / lowest corner / middle off the tile / worst aim step | after |
|---|---|---|
| 13 m gap, over-rotates | 0.172 / behind the camera / 41 of 315 frames / 162 deg | 0.013 / -0.96 / 0 / 0.5 deg |
| 81 m tabletop | 0.057 / -1.28 / 0 / 1.7 deg | 0.017 / -0.96 / 0 / 1.5 deg |
| 25 m gap, over-rotates | 0.152 / behind the camera / 21 of 289 / 162 deg | 0.013 / -0.96 / 0 / 0.7 deg |

Every preset and tile shape: after, level drift is at most 0.023, the middle is never off the tile, the lowest corner is
never below -0.96, and no frame reads as reversing. Before, the middle was off the tile for up to 83 of 315 frames (the 13 m
gap, far preset, 9:16 tile).

Trade-off: when the body tips more than about 25 degrees (near preset) or tumbles, the keep-in raises the car by up to
0.13 NDC (near), 0.05 (mid) or less (far), so the whole car stays in the tile. Holding the middle exactly would cut the
rear bumper off.

## Not verified

- **No after stills from the real renderer.** A local Vite build of the working tree did not boot its sim: the local wasm
  package is stale (built 2026-11-17), and borrowing the preview's test worker and wasm did not help (it still hung
  before `data-jj-host`; the cause was not found). I stopped after about 30 minutes, as the brief allowed. The after
  numbers come from the real rig code replaying the real recorded trajectories in Node. They are not a render of the
  fixed build. The first preview with this change should be checked by eye with the same capture (a car 40 m before a
  set-piece, throttle held).
- The maps came from the working tree's jj-wasm-procgen package (built 2026-11-17), not the preview's generator. The
  trajectories come from the preview's sim.
- The flights use full throttle (the over-rotating case) and neutral steering. Air-yaw inputs, other roster vehicles
  (the keep-in box is Cruz-sized) and split-screen HUD overlap at the tile's bottom were not exercised.
- The relief jerk metric in camera.test.mjs measures position only. The new pitch follows the ground lift's spring, so it
  is as smooth as that spring, but its angular jerk on rolling ground was not measured separately.
