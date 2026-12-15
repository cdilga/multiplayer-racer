# Self-review: the stick's response to speed on the TV (br-654o.3.6)

MistyCardinal, 2026-12-16. Every still was taken on eris by Playwright Chromium drawing on the RTX 2080 SUPER (ANGLE
on Vulkan; the renderer string is in each `web/data/*.json`). The TV is the real host page at 1280x720 with one
player, so its one tile is the whole screen; the phone is the real controller page (915x412) with a CDP touch on its
sticks: desktop Chromium at a phone's size, not a phone, not a person. "After" is c6b08c13 built on eris with fresh
WASM; "before" is the published preview `v02-273c8382`. Each sheet is eight stills of one run in time order, left to
right, top row first. The car is the Cruz Missile, Driving help Off. I looked at every sheet named below.

Nothing a player sees on the controller or the host was redrawn by this bead: what changed is how hard the car turns
for a given thumb above 25 m/s. The sheets are there to show where the car goes, not a new look.

## Looked at

| sheet | what it shows | what I saw |
|---|---|---|
| `bend-track3-824-cruz-before.jpg` | the comfortable thumb at the reference bend (session seed 2, 72 degrees at 51 m radius after 820 m), before | Down the middle of the straight through the item boxes, round the left-hander with the chevrons and rail on its right, mid-road in every still, then square onto the ramp that follows the bend. It lifted 100 m out: in at 38.9 m/s, 37.1 at its slowest. |
| `bend-track3-824-cruz-after.jpg` | the same bend, after | The same straight; mid-road at the chevrons in the fourth and fifth stills, flat out (in at 48.3 m/s). In the sixth still it is at the right-hand edge of the road on the way out; in the seventh it is off the right of the ramp's approach; the eighth is the car on its side in the gully beside the ramp with tyre smoke. It got round the bend and missed the ramp 60 m after it. |
| `bend-track9-398-cruz-before.jpg` | track 9 (session seed 8), 44 degrees at 48 m radius, before | A dirt road between rock walls, right-hander with chevrons on the left. On the road throughout, a little right of the middle on the way out, then over the ramp. 37.7 m/s. |
| `bend-track9-398-cruz-after.jpg` | the same, after | The same line, flat out at 42.1 m/s; in the fifth still the car is on the right-hand side of the road with all four wheels on it (6.0 m off the middle of a 12 m road). Over the ramp. |
| `bends-track24-cruz-before.jpg` | track 24 (session seed 23): the left-hander at 171 m and the 37 degrees at 78 m radius at 473 m, before | Both on the road, mid-road at the chevrons, then the ramp. 36.0 m/s through the second. |
| `bends-track24-cruz-after.jpg` | the same, after | Indistinguishable from before in the stills; 36.0 m/s again, 3.2 m off the middle against 2.7. |
| `pad-roll-cruz-after.jpg` | the skidpad, flat out, the thumb rolled slowly from centre to rim, after | The car yaws a little more in each still to the last; no smoke, no slide. The pad has no road, so the stills say only that nothing let go. The numbers are in `web/data/pad-after.json`. |

## Defects found and fixed

- **My capture's lift did not lift.** On the builds of 16 Dec a left thumb slid back to where it landed still sent
  0.86 of the throttle (GreenSpring's note of 15 Dec says 0), so the comfortable thumb "lifted" and lost 1 m/s in
  140 m, and the first before and after laps both went off at the reference bend. The script now slides the left
  thumb back until the sim reports no throttle and no brake. Those first laps were thrown away. Whether a real thumb
  that returns to where it landed also keeps 0.86 of the throttle on a phone was not looked into: br-654o.3.6.2.
- The first sheets asked for three bends on one lap; the browser's route carries detours and the thumb's run ends at
  the jump after the first fast bend, so the three bends are on three tracks.
- Nothing on the controller or the host was changed.

## Remaining defects

- **After, at the reference bend flat out, the scripted thumb runs out of road on the way out and misses the ramp.**
  Its thumb never passed 0.64 of the stick in that bend (0.42 on average): it had turn left and did not use it,
  because it steers by the road's shape with a slow correction back to its lane. Natively the same thumb stayed
  3.9 m from the middle on three seeds. So "flat through the reference bend" is at the edge for this thumb in real
  time; before, it lifted and had room. A person adds thumb when the car runs wide; that was not tested.
- The ramp 60 m after a 72 degree bend punishes a wide exit at any speed. Not this bead's.
- Hawk Dash, Lion President, Tradie Ute and AU Hawk were not driven through the pages.

## Not covered

A real phone, a person's thumb, Safari, Firefox, a pad or a keyboard through the page (the curve is in the sim, so
they get it; not driven). Boost speed through the page. Any vehicle but the Cruz. Driving help Some and Lots through
the page (native only: unchanged). The Buttons layout and tilt beyond the journeys listed in the README.
