# Handoff: br-654o.2.1, .2.4, .2.5 a race says what is going on, CyanMountain, 2026-12-14

Branch `main`. One push at the end of the session (commits a8236409 to the handoff commit). The three beads are handed
off `batch_pending`. Evidence: `docs/evidence/br-654o.2.1/` (self-review for all three, 18 stills, the last run's record).

## What works and how it was checked

- **The start (.2.1).** During a race's countdown every TV tile says "2 LAPS · FIRST OVER THE LINE WINS · +5 PTS FOR
  FINISHING" and every phone shows "Get ready: 3", the same line and "Hold the left stick back · snap it forward on GO!"
  (Buttons: "Hold Brake · let go on GO!"). The laps are the race's; the +5 is `jj_session::results::DEFAULT_FINISH_BONUS`.
- **The final lap (.2.4).** `SimEvent::FinalLap` and `HostCmd::RaceCall(FinalLap)`: the tile pops FINAL LAP!, the phone
  toasts and buzzes, and the lap counter on both turns yellow and reads "Final lap". Not sent in a one-lap race.
- **Places and the gap (.2.5).** `SimEvent::PlaceChanged` / `HostCmd::RaceCall(Place)`: "UP TO 3RD! · PASSED #7",
  "DOWN TO 4TH · #7 GOT PAST", "INTO THE LEAD!" (phone: "YOU'RE IN THE LEAD!"). The gap ("12 m behind #5", leader:
  "8 m ahead of #3") is in the room view and the phone HUD.
- **The hold-off** (`crates/jj-wasm-host/src/host/calls.rs`): a place is called once held 1 s; a seat's next call waits
  4 s for a place won, 8 s for a place lost; the lead never waits; nothing for 4 s after GO. In the last live run the
  three phones swapped places 48 times and heard 25 calls. After 0.6 s a call is held to the live place (reworded or
  taken down), so it does not contradict the number beside it.
- **Sharing the tile with hit callouts:** race calls are the tile's own, drawn in its DOM layer in one lane under the
  name row, one at a time (lead > final lap > place; the rest wait up to 3.5 s). Hit callouts stay billboards over cars.
  On the phone one toast shows at a time and a quieter one waits behind a louder one.
- **Checked:** rch `cargo test -p jj-wasm-host --features testing` (92 pass: five hold-off fixtures in `calls.rs`, and
  `a_race_tells_the_tile_and_the_phone_its_laps_the_final_lap_each_place_held_and_the_gap`), `cargo test -p jj-protocol
  -p jj-input -p jj-server -p jj-fixture -p jj-session -p jj-wasm-input`, clippy on protocol, wasm-host and wasm-input;
  web `tsc`; on eris the new journey `web/tests/journeys/race-calls.test.mjs` (passes) and four live-room captures.
- **Protocol bump:** ABI 14, cmd 8, state minor 5; goldens blessed with `rch exec --job --result-dir
  crates/jj-protocol/goldens -- env JJ_BLESS=1 cargo test -p jj-protocol goldens` (it syncs the goldens back).

## What is left

- **Preview:** nothing after `v02-b87cb9a2` was published when this session started. Whoever picks up checks that this
  push's batch built an image and that its preview's smoke passed; the owner rows need a preview of `c251978b` or later.
- **Not seen:** a real phone, TV or GPU; the Buttons and one-stick launch words; the Overview's countdown; a laptop.
- **Still open:** br-654o.1.2.3 (hit callouts over a pack cover each other) is untouched. A race call can cover hit
  callouts over cars far ahead for its two seconds.
- The workspace-wide test matrix was left to CI (the crates that depend on `jj-protocol` were run).

## Found on the way

- Track seed 28 (session seed 27), nine bots, three phone cars on the autopilot: the race was not over after 240 to
  300 s of sim time in any of four runs (the capture ended it from the host). The leader was 268 m clear on its last lap.
- `later:countdown` in the live capture lands after GO (it counts ticks at 60 a second; the sim runs 120). The countdown
  itself is stilled by `phase:Countdown` (`docs/learnings/ui.md`).
- A Playwright page clock that is installed and never run freezes the page's own timers (the HUD's callouts never
  expire, "GO!" stays up): the twelve-seat still shows sizes only.
- Under a software renderer with twelve tiles, sim events reach the page in batches seconds late.

## State

- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- `.beads/issues.jsonl` after the handoffs is uncommitted (the three beads' `batch_pending`): commit it with the next change.
- eris: `~/Work/runs/mh1` (0.5 GiB), `~/Work/runs/mh2` (about 2 GiB: this session reused its snapshot and target dir;
  its `cm-*` folders are this session's stills and logs) and `/tmp/mh-scan` can be deleted. The shell guard refuses
  every recursive delete over ssh, literal paths included, so they are still there. Nothing running.
- Agent Mail identity CyanMountain; no reservations held.
