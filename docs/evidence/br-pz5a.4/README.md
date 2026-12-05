# br-pz5a.4: a clear way to win a derby without wrecking your own car

Owner, 2026-12-05: "a clear way to win derby mode without killing your own car … more focus on crashes … More meta
strategy." Owner, 2026-11-17: "easier to intuit how you can damage other cars more without damaging your own car so you
can actually win".

## The plan a player is told

On the countdown (TV), in three lines: **Hit them with your nose: it's armoured · Side and rear hits score double · walls
barely hurt · Every hit you land patches your car · a wreck costs you points.** On the phone, whenever no hit callout is
showing (it used to vanish after the first hit): **Hit with your nose · side hits score double.** The TV's Overview strip
is titled "Derby points · nose hits win" and counts "N pts" (it said "Damage dealt" / "N dmg"; points are no longer raw
damage). Each car's health (five zones) and points were already on the TV tile and the phone (br-bhkz.2); unchanged.

## The rules (assets/profiles/derby.json, all data)

| Field | Before | After | What it does |
|---|---|---|---|
| `strikerTake` | 0.3 | 0.3 | Share of its own damage the car that brought the closing speed keeps, on any part but its nose |
| `noseTake` | (none) | 0.1 | The same on its nose: the front bumper and the front wheels. **The armoured ram.** |
| `strikeShare` | (none) | 0.6 | A car that brought at least this share of the closing speed was the striker: its own damage in that hit **scores nobody** (before, the rammed car scored off the rammer's bumper and took the wreck bonus when the rammer lost a wheel) |
| `sideScore` | (none) | 2 | Points per HP on a rival's doors, back or rider (T-bones and rear-enders pay double) |
| `repairShare` | (none) | 0.3 | Each hit a car lands as the striker patches its own most-damaged attached part by 0.3 of the damage dealt (never past new, never a part that's off) |
| `wreckCost` | (none) | 25 | A wrecked car drops 25 points (never below 0); the wrecker still earns +20 |
| `junkTake` | 0.25 | 0.1 | Walls, rocks, the ground and junk nobody threw cost a tenth ("walls barely hurt"); a shove by a rival still bites in full and is the rival's points |

Code: `crates/jj-sim/src/derby/rules.rs` (fields), `crates/jj-sim/src/damage/episodes.rs` (the striker's share charged at
close by part, the repair), `crates/jj-sim/src/damage/mod.rs` (`CarDamage::is_nose`, `CarDamage::repair`,
`EpisodeRecord::share`), `crates/jj-sim/src/derby/mod.rs` (`Scoring`: own-ram exclusion, side score, wreck cost).

## Step 1 findings (before: clean HEAD 79327ff6, 2026-12-05)

- **What a ram costs, attacker against victim** (`crates/jj-sim/tests/derby_hits.rs`, the yard): a 9 m/s nose-first
  T-bone into a standing car's doors costs the rammed car 68 HP. The rammer paid 34 HP in a race and ~10 HP in a derby
  (`strikerTake` 0.3 on every part, front and front wheels included). A 6 + 6 m/s head-on cost both alike. After: the
  rammer pays 3.4 HP (`noseTake`), the rammed car still 68, and the rammed car scores 0 (was 3.4 points' worth off the
  rammer's bumper, and the wreck bonus if the rammer's front wheel came off).
- **By zone in a bot round** (probe, per hit; before had no share on the record, so roles are from the after run): the
  striker's nose takes 6.5-7.0 HP a hit on the bumper and 3.9-5.9 on a front wheel; the struck car takes 36-39 HP a hit on
  its doors, 19-35 on its back, 15-22 on a wheel. Before, all car-on-car hits averaged 20 HP on a front, 12-17 on a front
  wheel, 30-37 on a door.
- **Self-damage, before:** junk and walls were 22-30 % of all damage (2026-12-05 HEAD; 39-51 % before br-bhkz.1), and the
  front wheels took the most hits of any part (116-143 hits a round from cars and 143-206 from junk). A rammer's own
  bumper and front-wheel damage scored for the car it hit.
- **Scoring and the winner, before:** 1 point a HP of rival damage, +5 a detach, +20 a wreck (bots half). Winner = most
  raw points. Being wrecked cost nothing and handed you a fresh car.
- **How fast a car wrecks, before:** 12, 12, 16 wrecks a round (6 cars, 3 min), one car about every 11-15 s, every one a
  wheel loss; per car about once every 70-90 s. The 2026-11-17 baseline (before br-bhkz.1) was 28 a round.

## Bot derby, before and after

Six Cruz Missiles on the autopilot (paces 800, 800, 900, 1000, 900, 1000), 3-minute derby, seeds 1-3, sim only (no host
item boxes handed out). `cargo test -p jj-procgen --release --test derby_probe -- --ignored --nocapture`, 2026-12-05.
"Before" is clean HEAD 79327ff6; "after" is HEAD plus this bead's files only (the shared tree carried other helpers'
in-flight edits that didn't compile at the time). **Correction:** these two columns ran natively on the Apple Silicon Mac,
not eris: RCH doesn't intercept a build outside the project's tree, and the snapshot lived in a scratch directory. The
integrated tree's numbers on eris (x86, RCH) are in "After integration" below.

| | 2026-11-17 baseline | Before (HEAD) | After |
|---|---|---|---|
| Wrecks a round | 30, 26, 28 | 12, 12, 16 | **5, 7, 11** |
| Wrecks nobody scored (self-inflicted: walls, unthrown junk, a car's own ram) | 5, 4, 8 | 2, 0, 3 | **0, 1, 1** |
| Junk and walls, share of all damage | 51, 39, 42 % | 22, 27, 30 % | **16, 16, 21 %** |
| Detaches a round | | 51, 57, 60 | 34, 40, 54 |
| Winner = most rival damage dealt as the rule pays it | | yes (seed 2 a tie) | **yes, all three** |
| Winner's raw HP dealt against the most | | top, top, top | top, 97 %, top |

Per car after (points / raw HP dealt / as paid (side x2) / HP taken / wrecks / self-wrecks):

- seed 1: winner car 3 663 / 900 / 1331 / 689 / 1 / 0; the rest 418-561 points.
- seed 2: winner car 0 775 / 947 / 1605 / 1066 / 2 / 0; car 3 dealt the most raw HP (977) but less of it on sides and
  wrecked itself once: 750.
- seed 3: winner car 4 1043 / 1427 / 2135 / 1647 / 3 / 0; the rest 574-885.

The derby bots already play the plan without changes: in the after rounds 57-78 of a round's striker hits landed nose
first against 4-11 with a door.

## Fixtures

- `crates/jj-sim/tests/derby_hits.rs`
  - `a_car_that_only_rams_with_its_nose_ends_healthier_and_outscores_a_passive_car` (acceptance 1): car 1 rams only
    with its nose, six times at 8 m/s into the doors and tails of cars 0 and 2; car 3 never touches anyone. Measured: the
    rammer took 19.8 HP and ends at 100 % (its hits patched it), the cars it hit took 163 and 165 HP and end at 78 %;
    points 657 for the rammer, 0 for the two it hit and 0 for the passive car; no wrecks.
  - `a_nose_ram_costs_the_rammer_a_tenth_and_the_rammed_car_all_of_it` (was "a third"): 3.4 HP against 68.
  - The head-on, wall, shove-into-wall and stomp fixtures are unchanged and pass.
- `crates/jj-sim/src/derby/tests.rs`: side and rear hits score double; a rammer's own damage and wheel-loss wreck score
  nobody; a wreck costs the wrecked car points but never below 0; the repair patches the worst attached part and never
  past new.
- `crates/jj-procgen/tests/derby_probe.rs`: `a_bot_derby_is_won_by_the_car_that_deals_the_damage` (acceptance 2,
  ignored: three 3-minute rounds, run in release) asserts the winner dealt the most rival damage as paid and within a
  tenth of the most raw HP, and that self-inflicted wrecks are at most a quarter of the 28-a-round baseline.
- `scenarios/derby/derby-ram.json`: the rear-ended car now scores 0 (was "both are credited what they dealt").

## Tests run (2026-12-05, Apple Silicon Mac natively, on clean HEAD 79327ff6 plus this bead's files)

- `cargo test -p jj-sim --lib` (41, incl. 13 derby ledger tests), `--test derby_hits` (6), `--test damage`,
  `--test damage_attribution`, `--test wreck`, `--test items_weapons` (6), `--test items_arena`,
  `--test promo_derby_items`: all pass.
- `cargo test -p jj-tools --release --test scenarios` (the whole scenario bank, `scenarios/derby/` included): pass.
- `cargo test -p jj-wasm-host --release derby` (5): pass.
- `cargo test -p jj-procgen --release --test derby_probe -- --ignored` (both): pass.
- `cargo clippy -p jj-sim -p jj-procgen --all-targets -- -D warnings`: clean. `tsc --noEmit` in `web/`: no errors in
  the derby files (the shared tree's `web/host/src/render/map/map.ts` had another helper's errors at the time).
- Not run: the rest of jj-sim's integration tests (assist and handling suites; untouched paths), the whole of
  jj-wasm-host, the Playwright journeys (`g06-derby` asserts the renamed strip title and "pts").

## After integration (f48a7bbb + br-pz5a.4 follow-up, eris via RCH, 2026-12-05)

Two jj-procgen arena tests were red on the integrated tree. Bisected on eris (`git archive` of each commit into
`~/Work/runs/pz5a4-bisect`, nothing edited in the clone): both pass at 577633c4 and both fail from 5bc1ccf9 (br-pz5a.1's
steering and the bikes), before this bead's rules. f48a7bbb then dropped the score events a minute (140 at 577633c4 to 89).

- `derby_bots_fly_the_jumps_and_land` ("no crash landings", 1): traced, the crash was car 3 beached on a table-top's
  edge at 1-2 m/s on two wheels, rear-ended by car 4 at 7.5 m/s, thrown 3 m off the side and down at 46 degrees. A derby
  hit, not a bot flying a jump. The test now counts a flight as the bot's own only when no rival hit the car within a
  quarter second of its takeoff, and prints the thrown ones apart. Now: 23 landings by 9 of 13 bots (10 crossover),
  tiers [4, 15, 4, 0], 1 more thrown by a rival.
- `derby_bots_keep_off_the_rim_and_never_park`:
  - "everyone smashes" measured score events, which this bead's rules intentionally cut (a rammer's own damage scores
    nobody; before, the rammed car scored off the rammer's bumper too). Car-on-car hits (damaging contact episodes) rose
    from 113 a minute at 577633c4 to 118 at f48a7bbb while score events fell 140 to 89. The test now counts hits, at
    least 100 a minute.
  - The worst car spent 35 % of its minute slow, split by cause: slow next to a rival 1953 samples (1599 at 577633c4),
    wedged on the island or a table-top's edge for a second at a time before backing off. Bots now back off after 0.6 s
    of no way (`assets/profiles/assist.json` `bots.derby.stallS`, was 1.0; 0.75 measured 29 % worst, 0.5 22 % with the
    field 25.5 % on the bank). Now: worst 25 %, field 4.3 % rim-parked, 2.4 % tilted, 20 % on the bank, 110 hits a minute.
- The bot derby on eris with the integrated tree and stallS 0.6: wrecks 7, 8, 9; nobody scored 1, 0, 2; junk and walls
  22, 14, 17 %; the winner dealt the most rival damage as paid in all three (seed 1 car 4 831 points, seed 2 car 3 787,
  seed 3 car 1 936).

## Not measured / open

- **Visual self-review not done here.** The TV countdown tips, the phone's tip line and the strip's title changed; the
  stills want `JJ_CAPTURE_DIR=… node web/tests/journeys/derby-fun-capture.mjs` on a build of the integrated tree.

- People. Bots drive evenly; whether 5-11 wrecks a round feels like enough carnage is the playtest's call. The knobs are
  `repairShare` and `wreckCost` (fewer wrecks, more survival) against `noseTake` and `sideScore`.
- The most aggressive car can still win while wrecked most (seed 3: 3 wrecks, 1043 points): dealing damage outweighs a
  25-point wreck. That is the intended plan (hit hard, with the nose) but the owner may want `wreckCost` higher.
- A wreck's cost has no callout of its own on the phone or TV (the points drop shows; `Ledger::wreck_costs()` is there
  for a "-25 WRECKED" callout in `jj-wasm-host`).
- A repair pickup / armour item is not added: the repair is "hits heal you" instead (no item-system change).
