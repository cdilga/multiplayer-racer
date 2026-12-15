# Handoff: the newcomer's first fast bend (br-654o.3.2.1.1), CobaltCarp, 2026-12-16

Branch `main`. One task, one worker session (it ran long: the next one should start fresh from here). Numbers, method
and limits: `docs/evidence/br-654o.3.2.1.1/README.md`; what was looked at: its `self-review.md`. Native numbers are
`jj feel`'s scripted first-time thumb in the release sim on eris; the browser runs are a scripted touch in desktop
Chromium on eris's RTX. **Not a phone, not Wi-Fi, not a person.**

## What holds

- A new phone starts on Driving help **Some** (it was Off). A phone that stored Off without anyone picking it moves too;
  a picked level, Off included, is kept (`assistChosen`, `web/tests/journeys/assist-default.test.mjs`).
- Some brakes a flat-out car to 1.2 of the planned bend speed (was 0.9), and its pull toward the road's line fades in
  from 4 to 12 m/s (it turned a car 45 degrees on the grid: found through the real page).
- The reference bend (session seed 2 = track seed 3, 72 degrees at 51 m after an 820 m straight), every roster vehicle,
  three thumbs each, on Some: through 3 of 3, arriving at 25 m/s, at most 1.4 m off the line on a 12 m road, no rail,
  within 0.3 s of a Normal bot. On Off (unchanged): all seven in the rail at 45 to 53 m/s, five of them stopped dead.
- Through the real controller page and host: the Cruz and the Postie round that bend on Some at 25 m/s, 0.8 and 1.0 m
  off the line; on Off, rail and put-back as before.
- `jj feel --check` holds it for every vehicle (`assets/profiles/feel.json` `road`, replacing the skidpad bend's 11 m).
- Ran green on eris (release): jj-tools, jj-sim, jj-fixture, jj-session, jj-wasm-host with and without `testing`,
  jj-procgen (one failure: the bank playtest's seed 27 softlock, already recorded in `docs/learnings/ci.md`, br-o8wh),
  clippy on jj-sim and jj-tools, the web typecheck. `jj finish` first finish 137 to 215 s; bots untouched.

## What I changed

- `assets/profiles/assist.json` (`levels.some.speedSkill` 1.2, `line.fromMps`/`fullMps`), `crates/jj-sim/src/assist.rs`
  (the fade), `crates/jj-sim/tests/assist.rs` (the hands-off share, see the README's "moved" list).
- `crates/jj-tools/src/feel.rs` and new `feel/road.rs`: the thumb as a struct; the reference road in the feel table;
  `jj feel --road [--tracks a,b]` surveys every bend at Off, Some and Lots (`JJ_ROAD_SEED`, `JJ_ROAD_TRACE`,
  `JJ_ASSIST_JSON`). `assets/profiles/feel.json` `road` and its six targets.
- `web/controller/src/app/prefs-data.ts`, `settings.ts` (the default, `assistChosen`, the Settings line), `view.ts` and
  `main.ts` (`__jjController.setAssist` goes through the preferences now).
- Journeys that read the raw stick or throttle set Off first: `c02-wire`, `c07-settings`, `c07-tilt-join`,
  `fl13-buttons`, `jn6-jn7-dropout-restart`; `br-2mxa-assist` expects Some for a new seat.
  `steer-thumb-capture.mjs`: `JJ_STEER_ASSIST`, and the track thumb keeps its starting lane.

## Not done

- **br-654o.3.2.1.1.1 (P0):** with Off, nothing tells the player to slow. The tile cue and the in-world warning 2 s
  before turn-in are not built; the bead names the files of the fork work to reuse and the numbers to size it with.
- **br-654o.3.2.1.1.2:** the rail's dead stop at the reference bend; br-pz5a.1's entry slide at a real bend;
  br-pz5a.2's bike captures and laps (their acceptance moved there verbatim). The jump 30 m after the reference bend
  at Some's speed was not looked at (the browser script stops there).
- Some includes the existing pull toward the line near the stick's centre. Brake-only help left the scripted thumb off
  the road two to three times as often (README). The owner may want it out anyway: that is one number per level.
- The AU Hawk and Pig Catcher are 26 of Some's 34 off-road bend passes in 525; AU Hawk and Postie all 51 of Lots'.
- Not rerun after the fade: the whole procgen bank and 86 of the 96 journeys. CI run 30731 (my first push, 8a554d32)
  was red on the six journeys above plus `drop-in` and `c02b-fullscreen`, which were already red on 2806a16a (30713).

## State

- br-654o.3.2.1.1: handed to CI with `close.sh`; pending handoffs are the manager's. CI was not waited for.
- eris, mine: `~/Work/runs/cobaltcarp` (`out` stills, sheets and logs; `logs`; scripts). Nothing of mine is running.
  See the final message for what was removed. RCH's synced tree and its `.rch-target` are shared, left as found.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
