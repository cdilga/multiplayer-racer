# br-pz5a.5: seeds feel different (and br-8h3u.3: better loops)

Owner, 2026-12-05: "the rng seeded track generation has a very static similar feel. We should support all sorts of
multiple objects. I also reported the loops need to be made better. And we expect more forks and etc while still
counting for track purposes ... More rnd variation in track gen! Better tracks! More z axis variance, and more focus on
crashes".

## How it was measured

`crates/jj-procgen/tests/variety_probe.rs` prepares a bank of 100 seeds as the race does (`playtest::prepare_data`: each
seed's own biome mix and, now, its personality) and reports per seed and over the bank: length class, course family,
biomes, road relief and climb, gap-leaps, loops, bridges, forks and cuts (with branch lengths), small features,
crashable props by kind, dressing kinds, prepare time and the ladder's plan, plus the R28 pair similarity.

    cargo test -p jj-procgen --release --test variety_probe -- --ignored --nocapture

`variety_probe_before` runs the same bank on the shipped data with this bead's additions taken out (no personalities, no
crashables, no cuts). With them absent the generator takes the old code paths and draws the same numbers, so that side
reproduces generator 36 (checked against a run at the pre-change tree: every number within noise; the loop rows differ
by the new `loops.json`). Full tables: `variety-before.txt` (the pre-change tree itself) and `variety-after.txt`.

## What made seeds feel the same (before, 100 seeds)

- **No seed had a character of its own.** Every value in `generator.json` (relief, grade, feature mix, fork density,
  family weights) applied to every seed alike; a seed varied only by its biome mix, its family draw and its own
  random stream. The R28 pair similarity was a mean 0.62 (cv 0.14).
- **The z axis was one band.** Road relief 26-51 m (median 40, **cv 0.15**, nothing at 55 m or over): each biome's
  terrain is routed until the road spans its own `reliefM` (32-44 m), and the rhythm gate floors it at 25 m, so every lap
  was one 30-45 m hill. Climb 40 m/km (cv 0.19).
- **Almost nothing to crash into.** 61 % of laps had the four placeholder cones and nothing else (median **4 props a
  lap, 1 kind**); only Town put out wheelie bins. 1.9 prop kinds a lap.
- **Loops on 13 of 100 laps, never two.** A loop needs about 170 m of straight (45 m step aside, 45 m run-in, the loop's
  ~4 radii, 25 m out) and only the course's set-piece beats (140-180 m) were offered: 94 "short" refusals.
- **Forks on 24 laps, cuts on none.** The cut family (P1-FL10, cuts across tight bends) was absent from
  `generator.json`, so off. Meander forks are geometry-limited: `clear` 2113, `side` 1652, `finish` 1718, `gain>hi` 1545
  refusals (accepted draws, 100 seeds).
- **Under one small feature a lap** (0.91: crests 63 %, jumps 19 %): jumps need a 4.5 % run-up within 0.12 rad of
  straight, which a 40 m hill rarely leaves. Site-limited, not density-limited: raising a density alone moves nothing.
- **Figure eights 3 %:** weight 1.2, but only the epic class (21 %) is long enough for one.

## What changed

- **Personalities** (`crates/jj-procgen/src/personality.rs`, `generator.json` `personalities`): each seed draws one by
  weight from its own `personality` stream (so no other draw moves) and it multiplies the document before the track is
  prepared: relief, grade (at most 0.24), road ride-up (`fill`), swell wavelength, flow beats, the small features, the
  course families, corners and chicanes per km, set-piece beats per km and their length, set-piece density, forks,
  cuts, loop-overs, loops a lap and the crashables. Shipped: `classic` (as before), `mountain` (relief ×2.1, grade ×1.2,
  over the hills), `flatOut` (speedway, long beats, two loops), `technical` (twisty, more corners and chicanes, cuts ×3),
  `jumpFest` (beats ×2.5, set pieces ×2.5, jumps ×3, flow ×3), `spaghetti` (figure eights ×4, loop-overs ×2.5, forks
  ×2, cuts ×2, more corners) and `demolition` (crashables ×3). Applied in `validate::prepare_tuned`, so the race, the
  WASM worker, `jj procgen --mix` and the tuning menu's regenerate all get it; `Report::personality` names it (R90). Every
  multiplier is tunable in the owner menu (`generator.personalities.<name>.<knob>`); a document without
  `personalities` generates as before.
- **Crashables** (`crates/jj-procgen/src/crashables.rs`, `generator.json` `crashables`): loose dynamic props (map
  `props`: the sim makes each a dynamic body that stays for the round; never removed, merged or made static) where cars
  meet them: stacks on the outside of corner exits (55 % of corners) and apexes (15 %), 0.4-1.6 m off the road edge
  inside the chevrons; and roadworks runs of cones and guide posts along an edge (1.2 per km). Each biome's own kit:
  wheelie bins (yellow and red lids), mailboxes, cones, delineators, reflector posts. Densities, not counts; their own
  stream; nothing on the road, the start corridor or a jump, set piece, fork, loop or bridge's stretch.
- **Cuts on in generated tracks** (`forks.cut`: 2 per km, bends of 90 degrees or more, saving 0.5-6 s), and the meander
  forks' gain band widened to -1..3 s (a branch may be a slightly slower alternative line).
- **Loops** (see below): bigger, rounder, a gentler step aside, two a lap where a personality's straights allow, and a
  carry-up assist on the deck.
- `GENERATOR_VERSION` 37. Feel Lab scenes keep their own pieces only: no crashables, no loop, their own cuts.

## Before / after (100 seeds)

Eris, release, native, `playtest::prepare_data` on seeds 0-99. "Before" is the pre-change tree (generator 36 with the
br-xlvx.2 hunk); "after" is this change. Mean (cv) unless said otherwise.

| | before | after |
|---|---|---|
| road relief, m | 39.2 (cv 0.15), 26-51 | 45.3 (**cv 0.33**), 23-94 |
| laps with 55 m or more of relief | 0 | 16 |
| climb, m | 51 (cv 0.27), max 94 | 56 (cv 0.33), max 114 |
| crashable props a lap | 16.5 (median **4**) | 41.8 (median **34**), max 148 |
| prop kinds a lap | 1.9 (median 1) | 3.7 (median 4), up to 6 |
| prop kinds over the bank | 3 (bin, red bin, cone) | 6 (+ mailbox, delineator, reflector post) |
| loops a lap / laps with one | 0.13 / 13 | **0.34 / 29**, up to 2 a lap |
| forks + cuts a lap / laps with one | 0.26 / 24 (no cuts) | 0.41 / 36 (0.21 cuts) |
| fork + cut branch length, m | 164-343 | 28-297 (cuts are 28-60 m) |
| small features a lap | 0.91 | 1.15 |
| gap-leaps a lap | 1.47 | 1.30 |
| course family share | twisty 38, flowing 30, speedway 29, eight 3 % | twisty 46, flowing 24, speedway 27, eight 3 % |
| pair similarity (R28) | mean 0.62, max 1.0 | mean 0.60, max 0.9 |
| prepare time, ms | mean 255 (p90 482, max 1171) | mean 234 (p90 431, max 775) |

Per personality (after; n of 100, means): the knobs move what they say.

| personality | n | relief m | climb m/km | gap-leaps | loops | forks | cuts | small | props/km |
|---|---|---|---|---|---|---|---|---|---|
| classic | 12 | 39.5 | 42.9 | 1.25 | 0.17 | 0.17 | 0.25 | 1.25 | 19.9 |
| mountain | 21 | **60.6** | **51.8** | 1.38 | 0.19 | 0.24 | 0.19 | 0.95 | 26.1 |
| flatOut | 9 | 37.9 | 31.7 | 0.33 | **1.56** | 0.00 | 0.00 | **2.56** | 27.0 |
| technical | 8 | 41.3 | 38.6 | 1.50 | 0.12 | 0.25 | 0.12 | 1.00 | 34.0 |
| jumpFest | 10 | 36.5 | 40.6 | 1.40 | 0.20 | 0.10 | 0.20 | 1.00 | 33.6 |
| spaghetti | 20 | 40.3 | 37.7 | 1.40 | 0.30 | 0.30 | 0.20 | 1.10 | 29.3 |
| demolition | 20 | 46.8 | 43.7 | 1.45 | 0.25 | 0.20 | 0.35 | 0.85 | **42.3** |

Honest reading: relief, crashables, loops and cuts moved a lot; forks and small features moved little. Meander forks and
jumps are limited by where the course leaves room for them (the refusal counts above), not by their densities, so the
`forks` and `jumps` multipliers mostly go unused; `jumpFest` gets its extra air from beats and set pieces rather than
small jumps (its gap-leaps 1.40 against classic's 1.25), and `flatOut` trades its gap-leaps for loops on the same long
straights. The R28 pair similarity barely moved (0.62 to 0.60): it scores route shape, corner order and rhythm, which
the course families still decide; crashables and loops don't enter it.

## Every branch counts (AC2)

- New `crates/jj-procgen/tests/forks.rs` `every_branch_on_the_prepared_tracks_counts_for_the_lap`: on the race's own
  prepared tracks (each seed's mix and personality, cuts included), the autopilot, its choices re-rolled by the sim seed,
  drives every fork's and every cut's branch and the road it skips, and must finish its lap each time without being told
  it missed a gate. Release on eris: **8 prepared tracks, 9 branches (3 cuts), each driven both ways to the lap's
  end**, no missed gate.
- The rule itself is `jj_sim::race` (a gate's window is its whole corridor; no gate inside a fork or cut,
  `jj_map::validate`); `tests/lap_audit.rs` drives every fork's and cut's branch, island cuts and wide lines on every
  family through it as kinematic paths, and now sees cuts on the generated families too (they were off before).
- No `jj-map` change was needed: forks and cuts already count through the gate rules.

## Loops (br-8h3u.3)

`assets/profiles/loops.json` and `crates/jj-sim/src/looping.rs`.

| | before (br-8h3u.3 A2) | after |
|---|---|---|
| radius, m | 12-14 | **13-16** (bank: 13.0-16.0, crown up to 31.9 m) |
| run-out | 3.6-4.4 radii | 3.2-3.8 radii (rounder, more vertical) |
| step aside | 15-18 m over 45 m, then 45 m run-in | 14-16 m (the decks' least is 13.8) over **55 m**, then 35 m run-in |
| posted entry speed | 23.7-24.9 m/s | 24.3-26.6 m/s |
| prepared bank, one a lap (16 seeds x 4 biomes) | loops on 17 of 64 | loops on **20 of 64** (Town 8, Rocks 5, Dirt 4, Bitumen 3) |
| race bank (100 seeds, personalities) | 13 laps with a loop, never two | 29 laps, up to two (`flatOut`: 1.56 a lap) |
| a car on the throttle under the posted speed | falls if the crown needs more | carried up to the posted speed from **75 %** of it (first 10 % of the deck) |

- The assist (`ASSIST_FROM_SHARE`): a car on the throttle (not braking) that reaches the deck at 75 % of the posted entry
  speed or more is set to the posted speed over the first tenth of the deck, as a coaster chain would; the energy is
  booked in the sim's ledger like every ride change. A coasting car, or one much slower, still falls and is put back
  before the loop (AC2's "too slow falls"; jj-sim `too_slow_falls_off_and_respawns_before_the_loop_facing_the_road` coasts
  at posted - 3 m/s and keeps passing).
- Fixtures (`crates/jj-procgen/tests/loops.rs`, all green on the new loops, release on eris):
  - `every_roster_vehicle_completes_every_generated_loop_at_its_posted_speed` (all 7 roster vehicles, bikes included,
    upside down at the crown; a Cruz coasting in 7 m/s under falls and respawns);
  - `a_car_leaves_every_generated_loop_onto_the_road_and_stays_on_the_straight` (the exit doesn't throw cars);
  - new `every_roster_bot_drives_the_step_aside_and_completes_every_generated_loop`: a bot of every roster vehicle
    starts 130 m before the entry (before the step aside) on the autopilot and must ride the loop and leave it: **119 of
    119 approaches completed**; they reached the deck at 1.25-1.64x the posted speed (the road's width lets a car
    straighten the step aside), so bots never needed the assist;
  - new `a_committed_car_at_four_fifths_of_the_posted_speed_is_carried_round_and_a_coasting_one_falls`.
- Corkscrew/helix variety (br-8h3u.6) not attempted: a new deck shape is a jj-map contract change (and the renderer's
  `loop.ts` port), not cheap.

## Contact sheet (AC3)

`contact-sheet.png`: seeds 0-11 as prepared (plan coloured by height on each tile's own scale, fork branches green,
cuts lime, loops magenta rings, set pieces orange squares, bridges white, crashable props as dots by kind; under each,
the lap's height profile on one shared scale). Made by `contact_sheet.py` from the probe's `SKETCH` lines.

Looked at: twelve tiles, seven personalities. Visibly different: seed 1 `spaghetti` is a wiggling figure eight with a
dense prop line through Town; seed 7 `spaghetti` has a fork, a cut and a loop; seeds 4 and 11 `mountain` climb 75 m;
seed 10 `demolition` has stacks at most corner exits and a loop; seed 0 `classic` and seed 8 `jumpFest` are the plain
loops of before. Still alike: most laps are a closed polygon of long straights with a few corners (the course
families' shapes), which this bead skews but doesn't redesign.

## Not covered

- **No in-game capture yet.** The contact sheet is a plan and profile drawing from map data, not the host renderer; the
  self-review's TV captures (`tools/maps/review-landscape.mjs` on the published preview: a mountain, a demolition and a
  spaghetti seed; the crashables at a corner exit; a car at the crown of a 16 m loop for br-8h3u.3 AC3) are still to do.
- **WASM prepare time unmeasured.** Native release on eris: mean 234 ms (was 255), p90 431 (482), max 775 (1171) over
  100 seeds. The 1.5 s prepare budget (br-cxqk) is the browser worker's; `web/host/tests/prepare.test.mjs` and the WASM
  parity run in CI measure it.
- **The sim cost of the props.** Up to 148 dynamic props on a lap (was 96): each is a sleeping Rapier body until hit.
  Not profiled on the host worker.
- **Not owner-driven.** Personalities, prop placement and the loop assist are first values, all in data and the tuning
  menu; the couch decides.
- Forks still appear on only about a third of laps: meander forks need a meander; a straight-road "alternative line"
  family would be the next lever (not built).

## Tests (eris via rch, 2026-12-05; CI's opt-level 1 unless marked release)

Green: `loops` (all 8, release, incl. the two new), `forks::every_branch_on_the_prepared_tracks_counts_for_the_lap`
(release), `variety_probe` (release, ignored), `procgen` and `biome` (goldens re-blessed), `lab` (maps re-blessed),
`tuning`, `setpieces`, `bank` (debug sample), `lap_audit`, `crossings`, `seeds_distinct`, `playtest`, `presets`,
`bikes`, `balance`, `assists`.

Goldens: `tests/goldens/seeds.txt`, `tests/goldens/recipes.txt` and the four course lab maps changed on purpose
(GENERATOR_VERSION 37: crashables, cuts and the new loops; the br-xlvx.2 hunk dropped; the item stations every 80 m
(br-pz5a.3, intended) and grounded at their millimetre pose). Re-blessed with `JJ_BLESS=1` on eris and copied back.

### Fixed in the second pass (coordinator, 2026-12-05)

- **The br-xlvx.2 hunks are dropped** (`course::seed_class` / `design_in_class` and their call in `generate_gated`;
  `course/mod.rs` is back to HEAD). Evidence: with them, `rhythm` failed Twisty 8, Flowing 13 and 15 with or without
  any br-pz5a.5 change; without them the 20-seed rhythm bank passes (release), Town seed 6 keeps 2-3 side streets
  (it had none), and the figure eights lay 17 of 20 overpass leaps (was 12). Redraws draw their own length class
  again (that hunk's purpose, keeping sprint laps sprint after a redraw, is not carried; reopen br-xlvx.2 if wanted).
- **An item station was grounded at its unrounded point** (`stations.rs`) while the terrain pass re-grounds every
  piece at its millimetre pose, so re-running the terrain moved a station 1 mm (`terrain.rs` seed 42, exposed once
  stations came every 80 m). Stations now ground at the pose they are written at; the re-run is identical again.
- **The scatter's evenness counted the item stations** (`scatter.rs` `scattered`): a row of stations on the road every
  80 m read as an uneven scatter (Greybox nnCv 0.49 against < 0.45). The stations aren't scatter; the measure leaves
  them out with that reason in the test.
- **Town-only laps keep their own corner spacing, chicanes and loop-overs** under a personality, and a seed whose ladder
  ends short of its set pieces, rhythm or (Town) a side street tries again without its loops, then without its
  personality (`validate::prepare_tuned`; only short seeds pay).
- The terrain and scatter scaffolds that turn forks off now turn the cuts off too (a cut is a fork branch).
- Cuts are left out of the meander-fork parity test (their trade is grip, judged by the Feel Lab's hairpin-cut runs);
  their lap counting is the AC2 fixture's and the lap audit's.

- **Meander forks keep clear of the start pack and of lopsided savings** (`forks.packClearM` 350 m,
  `forks.maxGainShare` 0.08, new `ForkData` fields). Town seed 1's fork split 260 m after the line: a lone bot drove
  its branch in 9.2 s against 9.6 s of road, but in the 6-car pack the two branch takers lost about 7 s to the bunch at
  the split (16.6 s). Rocks seed 1's fork saved 2.1 s of 10.5 s (20 %) inside the 0.5-3 s band. A split now keeps
  350 m past the finish line, and a branch saves at most 8 % of the road's own (estimated) time, wound in as `gainS`'s
  top always was. Fewer forks place (see the table below).
- `spaghetti` no longer multiplies chicanes (its seed-7 standard lap cost the postie bike a recovery in `bot_pace`).

### State at hand-off

- `cargo test -p jj-procgen` (CI's opt-level 1): every binary green except `arena` (`derby_bots_fly_the_jumps_and_land`,
  `derby_bots_keep_off_the_rim_and_never_park`: the derby session's work). `handling` is green again.
- Release: `procgen`, `biome`, `lab`, `forks` (all four, incl. AC2), `loops` (all eight), `rhythm`, `biomes`,
  `setpieces`, `overpass` green.
- `cargo test -p jj-sim --test loops` (release): 9 passed. `cargo test -p jj-sim --lib`: 44 passed.

### Costs the coordinator should weigh

- **Dropping the br-xlvx.2 hunk brings its class skew back.** Prepared tracks (100 seeds): 50 % epic, 47 % standard,
  **3 % sprint** with personalities; 41/50/9 % without (the data asks 20/50/30). That hunk kept a redraw in the seed's
  class; without it the ladder's redraws drift to long laps that fit every set piece. br-xlvx.2 needs another way.
- **Prepare time:** with the second-chance ladders (8 draws each) the 100-seed bank's mean is 458 ms (360 ms with no
  personality) and its slowest seed 2.4 s native release on eris, over br-cxqk's 1.5 s. With 2 draws per rung the
  slowest was 1.3 s but the rhythm bank and the eights' leaps went short again. Not measured in WASM.
- Forks and cuts per lap fell with the pack and parity rules (forks 0.22, cuts 0.07 a lap; were 0.26 and 0 before
  this bead): more of them is still open.

The before/after tables above predate this second pass; `variety-after.txt` is the final run.
