# Handoff: a held stick measures from the glass (br-654o.3.6.2), BoldPuma, 2026-12-16

Branch `main`. One task, one worker session. **It was the game, and it is older than 16 Dec.** Record:
`docs/evidence/br-654o.3.6.2/README.md` (the table of cases, three stills); cause and traps in `docs/learnings/ui.md`,
"A held stick measures from the glass".

## What was wrong

- A stick kept its origin in its zone's coordinates. The zones sit under the strip, and the strip changes height while
  a round runs: the item chip adds a row (47 px on 915x412, 31 px on 412x915), a buff chip 33 px more, and both go
  again. A thumb that had not moved read 0.86 of the throw upward (0.57 upright), on both sticks; with two chips, all
  of it. Upright, thumbs rested from Ready through GO read 0.66 of the way down (brake and reverse) at GO.
- Measured on the previews of 24 Nov, 15 Dec and 16 Dec alike. The 15 Dec record read "throttle 0" because it was made
  on `?map=skidpad`, which has no item boxes. Holding through GO sideways was never the fault.

## What landed

- `web/controller/src/app/sticks.ts`: the origin is a point on the glass from touch-down to release; the base is
  redrawn there when the zone resizes or moves. Floating and fixed sticks, and the Buttons layout's steer stick.
- `web/tests/journeys/c02-held-thumb.test.mjs`: sideways and upright, thumbs down after Ready, held through GO, an
  item picked up under them, then the journey's own 40 px strip change. Fails on the old `sticks.ts` both ways.
- `web/tests/journeys/steer-thumb-capture.mjs`: its lift is the plain slide back to where the thumb landed again
  (on previews up to `v02-7cfbfc9c` that lift does not lift once an item chip is up).

## How it was checked (eris, scratch copies of the clone at c6b08c13 with these files laid over)

- A probe (not committed) through the real host and controller pages with CDP touches: thumbs down before GO, in the
  preparing phase, after GO, lifted and down again, each stick, a seat that joined mid-race, a generated track with
  the chip up; 915x412 and 412x915; previews `v02-a22455b0` and `v02-7cfbfc9c` against the fix. The table is in the
  README.
- `tsc --noEmit` in `web/`: clean.
- The new journey as committed: 4 of 4 under SwiftShader, 3 of 3 on the RTX; against c6b08c13's `sticks.ts` it fails
  both ways every time (3 runs). The twelve journeys that use the sticks (c02-wire, c02-controller, c02b-fullscreen,
  c07-settings, c07-tilt-join, fl13-buttons, c06-tutorial, drop-in, jn2-lap, fl02-gated-start, c03-resume,
  fl17-latency): all pass once each, SwiftShader and RTX.

## What is left

- br-654o.3.6.3 (open, P2, visual): the zones themselves still move mid-race (outline, tags, resting bases), and the
  top 47 to 80 px of where a zone was becomes strip, so a thumb that comes down there takes no stick.
- A real phone: not tried. A CDP touch has no touch radius, palm or phone browser.
- On the old `sticks.ts` the journey's right thumb at the rim on the grid gave steer 0.785, not 1, every run: not
  traced (the README says what it is consistent with). Gone with the fix; the cause may be one more thing that moves
  a zone, which br-654o.3.6.3 should look at.
- br-654o.3.6.1 (open, unassigned) is unchanged: the car's own turn above 35 m/s, the bots' bend plan.

## State

- br-654o.3.6.2: handed off with `scripts/beads/close.sh` (batch pending). br-654o.3.6.3 created.
- CI: run 30835 (c6b08c13) green. Run 30845 (7cfbfc9c, docs and a capture script only) red on one test,
  `owner-lobby-settings.test.mjs::webkit` (30 s waiting for the input drawer's Add button): not a stick journey, not
  repaired or rerun here. `pickup.py --claim` reassigned br-6p3z to this session for it; it is back as it was
  (batch pending, SilverBison's handoff 2735d6e1) with a comment. This session's push was not waited on.
- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`,
  `P1-M-presets/workspace-matrix.txt`.
- eris: `~/Work/runs/boldpuma` (probe, logs, three scratch copies `src`, `src-gpu`, `src-old`, 3.0 GiB, most of it their `web/dist-test` builds; the
  shell guard refuses a recursive delete from here). Nothing of mine is left running.
