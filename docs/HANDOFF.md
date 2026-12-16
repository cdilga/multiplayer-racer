# Handoff: bot levels that mean what they say, a new bot starts on Easy (br-654o.2.14.1), TurquoiseWolf, 2026-12-16

Branch `main`. One task, one worker session. Record, numbers, reports: `docs/evidence/br-654o.2.14.1/README.md`.
Traps: `docs/learnings/sim.md` (last section). Owner's summary: `docs/evidence/owner-2026-12-14/README.md` (top).

## What works and how it was checked

- A bot's level is data (`assets/profiles/assist.json` `autopilot.botSkills`: `pace`, `corners`, `boostFrom`,
  `spread`). Easy 0.8 / bends 0.66 (each bot 0.46 to 0.86) / no boost; Normal 0.9 / 0.75 / boosts from a full meter;
  Hard 1.0 / 1.0 / boosts from half a meter. `Sim::set_bot_skill(car, level, turn)`, journaled (`Setup::BotSkill`,
  appended). The autopilot boosts only where it could still brake for the road ahead, and lifts instead of braking
  when over its speed on a clear road.
- A bot added from the Host menu starts on Easy (`NEW_BOT_SKILL`); the Bots page says so and each row says what its
  level does (`web/host/src/round/chrome.ts` `SKILL_SAYS`).
- `jj finish`: `--bots e,n,h`, `--no-catch-up`, `--no-items`, `--assist <file>`, a table by level. `jj balance
  --levels`: the host's levels as the pack (default pace pack and the CI bank unchanged).
- Measured, `jj finish --thumbs`, 30 bank tracks, scripted thumbs (not people), the room of 16 Dec, before and after:
  bots 195 / 184 / 182 s to 225 / 199 / 167 s; first-time thumb ahead of 6 % then 29 % of the Easy bots, behind every
  one in 54 then 25 of 60 races, median place 11th of 12 both times; comfortable thumb 9th then 7th; a Hard bot first
  home in 18 then 30 of 30. Six Normal bots: comfortable thumb 6th of 10. Six Hard: it beats 8 % of them.
- Tests on the final tree, eris through RCH's synced tree, six threads: jj-sim (46 binaries, the new
  `a_bots_level_sets_its_pace_and_whether_it_boosts_and_it_replays`), jj-wasm-host with and without
  `--features testing` (the skill-order fixture unchanged; a new bot starts on Easy), jj-fixture, jj-session,
  jj-tools (scenario bank, `balance_cli`, `finish_cli`), jj-procgen (42 binaries); clippy on jj-sim, jj-tools,
  jj-wasm-host, jj-fixture. `tsc --noEmit` in `web/`. No fixture re-blessed, no envelope changed.
- Browser, eris at 05304355 with fresh WASM: `bots-lplates` (SwiftShader and the RTX),
  `drop-in-numbers`, `round-screens` (29 of 29 on a fresh Vite build), and `live-room-capture` twice: six Easy bots
  (the three phones' cars, on the autopilot at full pace, 1st to 3rd; bots 3:17 to 3:47) and six Normal (1st, 5th,
  8th). 0 page errors. Four stills looked at and committed. The capture has no scripted thumbs.

## What is left

- **br-654o.2.14.1.1** (child, open): the first-time thumb ahead of a third of the Easy bots. 29 % and 20 % now.
  Slower bots do not get there (0.72 to 0.66 in the bends moved it from 15 % to 20 %); the script wrecks 7 times a
  race and drives into slower cars. Candidates in the bead. Wants people.
- **br-654o.2.14.1.2** (child, open): what a player can see beyond bends and boost (forks, jumps, items, slides,
  mistakes).
- **br-654o.1.1.1** (comment added): with the levels far apart a Hard bot wins (29 of 30 mixed rooms), and a mixed
  room is not a pack (1.25 lead changes, last car 33 s back on `--levels --bank`). Which pack its envelopes are held
  on is that bead's. Its 20-track run was not repeated.
- For the owner or manager to decide: rounds end later (256 to 275 s median in the room of 16 Dec, 311 to 344 s at
  most) because a finished player waits for the slowest Easy bots up to the 80 to 90 s window; whether a round
  waits for a bot at all. And whether Easy's slowest bots (a bend at under half a Hard bot's speed) are company or
  in the way.
- Not changed: the idle autopilot's pace 0.7 of the whole plan (alone it respawns 2.6 times a race at the jumps; no
  bead filed), derby bots, other vehicles (all Cruz). Not verified: people, a phone, a TV; `evening-capture.mjs` and
  `drop-in-capture.mjs` (captures) now get Easy bots and were not run.

## State

- Commits: 05304355 (the change and its evidence), then the handoff commit. br-654o.2.14.1 handed off with
  `scripts/beads/close.sh` (batch pending); its acceptance was restated when the unmet half moved to the child.
- CI: not waited on. Run 30940 (df082090) died on the runners' 60-minute limit with eris and triton saturated; part
  of eris's load from 01:40Z to 02:50Z was this session's measurement runs, uncapped. From 02:50Z everything of
  mine on eris ran on six threads (`taskset -c 0-5`, `cargo -j 6`), one job at a time.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- eris: nothing of mine is running. Left there (the shell guard refuses a recursive delete from here):
  `~/Work/runs/turquoisewolf` (66 MiB: four `jj` binaries in `bin/`, every run's `finish.json` and `finish.md`, test
  logs, the scripts) and `~/Work/runs/turquoisewolf-room` (29 MiB: the two rooms' stills and logs). eris's clone is
  clean at 05304355 with fresh WASM and a fresh `web/dist`.
