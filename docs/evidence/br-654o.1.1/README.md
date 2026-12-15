# br-654o.1.1 weapon balance: one hit is bounded, no dead item, and CI holds it

Reports: `before.md` / `before.json` (commit 04b53540, nothing changed: the head after the race-rule changes of
8e7c8c80 and 4019c7e5) and `after.md` / `after.json` (this change). Both are `jj balance --check --print` on eris
through RCH (release build): 8 autopilot bots at paces 1000 to 760, slowest at the front of the grid, odds and catch-up
on, bank seeds 0 to 19. Bots, not people. How a value is measured is in `docs/evidence/br-654o.1/README.md`.

## What was wrong: a hit was a swerve off the road

A weapon's spin was a yaw kick. The arcade controller holds a car's line with 6 g of grip and keeps its speed, so the
kick did not spin the car: it turned its travel to wherever its nose ended up, at full speed. On the greybox's main
straight, a Cruz at 38 m/s, one hit each, against the same run un-hit (the new `scenarios/items/one-hit-*.json`, run at
04b53540's strengths):

| One hit, before | What happened | Cost |
|---|---|---|
| Magpie (5 rad/s) | turned 106 degrees in 0.7 s, left the 14 m road at 32 m/s, wrecked and put back | the round, in effect |
| Pie | turned 53 degrees, drove 33 m off the road and into a wall at 37 m/s, still stopped 6 s later | 3.0 s and more |
| Bunger | thrown up, turned round in the air, landed going backwards | 2.2 s |
| Thong | a swerve the autopilot caught | 0.13 s |
| Esky | 10 m/s off, back in a second | 0.12 s |

That is the magpie's cliff (the heading change goes with the square of the kick: 50 degrees at 3.5 rad/s, 106 at 5),
the dead esky, and why every weapon's worst hits cost 6 to 8 s: what a hit cost was whatever stood beside the road.

## What a hit is now

- **It takes a share of the car's speed**, against its motion (`Sim::knock`). A parked or slow car is shoved as
  before (the derby). A Cruz gets 10 m/s back in a second, so a hit worth a second takes about half its speed.
- **A spin is a spin-out** (`items::spin_out`, `arcade::spun`): the tyres let go, the car keeps its line of travel,
  turns once round in about a second with no drive or steering, scrubbing speed at 0.8 g, and is caught pointing the
  way it was. Magpie, thong, pie and the inner two thirds of a bunger's ring spin a car out; the boomerang and the
  esky only wobble it (the esky may not spin a car: `crates/jj-sim/tests/item_contact.rs`, still passing).
- Stopping a car dead for a second costs about 3 s: the cap holds by construction, not by a clamp.

| Item | Share of speed | Spin-out | One hit costs (fixture) | Control back | Off its line |
|---|---|---|---|---|---|
| Magpie | 0.60 | yes | 2.17 s | 1.04 s | 0.5 m |
| Bunger (middle of the ring) | 0.60 | yes | 1.60 s | 1.15 s | 0.3 m |
| Thong | 0.40 | yes | 1.51 s | 1.02 s | 0.3 m |
| Pie | 0.30 | yes | 1.33 s | 1.03 s | 0.7 m |
| Esky | 0.65 | no | 1.12 s | 0.15 s | 1.6 m |
| Boomerang | 0.45 | no | 0.88 s | 0.42 s | 2.7 m |

Odds by position, the 3 s hit shield and the buffs are unchanged.

## Before and after, 20 pack races

| Item | Value a use (before, after; band 0.3 to 4.0) | A hit costs, median (cap 3.0) | A hit costs, p90 | Lands in range (floor 0.5) |
|---|---|---|---|---|
| Magpie | 2.85, 1.04 | 3.82, 1.46 | 7.97, 6.02 | 0.75, 0.71 |
| Bunger | 0.93, 0.40 | 2.46, 1.08 | 7.77, 7.86 | 0.47, **0.45** |
| Thong | 0.64, 0.71 | 0.98, 1.17 | 6.48, 6.31 | 0.77, 0.74 |
| Pie | 0.69, 1.04 | 0.72, 0.95 | 6.48, 2.76 | 0.59, 0.64 |
| Esky | **0.13**, 0.37 | 0.23, 0.57 | 3.56, 3.17 | 0.60, 0.66 |
| Boomerang | 0.85, 0.40 | 1.44, 0.59 | 7.05, 5.81 | 0.66, 0.74 |
| Tinnie | 0.81, 0.75 | buff | | |
| Sanga | 0.70, 0.76 | buff | | |

| Pack | Before | After | Envelope |
|---|---|---|---|
| Lead changes per race | 6.35 | 4.7 | at least 3.5 |
| Overtakes per car per race | 11.0 | 8.3 | |
| Finishing spread, median | 27.0 s | 28.2 s | |
| Last car's gap to the leader, median | 21.1 s | 20.4 s | at most 25 |
| Last car's worst gap, median race | 36.9 s | 33.5 s | at most 42 |
| Last car's worst gap, any race | 57.9 s | 49.3 s | |
| Car last at one third passes someone after | 20 of 20 | **17 of 20** | at least 0.9 |
| Fastest bot wins | 7 of 20 | **6 of 20** | at least 0.5 |
| Winner is one of the two fastest bots | 13 of 20 | 13 of 20 | |
| Hits within 3 s of the last on the same car | 0 of 1371 | 0 of 1467 | 0 |

Lead changes fell against this head's before (6.35) and are up against br-654o.1's tables (3.0 before any balancing,
3.9 after it). Some of the 6.35 was leaders being thrown off the road.

## The passes

| Pass | Lead changes | Last gap | Fastest wins | Esky value | Magpie hit / value | Out |
|---|---|---|---|---|---|---|
| Before (04b53540) | 6.35 | 21.1 s | 7 | 0.13 | 3.82 / 2.85 | esky, magpie hit, bunger in range 0.47, fastest |
| 1: the new hit; esky 0.5, magpie odds as shipped | 4.45 | 19.1 s | 7 | 0.23 | 1.55 / 1.07 | esky, fastest |
| 2: esky 0.65; the back third draws half as many magpies | 3.25 | 20.5 s | 8 | 0.38 | 1.52 / 1.00 | lead changes, fastest |
| 3 (committed): esky 0.65, magpie odds as shipped | 4.7 | 20.4 s | 6 | 0.37 | 1.46 / 1.04 | bunger in range 0.45, last car's passes 0.85, fastest |

## Still out (`jj balance --check` exits 1; child bead)

- **The fastest bot wins 6 of 20 (floor 10).** 7, 7, 8 and 6 over the four rows above: item strengths and the magpie's
  odds do not move it, and halving the magpies cost 1.2 lead changes a race for one more win. A car is hit about 9
  times a race for about a second each, the fastest bot's edge over the next is 3.4 % (about 6 s a race), and it
  starts last. Not tried: the grid order, the pace spread, catch-up, fewer boxes.
- **The bunger lands 0.45 of the time in range (floor 0.5)**; 0.47 before, 0.52 at br-654o.1. Its value is 0.40, the
  lowest of the weapons, and 0.23 on the four CI tracks. Not investigated.
- **The last car passed someone in 17 of 20 races (floor 0.9)**; 20, 19, 20 and 17 over the four rows.
- A hit's p90 is still 6 s for the magpie, thong and boomerang and 7.9 s for the bunger: a hit in a corner still sends
  a car straight on into what is there. The one-hit fixtures are on a straight.

## What holds it

- `scenarios/items/one-hit-<item>.json` (six, in the scenario bank: `crates/jj-tools/tests/scenarios.rs`): one hit
  costs between 0.3 s and 3.0 s against the un-hit run; 1.5 s after it the car is on its wheels, not sliding and
  driving forward; 3 s after it, at 18 m/s or more; never wrecked, rolled or put back. Bands in
  `assets/items/balance.json` `oneHit`; the fixtures are written by `scenarios/items/one_hit.py`.
  New in the fixture runner for this: a baseline row's `baselineAtTick` (a cost in time) and `baselines.every`.
- `jj balance --bank` (`crates/jj-tools/tests/balance_cli.rs`, 67 s in release): bank seeds 0 to 3, `bank` bands in
  the same file: every race item's value 0.15 to 4.0 s, a hit's median cost at most 2.5 s, no hit inside the shield,
  aimed weapons landing at least 0.3 in range, at least 2.5 lead changes, the last car's gap at most 27 s (42 s worst)
  and passing someone in at least half the races.
- Not held in CI: the 20-track bands (above), the fastest bot's share, people, the derby's balance.

## Checked

`cargo test --release` through RCH on eris: jj-sim (46 binaries), jj-fixture, jj-tools (the scenario bank, the bank
subset, finish), jj-session, jj-contracts, jj-wasm-host with and without `--features testing` (its
`bots_pick_up_and_use_items_and_pass_so_skill_decides_the_order` passes unchanged). clippy on jj-sim, jj-fixture and
jj-tools. No fixture or golden was re-blessed. Not run: jj-procgen's tests, the workspace matrix, WASM parity.

## A real room (eris, b4b5039e, fresh WASM)

`web/tests/journeys/live-room-capture.mjs`, Chromium with SwiftShader (not a GPU, not a device): a TV, nine bots and
three phones' cars on the autopilot, two races in real time, 0 page errors. Not a playtest.

| Race | Live time | Weapon hits (12 cars) | Refused by the shield | Takedowns | Wrecks | Finished |
|---|---|---|---|---|---|---|
| Session seed 3 (track seed 4) | 274 s | 105 | 14 | 80 | 1 | ended on the clock; the phones' cars 10th to 12th |
| Session seed 28 (track seed 29) | 181 s | 92 | 14 | 79 | 4 | 12 of 12, 2:22.9 to 3:02.9 |

About nine hits a car a race, one every 25 to 30 s. In the second race Davo was hit 10 times ("Magnet for trouble")
and finished second, 8 s behind the winner; Shazza made 11 takedowns from 10th. **Every spin-out is a takedown**
(the victim's heading turns right round), so pies, thongs, magpies and bungers now fill their thrower's boost meter and
are called on the TV about 80 times a race in a 12-car room. Whether that is more than before was not measured (no
earlier capture's counts are committed). Stills: `live-hit-magpie-tile.jpg` (the thrower's tile: SWOOPED #4!),
`live-results-tv.jpg`. Seen in another still and not this bead's: two callouts overlapping on a tile at the start
("BOOMERANGED BY #4" over a boost call). Track seed 4 is the one the phones' autopilot cars have not finished before (br-654o.2.9).
