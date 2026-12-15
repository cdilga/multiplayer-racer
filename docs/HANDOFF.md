# Handoff: half a thumb turns the car at speed (br-654o.3.6), MistyCardinal, 2026-12-16

Branch `main`. One task, one worker session. **The steer stick's response to speed landed on the default build**
(c6b08c13). The car's own turn, grip, slides and the bots are untouched. Record: `docs/evidence/br-654o.3.6/README.md`
(sections 1 to 5; CoralBasin's record of the wide candidate is kept below them) and its `self-review.md`.

## What landed

- `assets/profiles/steer.json` + `crates/jj-sim/src/steer.rs`, used in `Arcade::grip_yaw`: above 25 m/s the share of
  the turn a hand's stick asks for moves toward a curve (calm to 0.08 of the stick, 0.70 of the turn at 0.39, 0.90 at
  0.78), full from 46 m/s. Half a phone thumb at top speed: the Cruz 29 to 52 deg/s; the rim is unchanged. One copy,
  in the sim, so pads and keyboards get it. Driving help mixes turns, not sticks (`assist.rs`).
- `jj feel`: thumb-travel columns, `JJ_STEER_JSON` for a candidate curve (or the plain share: every "before" here),
  and the comfortable thumb on real roads (`--road`, hand `comfortable`; the reference bend held by targets).
- `web/tests/journeys/steer-thumb-capture.mjs`: `JJ_STEER_THUMB=comfortable`, several filmed bends, and a lift that
  finds the stick's real centre (a thumb back where it landed still sent 0.86 throttle on the 16 Dec builds).

## How it was checked

- Native, eris, release, final tree: `cargo test --no-fail-fast -p jj-sim -p jj-fixture -p jj-session -p jj-procgen
  -p jj-wasm-host` (93 binaries ok), `-p jj-tools` (9 ok), `-p jj-wasm-host --features testing` (103 passed, the
  mixed-host hash not re-blessed), clippy clean. Red and known: bank bot playtest seed 27 (br-o8wh, release only).
- Restated: the arcade unit test (half the stick at 50 m/s), `scenarios/assist/novice-laps.json` (35 to 30), the
  half-stick and 90 % feel targets. Nothing else moved; bots do not read the curve.
- Real pages on eris (RTX, Playwright Chromium, CDP touch): held thumbs and a slow roll on the skidpad, three fast
  bends with the comfortable thumb, before (preview `v02-273c8382`) and after. Ten journeys that steer (26 tests)
  passed under SwiftShader and on the RTX, none restated. **In the browser the scripted thumb took the reference
  bend flat at 48 m/s and ran out of road on the way out** (thumb at 0.4 to 0.6: it had turn and did not use it);
  natively it stayed 3.9 m from the middle. Flat there is at the edge for a thumb that does not add stick.

## What is left: br-654o.3.6.1 (open, unassigned, acceptance moved over verbatim)

1. The car's own turn above about 35 m/s without holding a slide's tail (step 3 of the manager's direction): not
   attempted. The Tradie Ute and AU Hawk still push (53 and 52 deg/s flat out; half a thumb 37, was 41 and 39
   before 15 Dec) and the comfortable thumb still lifts to 30 and 34 m/s for the reference bend.
2. The bots' bend plan (a 51 m bend at 23 to 26 m/s): untouched.
3. The comfortable thumb's bank count is no better after (135 of 175 on the road, 146 before; it moves by 5 either
   way with the thumb's own `lookS`): the quicker middle doubles what thumb noise does mid-stick at speed. If the
   owner finds fast bends twitchy, the three numbers are in `steer.json`.
4. The browser route (`__jjPrepare.mapInfo().route`) carries detours, so a scripted thumb only reaches the first
   fast bend of a lap before a jump ends its run; three tracks were used for three bends.
5. br-654o.3.6.2 (open): a scripted left thumb back where it landed still sends 0.86 throttle on the 16 Dec builds
   (0 on 15 Dec). The capture works round it; whether a real thumb held through GO has it was not checked.

## State

- br-654o.3.6: handed off with `scripts/beads/close.sh` (batch pending). br-654o.3.6.1 and .2 created.
- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`,
  `P1-M-presets/workspace-matrix.txt`.
- CI: run 30819 (273c8382) was in progress at pickup; my pushes were not waited on.
- eris: `~/Work/runs/mistycardinal` (scripts, logs, captures, a scratch copy of the journeys folder in `src/`).
  RCH's synced tree on eris holds this commit's tree. Nothing of mine is left running.
