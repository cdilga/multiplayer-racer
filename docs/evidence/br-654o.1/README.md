# br-654o.1 weapon balance: what was measured, what changed, what is still out

Reports: `before.md` / `before.json` (commit 50afe467, nothing tuned) and `after.md` / `after.json` (this change).
Both are `jj balance --print` on eris through RCH (release build): 8 autopilot bots at paces 1000 to 760, slowest at
the front of the grid, catch-up on, on bank seeds 0 to 19, every station box claimed for the car inside it as the host
does. Bots, not people: a proxy for a couch, never a playtest.

Rerun: `cargo run --release --locked -p jj-tools --bin jj -- balance --check` (about 5 minutes on eris; exit 1 while any
envelope below is out; through RCH the output is on stderr, add `--print`).

## How a value is measured

Each pace also laps the same track alone with no items (a ghost). A car's lag is how far behind its ghost it is, in
seconds. An event's effect is the change in lag over the 8 s after it, less the car's median change over every 8 s
window of its race (traffic and catch-up, not the item). A buff's value is its user's median gain; a weapon's is hits per
use x the median loss of a car it hits. (`before.json` added the user's "gain" to a weapon's value too; that is the race
around the throw, not the weapon, and moved no before value by more than 0.1 s.)

## Before and after

| Measure | Before | After |
|---|---|---|
| Lead changes per race | 3.0 | 3.9 |
| Overtakes per car per race | 8.72 | 9.63 |
| Finishing spread, median | 45.2 s | 33.0 s |
| Last car's gap to the leader, median | 30.9 s | 23.2 s |
| Last car's worst gap, median race | 49.6 s | 36.1 s |
| Last car's worst gap, any race | 104.4 s | 73.8 s |
| Car last at one third passes someone after | 20 of 20 | 20 of 20 |
| Fastest bot wins | 7 of 20 | 8 of 20 |
| Hits within 3 s of the last on the same car | 267 of 1448 | 0 of 1370 |

| Item | Value before | Value after | A hit costs (before, after) | Lands in range (before, after) |
|---|---|---|---|---|
| Pie | 8.39 s | 0.57 s | 4.74 s, 0.59 s | 0.64, 0.59 |
| Magpie | 0.81 s | 2.54 s | 2.89 s, 3.88 s | 0.25, 0.66 |
| Thong | 1.21 s | 0.63 s | 1.98 s, 1.04 s | 0.84, 0.75 |
| Bunger | 0.11 s | 0.79 s | 0.32 s, 1.99 s | 0.45, 0.52 |
| Boomerang | 0.09 s | 0.74 s | 0.09 s, 1.31 s | 0.78, 0.67 |
| Esky | 0.01 s | 0.17 s | 0.07 s, 0.26 s | 0.67, 0.63 |
| Tinnie | 0.56 s | 0.78 s | buff | buff |
| Sanga | 0.43 s | 0.70 s | buff | buff |
| Roo bar | -0.01 s | derby only | | |

## What changed and why

- **Odds by position** (`assets/items/odds.json`, validated by `jj_contracts::item::parse_odds`, applied in
  `Sim::offer_stations`): thirds of the cars still racing by rank. Front: esky, pie, sanga, boomerang (strong share
  0.11). Back: tinnie, thong, magpie, bunger (strong share 0.85). The leader never draws a magpie. The roo bar did
  nothing in a race (no rams) and is the derby's. A race's box is a mystery box; a derby's has its own table and is
  still printed with what it holds.
- **Hit shield**: 3 s after a weapon hit no weapon hits that car (`items::HIT_SHIELD_TICKS`), race and derby.
- **A shove never helps**: a boomerang, magpie or bunger from behind pushed its target forward. The part of the shove
  along the car's motion is turned against it (`Sim::against_motion`).
- **Speed alone is not time**: taking 8 m/s off a car cost it 0.17 s (it is back in a second). What costs time is being
  knocked off line, so the boomerang (2.5 rad/s), esky (2.0) and bunger (3.5 at the middle) got a yaw kick.
- **Pie**: spin 3.5 + 0.2/mps (max 8) to 2.5 + 0.12 (max 6), puddle 20 s to 6 s.
- **Magpie**: 32 m/s to 70 (cars race at 35 to 50; it could not catch a leader), turn 3.2 to 4.0 rad/s, hit radius 2.4
  to 3.0 m, shove 6.5 to 8 m/s, spin 4.5 to 5 rad/s.
- **Tinnie**: gain 1.4 to 2.2, 2.5 s to 6 s, and it follows the throttle (6 s of push whatever the pedal did carried
  a bot off the first corner). **Bots on a boost plan 8 % faster**, capped at the fastest bot's plan: before, a boost
  only got a bot back to its own plan sooner.
- **Bunger**: radius 9 to 12 m, blast 9 to 13 m/s, and the lob aims at the target's height (thrown level it landed
  short of a car up a rise). **Thong**: turn 3.4 to 5.0 rad/s. **Esky**: the car that springs it loses 40 % of its
  speed (at most 10 m/s) and is nudged off line (no harder: see below).

## Envelopes (`assets/items/balance.json`) and reasoning

Party racers keep items in two tiers: something light the leader can use to defend, and something strong that the back
draws. So: every race item worth 0.3 to 4.0 s a use (under: nobody wants it; over: the race is that item); one hit
costs at most 3.0 s (median); 3 s hit shield; an aimed weapon used in range lands at least half the time; and for the
pack: at least 3.5 lead changes a race, the last car a median 25 s or less behind (42 s at worst in the median race),
it passes someone in 9 of 10 races, and the fastest bot wins at least half.

Held now: seven of eight item values, the shield (0 re-hits), every aimed weapon's share (the bunger 0.52), lead
changes (3.9), the last car's gap (23.2 s median, 36.1 s worst in the median race) and its passes (20 of 20).
**Out** (`jj balance --check` exits 1; moved to br-654o.1.1):

- The esky is worth 0.17 s a use (floor 0.3). Its spin cannot be raised: a car driving into an item is never set
  spinning past 3 rad/s (owner 2026-10-24, `crates/jj-sim/tests/item_contact.rs`), and at 5.5 rad/s (worth 0.85 s) that
  fixture failed. It needs another kind of cost, or its place as the leader's most likely draw needs rethinking.
- The magpie's hit costs 3.88 s (cap 3.0). At 6.5 m/s and 3.5 rad/s it cost 0.2 s, at 8 and 5 it costs 3.9 to 5.0, at
  10 and 6 it cost 5.5: there is a cliff where a leader at full speed spins right round. The value between is not found.
- The fastest bot wins 8 of 20 (10). It won 7 of 20 before any change: from the back of an 8-car grid, 3.4 % of pace
  over the next bot is about 6 s a race. The top two paces win 12 of 20.
- "No single hit costs more than a stated cap of lost control" is measured here as lag (which includes whatever the
  car then ran into), not asserted on a fixture of one hit. Nothing in CI runs `jj balance --check`.

## The four passes

| Pass | Lead changes | Last gap median | Spread | Fastest wins | Magpie hit / value | Esky value |
|---|---|---|---|---|---|---|
| 1: odds, shield, first strengths (magpie 6.5 m/s, 3.5 rad/s; esky slow only) | 3.0 | 24.7 s | 36.3 s | 7 | 0.22 s / 0.20 | 0.10 |
| 2: yaw kicks, magpie 10 m/s and 6 rad/s, esky 4.5 rad/s, bots 15 % faster on a boost | 7.1 | 22.2 s | 28.3 s | 7 | 5.47 s / 4.38 | 0.22 |
| 3: magpie 8 and 5, esky 5.5 rad/s and 40 % | 4.65 | 29.75 s | 37.0 s | 9 | 5.01 s / 3.33 | 0.85 |
| 4 (committed): esky 2.0 rad/s, bots 8 % faster on a boost | 3.9 | 23.2 s | 33.0 s | 8 | 3.88 s / 2.54 | 0.17 |

Pass 3 broke two older fixtures, which is why pass 4 exists: the esky's 5.5 rad/s spin (item contact, above), and bots
15 % faster on a boost made Easy bots finish level with Normal ones in the host's four-race fixture
(`bots_pick_up_and_use_items_and_pass_so_skill_decides_the_order`). Pass 2 had the most lead changes and the closest
finish; a strong esky (the front's item) spreads the pack again because it punishes the cars chasing.

## Not covered

- No person has played it. No browser run, no capture: the mystery box model, the TV tile's "what it does" line and the
  phone's draw toast are written and type-shaped but unseen (child bead).
- Derby: the table and the shield apply; only the existing derby fixtures were run, no derby report.
- `jj-procgen`'s tests and the browser journeys were not run here; CI runs them.
