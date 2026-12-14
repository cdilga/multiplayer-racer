# Handoff: CI repair on `main` (br-oydg), IcyWolf, 2026-12-14

Branch `main`. Commits aba4d58c, 967a8d99, 8ca7db10 (first push) and the 30252 fixes with this handoff (second push). The full table of 30187, 30225 and 30244, job by
job, is the last section of `docs/learnings/ci.md`.

## What was wrong

- **triton was busy with something else.** 28 `simpleFoam` ranks and a `ccx` (another project, `/mnt/unit/fanlab`, started
  over ssh) held its 20 cores: load 40, a new process got 0.5 of a core. Every slot there ran at 1.7 to 3.6 times its
  learned time and the timing-bound journeys timed out (30187: 9 slots, 15 targets, all class a). The turn gate also let a
  slot run after 25 minutes without a turn, and triton-ci (capacity 8) takes 7 of the 11 slots whatever its host is doing.
- **TrueNAS crashed the compiler three times today** (30173 image, 30225 build, 30225 rust-test 3). The build's crash is
  why all eleven slots of 30225 failed ("nothing to test"). `image` does not depend on `build`, so previews kept coming.
- **Two real reds from today's features, both in tests:** round-screens' per-tile HUD expected "Lap 3/3" where
  br-654o.2.4 (a8236409) now says "Final lap" (fixed); FL02's wait for launch callouts was satisfied by item callouts
  (fd910701 put them in the same log) (fixed).
- rust-lint's yanked crates (30187) were fixed in e90867bc: lint is green in 30225 and 30244.

## What changed, and how it was checked

- `scripts/ci/run-slot.mjs`: the run's targets are one queue (a claim is the first upload of `c<index>` to the generic
  package `jj-ci-claims/<run id>`; Gitea answers 409 to the rest). A slot takes its own targets first, then the longest
  untaken, and only while a new process on its host gets 0.9 of a core (`slot-fit:` lines). A busy host's slots wait and
  leave when the queue is empty. A rerun of one job runs again what it took. Checked: `scripts/ci/run-slot.test.mjs` (7
  pass on eris, with flock; 5 on the Mac) and three slots racing four targets on the real store (each ran once).
- `scripts/ci/carry.mjs`: a target is proven by a pass line in any slot's log. Checked only by running `plan.mjs`.
- `scripts/ci/cargo-memory.sh`: a cargo command whose compiler crashed runs once more (build-web, rust-test, rust-lint);
  the image's server build retries once. Checked with a stand-in cargo under `set -euo pipefail` on bash 5.0 and 5.3.
- `.gitea/workflows/ci.yml`: browser `timeout-minutes` 40 to 120 (a waiting slot stays for the batch).
- Not run before the push: the two edited browser tests (the Mac is the owner's, eris was running the batch).

## What is left

- **30252 (8ca7db10), the first batch with the queue, was red on five jobs**; rust, build and image were green, and eris
  and TrueNAS ran 237 of the 270 targets while triton's slots waited. Fixed in the second push: `checks` (this repair's own
  tests joined the real run's queue: they now drop the run id and tokens) and the share needed, 0.8 to 0.9 (triton's
  targets taken at 0.81 to 0.94 ran at 2 to 2.6 times; r-foldable-host timed out). Not fixed: FL02 (P0 br-tlhn), and two
  single failures not reproduced: c13-one-join carrier drop on eris, g07-remove-player lobby (`performance-stall`) on
  TrueNAS. The second batch's verdict is in the manager's thread; there was no third push.
- **FL02 is open (P0 br-tlhn).** In 30244 and 30252 on an eris GPU slot (not starved) only the early snapper's launch was
  recorded; phones B and C sent their action and got no outcome. It skips without a GPU. Not reproduced by hand.
  Run it on a quiet eris: `JJ_CHROMIUM_GPU=1 node --test web/tests/journeys/fl02-gated-start.test.mjs` at e8571b40 and at
  HEAD; if only HEAD fails, bisect a8236409..587fc4df (the phone's countdown banner and `RaceCall` handling).
- **The 0.9 threshold** stands on 30252 alone; read `slot-fit:` against `slot-timing` in the next batches.
- **gpu.yml** is still red (since 23 Nov), not touched.
- `batch_pending` beads (16) close only on a green batch that contains them: `br list --status batch_pending`.

## For the owner (runner and host changes, none made here)

1. triton: the solver runs and CI cannot both have its 20 cores. With the queue a busy triton slows a batch instead of
   failing it. `triton-ci` `capacity: 8` back to `4` (`~/.config/triton-ci-runner/config.yaml`): a waiting slot holds a seat.
2. `eris-browser`: `capacity: 2` to `4`, and a label of its own (`browser-gpu`) so GPU-only journeys such as FL02 can be
   sent there (`~/.local/share/eris-browser-runner/config.yaml`, restart `eris-browser-runner.service`).
3. TrueNAS: find why rustc and LLVM fault there (`dmesg`: a general protection fault in libLLVM at 04:30Z, a rustc
   segfault at 06:54Z; no EDAC driver loaded). Until then the rerun hides one crash per cargo command, not the cause.

## State

- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- eris: `/tmp/icywolf-slot`, `/tmp/icywolf-fake` (a few KiB); triton: `/tmp/icywolf-fake`. Earlier sessions' `~/Work/runs/mh1`,
  `mh2` and `/tmp/mh-scan` on eris are still there (the shell guard refuses recursive deletes).
- The test package version `jj-ci-claims/0-test` and `/1` were deleted; each run now leaves `jj-ci-claims/<run id>`
  (slot 1 prunes those more than 30 runs old).
- br-oydg (the repair) is claimed by IcyWolf and still open: the next agent takes it over (pickup returns it on a red batch).
- Agent Mail identity IcyWolf; no reservations held. Nothing of this session is left running.
