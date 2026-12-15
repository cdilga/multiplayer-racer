# Handoff: drop in and play (br-654o.4), CoralMarsh, 2026-12-15

Branch `main`. One task, one worker session. The table, method and limits: `docs/evidence/br-654o.4/README.md`; what
was looked at: its `self-review.md`. Everything was timed by a script in desktop Chromium on eris (RTX), every page in
one browser: **not a phone, not Wi-Fi, not TURN, not a person.**

## What holds

- Every way in walked through the real Join page and host at 375x667, 412x915 and 915x412, before (preview
  `v02-a22455b0`) and after (this branch built on eris): Lobby 5 screens to 3; a race, a derby and the last lap 2 screens
  to 1 on an upright phone (1 sideways, unchanged); results 32 s and vote 24 s, unchanged, one screen instead of two.
- `drop-in.test.mjs` (new, 2 tests, about 46 s): an upright mid-race join (one tap, free sticks, the landing line, a real
  touch reaching the car, the TV's callout by name, Back, a second scan), and a last-lap plus a results join (a results
  row, "You're in!", both on the next grid untouched). 14 of 14 with portrait-coach, c06-coach-portrait, c06-tutorial and
  finish-feedback on the final state; 49 of 49 one tweak earlier with c13, jn3, jn5, jn6/jn7, jn6b, g01, c03-states.
- The untouched loop on the preview: results to the next green light 33.9 s; a phone that never pressed Ready raced.

## What I changed (web only, no Rust)

- `web/controller/src/app/`: `view.ts` (the landing line, the Lobby line as Ready, the screen's `data-room`), `session.ts`
  (`claimedAt`, `claimedIn`), `endcard.ts` (a newcomer's results words; "it starts by itself · READY skips the wait"),
  `controller.css` and `layout-short.css` (the slim Turn sideways line while a round runs; the landing line's place).
- `web/host/src/round/`: `arrivals.ts` (new: the TV's "#2 NAME IS IN!", `window.__jjArrivals.shown()`), `screens.ts`
  (mounts it), `round.css` (its look; the footer's code docked in any round with no grid cell for one).
- `web/tests/journeys/drop-in-capture.mjs` (new, not a `.test.mjs`: the timing walk, `JJ_BASE_URL` for a preview,
  `JJ_DROPIN_STILL_IN=1` for landing stills) and `drop-in.test.mjs`.

## Not done (child beads carry each, acceptance moved verbatim where it was the bead's)

- br-654o.4.1 (P0): a join code a phone can scan from the couch mid-round. It is 46 px at 1080p in every state but the
  Lobby. The layout was an owner POC verdict, so it needs the owner's call.
- br-654o.4.2: an arrival renumbers the bots mid-round. br-654o.4.3: the 24 to 32 s wait between rounds (no early close
  of the vote). br-654o.4.5: the derby header's clipped line; Leave says the room ended.
- br-654o.4.4: the rest of this bead's acceptance (4K TV review, lock and resume and a dropped link for a mid-round
  joiner, a last-lap fixture, the derby late joiner's second protection, one-press Start) and the three small overlaps
  in the self-review. br-6pjn was not reproduced (C06's late-joiner test passed 3 of 3 here, not looped).
- The after numbers are from a build on eris's loopback: time the published preview with
  `JJ_BASE_URL=<preview> node web/tests/journeys/drop-in-capture.mjs` once it is out.

## State

- br-654o.4: handed to CI with `close.sh` on what landed; pending handoffs are the manager's. CI was not waited for.
- eris, mine: `~/Work/runs/coralmarsh` (`src` a copy of the clone with my files over it and GreenSpring's WASM packages,
  `out` every run's stills and logs, `run.sh`, `prep.sh`). Nothing of mine is running. It used GreenSpring's
  `~/Work/runs/greenspring/target/debug/jj-server` and WASM (built at a22455b0): leave those until this is green.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
