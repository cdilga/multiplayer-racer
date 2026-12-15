# Handoff: steering and feel, first session (br-654o.3), GreenPine, 2026-12-15

Branch `main`. One task, one worker session. Everything measured is in `docs/evidence/br-654o.3/README.md`.
**No handling changed: the game steers as it did at 073db8f5.** The session ran out of context budget before the
handling change could be examined, so it is a patch, not a commit.

## What landed

- `jj feel [--vehicles a,b] [--out dir] [--print] [--check]` (`crates/jj-tools/src/feel.rs`): the feel table for every
  roster vehicle in about 2 s. Turn-in, yaw and radius at 10, 20, 30 m/s, top and boost, how much of the turn each
  part of the stick gives, the lift-off slide, a weapon's spin (the one-hit fixtures' set-up), sideways, rail and wall
  brushes, nose-on, roof, a 1.5 s jump, and a scripted noisy first-time thumb through the phone's curve and the
  host's steer profile. It reads `assets/profiles/feel.json` from the checkout, so a tuning edit needs no rebuild.
- `assets/profiles/feel.json`: the thumb's numbers and 26 targets with their references. All hold today.
- `crates/jj-tools/tests/feel_cli.rs`: `jj feel --check` in CI, a row per roster vehicle.
- `docs/evidence/br-654o.3/before/`: the table at 073db8f5's handling (AC1's "before").

## How it was checked

- eris, release, through RCH: `cargo clippy -p jj-tools --all-targets -- -D warnings` clean; `cargo test -p jj-tools
  --test feel_cli --test sim_cli` green at this tree. The workspace matrix, WASM and the browser lanes were not run.

## The patch (`docs/evidence/br-654o.3/linear-stick-and-slide-rearm.patch`, applies to 3face2f7)

- The stick is a share of the lock the car can use at that speed (`Arcade::usable_lock`; `VehicleProfile::steer_lock`
  returns it, so bots and assists invert it). Today 35 to 50 % of the stick gives 90 % of the turn at top speed.
- A caught slide does not restart under a held brake or lift, nor for `entry_rearm_s` (1.0 s) after.
- Measured: half stick = 0.49-0.50 of the turn at every speed; full-stick numbers unchanged; the thumb's straight-line
  wander halves. The thumb's 90-degree bend is still not fixed (5-8 swings; Postie 0 of 6 through).
- **Four fixtures moved under it, none examined** (jj-sim, jj-tools, jj-fixture, jj-session; 56 results ok): assist.rs
  over-driven corner (raw Cruz no longer spins off), bikes_laps.rs (Postie 1.052 of the median on canyon-leap), feel
  bank `surface-corner` and `boost-line`. Not run: procgen bank laps, jj-wasm-host, `jj finish`, `jj balance --bank`.
- Caution: with a linear stick a half-thumb at top speed turns about half as hard as today.

## What is left (all of br-654o.3 but AC1's command)

- **br-654o.3.2 (P0)**: land the patch after examining the four fixtures, tune to targets, the thumb's bend, the
  phone's throw and presets read from `feel.json` (sticks.ts and prefs-data.ts still hold their own copies), input
  age on the real WebRTC path (the thumb assumes 50 ms), drive it on eris, captures, self-review, preview.
- **br-654o.3.3 (P1)**: Postie into a rail at 20 degrees stops dead; bikes land 40-59 degrees off line on the
  throttle; a sideways car with no hands scrubs to a stop; cars take 4-5 s from roof to driving.
- **br-654o.3.4 (P1)**: camera, sound and haptics for boost, slide, landing and being hit. Not started.
- br-pz5a.1 and br-pz5a.2 are still open; br-654o.3.1 (cliff camera) untouched.

## Traps met

- The shell guard refuses a Python heredoc that carries Rust text, and any redirect to a `$VAR` path: use Edit/Write
  and literal paths. `ssh eris` was refused on the LAN part-way through; `ssh eris-remote` worked.
- A sweep without rebuilding: run the built `jj feel` from a scratch root holding jq-edited copies of
  `web/shared/src/roster.json` and `assets/profiles/`.

## State

- Commits: 3face2f7 (the tool and the before table), then this one (targets, CI test, evidence, patch, handoff, beads).
- br-654o.3 is open and unassigned again, with a comment; nothing was closed, so `close.sh` was not run.
- CI: run 30604 (073db8f5) finished green before this push; no repair bead. Identity GreenPine, no reservations.
- eris, mine, not removed (the shell guard refuses a recursive delete over ssh): `~/Work/runs/greenpine` (small:
  the `before` and `s1` tables, scratch roots `root-e1..e4` and `root-f1..f4`, `sweep.sh`). All deletable. RCH's synced
  tree holds this session's build. Nothing of mine is running anywhere.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
