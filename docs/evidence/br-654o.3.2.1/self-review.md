# Self-review: the steering change on the TV and the phone (br-654o.3.2.1)

GreenSpring, 2026-12-15. Every still here was taken on eris by Playwright Chromium drawing on the RTX 2080 SUPER (ANGLE on
Vulkan; the renderer string is in each `data/*.json`). The TV is the real host page at 1280x720 with one player, so its
one tile is the whole screen. The phone is the real controller page with a CDP touch on it: desktop Chromium at a phone's
size, not a phone. "After" is a22455b0 built on eris; "before" is the published preview `v02-c57d626e`. Each sheet is
eight stills in time order, left to right, top row first. I looked at every sheet below.

## Looked at

| sheet | what it shows | what I saw |
|---|---|---|
| `phones-landscape-thumb-at-rim.jpg` | 915x412 and 667x375, the steer thumb at the rim | The knob sits on the base's edge, inside its zone, clear of the tools row and the seat strip. On 667x375 the link pill drops its words and keeps its icon. Nothing overlaps. |
| `phones-portrait-thumb-at-rim.jpg` | 412x915 and 375x667, the same | The knob at the rim reaches the zone's dashed edge, about 15 px from the glass on 375: a thumb that lands right of the zone's middle runs out of screen before the rim. The lobby's "Tap Ready when you are" banner lies across the top of both zones (the lobby's own state, not new). |
| `pad-bend-cruz-missile-before.jpg` | the first-time thumb, 60 m bend, skidpad, before | Sideways by the third still, tyre smoke and a spin by the seventh. Matches the numbers: 31 degrees of slip, never through. |
| `pad-bend-cruz-missile-after.jpg` | the same, after | The car stays pointed down its path; one still shows a few degrees of yaw. No smoke. The pad has no road, so the bend itself cannot be seen here. |
| `pad-slide-caught-cruz-missile-after.jpg` | lift and throw at top speed, then the catch | Fully sideways in the second still, straight again by the fifth and it stays straight. |
| `track-bend-cruz-missile-before.jpg` | the first-time thumb on a real 51 m bend, before | Off the left of the straight, into a house (smoke, "Stuck? Tap"), put back, sideways on the road, then "OUT PAST WHOOP WHOOP!". |
| `track-bend-cruz-missile-after.jpg` | the same bend, after | A clean approach down the middle; the third still is the car against the outside guard rail at the chevrons; "HARD LANDING!" in the fourth; the next bend is taken along its rail; the last still is the car on its roof past a jump. |
| `track-bend-postie-bike-before.jpg` | the Postie, the same bend, before | Into the rail at the chevrons, off into a gully, "gone walkabout", a crash in smoke. |
| `track-bend-postie-bike-after.jpg` | the Postie, after | A clean approach and a clean first still of the bend; then "OUT PAST WHOOP WHOOP!" twice and smoke at the end. |

## Defects found and fixed

- `jj feel`'s scripted thumb assumed a 150 px stick base; the phone page gives 124 (upright) or 130 (sideways) on every
  size captured. `assets/profiles/feel.json` `basePx` is 130 now, and `inputAgeMs` 36 (the measured p99).
- My own captures: the first real-bend passes placed the car ahead of its next gate and the race sent it back, so those
  stills were thrown away and the thumb now drives from the grid; the bots' first laps stopped after 12 % of a lap and
  were run again.
- Nothing in the controller's or the host's look was changed by this bead.

## Remaining defects

- **Neither build gets the scripted first-time thumb round a real fast bend at top speed.** After is visibly calmer on
  the straight and reaches the bend; it still meets the outside rail. This is the finding of the session, not a capture
  fault. It is carried by br-654o.3.2.1.1.
- Portrait on 375 px: the stick's rim is about 15 px from the edge of the glass. Not changed here.
- The Postie's bot spins in the browser laps (nine times in four laps); noted in the README for br-pz5a.2.

## Not covered

- The real-bend sheets cover different seconds before and after (stills are spaced over a stretch of road, and the two
  cars cover it at different speeds and with put-backs), so they are not frame-for-frame pairs.
- The skidpad sheets show a car on bare ground: they show attitude (straight, sideways, spinning), not a bend.
- The roll and the small corrections as stills (a car turning on bare ground reads the same before and after; the
  numbers are in the README), a bike landing a jump (br-pz5a.2's capture), the TV at 1920x1080, more than one tile,
  SwiftShader, and anything on a real phone or TV.
