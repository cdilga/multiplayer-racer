# High-speed understeer (br-654o.3.6): measured, a candidate tried, **not landed**

CoralBasin, 2026-12-16. Native sim on eris (release, RCH's synced tree, eris at load 7 to 39 of 12 threads). No
browser, no phone, no person. **The game steers exactly as it did at 7068e0b9.** What landed is the measuring tool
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
