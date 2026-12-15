# The newcomer's first fast bend (br-654o.3.2.1.1)

CobaltCarp, 2026-12-16. The numbers below are the native sim on eris (release, `jj feel` and `jj feel --road`), driven
by `jj feel`'s scripted first-time thumb: flat out, lifts when the bend looks like too much, never brakes, a 200 ms
reaction, the phone's stick curve and 36 ms of link in the way. **Not a phone, not a person.** The same bend through the
real controller page and host is in `self-review.md`. "Before" is 2806a16a (the published preview `v02-a22455b0` carries
the same steering and the same default).

## What a newcomer gets now

Hold the left stick up from the grid on session seed 2 (track seed 3). After 820 m of straight comes a 72-degree bend
of 51 m radius, 12 m of road.

| | before (a new phone was on Off) | now (a new phone is on Some) | now, Off picked in Settings |
|---|---|---|---|
| Cruz Missile arrives at | 48 m/s | 25 m/s: the help brakes from about 230 m out, brake lamps lit | 48 m/s |
| line | 8.6 m off the centre, 2.6 m past the road's edge, in the outside guard rail, down to 2 m/s | 1.3 m off the centre, never under 22 m/s | as before |
| 150 m in to 100 m out | 26 s | 10.6 s (a Normal bot: 10.6 s) | 26 s |

Every roster vehicle, three thumbs each (worst of the three; `after/feel.md` has the table `jj feel` writes):

| vehicle | Off: arrives m/s | off line m | past the edge m | rail | slowest m/s | s (bot) | Some: arrives m/s | off line m | rail | slowest m/s | s (bot) |
|---|---:|---:|---:|---|---:|---|---:|---:|---|---:|---|
| Cruz Missile | 48.3 | 8.6 | 2.6 | yes | 1.9 | 26.0 (10.6) | 25.2 | 1.3 | no | 22.3 | 10.6 (10.6) |
| Tradie Ute | 45.0 | 8.6 | 2.6 | yes | 0 | 15.3 (12.1) | 25.2 | 1.2 | no | 20.0 | 10.9 (12.1) |
| Hawk Dash | 53.0 | 8.8 | 2.8 | yes | 0 | 24.5 (10.4) | 25.2 | 1.1 | no | 22.0 | 10.6 (10.4) |
| Lion President | 53.0 | 8.8 | 2.8 | yes | 0 | not through 1 of 3 | 25.2 | 1.1 | no | 22.0 | 10.7 (10.4) |
| AU Hawk | 45.4 | 10.8 | 4.8 | yes | 0 | 25.2 (11.0) | 25.1 | 1.2 | no | 21.9 | 10.6 (11.0) |
| Postie Bike | 45.4 | 9.7 | 3.7 | yes | 12.2 | 31.4 (11.8) | 25.2 | 1.4 | no | 22.0 | 12.1 (11.8) |
| Pig Catcher | 47.8 | 9.2 | 3.2 | yes | 27.9 | 20.2 (10.5) | 25.2 | 1.0 | no | 22.2 | 10.5 (10.5) |

Lots (unchanged) takes the same bend at 19 m/s, 0.5 m off the line, 1.5 to 2 s behind the bot, in every vehicle but the
AU Hawk, whose thumb weaves at that speed and runs 2.6 m past the edge.

## What a new phone's Driving help was and is

- **Was Off** (`web/controller/src/app/prefs-data.ts`): the raw car. GreenSpring's runs were on it because it was the
  default.
- **Is Some.** A phone that had stored Off without anyone picking it (every phone that ever saved a setting) moves to
  Some too; a level picked in Settings is kept, Off included (`assistChosen`, `assist-default.test.mjs`).
- **Where to change it:** the phone's menu, Settings, "Driving help": Off, Some, Lots. The TV tile of a seat on Some or
  Lots carries an L-plate; Off has none.

| level | steering | speed | slides | other |
|---|---|---|---|---|
| Off | yours | yours | yours | |
| Some | pulled 45 % toward the road's line while the stick is near its centre; nothing past 85 % of the stick, nothing against you, nothing under 4 m/s and all of it only from 12 m/s (new) | brakes before a bend the car is too fast for, down to **1.2** of the planned bend speed (was 0.9): 25.7 m/s for a 51 m bend, where a Hard bot plans 23 and 0.9 gave 19.3. The throttle is yours | half a slide catch | wheelie launch kept |
| Lots | pulled 60 % | brakes to 0.9 of the plan and works the throttle for you | caught | no wheelie, instant flip, nose set for landings |

The braking is the car's own brake through the normal vehicle path: the brake lamps glow (they glow whenever a moving
car's throttle is shut, `web/host/src/render/fx/emit.ts`) and the speed falls; whatever the nose does is the
suspension's own under braking and was not measured. No force is
added and nothing steers round the bend for the player: with the stick left centred a Some car still runs wide
(`crates/jj-sim/tests/assist.rs`).

**Why 1.2, and why the steering pull stayed.** Four bank tracks (3, 12, 24, 9), three thumbs, seven vehicles, every
bend of a lap from the grid: 525 bend passes a setting (`jj feel --road`, `JJ_ROAD_SEED`, `JJ_ASSIST_JSON`).

| a new phone on | left the road | guard rail moved | put back | time lost to a Normal bot per bend, median | lap against the bot, median |
|---|---:|---:|---:|---:|---:|
| Off (before) | 183 | 109 | 46 | 9.4 s | 1.86 |
| Some at 0.9 (the level as it was) | 41 (34 the AU Hawk) | 20 | 11 | 1.6 s | 1.11 |
| Some at 1.1 | 48 | 13 | 14 | 0.6 s | 1.16 |
| Some at 1.2 | 24 (AU Hawk 9, Pig Catcher 9, Hawk Dash 4, Postie 1, Cruz 1) | 4 | 9 | 0.0 s | 1.10 |
| **Some at 1.2 with the pull faded in from 4 to 12 m/s (shipped)** | **34** (AU Hawk 15, Pig Catcher 11, Hawk Dash 4, Postie 2, Lion 2) | **3** | **9** | **0.0 s** | **1.10** |
| Some at 1.3 | 29 | 5 | 10 | -0.4 s | 1.09 |
| Some at 1.4 | 42 | 8 | 10 | -0.7 s | 1.17 |
| Lots (0.9, with the same fade) | 51 (AU Hawk 33, Postie 18) | 22 | 2 | 1.5 s | 1.05 |

The rows above the shipped one were measured before the fade below existed.

**The pull fades in with speed** (`line.fromMps` 4, `fullMps` 12; `crates/jj-sim/src/assist.rs`). Found through the
real controller page, not natively: a Some car on its grid slot, 1.75 m beside the centre line, was asked for full lock
toward the line while standing still (pure pursuit with a 6 m look-ahead), and an arcade car turns on the spot under
steer at walking pace. With the steer stick untouched the Cruz was 45 degrees round within a second of GO
(`self-review.md`). The native thumb never showed it because it holds its lane with the stick, and a stick held
against the pull switches the pull off. With the fade the car leaves the grid straight. It costs ten off-road passes
in 525 at slow bends (the table) and nothing at the reference bend.

Brake help with no steering pull at all was tried at 0.9, 1.1, 1.3 and 1.5 on one thumb (175 passes each): 26, 33, 35
and 39 off the road against 13, 18, 9 and 18 with the pull, and about 10 s lost a bend. The scripted thumb weaves at 15
to 30 m/s (its own loop: full stick at 25 degrees of error, a third of a second late, on a car that turns 120 deg/s
there), and the pull near the stick's centre is what steadies it. Whether a person weaves like that is for a playtest.

A whole lap of track 3 from the grid, one thumb (`jj feel --road --tracks 3`), seconds and put-backs:

| vehicle | Normal bot | Off | Some |
|---|---:|---|---|
| Cruz Missile | 77.9 | 153.7 (2) | 86.6 (0) |
| Tradie Ute | 88.1 | 157.9 (2) | 74.9 (0) |
| Hawk Dash | 74.9 | 162.1 (2) | 71.7 (0) |
| Lion President | 74.8 | 165.9 (3) | 84.5 (0) |
| AU Hawk | 81.9 | 145.3 (1) | 88.3 (1) |
| Postie Bike | 82.4 | 131.5 (6) | 97.1 (0) |
| Pig Catcher | 77.1 | 120.1 (5) | 112.8 (2) |

## The target

`assets/profiles/feel.json` `road`, held by `jj feel --check` (`crates/jj-tools/tests/feel_cli.rs`) for every roster
vehicle on the level a new phone starts with: through the reference bend 3 of 3, at most 6.0 m off the line (half the
road), not a metre past the edge, no guard rail moved, never put back, at most 2.5 s behind a Normal bot. The skidpad
bend's "at most 11 m off the line" is gone: it passed with the car in a rail (the pad rows are 6.6 to 7.8 m today).
`assist-default.test.mjs` ties the phone's default to the level the target drives.

## What moved downstream

- **Bots: nothing.** No bot, idle seat or finished car has a learner level unless the host gives one an L-plate, and the
  autopilot never reads `levels.some`. Bank lap tests, `jj finish` (first finish 137 to 215 s over 30 tracks, inside 120
  to 240), `jj balance --bank` and the one-hit fixtures ran and hold.
- **Ran on eris, release:** `cargo test --no-fail-fast -p jj-tools -p jj-sim -p jj-fixture -p jj-session
  -p jj-wasm-host`, `-p jj-wasm-host --features testing`, `-p jj-procgen`. One failure: the bank's bot playtest flags
  seed 27 as a softlock, the release-only failure `docs/learnings/ci.md` already records (br-o8wh); not rerun at the
  commit before.
- **A fixture that moved:** `jj-sim/tests/assist.rs` `assists_never_fight_a_full_lock_input`, second half. It protects
  "a centred stick on a bend is pulled toward the line by the level's share". With nobody steering, a Some car now
  enters the greybox bend faster, runs wide and slides, and the slide catch takes the steering (0.275 applied where the
  share alone would give -0.45). The share is now asserted on the ticks the slide catch is not acting, as the first half
  of the same test already does. `novice-laps` (Some and Lots: every novice finishes, no crashes) is unchanged and green.
- **L-platers the host adds** (a bot set to Some) corner at 1.2 of the plan too.
- **A second change to the same test:** the share it expects is scaled by the fade (none on the grid, all from 12 m/s).
- **Six browser journeys read the raw stick or the raw throttle off a new phone** and failed on Some (CI run 30731 on
  8a554d32, and the same six on eris): `c02-wire`, `c07-settings`, `c07-tilt-join`, `fl13-buttons` (a centred steer
  stick showed the pull, -0.34), `jn6-jn7-dropout-restart` (a held throttle was shut by the brake help before a bend),
  `br-2mxa-assist` ("a new seat has no help on"). The first five now set Driving help Off before they measure, through
  `window.__jjController.setAssist`, which now goes through the phone's preferences as Settings does (it used to set
  the session only, and the next preferences read put the level back); the sixth expects Some. All six pass on eris.
  `drop-in` and `c02b-fullscreen` were red on the commit before (run 30713) and are not this bead's.
- Not rerun after the fade: the whole procgen bank (only its Lots lap test, green) and the other 86 journeys; 34 that
  read a stick or a throttle were run before it (`self-review.md` lists what failed and why).

## Not done here (child beads)

- **br-654o.3.2.1.1.1 (P0):** with assists Off nothing tells the player to slow. The tile cue and the in-world warning
  2 s before turn-in were not built.
- **br-654o.3.2.1.1.2:** the reference bend's rail stops five of seven vehicles dead on Off (the "slowest" column
  above); br-pz5a.1's entry slide at a real bend; br-pz5a.2's bike capture and laps.
- The AU Hawk and the Pig Catcher are 18 of the 24 off-road passes on Some; the AU Hawk and the Postie all 51 on Lots.

## How the native thumb differs from the browser's

The browser script (`web/tests/journeys/steer-thumb-capture.mjs`) aims at the centre line from the grid. Natively that
thumb, starting 1.75 m off the line on its grid slot, weaves at 15 to 25 m/s and never reaches top speed, which the
browser run did not show. The native road thumb keeps the lane it starts in and drifts to the centre over 150 m; it
then arrives at 48.3 m/s and runs 8.6 m wide, where the browser's arrived at 48.3 and ran 8.7.
