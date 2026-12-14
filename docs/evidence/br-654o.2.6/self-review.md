# Self-review: the way back to a missed gate (br-654o.2.6)

DarkIsland, 2026-12-15, build c8cb67da. The fork half of the same change, the camera and the measurements are in
`../br-654o.2.3/self-review.md`. Drawn by Playwright's Chromium on eris through ANGLE on Vulkan on the RTX 2080 Super
(`JJ_CHROMIUM_GPU=1`). Not a phone, not the owner's TV.

## What changed for the player

A car that missed a gate gets, on its own tile: an arrow turned to the gate's bearing on that tile's screen, "Missed
gate!", which way and how far ("Turn round · gate 100 m behind you", "Gate to your right · 155 m", "Gate ahead · 40 m"),
and "Or keep driving: back on the road in N s". N counts the race's own no-progress rule (8e7c8c80: 10 s without legal
progress while pressing to go puts the car back on its last gate, just before the one it missed). No rule was added. The
beacon on the gate stays. The flat arrow and the words over the car are gone.

## Looked at

- `before-missed-gate-tile.jpg` (br-654o.1.2.1's still, 14 Dec): "MISSED GATE! GO BACK" and a flat orange mark on the
  ground ahead; nothing says where the gate is.
- `missed-gate-tv.jpg` (`lap-lines.test.mjs`, TV 1920x1080, two tiles): the slab sits in the top third of the tile, clear
  of the name, the place and the car; the arrow points down and right; "Turn round · gate 100 m behind you"; "back on
  the road in 9 s". All three lines read at tile size.
- `missed-gate-4s-on-tv.jpg`: the same tile further on: 155 m, 8 s.

## Defects found and fixed

- First stills (c1063bc6): while the chase turned towards the gate the car sat at the tile's edge or off it. Fixed in
  c893c927 (the aim rides the chase's heading in the swing); in `missed-gate-tv.jpg` the car is in the middle.

## Remaining defects

- In `missed-gate-4s-on-tv.jpg` the car is in the tile's bottom-left corner, half out of it. That journey moves its cars
  by placing them every few ticks, so this may be the journey's doing; it was not checked with a driven car.

## Not covered

- No live room produced a missed gate in sixteen races, so `live-room-capture.mjs`'s `missed-gate`, `gate-guide` and
  `back-on-course` stills were not taken; the acceptance's stills are the journey's instead.
- The moment of the put-back (the count at 0, then "Back on the road · Back in 1 s") was not stilled. That the car is
  put back within the stated time and still owes the gate is `jj-sim`'s
  `a_car_that_missed_a_gate_and_drives_on_is_put_back_before_it_in_the_stated_time`.
- "Press go: back on the road" (the count at 0 with nobody pressing) was not seen.
- Tile sizes other than half a 1080p TV; first person; the phone (unchanged: its own banner and arrow).
