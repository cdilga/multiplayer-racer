# Handoff: weapon balance, one hit bounded (br-654o.1.1), BeigeEagle, 2026-12-15

Branch `main`. One task, one worker session. Tables, passes and what is out: `docs/evidence/br-654o.1.1/README.md`.
The trap and the fix: `docs/learnings/sim.md`, "A yaw kick on an arcade-controlled car is a steer, not a spin".

## What was wrong and what changed

- A weapon's spin was a yaw kick, and the arcade controller turned the car's travel with its nose at full speed. One
  magpie wrecked a Cruz on a flat straight, a pie cost 3 s, a thong or an esky 0.1 s; worst hits cost 6 to 8 s.
- `Sim::knock` (`crates/jj-sim/src/sim/weapons.rs`): a hit takes a share of the car's speed against its motion, or the
  item's own shove if that is more (parked cars, the derby).
- `items::spin_out` + `vehicle::arcade::spun`: a spun car keeps its line, turns once round in about a second with no
  drive or steering, scrubs at 0.8 g, and is caught pointing the way it was. Magpie, thong, pie and the inner two
  thirds of a bunger's ring spin out; boomerang and esky wobble.
- Strengths (share of speed): magpie 0.6, bunger 0.6, thong 0.4, pie 0.3, esky 0.65 (no cap), boomerang 0.45.
  Odds, the 3 s shield and the buffs are unchanged.
- `crates/jj-fixture`: a baseline row's `baselineAtTick` (a cost in time) and `baselines.every`.
- `jj balance --bank` and `assets/items/balance.json` `oneHit` and `bank`.

## How it was checked

- `scenarios/items/one-hit-<item>.json` (six, written by `scenarios/items/one_hit.py`): one hit costs magpie 2.17 s,
  bunger 1.60, thong 1.51, pie 1.33, esky 1.12, boomerang 0.88; control back in 1.15 s at most; within 2.7 m of its
  line. Asserted: 0.3 to 3.0 s, driving forward at 1.5 s, 18 m/s at 3 s, never wrecked or put back.
- `jj balance --check --print` on eris through RCH, 20 tracks, before (04b53540) and after: esky 0.13 to 0.37 s a use,
  magpie hit 3.82 to 1.46 s, every value in 0.3 to 4.0, lead changes 6.35 to 4.7, last car's gap 21.1 to 20.4 s.
- `cargo test --release` through RCH: jj-sim, jj-fixture, jj-tools (scenario bank, `balance_cli`, finish), jj-session,
  jj-contracts, jj-wasm-host with and without `testing`. clippy on the three changed crates. Nothing re-blessed.
- A live room on eris at b4b5039e (fresh WASM, SwiftShader): two races, nine bots, three phones, 0 page errors.

## What is left

- **br-654o.1.1.1 (P1, open)**: `jj balance --check` still exits 1 on three rows: the fastest bot wins 6 of 20
  (floor 10; 7, 7, 8, 6 over four passes: not the items), the bunger lands 0.45 in range (floor 0.5), the last car
  passed someone in 17 of 20 (floor 0.9). And a hit in a corner still has a 6 to 8 s tail (p90).
- **jj-procgen `the_autopilot_laps_three_seeds_and_the_bot_playtest_flags_any_softlock` failed on RCH (release):
  softlock on seed 27**, one recovery. It is a lone car with no items, which this change does not reach; not run at
  the commit before. If CI shows it too, it is a repair bead of its own (the 10 s put-back of 8e7c8c80 is the suspect).
- Every spin-out is a takedown: about 80 a race in a 12-car room, each filling its thrower's boost. Not compared with
  before. If it is too many calls, `assets/profiles/takedown.json` is where a weapon's spin could be told from a ram's.
- Not run: the workspace matrix, WASM parity (`wasm_parity`), WebKit, a GPU host, a person.
- For the owner: how much pace should decide. With about nine hits a car a race the fastest bot's 3.4 % is inside the
  noise; fewer magpies gave one more win for 1.2 fewer lead changes.

## State

- Commits: b4b5039e (the change), then this handoff's commit. br-654o.1.1 handed off `batch_pending` by `close.sh`.
- CI: run 30554 (04b53540) is red, 17 of 18 jobs green: `browser (3)` on truenas-ci, G07 remove-player, "nothing
  paused" saw `performance-stall` (the slot had 9 of 24 threads idle: not starved). br-620t and br-cjko are not
  finalised and no repair bead exists for it. Runs 30577/30578 (4904c5c4) were waiting when this was written.
- eris scratch was not removed: the shell guard refuses a recursive delete over ssh.
- RCH on eris works again: the damaged extracted sources were moved to `/tmp/rch-broken-beigeeagle-registry-src`
  (167 MB, deletable; recipe in `docs/learnings/ci.md`). The cache is still under `/tmp`.
- eris, mine: `~/Work/runs/beigeeagle` (two scripts, traces), `~/Work/runs/beigeeagle-live` (250 stills, logs),
  `target/jj-runs/sim-one-hit-*` in RCH's synced tree. See the final message for what was removed.
- eris's LAN sshd refused once at the end (`ERIS_HOST=eris-remote` is the way round).
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity BeigeEagle; no file reservations taken.
