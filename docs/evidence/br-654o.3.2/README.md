# The stick steers through its whole travel, and a first-time thumb takes the bend (br-654o.3.2)

BeigeMountain, 2026-12-15. Measured in the native sim on eris (release build, `jj feel`, `after/feel.md`); the tests of
the changed crates ran there too. **Not driven in a browser, on a phone or by a person in this session** (that is
br-654o.3.2.1). "Before" is `docs/evidence/br-654o.3/before` (073db8f5's handling).

## What changed, for a hand on a stick

1. **The stick is a share of the turn the car has at its speed** (`Arcade::grip_yaw`, `Arcade::usable_lock`). Before, it
   was a share of the lock eased with speed and the turn was clipped, so at top speed 35 to 50 % of the stick gave 90 %
   of the turn and the rest did nothing. Full-stick yaw, radius and turn-in time are unchanged.
2. **The phone's default curve is quicker in the middle**: `gentle` goes from dead zone 0.06 and exponent 1.5 to 0.08 and
   1.2. This is the answer to "a linear stick reads as more push": the curve moved, not the car's turn at speed. The
   numbers are one file, `web/shared/src/stick.json`, which the controller imports (`prefs-data.ts`, `sticks.ts`) and
   `jj feel` reads, with the knob's throw (0.42 of the base).
3. **A slide has a side, and only the stick on that side holds it.** Found in a tick-by-tick trace of the Postie: a
   catch took the tail through straight (under the 3 degrees that count as catching) and the reversed stick then
   *held* the same slide, swinging the tail out the other way at about 180 deg/s. That was the tank-slapper.
4. **A correction is not a corner entry**: no entry slide starts with the stick on a side it has not kept to for
   `entry_rearm_s` (1.0 s).
5. **The slide is asked for with a firm stick**: `entry_steer` 0.6 to 0.85 of the stick, and the lift has to come within
   `entry_window_s` 0.2 s of it (was 0.5). Lift or brake with the stick thrown over still slides (R138, br-bbki.26's
   fixture is green); a thumb that winds the stick on and lifts when the bend looks like too much does not.

Bots are not thumbs and were not the subject: the autopilot keeps the stick meaning and slide rules it was tuned on
(`Arcade::pursuit_yaw`, `pursuit_entry_steer` 0.6, `pursuit_entry_window_s` 0.5, `VehicleProfile::eased_lock`), so its
lines, lap times, derby hunting and race lengths are computed exactly as before. Three earlier forms of this change
(bots on the usable lock; bots' sticks converted; bots' gestures split) each moved bot fixtures (Postie 1.053 of the
median, derby hits 67 to 93 a minute against 100, a fork split, `jj finish`); none of those landed.

## Before and after

| | Cruz | Tradie | Hawk Dash | Lion | AU Hawk | Postie | Pig Catcher |
|---|---:|---:|---:|---:|---:|---:|---:|
| stick that gives 90 % of the turn, top / boost: before | 0.45 / 0.40 | 0.35 / 0.35 | 0.45 / 0.40 | 0.40 / 0.40 | 0.40 / 0.30 | 0.50 / 0.45 | 0.45 / 0.45 |
| after (measured in steps of 0.05) | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 |
| the same as thumb travel on the phone, top / boost: before (worked out from the curve) | 0.61 / 0.57 | 0.53 / 0.53 | 0.61 / 0.57 | 0.57 / 0.57 | 0.57 / 0.48 | 0.65 / 0.61 | 0.61 / 0.61 |
| after | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 | 0.95 / 0.95 |
| full-stick yaw at 20 m/s / top, deg/s: before | 120 / 75 | 88 / 53 | 115 / 72 | 117 / 72 | 106 / 52 | 121 / 76 | 121 / 74 |
| after | 120 / 75 | 88 / 53 | 115 / 72 | 117 / 72 | 106 / 52 | 121 / 76 | 121 / 74 |
| half a thumb on the phone at 20 m/s / top / boost, deg/s: before (worked out) | 39 / 49 / 50 | 34 / 41 / 42 | 36 / 49 / 50 | 37 / 49 / 50 | 33 / 39 / 38 | 41 / 48 / 48 | 40 / 48 / 49 |
| after | 46 / 29 / 28 | 34 / 21 / 21 | 44 / 28 / 27 | 44 / 28 / 27 | 40 / 20 / 18 | 47 / 30 / 28 | 47 / 29 / 28 |
| first-time thumb, straight: wander, m: before | 0.54-0.78 across the roster | | | | | | |
| after | 0.42 | 0.34 | 0.51 | 0.51 | 0.34 | 0.40 | 0.42 |
| first-time thumb, 60 m bend from top speed: off line m / swings after / through of 6: before | 25 / 7 / 0 | 5 / 6 / 6 | 31 / 7 / 6 | 31 / 7 / 6 | 10 / 5 / 6 | 21 / 7 / 0 | 22 / 7 / 0 |
| after | 7.8 / 3 / 6 | 8.0 / 2 / 6 | 7.7 / 3 / 6 | 7.7 / 3 / 6 | 7.6 / 2 / 6 | 8.0 / 4 / 6 | 7.6 / 3 / 6 |
| most slip in that bend, deg: before / after | 31 / 3.2 | 32 / 1.9 | 32 / 2.5 | 32 / 2.4 | 32 / 1.9 | 32 / 3.1 | 32 / 1.8 |
| turn-in at top, s; lift-off slide in / out, s; weapon spin, driving again, s | unchanged: 0.13-0.16; 0.30-0.39 / 0.37-0.46; 0.91-1.0 | | | | | | |

**The cost, stated plainly.** Below about 30 m/s half a thumb now turns as hard or harder than before (the Cruz 39 to
46 deg/s at 20 m/s). Flat out and under boost it turns about 60 % as hard (the Cruz 49 to 29 deg/s): the turn that used
to be all there by 60 % of the thumb's travel is now spread over all of it, so the same bend at top speed takes about
three quarters of the thumb where it took half. Full thumb is the same turn as before. If flat-out reads as push at a
half thumb, the knob is the car's turn at speed (`downforce_mps`), which was left alone here because it moves lap times,
bots and balance.

**Held as targets** (`assets/profiles/feel.json`, `jj feel --check`, `crates/jj-tools/tests/feel_cli.rs`, every roster
vehicle): half the stick is 0.45-0.55 of the turn at 20 m/s, top and boost; the stick for 90 % of the turn is at least
0.85 at top and boost and the thumb's at least 0.8; half a thumb at 20 m/s is at least 30 deg/s; a countersteer held on
too long overshoots by at most 8 degrees; the first-time thumb gets through the bend 6 of 6 with at most 8 degrees of
slip, at most 11 m off line and **at most 4 swings after it** (reached: 2 to 3, the Postie 4; without the lift at all
this thumb swings 1 or 2 times, so that is its floor). The 26 earlier targets still hold.

## The fixtures that moved, and what each protects

| fixture | what moved | decision |
|---|---|---|
| `jj-sim/tests/assist.rs` over-driven corner (`scenarios/assist/over-driven.json`) | Off: the Cruz still spins (162 deg, 9.3 m off the line); the Ute slides 37 deg and leaves the road by 7.5 m, no longer a spin | It protects "the same over-driving leaves the road with Off and stays on it with Some and Lots". That holds. The raw cars spun because of the tank-slapper this bead removed, so Off is now held to a full slide off the road (30 deg, 6.5 m) instead of a spin (60 deg). Some and Lots are unchanged. |
| `jj-sim/tests/bikes_laps.rs` (Postie 1.052 on canyon-leap under the saved patch) | nothing, in what landed | The patch made the autopilot plan with the smaller lock, which cost the Postie 1 s in 109. Bots keep their own lock here, so the lap test is as it was (1.041 before). br-pz5a.2's 5 % limit was not loosened. |
| feel bank `surface-corner` | tarmac slip 9.08 to 8.19 deg, dirt 16.4 to 15.75 | Full stick now stands the front wheels at the angle the turn needs (they stood past it where the yaw cap is the limit, 18-22 m/s), so they drag less across their travel. Headings, speeds and the surface order are unchanged; the two bands are re-centred. |
| feel bank `boost-line` (459 m against 455 under the patch) | nothing, in what landed | An autopilot scenario; bots are unchanged. |
| `jj-sim/tests/rails.rs` `give-prevents-spinout` (`scenarios/rails/corners.json`), not in GreenPine's four | a scripted hand at 0.26 of the stick no longer made the 90-degree corner | It protects a rail's give. The script was written as a share of the eased lock; the same wheel angle at 25 m/s is 0.30 of the stick now (-8500 to -9900). |

| `scenarios/roster/mixed-host.json` (the committed state hash, `jj-wasm-host --features testing` and `web/host/tests/roster-wasm.test.mjs`) | the hash | Deliberate: the slide state that is hashed now carries a slide's side and how long the stick has kept to each side, and the seats' cars steer by the new stick. Re-blessed to the native release run's value (088a0e7c…); the WASM build is held to the same value by CI's browser lane, which this session did not run. |

## Downstream runs

On eris, release, in RCH's synced tree: `cargo test --no-fail-fast -p jj-sim -p jj-tools -p jj-fixture -p jj-session
-p jj-procgen -p jj-wasm-host`, and `-p jj-wasm-host --features testing`. That covers the procgen bank's lap tests,
`jj finish` (`finish_cli`: first finish inside its band), `jj balance --bank` (`balance_cli`), the one-hit item
fixtures, the bikes' laps, the derby and fork packs and the assists. The autopilot computes exactly what it did (the
old formula and thresholds, bit for bit), so lap times and race lengths did not move; they were not re-measured as
numbers. `docs/HANDOFF.md` lists what did not run (every browser test, wasm-parity, the workspace matrix).

## Input age

Measured on the real WebRTC path by `web/tests/journeys/fl17-latency.test.mjs` in the CI GPU job on eris (run 30618,
c57d626e: RTX 2080 SUPER, Playwright Chromium, a real host page and a real controller page in one browser, loopback
WebRTC, 302 touches): touch to send p50 0.7 / p99 31.1 ms, network 0.5 / 2.3, main thread to worker 0 / 0.7, worker to
the tick that uses it 6.2 / 9.5. Touch to sim tick is therefore about 7 ms at the median and under 44 ms at p99 (the
stages' p99s added; the journey now reports the joined stage as `touchToTick`). The scripted thumb takes 45 ms (it
assumed 50). Not measured: a phone's digitiser, a phone's browser, Wi-Fi.
