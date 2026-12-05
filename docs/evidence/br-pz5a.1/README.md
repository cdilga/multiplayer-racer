# br-pz5a.1: high-speed steer, every roster car turns hard at top and boost speed

Owner 2026-12-05: "the steering physics be made more fun, it understeers at high speed a lot now". br-bbki.26's
fixtures stop at 35 m/s, so this pass measured each vehicle where the owner actually drives: 30 and 40 m/s, its top
speed (`VehicleProfile::top_speed_mps`) and its boost speed (a full meter from top speed on the flat).

Measured with `crates/jj-sim/tests/handling_pz5a.rs` on the skidpad (`maps/test/skidpad.json`), sim-only (Rapier +
the arcade controller), on eris through RCH, HEAD 79327ff6 plus this change. Not a device, not a browser.

## What was binding

The yaw controller was never the problem: full stick reached 90 % of what it asked for in 0.10-0.17 s at every speed
(Tradie Ute 0.25-0.32 s). The ask itself was:

1. **A fixed lateral cap.** `Arcade::grip_yaw` asked for `min(kinematic, turn_g·g / v, yaw_max)`. Above ~25 m/s the
   `turn_g·g / v` term binds, so the full-stick radius grows with the square of the speed: the Cruz carved 19 m at
   30 m/s, 59 m at top speed and 86 m on boost; the Ute 88 m at top and 125 m on boost. That is the push the owner
   feels.
2. **A dead outer stick at speed (follow-up, not changed).** The eased lock's kinematic turn is far above the lateral
   cap at speed (Cruz at 50 m/s: 192 deg/s vs 51), so the full turn arrived at about 30 % of the stick and the rest of
   the throw did nothing. With downforce it now arrives at about half the stick. Rescaling the stick so the full throw
   maps to the full turn would also need the autopilot's and assists' pure-pursuit stick mapping changed (they invert
   the same bicycle geometry, in `sim.rs`/`autopilot`, outside this helper's files).
3. Not binding: the steer falloff (`steer_falloff_mps`), Rapier tyre friction (off on road-steep ground under the
   arcade controller), the assists (they don't touch full lock), the boost path (`power_push` trims the ask by
   12-15 % at full throttle, as designed), and the air/bank hand-off (the skidpad is flat).

## The fix (data + one controller term)

`arcade.downforce_mps` (new, `crates/jj-sim/src/vehicle/arcade.rs`): the turn full stick asks for and the
line-holding grip both grow by `1 + (v / downforce_mps)²`, as downforce does (grip only; no load on the springs). The
radius now grows far slower than `v²`, low-speed feel is nearly unchanged (aero(20 m/s) is 1.08 at 70 m/s), and grip
keeps pace with the ask so the car still goes where it is pointed. Values: 70 m/s for the Cruz, Hawk Dash and Lion
President; 55 for the Tradie Ute (with `turn_in_s` 0.095 -> 0.08 and `yaw_accel_deg_s2` 600 -> 650 so it meets 0.3 s);
130 for the AU Hawk (at 90 its body touched the road holding a 25 m/s turn in R122's generated-road bank, the same
limit br-bbki.26 hit with `turn_g`); 65 for the two bikes (br-pz5a.2). Hawk Dash / Lion President
`entry_hold_per_s` 9 -> 10.5 keeps their braked corner-entry slide onset under 0.6 s with the extra grip.

## Before / after (full stick, steady over 0.7-1.2 s)

| vehicle | 30 m/s yaw (deg/s) | 40 m/s yaw | top: speed, yaw, radius | boost: speed, yaw, radius | t90 worst (s) |
|---|---|---|---|---|---|
| cruz-missile | 91 -> 108 | 67 -> 88 | 50.5 m/s: 49 -> 75, **59 -> 39 m** | 59.9: 41 -> 71, **86 -> 49 m** | 0.16 -> 0.18 |
| tradie-ute | 51 -> 67 | 38 -> 58 | 47.0: 31 -> 53, **88 -> 50 m** | 55.2: 26 -> 52, **125 -> 61 m** | 0.32 -> 0.25 |
| hawk-dash | 89 -> 105 | 66 -> 88 | 56.5: 44 -> 72, **74 -> 45 m** | 65.8: 37 -> 70, **104 -> 54 m** | 0.17 -> 0.18 |
| lion-president | 89 -> 105 | 66 -> 88 | 56.5: 44 -> 72, **74 -> 45 m** | 65.8: 37 -> 70, **104 -> 54 m** | 0.17 -> 0.18 |
| au-hawk | 78 -> 83 | 58 -> 63 | 47.1: 46 -> 52, **58 -> 52 m** | 55.0: 39 -> 46, **82 -> 69 m** | 0.17 -> 0.17 |
| postie-bike | 38 -> 103 | 29 -> 85 | 44.7 -> 46.9: 26 -> 76, **85 -> 35 m** | 52.4 -> 55.0: 22 -> 73, **127 -> 44 m** | 0.17 -> 0.18 |
| pig-catcher | 36 -> 103 | 28 -> 85 | 49.6: 23 -> 75, **113 -> 38 m** | 62.1: 18 -> 72, **196 -> 50 m** | 0.13 -> 0.17 |

t90 is the time to 90 % of the asked yaw (for the bikes before, the steady yaw: they had no arcade ask). Every row
keeps its speed through the turn (0.99-1.04) and stays flat (up_y >= 0.97, the bikes' lean included).

## A 90-degree corner from top speed (AC2)

Lift-off (throttle 1 -> 0) with full steer from top speed: metres run on along the first heading / across it before the
travel has turned 90 degrees, and the held slide's largest body slip. A brake pulse instead is 2-3 m tighter.

| vehicle | before | after |
|---|---|---|
| cruz-missile | 37 / 31 m, 34 deg | 28 / 24 m, 33 deg |
| tradie-ute | 58 / 43 m, 35 deg | 42 / 35 m, 34 deg |
| hawk-dash, lion-president | 47 / 39 m, 34 deg | 34 / 29 m, 33 deg |
| au-hawk | 39 / 32 m, 34 deg | 36 / 31 m, 33 deg |
| postie-bike | 71 / 53 m, 1 deg (no slide) | 26 / 22 m, 33 deg |
| pig-catcher | 86 / 63 m, 0 deg (no slide) | 28 / 24 m, 34 deg |

## Fixtures

- `crates/jj-sim/tests/handling_pz5a.rs` (new): every roster vehicle at 30, 40, top and boost speed: t90 <= 0.3 s,
  steady >= 90 % of the ask, speed kept >= 0.95, up_y >= 0.9; full-stick radius <= 55 m at top, <= 72 m at boost; lift
  and brake 90-degree corner inside 45 m each way, slip <= 40 deg, never tipping.
- `crates/jj-sim/tests/handling_bbki26.rs`: now covers the bikes too (they are on the arcade controller); a bike's
  up_y floor in the entry slide is 0.85 (its lean), not 0.95; the straight's last 0.2 s is on the throttle so the lift
  is a lift (a light bike held 25 m/s on under 0.3 throttle, so the lift detector never armed).
- `crates/jj-sim/src/vehicle/arcade.rs` unit tests: the ask at 30 m/s includes the downforce; a new test pins the
  downforce doubling and the radius growing slower than `v²`.
- Assists: `assist.rs` all green (novice laps: Some and Lots 0 crashes on all six seeds; the over-driven hairpin:
  Ute on Some 44 deg of slip, envelope 45, was 39).

## Re-baselines needed outside this helper's files (reasons)

- `scenarios/feel/surface-corner.json` (`feel.rs`): the Cruz turns more in this corner, as intended: heading change
  car 0 74.1 (was 68.2-72.4), car 2 106.4 (96.6-102.6), car 3 91.6 (83.1-88.2); car 1 slip 9.08 (9.34-9.92).
- `scenarios/affordances/boost-line.json` (`feel.rs`): the grid car's scripted boost (ticks 1650-2150) carries it into
  the corner at x≈-98 at 48 m/s. It hits the wall there at HEAD too (tick ~1980, 42 m/s, no wreck); with downforce the
  glancing hit at tick ~1998 tears a wheel off, so `Wrecks` is 1. Suggested: end that boost window at ~1940 (before the
  corner), as the scenario's own text says the driver does.
- `crates/jj-sim/tests/climb.rs`: its roster filter is "has an arcade block", which now includes the bikes; the Pig
  Catcher (a dirt bike) climbs 10 m of a 40/45-degree bank in 2.4/2.6 s, the Ute 2.8/3.2 s. R133 asks the Ute to
  out-climb the road cars; suggested: also filter `p.tuning.bike_balance.is_none()`.
