# br-pz5a.2: two-wheelers drivable and competitive

Owner 2026-12-05: "I want all cars and esp 2 wheelers fixed so they can be competitive and driven ok."

Sim-only evidence (Rapier + the arcade controller), run on eris through RCH, HEAD 79327ff6 plus this change. Not a
device, not a browser. The self-review capture of a bike cornering and landing (AC3) is not part of this helper's work.

## Root cause

The Postie Bike and Pig Catcher had no `tuning.arcade` block, so they steered on Rapier's raycast tyres while every car
had the arcade controller. Rapier's tyres hold about 2 g (`friction_slip` 2.0), the cars' controller 4.6-5.4 g: full
stick at 40 m/s turned a bike 28 deg/s against a car's 58-70, a bike's top-speed arc was 85-113 m, a lift-off never
slid (body slip under 1 degree), and a 6 s full-lock slalom at 35 m/s bled the Postie to 62 % of its speed. The
autopilot plans a car without the arcade block on `assist.json` `autopilot.lateralGrip` (7 m/s²) instead of a share of
its own turn, so bots and idle bikes cornered at a crawl: 12-23 % slower than the field median on every repo track.

## The fix

- Both bikes ship the arcade controller (`assets/profiles/{postie-bike,pig-catcher}.json` `tuning.arcade`): the Hawk's
  rear-drive block with `turn_g` 5.0, `grip_g` 5.8, `yaw_max_deg_s` 130, `yaw_accel_deg_s2` 900, `downforce_mps` 65
  (br-pz5a.1), `roll_damping` 0 (the balance actuator owns a bike's roll) and the new `level_frame: true`.
- `arcade.level_frame` (new, `crates/jj-sim/src/vehicle/arcade.rs`): the controller turns about the vertical through
  the nose's pitch and grips across it, with the body's roll taken out, so a bike leaning into its turn turns flat
  (yaw about its tilted up axis would pitch it) and its grip never pushes it into or off the ground.
- A bike keeps its own (rear) drive on the arcade controller (`crates/jj-sim/src/vehicle/mod.rs`): "every wheel
  drives" is for four-wheelers.
- Lean: `bike_balance.max_lean_rad` 0.2 -> 0.3 (8 -> 13 degrees at full steer, 25 m/s). R122's flat bank
  (jj-procgen `tests/handling.rs`) holds every roster vehicle, bikes included, to 15 degrees of roll; at 0.45 rad the
  bikes leaned 17-20 degrees and failed it. A bigger lean needs that bank to treat a bike's balance lean as lean, not
  roll (outside this helper's files).
- Postie `max_engine_power_w` 60 -> 66 kW (top speed 44.7 -> 46.9 m/s): it was the slowest vehicle on every straight.

## Before / after

Turn (handling_pz5a.rs, skidpad): see docs/evidence/br-pz5a.1/README.md: steady full-stick yaw at 40 m/s 28-29 ->
85 deg/s, top-speed radius 85/113 -> 35/38 m, boost 127/196 -> 44/50 m, 90-degree lift-off corner from top speed
71/86 m -> 26/28 m, with a held 33-degree slide.

Handling (bikes_handling.rs, skidpad):

| bike | lean at full steer, 25 m/s | 6 s full-lock slalom at 35 m/s: lowest up_y, speed kept | 0.9 s jump, steer neutral / full steer held: tier, speed after |
|---|---|---|---|
| postie-bike | 8.4 -> 12.8 deg | 0.99 / 0.62 -> 0.97 / 0.99 | Clean 30.6, Clean 16.2 -> Clean 31.3, Clean 29.9 |
| pig-catcher | 8.2 -> 12.6 deg | 0.99 / 0.82 -> 0.97 / 1.00 | Clean 32.5, Clean 26.0 -> Clean 32.5, Clean 31.3 |

Races (bikes_laps.rs): every roster vehicle, three laps on the autopilot from the grid, each of the repo's race tracks.
Race time over the field's median; no vehicle wrecked, recovered or dropped under up_y 0.94 in any race.

| track | postie-bike | pig-catcher | median (s) |
|---|---|---|---|
| greybox-loop | 1.181 -> 1.002 | 1.156 -> 0.986 | 81.0 -> 76.5 |
| lab/hairpin-cut | 1.228 -> 1.020 | 1.172 -> 0.998 | 72.9 -> 68.7 |
| lab/canyon-leap | 1.202 -> 1.041 | 1.122 -> 0.995 | 109.1 -> 104.2 |
| lab/start-line | 1.191 -> 1.024 | 1.146 -> 1.000 | 93.8 -> 88.4 |

(The median moved because the two bikes are now in the field's fast half; no car's own time changed.) The Tradie
Ute is 16-20 % off the median on every track, before and after: a balance question for the Ute, not the bikes.

Generated tracks (jj-procgen, run read-only against this change): `bikes.rs` (the bike fixture laps every generated
biome upright), `bot_pace.rs` (now includes the bikes: each laps on the autopilot within 15 % of the good driver),
`loops.rs` (every roster vehicle completes every generated loop at its posted speed), `handling.rs` (R122: 459 throws
per vehicle on generated roads, 0 dives, 0 roll-overs; flat bank worst roll 14.0 degrees for both bikes),
`skill_jump.rs`, `landing_collision.rs` and `assists.rs` all pass.

## Fixtures

- `crates/jj-sim/tests/bikes_laps.rs` (new): AC1 on the repo's race tracks (5 % of the median, clean races). The
  bead's "5 seeds of the bank" needs generated maps, which live in jj-procgen (jj-sim can't depend on it); the same
  check belongs in `crates/jj-procgen/tests/` (`jj_procgen::playtest::prepare(seed)` maps, as `bot_pace.rs` does).
  Not written: outside this helper's files.
- `crates/jj-sim/tests/bikes_handling.rs` (new): AC2 lean, slalom and jump-landing envelopes.
- `crates/jj-sim/tests/handling_pz5a.rs` and `handling_bbki26.rs` hold the bikes to the cars' turn-in, high-speed
  steer and corner-entry envelopes.
