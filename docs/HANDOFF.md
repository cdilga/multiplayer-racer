# Handoff: br-kbxc, the race's automatic recoveries count only pressed ticks (CopperOrchid, 2026-12-17)

Branch `main`. Fix commit **21615cc7**, handed off `batch_pending` with `scripts/beads/close.sh`. Not promoted.

## What changed

- `crates/jj-sim/src/race/mod.rs`: two counters beside `c.slow`. `pressed_slow` counts slow ticks while the driver
  presses (throttle or reverse) after the start. `pressed_no_progress` counts pressed ticks since legal progress last
  rose (after the first gate, not finished, past the hold). Letting go pauses both. Getting up to speed clears
  `pressed_slow`; a progress gain clears `pressed_no_progress`; a respawn or `Race::start` clears both. The auto-recover
  reads `pressed_slow` ≥ `autoAfterS`; the no-progress rule reads `pressed_no_progress` ≥ `noProgressAfterS`
  (`Race::no_progress_ticks` now returns that, so the tile's `missedBackMs` countdown pauses while nobody presses).
  Recover's 1 s and the stuck hint's 3 s still read `c.slow`. Hashed under tag `0x9e` only while either counter is
  non-zero, so free-drive sims (e.g. `roster/mixed-host.json`'s pinned hash) keep their hashes.
- `assets/profiles/race.json` `what` text, the module doc, `docs/learnings/sim.md` (new section), and the
  c02-held-thumb comment (the wait stays: a wreck can still respawn the car).

## Checked

- AC1: new fixture `scenarios/affordances/parked-then-go.json` (parked 8 s after GO, then full throttle): forwardSpeed
  5.6 m/s 0.5 s after the press, recoveries 0. On the old rule it fails (speed 0, recoveries 1).
  New jj-sim tests in `crates/jj-sim/tests/race.rs`: parked 8 s on the grid; stopped 12 s mid-race past gate 1.
- AC2: the existing barrier test still recovers at exactly 6 s; a new test presses 3 s, lets go 4 s, presses again
  and is recovered 3 s later.
- AC3: the no-progress rule is changed the same way; a new test lets go for 3 s part-way through a wrong-way drive
  and the car is put back after 10 s of pressing, not 10 s of clock. The existing wrong-way test is unchanged.
- AC4: via RCH: jj-sim (all), jj-wasm-host with and without `--features testing`, jj-tools (scenario bank incl. the
  new fixture), jj-procgen all pass; clippy `-D warnings` clean on jj-sim and jj-wasm-host. No bank fixture or
  envelope changed.
- **One test changed:** jj-wasm-host `the_first_driven_seat_starts_the_clock_and_scores_though_an_untouched_phone_finished_ahead`,
  Ava's slowed pace 450 → 350. Measured: under the old rule Bo's idle car was respawned at tick 2760 (GO + 18 s, the
  host autopilot's first press) and rolled off at speed, finishing 6 ticks ahead of Ava; without that respawn it is
  2.8 s behind. At 350 it is 3.9 s ahead. The assertions are unchanged.
- c02-held-thumb on eris (SwiftShader, `taskset -c 0-1`, fresh WASM, 21615cc7): 3/3 pass. Steps 1–3 logged no
  respawn in any run. Step 5 (the journey's autopilot racing the car) logged 1 wreck and 2 Recover respawns in
  runs 2 and 3: ordinary racing, not the parked-then-press case. Logs in eris `~/Work/runs/kbxc-c02/`.

## Left

- At the next bead boundary: `scripts/beads/close.sh br-kbxc --finalize --commit 21615cc75` once CI containing it
  is green. The manager promotes.
- Trap from this session: an RCH `cargo run` returned ELF artifacts into the Mac's `target/debug` (RCH-E327, e.g.
  `target/debug/jj`). A local `cargo run -p jj-tools` there may hit "exec format error" until it rebuilds.
- Uncommitted files not mine, left alone: `docs/evidence/P1-A04*`, `docs/evidence/P1-V02/*`,
  `docs/evidence/P1-M-presets/workspace-matrix.txt`.
