# Steering and feel (br-654o.3): the feel table, what it found, and what did not land

GreenPine, 2026-12-15. Native sim only (eris, release build): no browser, no phone, no person. **No handling changed
in this session**: the game steers as it did at 073db8f5.

## What landed

- `jj feel` (`crates/jj-tools/src/feel.rs`): one command, about 2 s, writes `feel.json` and `feel.md` for every roster
  vehicle. `before/` is the table at 073db8f5's handling.
- `assets/profiles/feel.json`: 26 targets, each with the arcade game it is taken from, and the scripted first-time
  thumb. `jj feel --check` holds every vehicle to them; `crates/jj-tools/tests/feel_cli.rs` runs it in CI. All 26 hold
  today, so they guard what is already good; they are not yet the tuned targets.

## What the table says (before/feel.md has every row)

| | Cruz | Tradie | Hawk Dash | Lion | AU Hawk | Postie | Pig Catcher |
|---|---:|---:|---:|---:|---:|---:|---:|
| top / boost, m/s | 51 / 59 | 47 / 55 | 57 / 65 | 57 / 65 | 47 / 54 | 47 / 54 | 50 / 61 |
| full stick to 90 % of peak yaw at top, s | 0.13 | 0.16 | 0.13 | 0.13 | 0.13 | 0.13 | 0.13 |
| yaw at 20 m/s / top, deg/s | 120 / 75 | 88 / 53 | 115 / 72 | 117 / 72 | 106 / 52 | 121 / 76 | 121 / 74 |
| radius at top / boost, m | 39 / 49 | 50 / 61 | 45 / 54 | 45 / 54 | 51 / 69 | 35 / 44 | 38 / 50 |
| stick that gives 90 % of the turn at top / boost | 0.45 / 0.40 | 0.35 / 0.35 | 0.45 / 0.40 | 0.40 / 0.40 | 0.40 / 0.30 | 0.50 / 0.45 | 0.45 / 0.45 |
| lift-off slide: in, s / peak, deg / out, s | 0.34 / 29 / 0.37 | 0.30 / 32 / 0.41 | 0.39 / 29 / 0.39 | 0.39 / 29 / 0.39 | 0.33 / 30 / 0.46 | 0.33 / 31 / 0.40 | 0.32 / 31 / 0.40 |
| weapon spin: driving again / at 18 m/s, s | 0.98 / 2.0 | 1.0 / 2.1 | 0.98 / 2.0 | 0.98 / 2.0 | 0.99 / 2.1 | 0.91 / 1.6 | 0.91 / 1.5 |
| wall at 10 / 20 / 45 deg, lowest share of 30 m/s | 0.89 / 0.95 / 0.71 | 0.96 / 0.95 / 0.72 | 0.95 / 0.95 / 0.70 | 0.87 / 0.95 / 0.71 | 0.98 / 0.93 / 0.69 | 0.93 / 0.85 / 0.60 | 0.71 / 0.92 / 0.68 |
| rail at 10 / 20 deg, lowest share of 30 m/s | 0.97 / 0.50 | 0.98 / 0.96 | 0.94 / 0.92 | 0.90 / 0.88 | 0.88 / 0.77 | 0.93 / 0.00 | 0.71 / 0.91 |
| nose-on a wall, free in s | 2.5 | 2.7 | 2.6 | 2.6 | 0.7 | 2.7 | 2.4 |
| on its roof, driving in s | 4.0 | 4.2 | 5.0 | 5.0 | 5.0 | 0.8 | 0.7 |
| 1.5 s jump, throttle pinned: settle, s / line off, deg | 0.31 / 10 | 0.24 / 6 | 0.23 / 4 | 0.27 / 14 | 0.28 / 1 | 0.23 / 40 | 0.29 / 59 |
| first-time thumb, 60 m bend from top speed: off line, m / swings after / through of 6 | 25 / 7 / 0 | 5 / 6 / 6 | 31 / 7 / 6 | 31 / 7 / 6 | 10 / 5 / 6 | 21 / 7 / 0 | 22 / 7 / 0 |

Findings, in the order a player meets them:

1. **The top half of the stick does nothing at speed.** At top speed 35 to 50 % of the stick already gives 90 % of the
   turn, 30 to 45 % under boost: the turn is clipped (`grip_yaw`'s `min`), so the stick is twitchy near the middle and
   dead past it. This is the open note on br-pz5a.1.
2. **A first-time thumb tank-slaps a 90-degree bend.** Lifting with a lot of stick starts the corner-entry slide (R138);
   the thumb reverses late, the brake or lift is still held, and the slide starts again the other way. With the entry
   slide off (diagnostic only; Cruz, Tradie and Postie tried) the same thumb gets each through 6 of 6 with 2 to 3.5
   degrees of slip and 3 or 4 swings; with no lift at all, 1 or 2 swings.
3. A straight is fine: 0.5 to 0.8 m of wander, no weave.
4. Turn-in is already quick (0.13 to 0.18 s), slides start and end in under half a second and never overshoot a catch,
   and a weapon's spin agrees with the one-hit fixtures (driving in 1 s, 18 m/s in 2 s).
5. Wall and rail brushes mostly keep their speed. The exceptions: the Postie into a compliant rail at 20 degrees
   spins round and stops (lowest share 0), the Cruz loses half its speed in the same hit, and the Pig Catcher loses
   29 % on a 10-degree brush of either.
6. Bikes land a jump 40 to 59 degrees off their line when the throttle is pinned (the nose-up from throttle carries
   them 0.7 s longer); the Postie landing 20 degrees crooked swaps ends.
7. A car thrown sideways at 25 m/s with no hands on the sticks scrubs to a stop sideways in 1 to 2 s; it never comes
   back onto its line by itself.
8. Cars take 4 to 5 s from roof to driving; bikes under 1 s.
9. Launch (asked in the bead's comment): cars are at 10 to 11 m/s after 1 s and 20 m/s after 2 s; bikes are at
   19 m/s after 1 s. A stopped derby bot at 18 to 20 m/s within a second is a bike, or a car on a wheelie launch.

## The change that is written and measured but not landed

`linear-stick-and-slide-rearm.patch` (applies to 3face2f7):

- the stick becomes a share of the lock the car can use at that speed (`Arcade::usable_lock`), and
  `VehicleProfile::steer_lock` returns the same lock so the autopilot and the assists invert it exactly;
- a caught slide is caught: the held brake or lift does not start the next one, and no entry slide starts for
  `entry_rearm_s` (1.0) after a catch.

Measured with the stick change alone (`linear-stick/feel.md`): half the stick gives 0.49 to 0.50 of the turn at
every speed for every vehicle, full-stick yaw and radius are unchanged, and the first-time thumb's wander on a straight
halves (0.54-0.78 m to 0.30-0.35 m). With the re-arm added the Cruz gets through the bend 6 of 6 (was 0); the Postie
still 0 of 6, and every vehicle still swings 5 to 8 times, so the bend is not fixed.

Why it did not land: four fixtures moved and none was examined (jj-sim, jj-tools, jj-fixture, jj-session, release,
RCH; 56 test results ok, these 4 not):

| fixture | what moved | what it protects |
|---|---|---|
| `jj-sim/tests/assist.rs` over-driven corner | the raw Cruz no longer spins off (19 deg, 17.4 m) | Lots keeps a car on the road where Off loses it |
| `jj-sim/tests/bikes_laps.rs` | Postie 1.052 of the median on canyon-leap (limit 1.05) | br-pz5a.2's own acceptance |
| feel bank `surface-corner` | slip 8.2 and 15.7 deg, under bands [8.8, 9.4] and [15.9, 16.9] | loose ground drifts wider |
| feel bank `boost-line` | progress 459 m (band to 455), lowest up 0.88 (band from 0.9) | a boosted line holds and stays flat |

Not run against it: the procgen bank's lap tests, jj-wasm-host, `jj finish`, `jj balance --bank`, a browser.
A caution for whoever lands it: with a linear stick a half-thumb at top speed turns about half as hard as it does
today, which can read as more push unless the top-speed turn or the phone's curve moves with it.

## Not done

Targets tuned to (only today's good behaviour is asserted); the phone reading its throw and presets from
`feel.json`; input age on the real WebRTC path (50 ms is assumed in the thumb); camera, sound and haptics; any
capture; any preview. br-pz5a.1 and br-pz5a.2 are not closed.
