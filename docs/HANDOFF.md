# Handoff: CI triage of the red batches on main (br-cjko, br-620t), SilverCitadel, 2026-12-15

Branch `main`. One task, one worker session. The table, the measurements and the traps are in `docs/learnings/ci.md`,
"Four red batches were triton under another project's solver, and the gate measured the wrong thing".

## What was making the batches red

- **triton under another project's solver** (load 33 to 41 on 20 hardware threads, not ours to stop): 8 of the 17
  failed targets in 30459 to 30535, each at 1.8 to 7 times its learned seconds on a wait or limit that ran out, each
  green on another runner. Every CI container there shares half the host; one new thread got 0.99 of a core, twelve got
  0.33 each, no hardware thread was idle. The slot gate measured five threads and read 0.90 to 0.94.
- **Tests and pages, already fixed by LilacCedar and DustyGrove:** race-calls, owner-lobby-settings, round-screens (two).
- **One game fault, fixed here:** Retry on "No track this time" lost the screen on a fast host (m08a on an eris slot).
- **Unknown, 2:** worker.test's two hashes (once), c13 carrier drop on eris slots (twice: br-cjko.2).
- **30539 (f2067368) is green**, the first since 30452: its three carried targets landed on eris and TrueNAS.

## What changed (this push)

- `scripts/ci/run-slot.mjs`: a slot takes a target only with 4 hardware threads idle on its host (then 0.9 of a core as
  before); prints `slot-host:` (idle threads, CPU pressure, its own cores) for failures and long targets; a failure
  on a host with under one idle thread is `STARVED`, goes back to the queue, and a slot with spare CPU gives the
  verdict; if none can, the slot ends `::error::RUNNER STARVED, not a test failure`. Tests: `run-slot.test.mjs` (11).
- `scripts/ci/pickup.py`: a batch red for starved runners alone answers `runner_starved`, with no repair bead.
- `web/host/src/worker/core.ts`: main's answer to a preparation always gets a room view back (the Retry fault).
- `web/tests/journeys/fl03-feel-lab.test.mjs`: the "cars keep moving" message names the room's phase when they are not.
  No assertion, wait or limit changed anywhere.

## How it was checked

- `run-slot.test.mjs` 11 of 11 on eris (node 26, flock); the two pickup tests in `scripts/agents/test_workflow.py`;
  `tsc --noEmit` (web) on the Mac.
- In `jj-ci:d161a07c0df4` on eris, through the new `run-slot.mjs`, the CI build of cf00a6cc with the edited files laid
  over it: fl03 1080p unheld 101 s (6.8 cores mean, 9.1 at most), held to 2 cores 297 s pass, to 1.5 cores timed out
  at 300 s; the bare fl03 race ends about 300 s after its start and the car then reads 0 m/s in Intermission;
  m08a with `JJ_CHROMIUM_GPU=render` failed before the fix (184 s) and passed 2 of 2 after, SwiftShader 1 of 1.
- triton: read-only probes at 03:12 to 03:16Z (one-second spins of 1 to 20 threads in a `jj-ci` container and in
  the ssh session, `/proc/stat`, `/proc/pressure/cpu`, the cgroup weights).

## What is left

- **This push's batch is the first with the new gate and runs every suite** (a `scripts/ci/` change). Read it with
  `python3 scripts/ci/pickup.py`; in the logs `slot-host:` and `slot-verdict:` say what each slot met. Not yet seen in
  a real batch: the give-back through Gitea's package store (names `x<i>.<n>`, `c<i>.2`, `p<i>`, `f<i>`).
- With triton under the solver its eight seats take nothing: the batch rides on eris (2 seats) and TrueNAS.
- br-cjko.2 (c13 carrier drop, P1, open). br-cjko.1 (the NaN) still open for the manager.
- Not run: any Rust (none changed), the workspace matrix, WebKit, fl03 or r09-reel on a triton slot.
- For the owner, exactly: (1) triton: the solver and CI apart, or the solver on part of the host; (2) `eris-browser`
  `capacity: 2` to `4`; (3) `triton-ci` `capacity: 8` to `4`. Reasons and numbers in the learnings section.

## State

- Beads: br-620t and br-cjko handed off `batch_pending` on this push. LilacCedar's br-cjko handoff (9178bb2a) is
  inside the green 30539.
- eris, mine: `~/Work/runs/silvercitadel` (the probes' scripts and the runs' logs, 268 KB, kept as the evidence;
  deletable). The container `sc-fl03` and its volume are removed. eris's clone is clean at f2067368.
- eris, others', left as found: `~/Work/runs/dustygrove*`, `/tmp/rch-broken-dustygrove`. RCH's cargo cache on eris was
  not touched (no Rust was needed).
- triton: nothing left (the probes ran from stdin and wrote nothing).
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity SilverCitadel; no file reservations taken (one worker session, the manager's brief).
