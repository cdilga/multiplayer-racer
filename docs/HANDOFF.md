# Handoff: the steering change through the real controller and host (br-654o.3.2.1), GreenSpring, 2026-12-15

Branch `main`. One task, one worker session. Numbers, method and limits: `docs/evidence/br-654o.3.2.1/README.md`; stills
and what they show: its `self-review.md`. All of it is a scripted CDP touch in desktop Chromium on eris's RTX, loopback
WebRTC: **not a phone, not Wi-Fi, not a person.**

## What holds

- The real stick is the shared data, pixel for pixel (0.08 / 1.2, throw 0.42 of the base), on 375x667, 412x915, 915x412
  and 667x375; the sim's applied steer is within 0.018 RMS of it. Half a thumb at top speed: Cruz 28.8 deg/s, Postie
  29.1; the rim 75 and 76; every tenth of the travel adds turn. Before (preview `v02-c57d626e`): the top 35 % did nothing.
- The first-time thumb on the skidpad's 60 m bend: 4 of 4 through in both vehicles, 3 degrees of slip; before 0 of 4, 31.
- The published preview `v02-a22455b0` carries it (checked through its own pages: same curve, same 28.8 and 75 deg/s).
- Run 30669 (a22455b0) was green on every lane, browser lanes included; nothing to repair. CI GPU run 30671 is red (the
  separate, older red; not a lane) and its fl17 line is the input age: touchToTick p50 7.3 ms, p99 35.8 ms.

## What does not

- **A real fast bend at top speed.** Session seed 2 (track seed 3), 72 degrees at 51 m after an 820 m straight: the
  first-time thumb, which only lifts, meets the outside rail in the Cruz and the Postie (about 9 m wide, the thumb at
  the rim 56 % of the bend). Before, it left the road before the bend. `jj feel`'s bend target allows 11 m off the line
  on a pad with no rails. br-654o.3.2.1.1 (P0) carries the decision and the fix.
- A thrown slide and its catch look the same before and after with a firm thumb; the difference is the hesitant one.

## What I changed

- `assets/profiles/feel.json`: `basePx` 150 to 130 (no phone gets a 150 px base: 124 upright, 130 sideways), `inputAgeMs`
  45 to 36 (the joined p99). `feel_cli` passes with both (release, RCH on eris). No car, curve or controller change:
  at the bots' pace no bend on four generated tracks needs more than half the thumb (a hairpin 69 %), every one below
  32 m/s, so the flat-out half-thumb cost does not land on a bend at race pace.
- `web/tests/journeys/steer-thumb-capture.mjs` (new; not a `.test.mjs`, CI does not run it): modes `sizes`, `pad`, `track`,
  a build served here or a preview by `JJ_BASE_URL`. Traps it met are in `docs/learnings/ui.md`.
- The owner's steering rows name the preview and give three steps.

## Not done

- br-pz5a.1 and br-pz5a.2 are **not closed** (moved verbatim to br-654o.3.2.1.1): the entry slide was thrown only on
  the skidpad, there is no capture of a bike landing, and the Postie's bot spun nine times in four browser laps and
  lapped 5 to 9 % behind the Cruz on three of four tracks.
- Not run: a phone, Safari, Firefox, the Buttons layout, tilt, boost speed, the other five vehicles, SwiftShader, the
  workspace matrix. Only `feel_cli` ran in Rust.

## State

- br-654o.3.2.1: acceptance narrowed to what landed, handed to CI with `close.sh`. Pending handoffs are the manager's.
- eris, mine: `~/Work/runs/greenspring` (`src` a copy of the clone at a22455b0 plus the script, `target` its WASM and
  jj-server build, `out` every run's stills and records, `out/sheets1` the contact sheets). The shell guard refuses a
  recursive delete, so all of it is still there and all of it is deletable. Nothing of mine is running.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
