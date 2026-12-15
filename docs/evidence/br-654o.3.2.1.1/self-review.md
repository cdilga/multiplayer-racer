# Self-review br-654o.3.2.1.1: the first fast bend on the TV, through the real pages

CobaltCarp, 2026-12-16. Every still was taken on eris by Playwright Chromium drawing on the RTX 2080 SUPER (ANGLE on
Vulkan). The TV is the real host page (`host?room&test=live&seed=2`, 1280x720, one player, so its one tile is the whole
screen); the phone is the real controller page at 915x412 joined through the Join page, driven by a scripted CDP touch
on its sticks (`web/tests/journeys/steer-thumb-capture.mjs`, track mode, session seed 2, the bend 824 m along the lap).
**Desktop Chromium at a phone's size on one machine: not a phone, not Wi-Fi, not a person.** "Before" is the published
preview `v02-a22455b0`; "Some" and "Off" are this bead's tree built on eris (WASM and bundle). Each sheet is six stills
spread evenly over the filmed window (110 m before the bend to 90 m after it), left to right, top row first. I looked at
every sheet.

| run | vehicle | Driving help | arrives | off the line in the bend | slowest in the bend | put back |
|---|---|---|---:|---:|---:|---|
| before | Cruz Missile | Off (the default then) | 48.3 m/s | 8.3 m | 9.9 m/s | no |
| before | Postie Bike | Off | 42.6 m/s | 10.0 m | 0 | yes |
| now | Cruz Missile | Some (a new phone's default) | 25.2 m/s | 0.8 m | 25.1 m/s | no |
| now | Postie Bike | Some | 25.1 m/s | 1.0 m | 24.5 m/s | no |
| now | Cruz Missile | Off, set as Settings sets it | 48.3 m/s | 8.7 m | 3.7 m/s | no |
| now | Postie Bike | Off | 45.3 m/s | 16.2 m | 0 | yes |

## Looked at

| sheet | what it shows | what I saw |
|---|---|---|
| `bend-cruz-missile-before.jpg` | TV 1280x720, the Cruz, before | Down the middle of the straight; the third still is the car against the outside guard rail with "HARD LANDING!"; then on the dirt beside the road and through an item box in a puff. No L-plate on the tile. |
| `bend-cruz-missile-some.jpg` | TV, the Cruz, a new phone now | An "L" plate beside the name on every still. Tail lamps clearly brighter on the approach than in the before sheet's first still (the help is braking). Item boxes, then the bend taken in the middle of the road past the chevrons, clear of the rail, then straight at the ramp. The last still is the car in the air off that ramp seen from above, nose down. |
| `bend-cruz-missile-off.jpg` | TV, the Cruz, Off picked | No L-plate. A clean approach; the third still is the car up on two wheels beside the item boxes after the rail; "HARD LANDING!" in the last. As before. |
| `bend-postie-bike-before.jpg` | TV, the Postie, before | Off the road into a power pole in a burst, "Stuck? Tap", "THAT CAR'S GONE WALKABOUT! BACK ONTO THE TRACK, MATE", then the ramp. |
| `bend-postie-bike-some.jpg` | TV, the Postie, a new phone now | L-plate; brake lamps glowing in four of six stills; round the bend in the middle of the road; up the ramp; in the air nose down in the last. |
| `bend-postie-bike-off.jpg` | TV, the Postie, Off picked | At the guard rail by the chevrons, then on a shed roof off the track, "GONE WALKABOUT", the ramp, "HARD LANDING!". |

Nothing blank, clipped or overlapping in any still. The tile's furniture (name, L-plate, lap pill, boost bar, item chip)
is where it was; the only new thing on screen is the L-plate, which already existed for seats on Some or Lots.

## Defects found and fixed

- **The help turned the car on the grid.** In the first Some run the Cruz never set off: its record shows 45 degrees of
  heading error and -0.45 applied steer at the first sample after GO with the steer stick untouched. The pull toward
  the road's line asked for full lock from a grid slot 1.75 m beside the centre line, and an arcade car turns on the
  spot under steer at walking pace. Fixed in the sim: the pull fades in with speed (none under 4 m/s, all of it from
  12). The run in the table above is after that fix: the Cruz leaves the grid straight (1.75 m off the line, where it
  started).
- **The script's Off was not Off.** `window.__jjController.setAssist` set the session only and the next preferences
  read put the level back, so my first "Off" run drove on Some. It now goes through the phone's preferences, as
  Settings does.
- **The script's thumb could not start from an off-line grid slot** (it saw more than its lift angle at rest and never
  pressed go). On a track it now keeps its starting lane for the first few hundred metres, as the native thumb does.
- The Off run's folder still held an earlier run's stills under higher numbers; both Off sheets were rebuilt from the
  last run's stills only.

## Remaining defects

- With Off the bend is unchanged: rail, tipped car, put-back. Nothing on the tile or the road tells that player to
  slow. br-654o.3.2.1.1.1 (P0).
- The rail stops most vehicles dead on Off (native table in `README.md`). br-654o.3.2.1.1.2.
- Every run of this script ends about 30 m after the bend, at the ramp in the last stills, because the car's nose
  drops past 60 degrees in the air there and the script reads that as "not upright". That is the script's stop rule,
  kept from br-654o.3.2.1. Natively the same Cruz on Some lands it and laps the track with no put-back (87 s against a
  Normal bot's 78; Off: 154 s and two put-backs); the browser run does not show the landing. Whether a jump 30 m after a braked bend is taken too
  slowly on Some was not looked at: br-654o.3.2.1.1.2 carries it with the landing captures.
- The brake lamps are the only sign that the help is braking. A newcomer is not told why the car slowed; the cue bead
  (br-654o.3.2.1.1.1) carries a line for it.

## Not covered

- A real phone, a person's thumb, Safari or Firefox, Wi-Fi, TURN.
- A split-screen TV (more than one tile), a 4K TV, an upright phone: one landscape phone and one tile only.
- The phone's own screen during the bend (no phone stills were kept), and the Settings sheet with its reworded Driving
  help line at 375 px wide (`br-2mxa-assist`'s WebKit check of that row at 375x667 passes; I did not look at a still).
- The other five vehicles through the page (native only, `after/feel.md`).
- Lots through the page. The published preview: these runs are a build on eris's loopback.
- Journeys: 34 that read a stick or a throttle were run on eris before the fade and the ten most exposed after it. Left
  failing on eris and not this bead's: `c10-practice` (a help-menu wait; green in CI run 30731 on the same default),
  `r11-overview` (camera acceleration), `lap-lines` (its track has no fork), `c12-many-controllers` (needs `.git`, which
  my scratch copy lacks); `drop-in` and `c02b-fullscreen` were red in CI on the commit before this bead's.
