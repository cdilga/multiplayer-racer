# Handoff: the end of a round on the phone and the TV (br-654o.2.2, br-654o.2.7), DustyGrove, 2026-12-15

Branch `main`. One task, one worker session. Stills and what each shows: `docs/evidence/br-654o.2.2/self-review.md`.
Traps met: `docs/learnings/ci.md`, "The results' NaN font size, and RCH's cargo cache on eris losing files".

## What a player now gets

- **Phone, across the line:** a card, FINISHED! with the place in the seat's colour and the time, as the TV tile says
  them, and "Results in N s · watch the TV".
- **Phone, results:** the place, the time (or OUT OF TIME), the points won, "2nd of 3 players" when bots finished
  between the players, an award from the round, and "Vote for the next track here in N s". While the vote is open its
  panel carries the round in a line; once it closes the card says the result and Ready.
- **TV, results:** a players' board in the left panel: a line each with the place among players, the points, the award
  and how the car crossed the line. Over a replay it is a strip along the bottom, with no replay it has the panel, after
  Hide replay it is a band on top. Players' rows are marked in the placings, bots' are plain. On screens 900 px high
  and more nothing moves after it appears.
- **Awards** (`crates/jj-wasm-host/src/host/awards.rs`): one a seat, from the race's event log, the weapons' hits,
  wrecks and recoveries, the derby ledger, and the host's notes of each car's worst place, time in the lead and top
  speed. Judged among players (a player alone: against the bots). A title for the best, else the seat's own number.

## How it was checked

- `cargo test -p jj-protocol -p jj-wasm-host -p jj-wasm-input`, clippy and fmt on those crates: on the Mac (RCH's
  cache on eris is damaged, see the learnings). Goldens blessed (`CMD_VERSION` 9). `tsc --noEmit` (web).
- eris, the final code laid over a copy of the clone (`~/Work/runs/dustygrove/src`): `round-screens` 25 of 25 run (one
  skipped, its own captures); `finish-feedback`, `g01-results-stable`, `r09-reel`, `c13-one-join`, `bots-lplates` pass on
  SwiftShader; `jn3-round-loop` passes on the RTX (it skips without a GPU).
- Seven live rooms on the RTX (TV 1080p, nine bots, phones 915x412, 412x915, 375x667): a winner, a second, a last, a
  player out of time, a derby.

## What is left

- The remaining defects in the self-review (one player among bots with no replay leaves the panel half empty; laptop
  hosts keep no caption lane; the phone says "track" after a derby): br-654o.2.11 and br-654o.2.12.
- br-cjko.1 (the NaN): cause read from the code and closed off by a test; not reproduced as a failing run. Left open
  for the manager to close or keep.
- Not run: the workspace matrix, WebKit, any file not named above. The push's batch runs them.
- CI when I stopped: 30503 (9178bb2a) red on `fl03-feel-lab` 1080p (the manager's). 30514 (4571cd2e, my first push)
  red on three: `round-screens` 1024x576 (mine, fixed in a later commit of this push), `r09-reel` (timed out at 240 s
  on triton-ci; 78 s on eris) and `c13-one-join` carrier drop (passes on eris). I claimed no repair bead.

## State

- Beads: br-654o.2.2 and br-654o.2.7 handed off `batch_pending` on the last push.
- eris, mine, all deletable (the shell guard refuses the recursive delete): `~/Work/runs/dustygrove` (a copy of the
  clone's sources with a `target/`, builds and stills, 3.7 GB), `~/Work/runs/dustygrove-before`
  (3.5 MB), `~/Work/runs/dustygrove2` (99 MB), and `/tmp/rch-broken-dustygrove/embedded-io-0.4.0` (a damaged crate moved out of RCH's
  cache). The clone is clean at 4571cd2e. Nothing running.
- For the owner: `rch exec` on eris fails until `/tmp/rch-cargo-cache-eris/registry/src` is rebuilt or moved off
  `/tmp` (its files are aged out while their directories stay).
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity DustyGrove; reservations released at the end.
