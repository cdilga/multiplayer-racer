# Handoff: races end on time (br-654o.2.9, br-654o.2.8), AzureFrog, 2026-12-15

Branch `main`. One task, one worker session (cut off once by a rate limit and resumed). The numbers, the causes place
by place and what is not done are in `docs/evidence/br-654o.2.9/README.md`; the owner's rows are the last section of
`docs/evidence/owner-2026-12-14/README.md`.

## What works, and how it was checked

- **`jj finish`** (new, `crates/jj-tools/src/finish.rs`): 12 cars (nine bots, three players' cars on the idle
  autopilot) on the bank's first 30 tracks; per track the length, laps, first finish, round end, every car that did
  not finish and where, every stall. Before (fac942d5): 24 of 30 rounds with every car home, 10 of 360 cars unfinished
  (9 stopped for good), one round 573 s. After: 28 of 30, 4 cars (all still moving when the clock ran out), longest
  round 283 s. Run on eris, release build, straight on the box (RCH kills a `cargo run` at 300 s).
- **The round ends on a clock after the first car** (`race.json` `finishWindow.afterFirstCarExtraS` 30 s on top of the
  window), **a car with no legal progress for 10 s is put back**, and **the third respawn in a row on one anchor carries
  the car to the next gate**. jj-sim `tests/race.rs` (23 pass), jj-tools `tests/finish_cli.rs` (track seeds 4 and 28,
  idle and full pace: every car home), jj-wasm-host `host/tests.rs`.
- **Taken out again:** lifting the autopilot's pace on the run-up to a gap leap (8e7c8c80). It made all 360 cars
  finish, and flipped `bots_pick_up_and_use_items_and_pass_so_skill_decides_the_order` three ways out of three.
- **The phone counts the round down** ("Race ends in N s", "Results in N s" once finished): `Hud.ends_in_s`, state
  minor 6, goldens blessed (`JJ_BLESS=1 cargo test -p jj-protocol goldens`); the TV chip was already there. Seen in
  `finish-feedback.test.mjs` on eris (TV 1080p, one phone 915x412), which passes: `self-review.md`.
- **The two live rooms of 14 Dec were a capture artefact**: `live-room-capture.mjs` counted the sim's 120 ticks a second
  as 60, so its 420 s cap stopped rounds at 210 s of game time, before anyone could finish (fixed: `SIM_HZ`). The
  rounds that really do not end were found by `jj finish` instead (seed 20 and nine stuck cars).
- Run through RCH on eris: `cargo clippy` (jj-sim, jj-tools, jj-wasm-host testing, all targets), `cargo test` for
  jj-sim, jj-tools, jj-fixture, jj-session and jj-wasm-host `--features testing`; jj-protocol tests and `tsc --noEmit`
  on the Mac. RCH takes one job per project at a time (`active_project_exclusion`), and has no `cargo nextest`.

## What is left

- **br-654o.2.9.1** (new, P1): a phone left to the autopilot (pace 0.7) falls into long gaps and loses 20 to 30 s
  before the carry; a respawn anchor before the gap at seed 19 route point 85 gives no run-up that clears it. The bead
  says what was tried and why the skill-order fixture has to be settled first.
- **br-654o.2.9.2** (new, P1, visual): the phones' clock was not seen at phone portrait or in a twelve-car room. Both
  capture rounds were lost (the capture's clock; then stale WASM on eris: run `scripts/build-host-wasm.sh` there
  before any browser run after a Rust change). It carries br-654o.2.9's visual acceptance box.
- **AC "Preview published as the default"** of br-654o.2.9 is CI's: no preview carries this until an image builds from
  this push. Not checked here.
- jj-procgen's bank tests were not run here (the autopilot is unchanged; the race rules they meet are the put-back
  and the carry). First thing to read in the CI run.
- Not seen on a phone, a TV or a GPU; not played by a person.

## State

- Beads: br-654o.2.9 handed off `batch_pending` by `close.sh`; br-654o.2.8 is blocked by it in the tracker and closes
  with it (ruled a capture artefact, with the track's real fault named and fixtures on its seed). br-654o.2.9.1 and
  br-654o.2.9.2 open, unassigned.
- CI: run 30401 (6ef4cc71, this session's first push) was running when the second push went out; nothing read from
  it. 30286 (fb33375c) was red before this work; the repair br-oydg is the manager's. The pushes carry fac942d5.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- eris: `/tmp/azurefrog` (two `jj` binaries and the before/after reports, 25 MiB) and `~/Work/runs/azurefrog-2-9`
  (the capture's stills; its clone's WASM packages are rebuilt at 6ef4cc71). Nothing running. Identity AzureFrog, no reservations.
