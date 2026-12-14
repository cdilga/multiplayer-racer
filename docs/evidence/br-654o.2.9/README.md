# br-654o.2.9, br-654o.2.8: races end on time

AzureFrog, 2026-12-14/15. Measured with `jj finish` (new, `crates/jj-tools/src/finish.rs`): full grids on the seed
bank's first 30 tracks, 12 cars each, raced as a room runs them. Cars 0 to 2 are players' cars the autopilot holds
(a phone put down: the idle pace 0.7, not bots, so their finish opens the finish window); the other nine are the host's
bots at easy, normal and hard in turn, on the host's grid order, catch-up on, items on, the track's own laps.
Release build on eris (Linux x86-64), game time, no browser. `before.*` is the build at fac942d5, `after.*` the build
with this bead's changes.

Rerun: `cargo run --release --locked -p jj-tools --bin jj -- finish --check` (about 5 minutes on 12 cores; exit 1 when
outside `assets/profiles/race.json` `envelope`). `--tracks 4,28` names tracks; `--seat-pace 1000` runs the phones' cars
at the autopilot's full pace, as the live capture did.

## Before and after (30 tracks, 360 cars)

| | before | after |
|---|---|---|
| Rounds that ended with every car home | 24 of 30 | 30 of 30 |
| Cars that did not finish | 10 | 0 |
| Rounds ended by the absolute deadline | 1 (seed 20, 573 s) | 0 |
| First finish, min / median / max | 149 / 174 / 229 s | 141 / 177 / 227 s |
| Round end, min / median / max | 198 / 247 / 573 s | 189 / 222 / 264 s |
| Round end after the first finish, min / median / max | 30 / 67 / 416 s | 26 / 43 / 68 s |
| Longest time a car gained under 5 m | to the end of the round (10 cars) | 33.7 s |

The before table's stall columns list only the cars that never finished: the command's stall tracking had a bug (it
took tick 0 for "no mark yet", and `jj finish` starts its race at tick 0), fixed before the after run. Its other
columns are right.

## Why rounds did not end, place by place

1. **Nothing ended a round whose seats did not finish.** With a seat in the race a bot's finish opened no finish
   window, so a room whose seats were stuck ran to the absolute deadline, `max(180 s, 2 x laps x lap / 15 m/s)`:
   636 s on track seed 4, 573 s on seed 20. That is the live room on track seed 4 (not over at 423 s).
   Now: the round ends no later than the finish window plus 30 s after the first car's finish, bot or seat
   (`race.json` `finishWindow.afterFirstCarExtraS`; 2 laps 80 s, 3 laps 90 s), and a seat's finish still brings it
   forward to its own window.
2. **Slow cars fell into gap leaps for ever.** A gap leap is built for a window of speeds; the autopilot scaled its
   whole speed plan by the car's pace, so an idle phone's car (0.7) and an easy bot (0.8) came to the lip under the
   window (`autopilot`: `target_speed = cap * plan.scale`). Seed 20: the 18 m gap at route point 738 (x -366, z 40,
   1885 m round the lap), all three phone cars, 43 respawns each. Seed 4: the 25.6 m gap at route point 637 (x -272,
   z 49, 1625 m), phone car 0, 12 respawns. Seed 19: the 25.5 m gap at route point 856 (2178 m), phone car 2.
   Now: within 80 m of a leap the pace no longer slows the run-up (`LEAP_RUN_UP_M`).
3. **A respawn put a car back where it could not get through.** Seed 19, a hard bot on lap 2 at the 12.1 m gap at
   route point 85 (328 m): 40 respawns from an anchor whose run-up does not reach the leap's speed.
   Now: the third respawn in a row on the same anchor puts the car on the next gate's anchor with that gate counted
   (`recover.carryAfterRespawns`), never across the last finish line. The anchor itself is not moved: br-654o.2.9.1.
4. **A missed gate never cleared.** Seed 26, a normal bot 0.4 m short of the finish, told it had missed gate 0, gained
   nothing for 86 s (the autopilot does not go back). Now: a racing car with no legal progress for 10 s, its driver
   pressing to go, is put back on its anchor (`recover.noProgressAfterS`); a parked car is left alone, and a car that
   has not reached the start line yet is not counted.
5. **Cut off while still moving.** Seed 0 (two easy bots 280 and 297 m short) and seed 27 (one normal bot 121 m short)
   were slow, not stuck: the window closed on them. They finish in the after run.

## The two rooms

- **Track seed 4 (session seed 3), br-654o.2.8: reproduced.** Before, with idle phones: phone car 0 never finished
  (cause 2, the gap at 1625 m) and the round ran 301.6 s. The live room's phones ran at full pace with the phones
  holding throttle, which the capture drove differently, so its three cars' exact places are not reproduced; its
  length is explained by cause 1 (deadline 636 s). After: every car finishes, 234.5 s (first finish 200.2 s). At the
  capture's full pace: over at 248.8 s, one bot 2.4 m short when the window closed, still gaining 9 s before.
- **Track seed 28 (session seed 27): a long round, not a stuck one.** Before: every car finished, the first at 166.1 s
  and the last at 266.6 s, which is "not over after 240 s". After: 216.0 s. At full pace: 203.4 s, every car home.

Fixtures: `crates/jj-tools/tests/finish_cli.rs` (both tracks, idle and full pace), `crates/jj-sim/tests/race.rs` (the
clock after a bot's finish, the seat's finish bringing it forward, no progress, the carry), and
`crates/jj-wasm-host/src/host/tests.rs` (the clock on the room view and the phone's HUD, a seat scored among players).

## R125: the race length

Laps come from the track's length class (`generator.json`: sprint 5, standard 3, epic 2), unchanged. The target is
stated as data: about **180 s to the first finish** (`race.json` `envelope.raceTargetS`). Measured over the 30 tracks:
141 to 227 s, median 177 (race distance 3390 to 4983 m). `jj finish --check` holds a run to 120 to 240 s.

## Not done, not verified

- Cars still lose time at leaps: 304 stalls of 8 s or more over the 30 tracks, the longest 33.7 s (three falls, then
  the carry). br-654o.2.9.1.
- The 2.4 m-short bot on seed 4 at full pace was not traced further (a wreck at the line, by its respawn count).
- Measured in the simulation and seen in a browser room on eris (self-review.md): not on a phone, a TV or a GPU, and
  not played by a person.
