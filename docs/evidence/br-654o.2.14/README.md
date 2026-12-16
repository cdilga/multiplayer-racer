# br-654o.2.14, br-654o.2.13: the race waits for players, and a seat nobody drove scores nothing

SageGorge, 2026-12-16. Two rules found wrong by the whole-evening playthrough (`docs/evidence/br-654o.5/`): the first
card most players saw was OUT OF TIME, and a phone nobody touched scored points, won an award and beat a player who
drove. Both were decided by the manager (CloudyMarsh) on 16 Dec; the owner may overrule either.

## The rules as built

**The clock (br-654o.2.14).** The round's clock is the finish window: 60 s and 10 s a lap (80 s for two laps, 90 s for
three; `assets/profiles/race.json` `finishWindow`). It starts when the first car **a player drove** crosses the line.
A bot's finish starts nothing, and neither does the finish of a seat the host's autopilot drove (below). In a room
of only bots the first finish starts it, as before. Until a player is home the race runs on, to every car's finish or
the hard limit, and says so:

| Screen | Bots home, no player yet | A player home | The hard limit's last minute |
|---|---|---|---|
| TV tile of a car still racing | chip: "No clock yet" | "Race ends in N s" | "Race ends in N s" |
| Phone of a car still racing | the gap line says "No clock until a player finishes" for 6 s, then the gap again ("No clock yet" sideways under 800 px wide) | "Race ends in N s" | "Race ends in N s" |
| Phone of a finished car | "Waiting for the others · watch the TV" | "Results in N s" | "Results in N s" |

Before: the clock ran from the first car, bot or not (the window was 30 s shorter and 30 s were added after a bot:
the same 80 and 90 s).

**The hard limit** is unchanged: `max(180 s, 2 x laps x the track's reference lap)` after GO. On the 30 bank tracks
that is **452 to 664 s (7.5 to 11 minutes)**, against a slowest measured finish of 302 s. It was reached in none of
the 90 rounds measured below. It binds only a room where no player ever finishes and some car never does; it now shows
on the clock for its last 60 s. Whether 7.5 to 11 minutes is a number a room accepts is the owner's to say: it is a
backstop nobody measured ran into, so it was left alone.

**Who drove (br-654o.2.13).** The host tells the sim whenever its own autopilot has a seat's car (the phone sat still
for 18 s, went quiet for 2 s, has a menu open, or its player is practising) and when the player takes it back. A seat
whose car the autopilot held for **more than half the ticks it was live** (GO, or dropping in, to its finish or the
round's end) was not driven:

- it is placed where its car came and marked **Autopilot** on the TV's placings and the players' board;
- it scores no points, has no place among the players, holds no award and takes no title from a player, like a bot;
- its finish starts no clock;
- its own phone says "Autopilot drove this one" with its place and time, then "No points this round · Push a stick
  to take over", in place of a cheer or OUT OF TIME;
- nothing sticks to the seat: it is on the next grid as before, and drives the moment a stick moves.

A player who drove most of the race and put the phone down for the last stretch keeps the race. The players' places
and points are among the seats that were driven.

**Derby.** Before (read from the code, not played): an untouched seat's car hunted on the autopilot, its hits credited
at half (an existing rule), was ranked on those raw points with everyone and took the championship points of its
rank (25 for the most). Now the same
test applies: a seat the autopilot held for most of the round is placed by its raw points, marked Autopilot, with no
round points and no award. The half credit for a hit made on the autopilot stays for a seat that drove most of the round.

**What stands for a player in tests.** The test surface's hands-off autopilot (37 journeys race with it) is not the
host's own takeover: a car already on that autopilot when the idle rule fires counts as driven. In a real room no
such car exists.

## Measured: a first-evening player against each bot level

`jj finish --thumbs` (new): 30 bank tracks, 12 cars, the track's own laps, catch-up on, items on. Four seats driven by
`jj feel`'s scripted thumbs on Driving help Some (what a new phone starts on): two first-time thumbs (aim along the
road, a reaction late, lift when a corner looks like too much) and two comfortable ones (turn in on time, lift for what
they can see). Eight bots: three Easy, three Normal, two Hard. Release build on eris, game time, no browser. **A
scripted thumb is not a person**: it never brakes, never uses an item, never learns the track. Report: `thumbs.md`,
`thumbs.json`.

| | first-time thumb (60 races) | comfortable thumb (60) |
|---|---|---|
| Finish, s (min / median / max) | 157.6 / 227.4 / 302.3 | 154.7 / 201.5 / 300.0 |
| Its time against the median Normal bot of its race | 1.23 times (most 1.68) | 1.09 times (most 1.53) |
| Place of 12 (median) | 11th | 9th |
| Behind every Easy bot | 55 of 60 races | 31 of 60 |
| Behind every Normal bot | 58 of 60 | 39 of 60 |
| Behind every Hard bot | 58 of 60 | 44 of 60 |
| Behind the first Easy bot, s (median, most) | 40.7, 89.8 | 17.6, 81.5 |
| Behind the first Normal bot, s (median, most) | 52.0, 111.9 | 25.7, 115.2 |
| Behind the first Hard bot, s (median, most) | 61.1, 121.7 | 32.0, 112.0 |
| Counted out by the old clock in this mixed field (from the first car) | 19 of 60 (32 %) | 1 of 60 |
| Counted out by the old clock against Normal bots alone (from the first Normal bot) | 17 of 60 (28 %) | 1 of 60 |
| Counted out by the clock as built (from the first player) | 7 of 60 (12 %) | 0 |

Bots in the same races finished at 152 / 195 / 257 s (Easy), 141 / 184 / 257 s (Normal) and 137 / 182 / 219 s (Hard):
the three levels are within 7 % of each other. An untouched phone's car on the idle autopilot (pace 0.7) took 1.16
times the median Normal bot's time, so the first-time thumb is slower than a phone left on the couch.

**Which level a new room starts on:** a new room has no bots. A bot added from the Host menu starts on **Normal**.

**The seven first-time thumbs still counted out** were over 80 or 90 s behind the comfortable thumb in their own race
(tracks 5, 11, 12, 15, 26 twice, 28), 6 to 410 m short. That is a player counted out behind a player, which the
decision keeps. The window opened 0 to 62 s after the first car (median 27 s).

**Track 28** (the evening's first race, session seed 27): bots 158 to 196 s; comfortable thumbs 204 and 206 s; one
first-time thumb 255 s, the other cut off when the window closed at 284 s. On 16 Dec the same race ended at 241 s
with none to two of four scripted players home.

**Proposal, not made here** (bots were not retuned): br-654o.2.14.1. A first-evening player is last behind the whole
grid at every level. Smallest change: a bot added from the Host menu starts on Easy, and Easy's pace goes from 0.8 to
about 0.65 of the plan (under the idle autopilot's 0.7).

## Rooms without a driving player, and with players at the autopilot's pace

| 30 tracks, 12 cars | three phones put down, nine bots (`idle.md`) | three players at the autopilot's full pace, nine bots (`driven-full-pace.md`) | four scripted thumbs, eight bots (`thumbs.md`) |
|---|---|---|---|
| Rounds ended with every car home | 30 | 30 | 23 (7 by the window) |
| Cars that did not finish | 0 of 360 | 0 | 8 |
| Round end, s (min / median / max) | 186 / 224 / 285 | 162 / 203 / 249 | 166 / 255 / 311 |
| Round end after the first car, s (most) | 115 | 61 | 142 |
| Rounds that reached the hard limit | 0 | 0 | 0 |

With three phones put down nobody is a player, so no clock runs and the round ends when the last car is home: with the
clock from the first bot (15 Dec) four of those cars were cut off; now none is. `race.json` `envelope.afterFirstFinishMaxS`
went from 110 to 150 for that reason (it is how long the players behind the first car took, no longer a clock's length).

## Stills

`self-review.md` has the table. One bots-first lap of the greybox with a driven phone and an untouched one, the same
script on the build before and after (`web/tests/journeys/clock-capture.mjs`; `room-before.json`, `room-after.json`):
`tv-bots-home-before-after.jpg`, `tv-results-before-after.jpg`, `phones-1-bots-home-before-after.jpg`,
`phones-2-untouched-car-home-before-after.jpg`, `phones-4-results-before-after.jpg`. Before, the untouched phone is
TOP PLAYER with +30 and FASTEST LAP and the player who drove is second with +23; after, the player who drove is first
with +30 and the untouched phone has no points.

## Fixtures

- `crates/jj-sim/tests/race.rs`: a bot's finish starts no clock and the race runs to its hard limit when no player
  finishes; the first player's finish starts the clock however long a bot has been home; an untouched seat's finish
  starts no clock and the first driven seat's does (with a journal replay); away for 40 % of the race is driven, for
  60 % is not, and a phone put down for the last stretch keeps the race.
- `crates/jj-session/src/results/tests.rs`: a seat the autopilot drove has no place and no points, the driven seats
  rank among themselves, and it wins nothing in the room's totals; the same in a derby.
- `crates/jj-wasm-host/src/host/tests.rs`: bots home start no clock, the room view and the phone's HUD say so and
  count the hard limit's last minute, and the untouched seat scores nothing; the first driven seat starts the clock and
  scores though an untouched phone finished ahead, and each phone is told which it was; a derby seat nobody touched
  is placed by its points and scores nothing; building a round's world is not a performance stall (br-42ht).
- `crates/jj-tools/tests/finish_cli.rs`: the two rooms of 14 Dec end with every car home and no clock.
- Browser: `web/host/tests/round-screens.test.mjs` (the board with an autopilot seat; the tiles' chip),
  `web/tests/journeys/c03-states.test.mjs` (the phone's line and cards at four sizes),
  `web/tests/journeys/finish-feedback.test.mjs` (a real room: the 70 s window from a player's finish).

No `jj sim` scenario-bank fixture: the fixture format has neither bots nor away players, and the sim tests above
replay their journals instead.

## Contracts that changed

- `jj-protocol` state: `STATE_MINOR` 7, `Hud.waits_for_player`. Commands: `CMD_VERSION` 10, `ResultRow.autopilot`,
  `HostCmd::Finished.autopilot`. Goldens blessed with `JJ_BLESS=1 cargo test -p jj-protocol goldens`: every `cmd`
  golden carries the version byte, the `state` HUD goldens the new field, `abi/sim-events.bin` the result rows; new
  `state/hud-race-waiting.bin`.
- `jj-sim` journal: `Setup::Absent { car, on }` appended (variant indices unchanged). The state hash gains bytes only
  for a car whose player has been away.
- `assets/profiles/race.json`: `finishWindow.baseS` 30 to 60, `afterFirstCarExtraS` removed,
  `envelope.afterFirstFinishMaxS` 110 to 150.
- Room view: `raceWaitsForPlayer`; `results[].autopilot`. `raceEndsInMs` is now the window a player opened, or the
  hard limit's last minute.
- `jj-session`: `Entrant.autopilot`, `DerbyEntrant.autopilot`, `Classified.autopilot`; `Classified.place` is among the
  driven seats.

## Not done, not verified

- Not played by a person, not on a phone, not on a TV across a room. The stills are scripted pages on eris.
- The hard limit's length was left as it was.
- Bots were not retuned (br-654o.2.14.1).
- A derby with an untouched phone was not played in a browser: the rule is held by the session test and a host
  test (a minute's derby, one driven seat, one untouched: `a_derby_seat_nobody_touched_...`).
