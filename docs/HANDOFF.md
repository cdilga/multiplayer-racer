# Handoff: CI repair for batches 30459 and 30479 (br-cjko), LilacCedar, 2026-12-15

Branch `main`. One task, one worker session. Causes, counts and traps: `docs/learnings/ci.md`, "30459 and 30479: the
fork work's two red batches were tests meeting a fast slot". The fork and missed-gate work itself (br-654o.2.3,
br-654o.2.6): `docs/evidence/br-654o.2.3/self-review.md`, `docs/evidence/br-654o.2.6/self-review.md`.

## What was wrong

Nothing in the product. Nine targets failed across the two batches; none is on a path the fork work changed.

- **race-calls** and the **Chromium lobby journey** failed in both: test-side races that a fast eris slot shows and
  triton hides. The slots share one queue, so these two files ran on triton in the green 30452 and on eris after it.
- **worker.test AC4** and the **round-screens results NaN** (eris, once each): not reproduced.
- **fl13, JN6, g01, fl03 1080p** (triton, once each): a starved host. Another project's OpenFOAM and FEM jobs had
  triton at load 24 to 36 on 20 cores.

## What changed (tests only)

- `web/tests/journeys/race-calls.test.mjs`: waits for FINAL LAP to go up on the tile, then counts it (still exactly
  one). The tile shows one call at a time; FINAL LAP waits out a lead call (2.6 s of wall time).
- `web/tests/journeys/owner-lobby-settings.test.mjs`: each try of the phone's resize leaves fullscreen first if the
  document is in it by then, and a failure says what the document reported at each try.
- `web/host/tests/harness.ts`: the worker starts held, takes the whole script, then is let go.

## How it was checked

At 3d06922b in `jj-ci:d161a07c0df4` on eris with the runner's options and `JJ_CHROMIUM_GPU=render` (llvmpipe), edited
files laid over the clone's:

- race-calls: unedited 3 of 3 failed (eris, outside the container); edited 8 of 8 passed.
- lobby (Chromium): unedited 1 of 2 failed; edited 12 of 12 passed, 3 of them needing the third try.
- worker.test (whole file): old harness 4 of 4, new harness 8 of 8.
- round-screens against a fresh build: the results test alone 6 of 6, the whole file 3 of 3.
- jn6-jn7, g01-results-stable, fl13-buttons: 3 of 3 each. fl03 1920x1080: 3 of 3 on eris outside the
  container on SwiftShader (in the image its last step cannot run eris's `jj` binary: GLIBC).
- `tsc --noEmit` (web) passes. No Rust, sim, host or controller source changed.

## What is left

- **br-cjko.1 (new, P2):** the round-screens NaN, with what was ruled out.
- AC4's cause in 30479 is read from the code, not shown. If it fails again with the held start, the sim's determinism
  under a starved snapshot pool is the next suspect, not the harness.
- Not run: the workspace matrix, WebKit, any file not named above. This push's batch runs them.
- For the owner (not changed here): other projects' compute on triton starves `triton-ci` slots; the slot gate cannot
  see it. eris's LAN sshd refused connections all session (`ERIS_HOST=eris-remote` worked).

## State

- Beads: br-cjko handed off `batch_pending` on this push. br-654o.2.3 and br-654o.2.6 stay `batch_pending`: no green
  run contains them yet. Preview `v02-3d06922b` is live (`/version`, `/healthz`, `/host` answered 200).
- eris: nothing running. Left behind: `~/Work/runs/lilaccedar-ci` (287 MB: `src`, a copy of the clone's sources with the
  edited harness; `dist`, a web build; `ov`, the edited journeys; the run logs), because the shell guard refused the
  recursive delete. All of it can be deleted. The clone is clean at 3d06922b; its
  `web/dist` is still the build of 15 Nov (not mine, not touched) and `web/dist-test` holds this session's test builds.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity LilacCedar, no reservations.
