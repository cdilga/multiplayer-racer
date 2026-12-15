# Handoff: a whole evening on the published preview (br-654o.5), JadeCliff, 2026-12-16

Branch `main`. One task, one worker session. Record: `docs/evidence/br-654o.5/self-review.md` (what was played, the
round loop's seconds, 18 defects ranked, 22 stills); the owner's page `docs/evidence/owner-2026-12-14/README.md` now
opens with the evening, how to try it in five steps and what is known to be wrong. Traps: `docs/learnings/ui.md`,
"A whole evening on one room".

## What was done

- `web/tests/journeys/evening-capture.mjs` (new, a capture script, not a test): race, race, derby on one host page,
  six bots, six phones through the real pages, CDP touches on the sticks, a vote, Driving help Off from Settings, an
  idle phone, a closed tab that scans again, a late joiner in each of the last two rounds. About 13 minutes on the RTX.
- Played on `v02-ea3b1cf7` (ev2, ev3, ev4 on eris) and on a local build of bd036cd9 plus the fixes (ev5).
- Five faults fixed in the default build, each with a test that fails without it (checked) and passes on SwiftShader
  and the RTX:
  1. Thumbs put down during the vote were dead after GO: the vote panel took the touch (`controller.css`); sideways
     its buttons are now stacked between the sticks (`layout-short.css`). `c03-states.test.mjs`, opener `&vote=1`.
  2. Results: a two-line player card cut its second line over the replay (`round/screens.ts`). `round-screens.test.mjs`.
  3. Sideways: the round banner lay under the players' tray (`layout-short.css`). `c07-landscape-short.test.mjs`.
  4. Upright: the idle cue ran off both edges (`layout-short.css`). `c03-states.test.mjs`, opener `&idle=1`.
  5. A bot wore a late joiner's number, name and paint through the next round's countdown (`host/src/main.ts`).
     `drop-in-numbers.test.mjs`, now through the next countdown.
- Beads filed: br-654o.2.13 (an untouched phone scores and wins awards: owner's ruling), br-654o.2.14 (most players
  OUT OF TIME in the first race), br-654o.1.4 (start-line pie, derby item rain), br-654o.1.2.4.1 (derby score strip
  cut with six players), br-654o.2.15 (countdown digit, announcer caption, tutorial caption on tiles), br-654o.2.16
  (the phone at a derby's countdown), br-654o.4.7 (repeated names, a gap in the placings, Leave then rejoin),
  br-654o.2.17 (upright vote panel over the sticks). A comment on br-654o.2.9.1 (put back at the same spot five times).

## How it was checked

- `tsc --noEmit` in `web/`: clean.
- On eris in a scratch copy of the clone with the changed files laid over (`~/Work/runs/jadecliff/tree`): the five
  tests above without the fixes (all fail, each on its own assertion), with them on SwiftShader and on the RTX (pass);
  the whole of `c03-states` (RTX), `c07-landscape-short` (SwiftShader), then with the final files `round-screens`
  whole (SwiftShader), `g-between-rounds` (RTX), `drop-in` (SwiftShader): all pass. `c02-held-thumb` passed 2 of 2 on
  eris under SwiftShader with nothing else running.
- ev5: the fixed build through the same evening: cards whole, one plate per car, banners above the tray, idle cue
  whole; one stick of one phone still dead at GO, which the stacked buttons answer (state test and stills only).

## What is left

- The eight beads above; the three most felt are br-654o.2.13, br-654o.2.14 and br-654o.1.2.4.1.
- A third evening on a published preview that has these fixes, to see the vote's stacked buttons in a real room.
- `c02-held-thumb` is red in CI on software slots (runs 30860, 30862). With real touches the stick steered every time
  (see the self-review's section); two of its three failures read as the journey racing the page (the 15 s idle rule,
  and its own autopilot using the item). The third (right thumb at the rim, nothing applied for 10 s) was not
  reproduced; br-42ht (the room pausing itself on a slow host) would look the same. Not repaired here.
- Not judged: a real phone, a person, Wi-Fi, sound, haptics, a QR scan, two tiles, the plain `host` page.

## State

- br-654o.5: handed off with `scripts/beads/close.sh` (batch pending). CI not waited on.
- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`,
  `P1-M-presets/workspace-matrix.txt`.
- eris: `~/Work/runs/jadecliff` (ev1 to ev6 stills and logs, `tree` the scratch copy with its `dist-test` builds,
  `after`, logs; a few GiB; the shell guard refuses a recursive delete from here). Nothing of mine is left running.
  eris's clone is at bd036cd9 with fresh WASM packages. The LAN sshd refused connections under load: `eris-remote` works.
