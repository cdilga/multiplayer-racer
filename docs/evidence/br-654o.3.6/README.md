# Half a thumb turns the car at speed again (br-654o.3.6): the stick's response to speed, **landed**

MistyCardinal, 2026-12-16. The car's turn, grip, slides and the bots are untouched. What changed is what a hand's
stick asks for above 25 m/s. Native figures: `jj feel` (release) on eris from RCH's synced tree, "before" from the
same binary with the plain share (`JJ_STEER_JSON`, `docs/learnings/sim.md`). Browser figures: section 5.
CoralBasin's record of the wide candidate that was backed out is kept below, unchanged but for its heading.

## 1. What changed

A hand's stick is a share of the turn the car has at its speed. That turn fades with speed (the Cruz 120 deg/s at
20 m/s, 75 flat out), so since 15 Dec half a phone thumb turned 46 deg/s at 20 m/s and 29 flat out. Now the share the
stick asks for depends on speed (`assets/profiles/steer.json`, `crates/jj-sim/src/steer.rs`, used in
`Arcade::grip_yaw`):

| stick (after the phone's curve) | 0 | 0.08 | 0.39 | 0.78 | 1 |
|---|---:|---:|---:|---:|---:|
| share of the turn up to 25 m/s | 0 | 0.08 | 0.39 | 0.78 | 1 |
| share of the turn from 46 m/s | 0 | 0.08 | 0.70 | 0.90 | 1 |

Straight lines between the points; between 25 and 46 m/s a straight mix of the two rows. 0.39 of the stick is half a
phone thumb and 0.745 is four fifths of one (`web/shared/src/stick.json`: dead zone 0.08, exponent 1.2, unchanged).

- **One copy, in the sim.** Phone, pad, keyboard and scripted thumbs all reach the sim as a stick and go through it;
  nothing was added to the controller page. A keyboard's full stick is the full turn as before.
- **Not changed:** full-stick yaw, radius and turn-in at every speed; the grip model; what starts, holds and catches
  a slide (those rules read the stick itself, not its share); the autopilot (`pursuit_yaw`); anything under 25 m/s
  (the share is the stick, bit for bit).
- **Driving help** mixes turns, not sticks: the line's turn and the turn the player's stick asks for are mixed and the
  stick that asks for the mix is sent (`assist.rs`), so the pull gets the turn it asks for and a full or opposed stick
  still passes through untouched.

## 2. Turn per thumb, every vehicle (deg/s; a quarter / half / three quarters of the thumb's travel / the rim)

At 20 m/s nothing moved (the Cruz 15 / 46 / 81 / 120). Top and boost speeds are in CoralBasin's record below.

| | top speed: before | after | boost speed: before | after | half a thumb before 15 Dec, top |
|---|---|---|---|---|---:|
| Cruz Missile | 10 / 29 / 51 / 75 | 14 / 52 / 63 / 75 | 9 / 28 / 49 / 71 | 13 / 50 / 61 / 71 | 49 |
| Tradie Ute | 7 / 21 / 37 / 53 | 10 / 37 / 45 / 53 | 7 / 21 / 36 / 53 | 10 / 37 / 45 / 53 | 41 |
| Hawk Dash | 10 / 28 / 49 / 72 | 13 / 50 / 61 / 72 | 9 / 27 / 48 / 70 | 13 / 49 / 60 / 70 | 49 |
| Lion President | 10 / 28 / 49 / 72 | 13 / 50 / 61 / 72 | 9 / 27 / 48 / 70 | 13 / 49 / 60 / 70 | 49 |
| AU Hawk | 7 / 20 / 36 / 52 | 10 / 37 / 44 / 52 | 6 / 18 / 32 / 46 | 8 / 32 / 39 / 46 | 39 |
| Postie Bike | 10 / 30 / 52 / 76 | 14 / 53 / 65 / 76 | 10 / 28 / 50 / 73 | 13 / 51 / 62 / 73 | 48 |
| Pig Catcher | 10 / 29 / 51 / 74 | 14 / 52 / 63 / 74 | 9 / 28 / 49 / 72 | 13 / 51 / 61 / 72 | 48 |

- Half a thumb is 0.70 of each vehicle's own turn at top and boost speed (it was 0.39). The Cruz, Hawk Dash, Lion,
  Postie and Pig Catcher are at or above their own figure from before 15 Dec. **The Tradie Ute (37, was 41) and the
  AU Hawk (37, was 39) are not**: the brief scaled the Cruz's 49 by each vehicle's full-stick turn (35 and 34), which
  they pass; to give them their own old figure the curve would need 0.77 at half a thumb.
- At 30 m/s the Cruz's half thumb is 50 deg/s (42 before): half a thumb is 46 to 52 deg/s from 20 m/s to boost speed.
- Every tenth of the thumb's travel adds turn up to the rim: at top speed the tenths are 0, 0.09, 0.28, 0.48, 0.70,
  0.76, 0.82, 0.88, 0.94, 1 of the turn (least 0.06; before 15 Dec the last three added nothing). Nine tenths of the
  turn comes at 0.85 of the thumb (0.95 on the plain share, 0.6 before 15 Dec).
- Calm centre: the first-time thumb's straight-line wander at top speed is unchanged for every vehicle (0.34 to
  0.56 m off its line, 0 swings, 0 stick flips; target 1.0 m).
- The cost: from 0.08 to 0.39 of the stick the turn per unit of stick is 2.0 above 46 m/s where it was 1.0, so a
  thumb's noise there does twice as much. The first-time thumb's 60 m skidpad bend shows it for the Cruz and the Pig
  Catcher (swings after the bend 3 to 4, off line 6.6 to 8.2 and 8.3 m); still through 6 of 6 for every vehicle, slip
  at most 4.1 degrees, inside every target.

`stick-before/` and `stick-after/`: `feel.md`, `feel.json` (the after table has the carry rows too).

## 3. The comfortable thumb (the instrument; `jj feel --road`, `feel.json` `thumb.comfortable`)

Driving help off. It sees a bend 100 m out (where its cue and chevrons show), turns in on time (it holds the turn
the road needs 0.6 s ahead: its 0.33 s of reaction, hand and link, and the car's turn-in), keeps it on until the
road 0.3 s ahead straightens, steers back to its lane as a pursuit 1.2 s ahead would, knows what its stick does and
that the car pushes on the power, never means to pass 0.7 of the thumb's travel (tremor and resting offset are on
top: 0.73 to 0.86 seen), lifts when the tightest road in sight needs more than 0.9 of what that travel gives on the
throttle, and never brakes. It drives the centre line; a person would use the road's width.

**The reference bend** (session seed 2, track seed 3: 72 degrees at 51 m radius after an 820 m straight), the worst
of three thumbs, all three on the road in every row:

| | before: arrives / carried at, m/s | lifts | after: arrives / carried at | lifts | first-timer on Some (both) |
|---|---|---|---|---|---|
| Cruz Missile | 38.0 / 37.2 | yes | **48.3 / 41.0** | **no** | 25.2 / 22.4 |
| Pig Catcher | 37.5 / 37.0 | yes | **47.8 / 43.9** | **no** | 25.2 / 22.2 |
| Postie Bike | 38.2 / 37.1 | yes | **45.4 / 39.3** | **no** | 25.2 / 22.1 |
| Hawk Dash | 42.9 / 37.1 | yes | 44.0 / 43.5 | yes (from 53) | 25.2 / 22.1 |
| Lion President | 42.9 / 37.1 | yes | 44.0 / 43.4 | yes (from 53) | 25.2 / 22.0 |
| AU Hawk | 34.9 / 31.7 | yes | 35.7 / 34.0 | yes | 25.1 / 21.9 |
| Tradie Ute | 31.2 / 28.5 | yes | 32.2 / 29.8 | yes | 25.2 / 20.0 |

A Normal bot takes it at 23 to 26 m/s. The after column is held by `jj feel --check` (`road.comfortable.*`).

**The bank** (tracks 3, 12, 24, 9; seven vehicles; 175 bend passes a hand; one thumb):

| comfortable thumb, help Off | on the road, no brake | of those flat out | with a lift | past the edge | rail moved | put back |
|---|---:|---:|---:|---:|---:|---:|
| before | 146 (83 %) | 22 | 124 | 26 | 7 | 4 |
| after | 135 (77 %) | 34 | 101 | 36 | 15 | 10 |

- On the 123 passes on the road in both, the bend was carried at 27.8 m/s before and 29.6 after (the lowest speed in
  it, mean); on the 85 of those of 40 m radius or more, 31.6 and 34.1, flat out 12 before and 29 after.
- **The on-road count is not better, and at this thumb's own settings it is 11 worse.** It moves with the thumb's
  lane-keeping more than with the stick: 145 and 140 with `lookS` 1.0, 139 and 143 with 0.85, 109 and 92 with 0.7
  (it weaves). 23 passes went from on to off and 12 from off to on; most are 0.1 to 1 m past a 6 m edge with the
  thumb at 0.4 to 0.6. Read it as about four bends in five without the brake either way. What it says for certain:
  the quicker middle lets this thumb stay on the throttle into more bends, and a thumb that judges a bend by what
  its stick can turn then leaves less margin.
- Driving help on the same survey (the first-time thumb): Some on the road 162 before and 162 after, Lots 160 and
  160, Off 107 and 116. `road-before/road.md`, `road-after/road.md` have every pass.

## 4. What moved, and what did not

Release, on eris, in RCH's synced tree, after the formatter: `cargo test --no-fail-fast -p jj-sim -p jj-fixture
-p jj-session -p jj-procgen -p jj-wasm-host` (93 test binaries ok), `-p jj-tools` (9 ok: `feel_cli`, `finish_cli`
with first finish inside 120 to 240 s, `balance_cli` with `jj balance --bank` passing), `-p jj-wasm-host --features
testing` (103 passed), `cargo clippy -p jj-sim -p jj-tools -p jj-procgen --all-targets -D warnings` clean.

| moved | what it said | decision |
|---|---|---|
| `jj-sim` `arcade.rs` unit test `the_ask_is_kinematic…` | half the stick at 50 m/s is 0.756 of the turn (held to 0.45 to 0.55) | Restated: half is half at 20 m/s, 0.7 to 0.82 at 50 m/s, and 0.05 of the stick is still 0.05 of the turn there |
| `jj-sim` `assist.rs` scripted novice (`scenarios/assist/novice-laps.json`) | help Off crashes 33 times over six seeds, Some 0, Lots 0 (the fixture wanted at least 35 more than Some; it was 39) | It protects Off crashing far more than either help level. The novice steers at 0.8 of the stick the line needs, which is now more of the turn above 25 m/s, so it crashes less. 35 to 30, reason in the fixture; the same move br-bbki.26 made (40 to 35) for easier steering at speed |
| `jj feel` targets (`assets/profiles/feel.json`) | half the stick at top and boost speed 0.76 of the turn (0.45 to 0.55); the stick for nine tenths of the turn 0.80 (at least 0.85) | Restated to 0.70 to 0.82 and at least 0.75; the thumb's nine tenths stays at least 0.8 (0.85 measured). New: half a thumb at least 0.69 of the turn, no tenth of the thumb adds less than 0.04, and the comfortable thumb's reference bend |

Not moved, each run on the final tree: the entry slide's build (`handling_bbki26.rs`), the over-driven corner with
the Tradie under Some (`assist.rs`), the AU Hawk's sill (`jj-procgen` `handling.rs`), derby bots' landings
(`arena.rs`), `bikes_laps` (5 % limit), the feel bank, `rails.rs`, `autopilot.rs`, the fork and finish packs, the
one-hit fixtures, and the mixed-host state hash (`scenarios/roster/mixed-host.json`: not re-blessed). Bots do not
read the curve, so their lap times, `jj finish` and `jj balance` are computed as before; they passed their bands
and were not re-measured as numbers. Three scripted pursuits that drive through a hand's stick now send the stick
that asks for their turn (`VehicleProfile::hand_stick`): `jj-procgen` `good_driver.rs` and `balance.rs`,
`jj-sim` `assist.rs`, and `jj feel --carry`.

Red and not this change: `jj-procgen` bank bot playtest, seed 27 softlock (release only, br-o8wh).
Not run: the workspace matrix, `wasm-parity` in a browser (CI's lanes).

## 5. Through the real pages

A real host page (1280x720) and a real controller page (915x412) joined through the Join page in one Playwright
Chromium on eris, drawn by the RTX 2080 SUPER, with CDP touches on the sticks (`steer-thumb-capture.mjs`). After:
c6b08c13 built there with fresh WASM. Before: the published preview `v02-273c8382`. The Cruz Missile, Driving help
Off. Not a phone, not a person, one machine. Data: `web/data/*.json`; stills: `self-review.md`.

**Held thumbs on the skidpad** (deg/s; `jj feel` in brackets):

| thumb travel | 31 m/s before | after | top speed (49.8 m/s) before | after |
|---|---:|---:|---:|---:|
| 15 % | 4.1 | 4.1 | 3.2 | 3.2 |
| 25 % | 13.3 | 14.8 | 10.3 | 14.7 (13.7) |
| 35 % | 22.1 | 25.9 | 17.1 | 28.1 |
| 50 % | 37.2 | 45.2 | 28.8 (29.1) | **51.6** (52.2) |
| 65 % | 53.5 | 59.6 | 41.4 | 58.7 |
| 75 % | 66.4 | 70.8 | 51.3 (51.0) | 63.8 (63.5) |
| 85 % | 77.4 | 80.4 | 59.8 | 68.1 |
| rim | 97.2 | 97.5 | 75.0 | 75.0 (74.7) |

The slow roll from centre to rim at top speed, yaw in each tenth of the travel: 0, 3, 10, 18, 26, 34, 43, 52, 61,
71 before; 0, 3, 9, (no row), 44, 55, 59, 64, 69, 73 after: it climbs steeply to half the thumb and keeps climbing
to the rim. A thumb at 15 % is as calm as it was. What the sim applied tracked the thumb's pixel to 0.019 RMS.

**Three fast bends with the comfortable thumb** (one thumb, one run each; in / slowest in the bend, m/s; most off
the middle of a 12 m road; most thumb):

| bend | before | after |
|---|---|---|
| track 3 (session seed 2), 72 degrees at 51 m radius after 820 m | lifts; 38.9 / 37.1; 4.3 m; 0.86 | flat; 48.3 / 40.8; **7.6 m: off the right of the road on the way out, misses the ramp 60 m on**; 0.64 |
| track 9 (seed 8), 44 degrees at 48 m radius | a touch of lift; 37.7 / 37.7; 5.4 m; 0.57 | flat; 42.1 / 41.5; 6.0 m (on the edge); 0.59 |
| track 24 (seed 23), 37 degrees at 78 m radius | flat; 36.0 / 36.0; 2.7 m; 0.49 | flat; 36.0 / 36.0; 3.2 m; 0.42 |

- The browser's "before" agrees with the native row (38.0 / 37.2, 2.8 m). The browser's "after" does not: natively
  the three thumbs stayed 3.9 m from the middle flat out; in real time this one ran wide on the exit with the thumb
  at 0.4 to 0.6, turn in hand and not used. **Flat through the reference bend is at the edge for this scripted
  thumb.** It steers by the road's shape and corrects slowly; a person adds thumb. Not tested with a person.
- The first laps of this capture were wrong and thrown away: the scripted lift did not lift (br-654o.3.6.2).

**Journeys that steer**, on eris from the committed tree (c6b08c13, fresh WASM), each under the journeys' default
software renderer (SwiftShader, as CI's browser slots) and again with `JJ_CHROMIUM_GPU=1` (the RTX): `fl13-buttons`
(6 tests), `c02-wire` (1), `c07-settings` (7), `c07-tilt-join` (2), `jn2-lap` (1), `jn4-crashes` (1),
`fl03-feel-lab` (3), `w05-weapons` (2), `fl19-takedown` (1), `br-2mxa-assist` (2). All 26 passed both ways, none
skipped, none restated: no journey sets a stick fraction above 25 m/s and expects a wheel angle. The renderer of
each run is by the environment it was given; the logs do not print it.


# The wide candidate (CoralBasin, earlier on 16 Dec): measured, **not landed**

CoralBasin, 2026-12-16. Native sim on eris (release, RCH's synced tree, eris at load 7 to 39 of 12 threads). No
browser, no phone, no person. **After that session the game steered exactly as it did at 7068e0b9.** What landed then was the measuring tool
(`jj feel --carry`, an opt-in gain for the scripted thumb) and this record. The bead stays open.

## Why it did not land

The candidate below does what the bead asks of the car, and moved 12 fixtures. Four of them are behaviour a player
would meet, not bands to re-centre, and each needs design work that did not fit this session:

1. the corner-entry slide (R138) builds slower at speed, because the speed-grip that raises the turn also holds the tail;
2. Driving help Some no longer keeps the Tradie Ute on the road in the over-driven corner;
3. the AU Hawk's sill touches the road when thrown about at 25 to 35 m/s;
4. derby bots had 4 crash landings off the jumps in the minute that had none.

Landing it with those restated in a hurry would have put a regression on the default build.

## Where the turn at speed comes from (read before choosing a lever)

`crates/jj-sim/src/vehicle/arcade.rs`. Full stick asks for the least of three yaw rates, times the load-shift gain
(0.85 on full throttle for the Cruz's `power_push` 0.15, 1.0 on a lift, 1.3 braking):

- the lock eased with speed, `v·tan(max_steer / (1 + v/steer_falloff)) / wheelbase` (the limit under about 20 m/s);
- `yaw_max_deg_s` (the limit from about 20 to 25 m/s);
- the lateral limit `turn_g·g·(1 + (v/downforce_mps)²) / v` (the limit above that: it is why the turn fades).

The line-holding grip is `grip_g·g` times the same `(1 + (v/downforce_mps)²)`, so `downforce_mps` moves the turn and
the grip together. Bots plan a bend at `skill·√(turnShare·turn_g·g / κ)` (`assets/profiles/assist.json` `autopilot`,
0.3 and 0.9): a share of the turn the car has **at rest**, with none of the downforce, which is why they take a 51 m
bend at 23 to 26 m/s.

## Before, and the candidate (`before/`, `candidate/`: `feel.md` and `feel.json`, `jj feel --carry`)

Candidate values, `yaw_max_deg_s` / `downforce_mps` (were): Cruz 155 / 40 (130 / 70), Tradie 125 / 30 (100 / 55), Hawk
Dash and Lion 150 / 41 (125 / 70), AU Hawk 135 / 39 (125 / 130), Postie and Pig Catcher 150 / 38 (130 / 65). The rule:
each car's downforce is set where grip stops limiting the turn at its top speed (`turn_g·g·aero(top)/top =
yaw_max`), so from about 20 m/s to boost speed full stick is the car's steering and the stick means the same yaw at
25 m/s and flat out; `yaw_max` is raised until half a thumb at top speed turns what it did before 15 Dec.

| full stick, on the throttle | Cruz | Tradie | Hawk Dash | Lion | AU Hawk | Postie | Pig Catcher |
|---|---:|---:|---:|---:|---:|---:|---:|
| yaw at 30 m/s, deg/s: before | 108 | 67 | 105 | 105 | 83 | 103 | 103 |
| candidate | 141 | 104 | 137 | 137 | 124 | 136 | 137 |
| yaw at top / boost, deg/s: before | 75 / 71 | 53 / 53 | 72 / 70 | 72 / 70 | 52 / 46 | 76 / 73 | 74 / 72 |
| candidate | 127 / 126 | 104 / 104 | 127 / 126 | 127 / 126 | 114 / 114 | 125 / 126 | 125 / 125 |
| radius at top / boost, m: before | 39 / 49 | 50 / 61 | 45 / 54 | 45 / 54 | 51 / 69 | 35 / 44 | 38 / 50 |
| candidate | 23 / 28 | 26 / 31 | 26 / 30 | 26 / 30 | 24 / 28 | 21 / 26 | 23 / 29 |
| half a thumb at top speed, deg/s: before 15 Dec (br-654o.3.2) | 49 | 41 | 49 | 49 | 39 | 48 | 48 |
| today | 29 | 21 | 28 | 28 | 20 | 30 | 29 |
| candidate | 49 | 40 | 49 | 49 | 44 | 49 | 49 |
| 25 m bend carried flat / with a lift, m/s: before | 42 / 48 | 32 / 38 | 42 / 48 | 42 / 48 | 34 / 40 | 40 / top | 40 / 48 |
| candidate | top / boost | 46 / boost | 54 / boost | 54 / boost | top / boost | top / boost | top / boost |
| 50 m bend flat / with a lift: before | top / boost | 46 / boost | top / boost | top / boost | 46 / boost | boost / boost | top / boost |
| candidate | boost / boost for every vehicle | | | | | | |

Top and boost speeds: Cruz 50.6 / 59.3, Tradie 47.1 / 54.8, Hawk Dash and Lion 56.5 / 65.2, AU Hawk 47.2 / 54.5,
Postie 46.9 / 54.4, Pig Catcher 49.6 / 61.1 m/s. A 100 m bend is carried at boost speed by every vehicle in both. The
stick stays linear (half the stick 0.45 to 0.55 of the turn); full stick reaches 90 % of the bigger turn at top speed
in 0.16 to 0.19 s (0.13 to 0.16 today); nothing rolled on the pad (least upright 0.97).

**The carry rows** (`carry_run` in `crates/jj-tools/src/feel.rs`): a 90-degree bend on the skidpad with a 12 m road
painted on it; a hand that pursues the line 0.6 s ahead, its steering 236 ms late and moving at a thumb's speed, on
time with the lift; never brakes; entry speeds in steps of 2 m/s, then top, then boost. The slide columns in the
files are a first script and erratic (the Cruz's 50 m slide reads 36 before and 46 after, the Hawk Dash's 25 m slide
boost before and 26 after): **no verdict on whether the slide is still the fast way round.**

## Three findings that change how this bead should be judged

1. **A practised hand already carries a 50 m bend flat at top speed today** (the Tradie and AU Hawk at 46 m/s). With
   no delay at all it carries one at boost speed. What a player lacks today is turn per thumb (half a thumb at top
   speed is a 95 m radius) and margin for a late turn-in, and bends of 25 m and tighter: those are where the candidate
   shows (a 25 m bend flat at 42 m/s today, at top speed with the candidate).
2. **The scripted first-time thumb cannot see this change, in either direction.** It looks 0.6 s ahead and acts
   0.33 s late: at 48 m/s it is in the reference bend's rail 0.6 s (30 m) after the bend first shows in its aim, with
   the stick at 0.31 to 0.88 on the way (trace: `JJ_ROAD_TRACE=off`). Bank survey, help Off, 4 tracks, 7 vehicles,
   175 bend passes, one thumb (with the thumb gain below): left the road 55 before and 57 with the candidate, moved a
   rail 36 and 28, put back 15 and 15. The reference bend: 8.6 m wide into the rail in both. Acceptance item 2 needs a
   thumb that turns in on time (the carry hand, on the road), which `jj feel --road` does not have yet.
3. **That thumb's fixed gain is tuned to today's car.** It goes to the rim 25 degrees off its aim whatever the car
   does with that. On the candidate it held the rim until the Cruz was 7 to 25 m off the **inside** of the reference
   bend. `fullStickS` in the thumb's data (not set in the shipped file) makes the rim the error the car's turn closes
   in that time, never under 25 degrees; at 0.3 (pure pursuit for its look-ahead) every existing feel target held on
   the candidate except the Postie's wall brush below.

## Bots and race length with the candidate

`SpeedPlan::cap` solved `v²κ = turnShare·turn_g·g·(1 + v²/downforce_mps²)`: the same 0.3 share of the turn the car has
at that speed (flat out where κ is under `lateral_grip/downforce²`, about a 100 m radius). Slow bends barely move
(10 m: 11.3 to 12.0 m/s), fast ones do (41 m: 23 to 30; 51 m: 26 to 36). Those four are worked out from the formula
for the Cruz, not measured.

- Normal bot, a lap of bank tracks 3, 12, 24, 9, seven vehicles: median 82.2 s before, 77.1 s (6 % quicker). Left the
  road in 1 of 175 bend passes before, 0 after; median slowest speed in a bend 20.0 to 23.2 m/s.
- `jj finish`, 30 tracks: first finish 132.0 to 209.7 s (137 to 215 on 15 Dec by CobaltCarp's run). Inside 120 to 240,
  so no laps were rescaled.
- Not measured: a practised player's lap against a Hard bot, pace spread, `jj balance` numbers (its test failed, below).
- Driving help's plan (`speedPlan.lateralGrip` 9.0, flat) was left alone: Some left the road on 1 then 2 of 175
  passes and Lots on 5 then 12, so Lots gets worse with the candidate and needs its own look.

## The 12 fixtures that moved (candidate handling and bot plan together; one release run, 92 test results ok)

| test | what it said | first reading |
|---|---|---|
| `jj-procgen` `handling.rs` `…never_dives_or_rolls_over_au_hawk` | sill 5 to 19 mm into the road: seed 1 point 640 at 35 m/s (hold, flick), seed 3 point 80 at 25 m/s (flick) | Real. With `yaw_max` 125: 0 dives at today's `downforce_mps` 130, 1 at 80, 2 at 42, 3 at 46; 3 at 135 / 44. Any more grip at 25 to 35 m/s puts its sill on the verge: it needs clearance, or its turn raised only above 35 m/s |
| `jj-sim` `handling_bbki26.rs` entry slide | 20 degrees of slide in 0.61 to 0.70 s for the Cruz, Hawk Dash, Lion (brake) and Hawk Dash, AU Hawk (lift) | Real: protects R138. Speed-grip holds the tail as well as the line. The slide's grip (`entry_grip`) probably must not take the extra downforce |
| `jj-sim` `assist.rs` over-driven corner | Tradie on Some: 45 degrees of slip, 4.7 m off the line | Real: Some's half slide catch no longer holds it. Not looked into |
| `jj-procgen` `arena.rs` `derby_bots_fly_the_jumps_and_land` | 4 crash landings of 17 (45 to 56 degrees) | Two were 1.0 m drops off the crossover at walking pace, two were 7.6 to 7.9 m/s. One chaotic minute; not run at another seed |
| `jj-sim` `bikes_laps.rs` | Postie 1.064 of the median on canyon-leap (limit 1.05) | The fixture that stopped two earlier steering changes; with bots planning faster the Postie's bot falls further behind |
| `jj-sim` `feel.rs` bank | `surface-corner` slips 7.8, 12.1, 25.5, 11.3 against their bands; `authority` car 2 heading 34 against [8, 29] | Bands to re-centre once the handling is settled |
| `jj-sim` `autopilot.rs` `a_faster_autopilot_passes…` | "a clean pass": one hit where none was allowed | Bot plan. Not looked into |
| `jj-wasm-host` `a_race_tells_the_tile…` | "a place won names the car passed" | Bot plan moved the order of events. Not looked into |
| `jj-tools` `balance_cli` | `jj balance --bank` exit 1 | Which envelope was not read |
| `jj-fixture` `every_scenario_in_the_bank_passes` | not read | Likely the feel bank's scenarios again |
| `jj-tools` `feel_cli` | Postie `brush.wall20.lowestShare` 0.0 (min 0.8) | A knife edge, not a trend: 0, 0.63, 0.67, 0.79, 0.83, 0.21, 0.73, 0.84, 0 at `downforce_mps` 39, 40, 41, 42, 43, 44, 46, 50, 56. The 0.85 at 65 is luck; the target should except the Postie until a bike's wall brush is fixed |
| `jj-sim` `arcade.rs` unit test | full stick at 30 m/s is no longer the lateral limit | Restate: it is `yaw_max_deg_s` there now |

Also red and not this change: the bank's bot playtest softlock on seed 27 (release only, br-o8wh). Not run at all:
`jj-wasm-host --features testing` (the mixed-host hash will move), any browser journey, WASM.

## The next attempt

- Raise the turn without raising the grip that holds a slide's tail (or give the entry slide its own grip), then the
  R138 fixture decides it. Consider leaving the turn under 35 m/s where it is: every fixture above but the bots' runs
  at 35 m/s or less, and the owner's complaint is about top speed.
- Keep `yaw_max` and the bot plan as two steps. The bot plan alone (handling untouched) is a 6 % quicker Normal bot
  and can land by itself with `bikes_laps` and the two order fixtures restated.
- Put the carry hand on `jj feel --road` before judging any bend on a real track; fix the slide script first.
- The candidate as a diff is small: 14 numbers above, and in `SpeedPlan` a `downforce_mps` field with
  `k - lateral_grip / downforce_mps²` in place of `k` in `cap`.
