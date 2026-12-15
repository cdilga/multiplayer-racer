# The steering change through the real controller and host (br-654o.3.2.1)

GreenSpring, 2026-12-15. A real host page (`host?room&test=live`, 1280x720) and a real controller page (915x412) joined
through the Join page, in one Playwright Chromium on eris, rendered by the RTX 2080 SUPER (ANGLE on Vulkan, the page's own
renderer string). Two scripted thumbs touch the controller's sticks with CDP touch events, so the stick's pointer handlers,
the curve, the wire and loopback WebRTC are all in the path; the host's test surface says what the sim applied each tick.
Script: `web/tests/journeys/steer-thumb-capture.mjs`. Data: `data/*.json`.

- **After**: a22455b0, built fresh on eris (WASM and web bundle). **Before**: the published preview `v02-c57d626e`.
- A CDP touch in desktop Chromium is not a phone: no digitiser, no phone browser, no Wi-Fi, one machine.
- The left thumb "lets go" by sliding back to where it landed (CDP cannot lift one finger of two and put it back); the sim
  gets throttle 0 either way.

## 1. The real stick against the shared data

| phone | steer zone | base | throw (0.42 of the base) | first steer on the page | full steer | room from the zone's middle |
|---|---|---:|---:|---:|---:|---:|
| 375x667 | 148 x 343 | 124 px | 52.1 px | 5 px | 53 px | 74 px |
| 412x915 | 166 x 591 | 124 px | 52.1 px | 5 px | 53 px | 83 px |
| 915x412 | 347 x 334 | 130 px | 54.6 px | 5 px | 55 px | 173 px |
| 667x375 | 223 x 297 | 130 px | 54.6 px | 5 px | 55 px | 111 px |

- **Dead zone and curve: exact.** Stepped one pixel at a time from the centre past the rim, the page's shaped value is the
  shared curve (`web/shared/src/stick.json` gentle, 0.08 / 1.2) to two decimals at every pixel (worst gap 0.00), on all
  four sizes. The before build was its own curve (0.06 / 1.5) the same way.
- **What the sim applies is what the curve says.** Over the 4 s roll (1385 rows) the applied steer is within 0.018 RMS
  (worst 0.04) of the curve's value for the thumb's pixel; small corrections match at a lag of 8 to 16 ms.
- **The sim's own first steer is later than the page's.** The host's radial dead zone (0.04, `assets/profiles/input.json`)
  sits on top of the phone's: the car first steers at 14 % of the throw (8 px); it was 17 % (9 px) before.
- **Throw: the share matches, the pixels did not.** `jj feel`'s scripted thumb assumed a 150 px base (63 px of travel). No
  phone size gets 150: upright it is 124, sideways 130. `assets/profiles/feel.json` `basePx` is now 130; the feel targets
  still hold (`feel_cli`, release, through RCH).
- **Is the travel enough to use the top half?** The top half of the turn (50 to 100 %) is thumb travel 60 to 100 %:
  22 px sideways, 21 px upright, about 3.5 mm on a phone at 160 CSS px per inch. One CSS pixel there is 2.3 % of the turn
  (1.7 deg/s at top speed). The rim is 55 px from wherever the thumb lands and inside the zone on every size. It is
  reachable; it is not fine. A longer throw would make it finer and is a controller-look change (R130), not made here.

## 2. Held thumbs, flat out, on the skidpad (the real page; `jj feel` in brackets)

| thumb travel | Cruz, top (49.8 m/s) before | after | Postie, top (46.6 m/s) before | after |
|---|---:|---:|---:|---:|
| 25 % | 14.9 deg/s | 10.3 | 14.2 | 10.5 |
| 50 % | 49.0 | 28.8 (29.1) | 46.8 | 29.1 (29.6) |
| 65 % | 75.0 | 41.4 | 72.5 | 41.9 |
| 75 % | 75.0 | 51.3 | 76.2 | 51.9 |
| 85 % | 75.0 | 59.8 | 76.1 | 60.6 |
| rim | 75.0 | 75.0 (74.7) | 76.0 | 76.0 (75.9) |

At about 31 m/s: half a thumb 41 deg/s before, 37 after (Cruz); the rim 97 both. The slow roll from centre to rim turns
harder in every tenth of the travel after (3, 10, 17, 26, 34, 43, 52, 61, 71 deg/s); before, the last three tenths were
all 75. A wiggle of a sixth of the travel at top speed did nothing at all before (inside the dead zone) and gives
3 deg/s now; a wiggle of a third gave 19 deg/s and 5.2 m of side to side before, 13 deg/s and 3.1 m now.

## 3. The first-time thumb (`jj feel`'s, in real time on the real stick)

**The skidpad's 60 m bend from top speed** (three seeds and a filmed run each):

| | Cruz before | Cruz after | Postie before | Postie after | `jj feel` after |
|---|---:|---:|---:|---:|---:|
| through | 0 of 4 | 4 of 4 | 0 of 4 | 4 of 4 | 6 of 6 |
| off the line, m | 17 to 21 | 4.4 to 7.5 | 14 to 19 | 5.6 to 7.2 | 7.8 / 8.0 |
| swings after the bend | 8 | 3 | 7 to 8 | 4 | 3 / 4 |
| most slip, deg | 30 to 31 | 1.9 to 3.0 | 30 to 32 | 2.5 to 2.8 | 3.2 / 3.1 |
| slowest, m/s | 12.5 | 33 to 37 | 13 | 29 to 30 | 33.7 / 27.6 |

The browser agrees with the native table. **But a pad has no rails.** 7 m off the line is "through" there.

**A real fast bend** (session seed 2, track seed 3: 72 degrees at 51 m radius after an 820 m straight; the thumb drives
from the grid, flat out unless the bend looks like too much; it never brakes):

- Before, Cruz: weaves on the straight (21 swings in 930 m), runs off into a house beside the road, reaches the bend at
  40 m/s, runs 9.1 m wide, stops and is put back. Postie: 8 put-backs in the lap.
- After, Cruz: holds the straight, arrives at 48 m/s, runs 8.7 m wide into the outside guard rail (the third still of
  `track-bend-cruz-missile-after.jpg`), carries on along it, and ends on its roof at the next jump, where the run
  stops. Postie: arrives at 42 m/s, 9.0 m wide, stopped by the rail, put back, then out of bounds twice.
- The thumb was at the rim for 56 % of the Cruz's bend. The stick was not what ran out: the bots take this bend at 23 m/s.

So the claim "a first-time thumb takes a fast bend" holds on the pad and **does not hold on a real road at top speed in
either build**. After is better (it gets to the bend, and scrubs along the rail instead of spinning), not solved.

## 4. A thrown slide and its catch (skidpad, top speed)

Lift and throw to the rim together: slide state 1, 32.6 degrees of slip (Cruz), 33.2 (Postie), both builds. Caught with
70 % of the stick against it and the throttle back on, or with the stick thrown to the other rim, off the throttle, and
left there for a second: no swing the other way, 0 degrees past straight, in **both** builds. The flick BeigeMountain
removed does not show with a decisive scripted thumb; it shows in the first-time thumb's bend above (31 degrees of slip
and 8 swings before, 3 and 3 after).

## 5. Does a comfortable thumb take real bends at race pace?

The autopilot drove the same seat's car a flying lap on four generated tracks (track seeds 3, 12, 24, 9; both vehicles;
66 to 85 s laps). Every turn it makes, as yaw against the full-stick yaw at that speed, and the thumb travel that asks
for it after the change:

| | turns | speed in the turn | share of the turn used | thumb travel needed after |
|---|---:|---|---|---|
| Cruz, 28 turns | 45 to 78 m bends, 20 to 51 m bends, one 12 m hairpin | 13.6 to 31.8 m/s | 16 to 40 %, hairpin 61 % | 28 to 51 %, hairpin 69 % |
| Postie, 28 clean turns | the same tracks | 13.3 to 30.8 m/s | 15 to 37 %, hairpin 54 % | 27 to 49 %, hairpin 63 % |

- Not one turn is taken above 32 m/s: the bots brake from 37 to 45 m/s on the straights to about 23 m/s for a 45 to 51 m
  bend. Below 30 m/s the stick turns as hard or harder than before. Where both could be compared (eight turns at
  about 31 m/s) the thumb needed is within 2 points of what it was: the Cruz 33 to 36 % before and after.
- Across 40 generated tracks (`jj procgen --seed 2..41 --mix`) the bends of 25 degrees or more are 10 to 40 m radius on
  most tracks; fast tracks have 36 to 96 m bends. None is a flat-out bend at the bots' pace.
- **Verdict: no lever pulled.** At race pace no ordinary bend needs more than half the thumb; the half-thumb cost at top
  speed (29 deg/s, was 49) is real and measured through the page, and it lands on a speed at which the game's bends are
  not taken. What fails is arriving flat out (section 3), and there the thumb was already at the rim.
- The Postie's bot also has nine spin episodes in those laps (yaw 76 to 138 deg/s at 17 to 20 m/s, four with slide
  state 1) and laps 5 to 9 % slower than the Cruz on three of the four tracks. Not steering-stick work; noted for
  br-pz5a.2.

## 6. Input age

`touchToTick` (touch to the sim tick that uses it), `web/tests/journeys/fl17-latency.test.mjs`, 302 touches:

| where | median | p99 | max | touch to drawn frame, median / p99 |
|---|---:|---:|---:|---:|
| CI GPU job, run 30671, a22455b0 | 7.3 ms | 35.8 ms | 38.5 | 41.6 / 63.0 |
| eris by hand, the same commit | 6.9 ms | 23.7 ms | 25.6 | 45.4 / 63.3 |

`feel.json` `inputAgeMs` is now 36 (was 45, the stages' p99s added). Loopback WebRTC between two pages of one browser on
one machine: no phone digitiser, no phone browser, no Wi-Fi, no TURN. A phone on Wi-Fi is not measured.

## What was not checked

A real phone or a person's thumb. Safari or Firefox. The Buttons layout and tilt. The corner-entry slide thrown at a real
bend (only on the pad). Boost speed through the page. The other five vehicles through the page. SwiftShader.
