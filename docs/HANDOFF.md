# Handoff: CI repair for batches 30713, 30731, 30753 (br-6p3z), SilverBison, 2026-12-16

Branch `main`. One task, one worker session. Causes, the run table and the traps: `docs/learnings/ci.md`, "Three red
batches after the drop-in change". What was looked at: `docs/evidence/br-6p3z/self-review.md`. Everything below was
run in Playwright Chromium on eris with SwiftShader (software, as the CI slots), eris at load 9 to 13 of 12 threads.
**Not a phone, not a person, not the CI image.**

## What holds

- `drop-in.test.mjs` (both tests) and `c02b-fullscreen.test.mjs` (both tests): 9 of 9 each with the fixes, 6 unpinned
  and 3 pinned to four cores (`taskset -c 0-3`). At HEAD 123b57bf: drop-in failed 6 of 6 at :91, c02b 1 of 1 at :163.
- The web typecheck (`tsc --noEmit`, 984 files) is clean on eris with the changes.
- `c10-practice`'s phone test (GPU lane only, skipped on software slots): passed once with `JJ_CHROMIUM_GPU=1` on eris
  after the fix, failed at :285 before it. The renderer string was not read.
- The six Driving-help journeys of 30731 are green in 30753 (CobaltCarp's 123b57bf): read from the job logs.

## What I changed

- `web/controller/src/app/session.ts`, `view.ts`: the phone's "You're in" line goes by the room phase the host sends
  with the seat (`seatedIn`, `seatedAt`), not by what the Join card knew at the tap (`claimedIn`, removed); `inspect()`
  carries `seatedIn`. Help answers while a round runs although the turn-sideways line is up (`showTutorial`).
- `web/controller/src/app/fullscreen.css`: a players tray of just this device steps aside while "Back to full screen"
  is up (it was drawn over it).
- `web/tests/journeys/drop-in.test.mjs`: seats found by number, not by the offered name (one name in fifty is Davo);
  the TV's call and the phone's line waited for together; Help tapped upright mid-race; the last-lap newcomer's Join
  card is opened in the Lobby and pressed mid-race.
- `web/tests/journeys/c02b-fullscreen.test.mjs`: the upright part no longer presses "Play upright anyway" (not shown
  mid-round since br-654o.4); it holds instead that the full-screen button takes a tap with the line up, the prompt
  comes, nothing is drawn over it (sideways too), no stick is covered, the stick drives, one tap goes back in.
- No assertion or deadline was weakened; nothing is quarantined.

## Not done

- **br-cjko.2 (c13 carrier drop, eris-browser, a third time in 30753):** not reproduced. A cause read from the code is
  on the bead (a seat whose first input sample never arrived is never "silent", and the room is `?drive`, where the
  idle path does not run). It can turn the next batch red again on an eris-browser slot.
- **br-6p3z.1:** the prompt under a tray of several players; the TV's "#2 Davo #2 is in!" for a repeated name.
- gpu.yml's older reds (`lap-lines` twice, `r11-overview`: br-fahy, br-jzwi) were not touched.
- `c10-practice` still tries `[data-act=upright]` three times a phone with a 2 s timeout each; they now always time
  out silently (nothing to put away mid-round). Harmless, 18 s of the GPU lane.
- Run once with the changes, green (18 tests): `c06-coach-portrait`, `portrait-coach`, `c06-tutorial`,
  `c08-pads-tray`, `c06-identify-menu`, `c07-settings-sheet`. Not run: the other 88 journeys, WebKit, the CI image
  itself, 375x667.

## State

- br-6p3z: handed to CI with `close.sh`; finalising is the manager's, on a green run containing the handoff commit.
  CI was not waited for. br-cjko (SilverCitadel's pending repair) was left as found.
- eris, mine: `~/Work/runs/silverbison` (see the final message for what was removed). Nothing of mine is running.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
