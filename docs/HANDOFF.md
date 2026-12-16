# Handoff: the race waits for players, a seat nobody drove scores nothing, and the held-stick journey's CI repair (br-654o.2.14, br-654o.2.13), SageGorge, 2026-12-16

Branch `main`. One task, one worker session. Record: `docs/evidence/br-654o.2.14/README.md` (the rules, the hard
limit, the measurement against each bot level, the contracts) and `self-review.md` beside it (before and after
stills). The owner's page `docs/evidence/owner-2026-12-14/README.md` opens with both rules and how to try them.
Traps: `docs/learnings/ci.md` (the last section), `sim.md` ("Who drove"), `ui.md` (the last two bullets).

## What was done

- **CI repair, pushed first (c1c924f8).** `c02-held-thumb` failed on software slots because the phone's page and a
  software-drawn 1280x720 TV share a browser: samples reached the sim over a second apart (nothing applied at the
  rim) and after 2 s the host's dropout rule took the car (not the idle rule). The journey's TV is 640x360 and stops
  drawing once racing; the item is handed over on the grid; the reader waits out pauses and takes a car back.
- **The clock** (`jj-sim` race rules): the finish window (60 s + 10 s a lap) opens on the first finish by a car a
  player drove. A bot's or an untouched phone's finish opens nothing; screens say "No clock yet" (TV tile) and "No
  clock until a player finishes" (phone). The hard limit is unchanged and shows for its last minute.
- **Who drove**: the host tells the sim when its own autopilot has a seat's car (`Setup::Absent`). Away for more
  than half the live ticks: placed, marked Autopilot, no points, no place among players, no award, race and derby.
- **br-42ht fixed**: the worker's clock restarts when a round's world is built (`reset_world`), with a host test.
- `jj finish --thumbs`: `jj feel`'s scripted thumbs as seats, reported against each bot level.

## How it was checked

- rch, on the formatted tree: `cargo test` jj-sim, jj-session, jj-protocol, jj-fixture (320), jj-wasm-host (99),
  jj-wasm-host `--features testing` (106), jj-tools (23): all pass. Workspace `cargo check --all-targets` and clippy
  `-D warnings` on the six crates: clean. `tsc --noEmit` in `web/`: clean.
- eris, a scratch copy with the WASM and server built from this tree: SwiftShader `c03-states` (whole),
  `round-screens` (the two new tests and two old board tests), `finish-feedback`, `g01-results-stable`,
  `c02-held-thumb`; RTX `jn3-round-loop` (it skips on SwiftShader), `g01-results-stable`, `finish-feedback`,
  `c02-held-thumb`: all pass.
- `c02-held-thumb`: 10 of 10 in a row on SwiftShader held to three hardware threads (1 of 4 before); fails on the
  stick as it was before ea3b1cf7 (reads 0.86 of the throttle with the chip up, both orientations).
- 30 tracks each: three phones put down (`idle.md`, inside the envelope), three seats at full pace, four scripted thumbs.

## What is left

- br-654o.2.14.1 (new): a first-time thumb is last behind every bot at every level; proposal, bots not retuned.
- The owner's calls: both rules; the hard limit (7.5 to 11 minutes on the bank, never reached in 90 rounds).
- Not played by a person, on a phone or on a TV. No derby with an untouched phone in a browser.
- `owner-lobby-settings::webkit` (run 30845): looked at once, not classed. After Leave the row should show Add
  (`drawer.ts`: a key cluster that has left); it never did in 30 s. One failure on a slot 21 % CPU-starved; not
  reproduced, nothing changed.
- No `jj sim` scenario fixture for these rules (the fixture format has no bots or away players).

## State

- br-654o.2.14 and br-654o.2.13: handed off with `scripts/beads/close.sh` (batch pending). CI not waited on.
  br-42ht: its fix and host test are in; its other two boxes (the build time measured in a browser, G07 green over
  repeated runs on truenas-ci) are not, so it is left open with a comment.
- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`,
  `P1-M-presets/workspace-matrix.txt`. The tracker export after the handoff is uncommitted (it goes with the next commit).
- eris: `~/Work/runs/sagegorge` (two copies of the clone, a cargo target dir, logs, stills; several GiB; the shell
  guard refuses a recursive delete from here). Nothing of mine is left running. eris's clone was not touched.
