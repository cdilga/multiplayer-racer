# Handoff: the churn journey's 900 s hang was the host page falling behind for good on a slow host (br-n4ib), MaroonShore, 2026-12-16

Branch `main`. One task, one worker session. The cause, the measurements and the traps are in `docs/learnings/ci.md`
(the last section). Follow-up bead: br-jod4 (the tile HUD's repaint cost).

## What was found

- `g02-churn-32` ran 900 s with no state dump in CI 30892, 30894 and 30912, each time on a truenas-ci slot. It is the
  game, and it is older than 02fbdc2a: the last green commit (c6b08c13) does the same on a starved host. The journey
  had gone to eris-browser (GPU) or triton-ci since 30554 (14 Dec); 30892 was its first run on a slow software slot.
- The host draws in `requestAnimationFrame`, which the browser runs ahead of the page's other work. When frames take
  longer than the display's interval the page goes from frame to frame, and what the sim worker and the phones sent is
  handled only in the gaps. With 32 cars on a software-drawn TV (about a frame a second and slower) it never catches
  up: frames keep coming, room views, events, controller input and a test's calls wait longer and longer.
- CI 30920 (64ad25de, the head this work started from) finished green: the journey passed on truenas-ci in 94 s,
  3.2 times its learned time. Nothing else was red in it.

## What was changed

- `web/host/src/render/world.ts` `start`: a frame is drawn only after everything queued when the last one was drawn
  has run (two message hops per draw; an animation frame that comes first leaves the draw to the second hop). A host
  that keeps up draws at every animation frame as before. `__jjRender.queueWaits()` counts frames that waited.
- `web/tests/journeys/g02-churn-32.test.mjs`: every call into the page has a deadline (60 s; 30 s for a trivial call
  asked four times with the room full), and a failure says which call and what the page last said of the room. No
  assertion, deadline or controller count was lowered.

## How it was checked (eris, SwiftShader unless said, the browser held with `taskset`)

- Head and the fix side by side, three cores each, same load: head answered in 35 s, 124 s, then not in 150 s; the fix
  ran the whole churn in 50 s, each call in 2 to 6 s, at the same frame rate.
- The journey with the fix: 6 of 6 on three cores (15 s), 5 of 5 on two cores (23 to 28 s), 5 of 5 on three cores with
  the final text. Without the fix on two cores it fails in 111 to 117 s (3 of 3) with "no answer from the page in
  60000 ms" and the last state heard (Running, 33 seats, 33 cars), where it used to say nothing for 900 s.
- Once each with the fix: `drop-in-numbers`, `c03-states` (21 tests), `pt1-pause-idle`, `c02-held-thumb`,
  `jn1-join-and-drive`, host `resolution`, `camera`, `render`, `grid`, `interp-clock`: pass. `jn5-churn` and
  `g-between-rounds` skip themselves on SwiftShader; both pass on the RTX (`JJ_CHROMIUM_GPU=1`).
- `tsc --noEmit` in `web/`: clean. No Rust changed.

## What is left

- Not run: the fix in the CI image, on truenas-ci itself, or the whole browser lane (CI does that on this push).
- Not measured on a real GPU host or a phone as host; the fast path is unchanged by reading, not by a timing receipt.
  A host a little slower than its display (say 40 to 50 frames a second) now draws some frames one display interval
  late when its queue has not emptied by the next animation frame. Nobody has looked at that on a TV.
- No test makes a frame slow on purpose: the journey shows the fault only on a slot slow enough to have it.
- br-jod4: a room view repaints every tile's HUD with a forced layout per tile (7 % of the main thread at 33 tiles).
- `__jjTest` commands have no deadline (a faulted worker never answers `observe()`): recorded as a trap, not changed.
- br-cjko.2 (`c13-one-join` carrier drop): not looked at. It did not fail in 30894, 30912 or 30920.

## State

- br-n4ib: handed off with `scripts/beads/close.sh` (batch pending). CI not waited on.
- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`,
  `P1-M-presets/workspace-matrix.txt`.
- eris: `~/Work/runs/maroonshore` is still there (two code copies of the clone without `target`, their web builds,
  logs, one CPU profile; 1.4 GiB; the shell guard refuses a recursive delete from here). Nothing of mine is running:
  the two `jj-server` processes on 127.0.0.1:47311 and :47312 were stopped. eris's clone is at 64ad25de with its WASM
  and `jj-server` built there.
