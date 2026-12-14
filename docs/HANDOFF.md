# Handoff: CI repair on `main` (br-oydg), IcyWolf, 2026-12-14

Branch `main`. Two pushes: 8ca7db10 (aba4d58c, 967a8d99) and 0f57dc76. This file's last edit is a local commit, not
pushed (Gitea was down). The table of 30187, 30225, 30244 and 30252, job by job, ends `docs/learnings/ci.md`.

## The verdict: there is none for the second push

- **Gitea has been down since TrueNAS stopped dead at 09:37Z** (19:37 local; its log ends mid-line with no shutdown, it
  booted at 19:39). Run 30274 (0f57dc76) had started minutes before and shows `in_progress`. Since the boot the `gitea`
  container restarts in a loop (192 times by 11:28Z): nothing listens on its Postgres, `192.168.11.12:55432`.
  `truenas-ci-runner` loops with it. Nothing here was touched: the owner brings Gitea's database back.
- **30252 (8ca7db10), the first batch with the queue, was red on five jobs.** rust-lint, rust-test 1 to 3, build and image
  were green. eris and TrueNAS ran 237 of the 270 targets while triton's slots waited or took 33.
- No `batch_pending` bead was closed (16 wait): no green batch contains them.

## What was wrong before, and what changed

- **triton was busy with another project** (28 `simpleFoam` ranks and a `ccx` from `/mnt/unit/fanlab`, load 40; a new
  process got 0.5 of a core). Its slots ran at 1.7 to 3.6 times their learned time (30187: 9 slots, 15 targets, class a).
  The turn gate let a slot run after 25 minutes, and triton-ci (capacity 8) takes 7 of the 11 slots regardless.
- **Now the slots share one queue** (`scripts/ci/run-slot.mjs`): a target is claimed by the first upload of `c<index>` to
  the package `jj-ci-claims/<run id>`; a slot takes its own targets, then the longest untaken, only while a new process
  on its host gets 0.9 of a core (`slot-fit:` lines); a rerun of a job runs again what it took. `carry.mjs` reads a pass
  from any slot's log. Browser `timeout-minutes` is 120. Checked: `run-slot.test.mjs` (7 pass on eris), three slots
  racing on the real store, and 30252 itself.
- **TrueNAS crashed the compiler three times** (30173 image, 30225 build, which failed all eleven slots, 30225 rust-test
  3). `scripts/ci/cargo-memory.sh` reruns once a cargo command whose compiler crashed; the image's server build retries.
- **Two tests behind today's features, fixed:** round-screens expected "Lap 3/3" where br-654o.2.4 (a8236409) says "Final
  lap" (passed in 30252); FL02's wait was satisfied by item callouts (fd910701).
- **Second push:** `checks` was red in 30252 on this repair's own tests (they joined the real run's queue with a token
  that cannot write: they now drop the run id and tokens), and the share went 0.8 to 0.9 (triton's targets taken at 0.81
  to 0.94 ran at 2 to 2.6 times; r-foldable-host timed out). Neither has run in CI.

## What is left

- **Read 30274 when Gitea is back** (it will be cancelled or failed: its TrueNAS jobs died). If the run is stuck
  `in_progress` it holds the branch's queue: cancel it in the web UI, then dispatch with `scripts/ci/run.sh`.
- **FL02, P0 br-tlhn.** On an eris GPU slot, not starved, in 30244 and 30252: only the early snapper's launch is
  recorded; phones B and C sent their action and got no outcome. It skips without a GPU. Not reproduced by hand.
- **Not classified, seen once in 30252, not reproduced:** c13-one-join carrier drop (eris), g07-remove-player lobby
  paused by `performance-stall` (TrueNAS).
- The 0.9 threshold stands on 30252 alone. gpu.yml is still red (since 23 Nov), not touched.

## For the owner (none of it done here)

1. TrueNAS: Gitea's Postgres on port 55432 did not come back after the crash at 09:37Z. Then find why the host faults:
   a libLLVM general protection fault 04:30Z, a rustc segfault 06:54Z, then the dead stop. No EDAC driver is loaded.
2. triton: the solver runs and CI cannot both have 20 cores; the queue makes a busy triton slow a batch, not fail it.
   `triton-ci` `capacity: 8` back to `4` (`~/.config/triton-ci-runner/config.yaml`).
3. `eris-browser`: `capacity: 2` to `4` and a label of its own (`browser-gpu`), so FL02 can be sent to a GPU every time.

## State

- br-oydg is handed back (`rework`, unassigned); pickup gives it to the next agent. Identity IcyWolf, no reservations.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Left behind: eris `/tmp/icywolf-slot`, `/tmp/icywolf-fake`; triton `/tmp/icywolf-fake` (a few KiB). Nothing running.
