# Handoff: the steering change is on main (br-654o.3.2), BeigeMountain, 2026-12-15

Branch `main`. One task, one worker session. Numbers and decisions: `docs/evidence/br-654o.3.2/README.md`.
**Sim only: nothing here was driven in a browser, on a phone or by a person.** That is br-654o.3.2.1.

## What landed (95b1ddef, then the docs commit)

- A hand's stick is a share of the turn the car has at its speed (`Arcade::grip_yaw` on `usable_lock`). Stick for 90 %
  of the turn at top and boost: 0.30-0.50 before, 0.95 now. Full-stick yaw, radius and turn-in unchanged.
- A slide has a side and only the stick on that side holds it; no entry slide on a side the stick has not kept to for
  `entry_rearm_s` (1.0); the slide is asked for with `entry_steer` 0.85 inside `entry_window_s` 0.2 of the lift.
- The scripted first-time thumb: straight 0.34-0.51 m of wander; the 60 m bend from top speed 6 of 6 on every vehicle
  (three were 0 of 6), 2-4 swings after it (5-7), slip under 3.2 deg (31), 7.6-8.0 m off line (5-31).
- The phone's default curve is 0.08 / 1.2 (was 0.06 / 1.5). Throw and presets are `web/shared/src/stick.json`, read by
  the controller (`prefs-data.ts`, `sticks.ts`) and by `jj feel`.
- 13 new targets in `assets/profiles/feel.json` (39 in all), held by `crates/jj-tools/tests/feel_cli.rs`.
- Bots are untouched on purpose: `Controls.pursuit` sends the autopilot through `Arcade::pursuit_yaw` (the old formula)
  and its own slide thresholds (`pursuit_entry_steer` 0.6, `pursuit_entry_window_s` 0.5). `docs/learnings/sim.md` says
  what flipped when they were moved.
- `web/tests/journeys/lib/latency.mjs` reports `touchToTick`.

## The cost the owner should hear

Flat out and under boost half a thumb turns about 60 % as hard as before (the Cruz 29 deg/s, was 49); below about
30 m/s it turns as hard or harder. Full thumb is the same. The knob if that reads as push is `downforce_mps` (the car's
turn at speed), left alone because it moves lap times, bots and balance.

## How it was checked

- eris, release, RCH's synced tree: `cargo test --no-fail-fast -p jj-sim -p jj-tools -p jj-fixture -p jj-session
  -p jj-procgen -p jj-wasm-host`: 104 test binaries ok, 1 not: the procgen bot playtest flags seed 27 a softlock in its
  100-seed release sample (CI's debug build samples 12 and never runs it). The same row, to the digit, at c57d626e
  before this change (a release run from `git archive` on eris): it is not from this bead. Filed as a bug bead.
- `cargo test -p jj-wasm-host --features testing` green after `scenarios/roster/mixed-host.json`'s committed hash was
  re-blessed (deliberate: the hashed slide state changed). CI's roster-wasm browser test holds WASM to it: not run here.
- That run covers the procgen bank's lap tests, `finish_cli` (`jj finish`), `balance_cli` (`jj balance --bank`), the
  one-hit item fixtures, bikes_laps (the Postie inside 5 % again), the derby and fork packs, assists, handling_bbki26.
  Bots compute exactly what they did, so lap times and race lengths did not move; they were not re-measured as numbers.
- `cargo clippy -p jj-sim -p jj-tools --all-targets -- -D warnings` clean; `cargo fmt`; `tsc --noEmit` in `web/` clean.
- Fixtures re-stated with a reason each (the evidence README's table): assist over-driven, surface-corner, rails corner.

## What is left

- **br-654o.3.2.1 (P0, visual)**: the real host and phone path on eris with a scripted thumb, captures of the bend
  before (`v02-c57d626e`) and after, self-review, the preview named in the owner's rows, `touchToTick` read off the CI
  GPU job and put in `feel.json` (45 ms now: the stages' p99s from run 30618 added up), br-pz5a.1 and br-pz5a.2 closed.
- Not run: any browser test (CI's web and e2e lanes are the first to see the controller's JSON import and the new
  curve; a journey that steers a phone to a set stick fraction may move), wasm-parity, the workspace matrix.
- Bots still tank-slap by the old rules; moving them to the hand's rules needs the derby, fork and finish packs retuned.
- br-654o.3.3 (rails, landings, roof), br-654o.3.4 (camera, sound, haptics), br-654o.3.1 (cliff camera): untouched.

## State

- br-654o.3.2: handed to CI with `close.sh` (acceptance narrowed to what landed; the rest moved verbatim to .3.2.1,
  the `visual` label with it). CI run 30616 on c57d626e was green before the push.
- eris, mine: `~/Work/runs/beigemountain` (sweep roots, logs, `src-head` and `target-head` from the baseline check).
  All deletable. Nothing of mine is running.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
