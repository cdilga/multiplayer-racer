# Handoff: JN4's stuck car (br-9wre), ProudPrairie, 2026-12-15

Branch `main`. One task, one worker session. The cause and the traps are in `docs/learnings/sim.md`, "Two autopilots
nose to nose were never stuck"; the tables are in `docs/evidence/br-9wre/`.

## What was wrong

- JN4 (`web/tests/journeys/jn4-crashes.test.mjs`) failed "car 2 stayed stuck" in CI 30286 and 30408 and passed in
  30401 and 30424. It reproduced: natively in 11 of 30 starts, and in the browser on eris in 2 of 12 runs at a787938a.
- The state: after the head-on, cars 2 and 3 are nose to nose on the main straight, upright, wheels down. The journey
  hands both to the autopilot. They shove each other up and down at about 1 m/s at full throttle. The autopilot's
  stuck test read the absolute forward speed, so the car going backwards counted as moving and its 3 s count kept
  being thrown away. Free drive starts no race, so the race's own stuck rules (6 s, 10 s) never run there.
- Why only some runs: the journey's page runs live until the journey holds the clock, so each run starts on a
  different tick, and the autopilot's steering noise is keyed on the sim's tick (every 30th). Holding 3 to 13 ticks
  past a multiple of 30 gives the jam. Not load, not the CI slot, not input going missing: every browser row on eris
  equals the native row for its tick.

## What changed, and how it was checked

- `crates/jj-sim/src/autopilot/mod.rs`: on the road the autopilot is stuck when its forward speed is under 1 m/s,
  signed (it never reverses there). The derby hunt, which does reverse, is untouched.
- `crates/jj-wasm-host/src/host/testing.rs`: `jn4s_crashes_leave_nobody_stuck_whatever_tick_the_journey_takes_the_clock_at`
  steps the journey natively through the host from each of the 30 ticks (7 s). `JJ_JN4_TRACE=<tick>` prints one start.
- The journey is unchanged: same steps, assertions and deadlines.
- Native, through RCH on eris: 30 of 30 starts pass (11 of 30 failed before). `cargo test` for jj-sim, jj-fixture,
  jj-procgen, jj-tools (the scenario bank included) and jj-wasm-host (both feature sets) pass; clippy for jj-sim and
  jj-wasm-host (testing) and `cargo fmt --check` pass.
- Browser, eris, Chromium 151 headless on SwiftShader: 20 of 20 in a row with the fix, 5 of them on ticks that were
  stuck before. The fix was not pushed yet, so the wasm packages and `jj` were built on eris from RCH's mirror of the
  working tree. The box was busy with another project's Playwright suites (load 12 to 27), not quiet.

## What is left

- **Not run:** the doc tests of jj-sim, jj-fixture and jj-procgen and jj-sim's wasm32 `rapier_api` test (the first
  test run hit RCH's 30 minute limit in jj-tools; the rest was rerun). No browser file other than JN4. CI runs all.
- **Not verified by a run:** that a round bounds this jam at 6 s through the race's own rule. Read from the code.
- **A trap for other journeys:** any `?test=live` journey starts on a tick it does not choose. JN4 now passes on all
  30; nothing was done to pin the tick, and no other journey was checked for the same dependence.
- **Seen, not looked into:** car 1 ends the drive-away at 0 m/s after 31.6 m in every run, throttle held and nobody
  steering. What it rests against was not read. The journey counts it as driven away (over 8 m).

## State

- Beads: br-9wre handed off `batch_pending` on this commit. From CI 30424 (a787938a, green, 18 of 18 jobs) 12 pending
  beads were finalised and closed: br-tlhn, br-oydg, br-654o.2.1, br-654o.1.2.1, br-654o.2.5, br-654o.2.4, br-1s9h,
  br-bhkz.1, br-bhkz.2, br-bhkz.3, br-bhkz.4, br-8h3u.4. Six stay `batch_pending` because `br` will not close a bead
  with open children: br-654o.2.9, br-654o.1.2, br-bbki.15.4, br-gw74.7, br-twal, br-twal.1 (`close.sh` ticked their
  boxes and recorded the gate before `br close` refused). Close the children first or decide on `--force`.
- CI: this push starts the next batch. Its JN4 result is the first CI run of the fix.
- eris: nothing running. `~/Work/runs/proudprairie-jn4` (817 MB: a cargo target, logs, each run's `browser-run.json`)
  can be deleted; the shell guard refused `rm -rf` over ssh, so it is still there. The clone is clean at a787938a with
  its own wasm packages back in place.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity ProudPrairie, no reservations.
