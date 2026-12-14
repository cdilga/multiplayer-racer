# Handoff: FL02 and main's red batch (br-tlhn, br-oydg), IndigoMouse, 2026-12-15

Branch `main`. One task, one worker session. The cause, the measurements and the recipe are in `docs/learnings/ci.md`,
"FL02 and the GPU that was not one".

## What was wrong

- FL02 (`web/tests/journeys/fl02-gated-start.test.mjs`) needs a GPU host and skips without one. It decided that from
  `JJ_CHROMIUM_GPU` being set at all. CI sets it to `render` on the eris-browser slots because `nvidia-smi` works in
  their containers, but Chromium there draws WebGL with Mesa llvmpipe (software): the container has NVIDIA's
  libraries and no Vulkan driver manifest. So FL02 ran its 1080p host in software and failed (30244, 30252, 30286,
  30401).
- No product bug at the gate was found. On the RTX 2080 Super, at 920ccba5, the file as it was passed 5 of 5 in 13 s.
  The "dropped" seats in 30286's diagnostics are the idle autopilot (18 s without input), read 30 s after the failure.
- On eris outside the container, Chromium with the GPU flags made no WebGL context at all (two Vulkan drivers, Intel
  and NVIDIA): the host page never reached the Lobby. That is why nobody could reproduce FL02 there, and it is
  gpu.yml's red since 23 Nov.

## What changed, and how it was checked

- `web/tests/journeys/lib/chromium.mjs`: `webglRenderer(browser)` says what the pages draw with and whether it is
  hardware; in the `1` and `render` modes on Linux the launched browsers see only NVIDIA's Vulkan driver when the
  system has its manifest (eris itself; a no-op in the CI image).
- `fl02-gated-start.test.mjs`: the gate reads the renderer. Software skips with the renderer named; hardware runs; on a
  hardware lane (`JJ_CHROMIUM_GPU=1`, `native`) software fails. Steps, assertions and deadlines are untouched (the
  960x540 viewport went: it was only reachable in the case that skips).
- On eris, quiet (no CI job running), edited files from an overlay beside the clone, Chromium 1234 headless:
  host `JJ_CHROMIUM_GPU=1` 5 of 5 and `=render` 1 of 1 on the RTX 2080 Super (13 s each, A Early, B Perfect, C Launch);
  unset skips (SwiftShader); in `jj-ci:d161a07c0df4` with the runner's options `=render` skips (llvmpipe) and `=1` fails
  saying so; the same image given a manifest naming `libEGL_nvidia.so.0` ran FL02 on the RTX and passed 3 of 3.
- Before the change, same box: bare eris 5 of 5 short of the Lobby; real GPU (driver pinned by hand) 5 of 5 pass plus
  one probe run; CI image on llvmpipe 3 of 3 fail as CI did.

## What is left

- **In ci.yml FL02 now skips on every slot** (none draws on a GPU), so a green batch does not show the gated start
  working. It runs for real in gpu.yml (`gpu` runner, eris host) on each push while eris is on. Not seen yet: the first
  gpu.yml run with this commit. gpu.yml may have other reds once its pages load again; none was looked at.
- **Owner or next CI session:** give the eris-browser containers the GPU (the manifest recipe is in the learnings and
  `docs/infra/ci-runners.md`). FL02 then runs on those slots by itself. It moves every eris slot target off llvmpipe,
  so judge it on a batch of its own; FL02 under a loaded batch on the real GPU was not tried.
- **Not looked into:** the 3 s main-thread task before GO on llvmpipe (absent on the RTX). A weak-GPU host may hitch
  there. No bead filed.
- br-tlhn AC3 ("on a GPU on every batch that selects it") rests on gpu.yml; a `browser-gpu` label for ci.yml is the
  owner's (IcyWolf's list in the learnings).
- JN4, C06 and the jj-input-helper WouldBlock test of 30286 are intermittent and were not touched.

## State

- Beads: br-tlhn and br-oydg handed off `batch_pending` by `close.sh` on this commit.
- CI: 30408 (920ccba5) was running when this was pushed; its FL02 result predates the fix. Nothing was finalised.
- eris: nothing running. `/tmp/indigomouse` (probe scripts, 60 KiB) and `~/Work/runs/indigomouse-fl02` (logs, probe
  dumps, the overlay) can be deleted. The clone is clean at 920ccba5.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity IndigoMouse, no reservations.
