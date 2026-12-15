# br-654o.3.6.2: a thumb back where it landed still drove (BoldPuma, 2026-12-16)

**It is the game, and it is older than 16 Dec.** A stick measured from a place in its zone, and the page moves the
zones under held thumbs. The first item the car picks up gives the phone's strip a row for its chip, which pushes both
stick zones 47 px down a 915x412 phone (31 px on a 412x915 one); a thumb that has not moved then reads 0.86 of the
throw upward (0.57 upright), on both sticks. With a buff chip as well it is 80 px and the whole throw. It goes back when
the item is used. Holding the thumbs through GO is not the cause sideways (the zones do not move at the start there).
Upright it is one too: the zones' top moves 50 px up as the Lobby ends and 15 px down at GO, so thumbs rested from
Ready read 0.66 of the way down (brake and reverse) at GO, and thumbs put down in the countdown 0.27 of the throttle.

The record of 15 Dec said "throttle 0" because it was made on `?map=skidpad`, which has no item boxes. The capture of
16 Dec was the first to slide a thumb back on a generated track.

## What the sim applied with the thumbs back where they landed

Real host page and real controller page (joined through the Join page), CDP touch events on the stick zones, Driving
help Off, Playwright Chromium 151 on eris (RTX 2080 Super, ANGLE on Vulkan). The probe is not committed; the journey
below holds the same cases. "Fix" is this commit's `sticks.ts` in a build of the tree at c6b08c13.

| Case | 15 Dec `v02-a22455b0` | head `v02-7cfbfc9c` | fix |
|---|---|---|---|
| (a) both thumbs down in the countdown, held through GO, left thumb to the rim and back; skidpad, 915x412 | throttle 0, steer 0 | 0, 0 | 0, 0 |
| (a) the same, 412x915 (the zone's top moves 15 px down at GO) | throttle **0.27** | **0.27** | 0 |
| (a) thumbs down while the round is being prepared, held through the countdown and GO | as the row above: 0 sideways, **0.27** upright | same | 0, 0 |
| (a) thumbs down in the Lobby once Ready is pressed, held through the countdown and GO, 412x915 (the zone's top moves 50 px up as the Lobby ends, then 15 px down at GO); the journey on the unfixed tree | not run | the drive stick reads y **+0.66**: down, which is brake and reverse (tree at c6b08c13) | 0 |
| (b) thumbs down after GO; skidpad, both sizes | 0, 0 | 0, 0 | 0, 0 |
| (c) lifted off the glass, down again mid-race, to the rim and back; both sizes | 0, 0 | 0, 0 | 0, 0 |
| (d) right thumb to the rim (steer 1) and back | steer 0 (the zones move up and down only) | 0 | 0 |
| a seat that joined mid-race (the "You're in" line leaves at its first push); both sizes | 0, 0 | 0, 0 | 0, 0 |
| generated track (`&seed=2`), item chip up, 915x412 (zone 47 px down) | throttle **0.86**; both sticks read y −0.86 | **0.86** | 0; both sticks 0, 0 |
| the same, 412x915 (zone 31 px down) | throttle **0.57** | **0.57** | 0 |

Also measured: preview `v02-a2e16c6a` (24 Nov), 915x412, generated track: 0.66 with the item chip up, the whole throw
with a buff chip beside it, and the zone 18 px lower at GO than in the Lobby. `v02-273c8382` (16 Dec): 0.86, as the
finding says. The 31 Oct preview did not get through the probe's join steps.

The right stick's y is its flick axis. In the probe a resting right thumb whose stick jumped to y −0.86 sent no action
and kept its item (the phone's `stats.actions` stayed 0).

## Cause and fix

`web/controller/src/app/sticks.ts` kept `origin` in the zone's own coordinates and read the zone's rectangle on every
move. The zones are `flex: 1` under `.strip`; the strip's height changes when `[data-hud=item]` and `[data-hud=buff]`
show and hide (sideways, a full-width row of the race block's grid in `layout-short.css`). No stick is rebuilt under
a finger at GO or by any card or line.

The origin is now a point on the glass from touch-down to release, and the base art is redrawn at that point when the
zone resizes or moves. One function, used by the two sticks and by the Buttons layout's steer stick.

## What a player would have felt

Sideways, from the first item pick-up of a race until that item is used: the left stick's centre is 47 px below where
the thumb rests. Easing the thumb back to where it started still gives most of the throttle; coasting needs the thumb
pulled 47 px further down, and braking or reversing more than that. With a buff running as well, a resting thumb is
flat out. By the same arithmetic (not measured), a thumb that lands while a chip is up and holds full throttle loses
most of it when the chip leaves, until it is pushed further. Steering is not affected. Upright the same with 31 px.
Upright there is also the start: thumbs rested on the sticks from the Lobby through GO read two thirds of the way down
(brake and reverse) at GO, and thumbs put down in the countdown read a quarter throttle. Sideways the start was clean.

## The journey that holds it

`web/tests/journeys/c02-held-thumb.test.mjs`, sideways (915x412) and upright (412x915): thumbs down after Ready and
held through the countdown and GO; the left thumb to the rim and back; the car picks up an item with both thumbs down
(the zones move); then the journey makes the strip 40 px taller and takes it away. Each time both sticks read centre,
the sim applies no throttle, brake or steer, no action is sent, and each stick's base and knob are drawn under its
thumb. Then off the glass and down again.

Against c6b08c13's `sticks.ts` (SwiftShader, the journey as committed, 3 runs) both tests fail every time. Upright
at "thumbs held through GO": `the drive stick with its thumb where it landed reads {"x":0,"y":0.656023383140564}`.
Sideways at "the right thumb past the rim", on the grid: the sim applied steer −0.785 where the rim is −1, the same
number each run. That one is not traced: it is what a stick reads when its zone has moved 47 px up or down, or 26 px
sideways, under the thumb, so on old builds the steer stick could be off too. An earlier version of the journey, without
that step, failed sideways at "thumbs back where they landed with the item chip up" (`"y":-0.8626963496208191`).

## Runs (eris, scratch copies of the clone at c6b08c13 with this commit's files laid over)

- The journey as committed, on the fix: 4 of 4 under SwiftShader, 3 of 3 on the RTX (ANGLE on Vulkan), each run both
  tests. Sideways takes about 40 s on SwiftShader, upright about 40 s.
- Its earlier versions failed three ways, all the journey's own and each fixed by changing how it works, not what it
  holds: it asked its own 40 px strip change to move the zone 30 px (it moves 28 px upright; now 20); it waited to see
  the countdown before putting the thumbs down and once lost that race with GO on the RTX (now straight after Ready);
  it left the car with no driver for half a minute, and twice on SwiftShader the car was at rest taking no throttle by
  the last steps (the host's autopilot now has the car between checks).
- The journeys that use the sticks, once each on the fix, SwiftShader and RTX, all pass: c02-wire, c02-controller,
  c02b-fullscreen, c07-settings, c07-tilt-join, fl13-buttons, c06-tutorial, drop-in, jn2-lap, fl02-gated-start,
  c03-resume, fl17-latency.
- `tsc --noEmit` in `web/`: clean.

## Stills (a green ring marks each thumb; a touch draws nothing by itself)

| File | What it shows |
|---|---|
| `before-915x412-item-chip-up.jpg` | Preview `v02-7cfbfc9c`: the thumbs are where they landed, the bases have slid 47 px down with the zones, and the left knob is at the top of its base: 0.86 throttle. |
| `after-915x412-item-chip-up.jpg` | The fix: the same moment, each base and knob under its ring. |
| `after-412x915-item-chip-up.jpg` | The fix, upright. |

Not verified: a real phone. A CDP touch in desktop Chromium has no touch radius, palm or phone browser; a real thumb
rolls as it rests, which adds to whatever the stick reads but does not change where it measures from.
