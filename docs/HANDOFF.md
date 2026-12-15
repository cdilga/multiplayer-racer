# Handoff: weapon spin-outs are not takedowns (br-654o.1.3), OliveHarbor, 2026-12-15

Branch `main`. One task, one worker session. Tables, the live room and stills: `docs/evidence/br-654o.1.3/README.md`.
CI causes: `docs/learnings/ci.md`, last section. The trap: `docs/learnings/sim.md`, last section.

## What was wrong and what changed

- A weapon's hit is in the damage log as an episode from its thrower's car, so the takedown ledger read the spin after
  it as a ram's: 26 takedowns a race in an 8-car bot pack before the balance change (15 of them weapon spins), 51 with
  it. A car running into a spun-out car was paid for the rest of the scripted turn as well.
- `EpisodeRecord.weapon` (`crates/jj-sim/src/damage/mod.rs`, set by `Sim::weapon_hit`): the ledger
  (`crates/jj-sim/src/takedown.rs`) opens no spin for it. `Sim::step_takedowns` passes no heading for a spun-out car.
  A weapon hit that wrecks the car (a wheel, or a flip or off-course within 10 s) is still its thrower's takedown.
- `assets/profiles/takedown.json` `what` says so. `jj balance` reports takedowns a race by how and after what, and
  the boost they paid.

## How it was checked

- Takedowns a race, same 20 tracks and seeds, 8 cars: 25.7 (04b53540), 50.9 (b4b5039e), **10.5** now; 12 cars: 48.1,
  95.3, **24.6**. The older two were built in scratch clones on eris with only this bead's `balance.rs` copied in.
- `crates/jj-sim/tests/takedown.rs`: a magpie's spin-out pays nothing, a magpie that takes a wheel pays, a ram pays
  (existing). Both new tests fail against b4b5039e's sim.
- `cargo test --release` through RCH, green: jj-sim, jj-fixture, jj-session, jj-contracts, jj-tools, jj-wasm-host with
  and without `testing`; clippy on jj-sim, jj-tools, jj-wasm-host. Nothing re-blessed.
- `jj balance --bank` exits 0. `--check` exits 1 on the same three rows as before (br-654o.1.1.1): the pack rows are
  the same numbers as BeigeEagle's after table, because bots never spend boost.
- A live room on eris at cfee7a3a (fresh WASM, SwiftShader): 19 and 24 takedowns a race (80 and 79 before), 0 page
  errors; a weapon hit calls "SWOOPED #3!" and no takedown.

## What is left

- **Boost from takedowns was not measured**: bots never spend boost, so the report's "boost paid" is 0 at all three
  commits. It needs a person or a bot that boosts.
- **br-654o.1.3.1 (P2, owner's call)**: a landed weapon hit gives its thrower feedback only (toast, buzz, TV call,
  "Most hits"); a part-meter of boost per hit is proposed, not built.
- **br-42ht (P1)**: G07's `performance-stall` at a round's start (CI 30554). Read from the code: the worker's clock is
  not restarted after `reset_world`, so a world build over 0.5 s reads as a stall. Not reproduced, not fixed.
- **br-jzwi (P1)**: gpu.yml red since 2026-12-14 on r11-overview (camera acceleration 619 m/s2) and lap-lines'
  missed-gate text; br-fahy is the third (no fork on seed 2). None from the balance commits.
- **br-o8wh (P2)**: bank seed 27 needs one put-back in the release bot playtest; fails at fac942d5 already, so older
  than the put-back change and the balance change. First failing commit not found.
- br-654o.1.1.1 (the three pack rows) is untouched.
- The TV tile showed a place call over a takedown call (`live-takedown-tile.jpg`): two calls at once, no bead filed.
- 18 ram spins in one live race is more than the 12-car bot packs show (7 a race); not traced hit by hit.
- Not run: the workspace matrix, WASM parity, WebKit, a GPU host, a person.

## State

- Commits: cfee7a3a (the fix, pushed), then the evidence and handoff commit pushed by `close.sh`. br-654o.1.3 handed
  off `batch_pending`. **CI run 30593 on cfee7a3a is green** (18 of 18; preview v02-cfee7a3a published, smoke ok);
  gpu.yml 30595 on it is red on the three older failures (br-fahy, br-jzwi). The evidence commit's run had no verdict.
- CI before this work: 30569 (b4b5039e) and 30579 (ef16e46b) green, so br-654o.1.1's handoff can be finalised by the
  manager. `pickup.py --claim` gave no repair bead.
- eris, mine, not removed (the shell guard refuses a recursive delete over ssh): `~/Work/runs/oliveharbor` (3.6 GB:
  `target` 3.5 GB, scratch clones `src-before` and `src-at`, six `out-*` report folders, logs, five small scripts) and
  `~/Work/runs/oliveharbor-live` (24 MB: 411 stills, `captures.jsonl`, `events.jsonl`, logs). All deletable.
- RCH's synced tree on eris holds this session's build; nothing of mine is running anywhere.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity OliveHarbor; no file reservations taken.
