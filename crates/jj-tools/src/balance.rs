//! `jj balance [--cars N] [--seeds N] [--from SEED] [--out <dir>] [--print]` (br-654o.1): the pack-race balance report.
//! Bot packs race the seed bank's generated tracks as the host runs them (bots on the autopilot at a spread of paces,
//! or with `--levels` the host's own bot levels, a third of the pack each; slowest at the front of the grid, catch-up on, every station box claimed for the car inside it), and the report says
//! what each item is worth and how the pack behaved, as data: `balance.json` and `balance.md` in
//! `target/jj-runs/balance/` (or `--out`); `--print` also writes both to stdout (`balance.md`, a `---json---` line, then
//! `balance.json`), for runs whose files stay on another machine.
//!
//! What an item is worth is measured against a ghost: each car's pace laps the same track alone, with no items, and a
//! car's lag is how far behind that ghost it is, in seconds. An event's effect is the change in lag over the `WINDOW_S`
//! after it, less the car's median change over every window of its race (traffic and catch-up, not the item).
//!
//! Takedowns (br-654o.1.3) are counted too: how many a race, split by a spin or a wreck and by whether the attacker's
//! weapon had just hit that car (within the takedown's spin window for a spin, the 10 s a wreck's instigator reaches
//! back for a wreck) or it was a ram, and how much boost meter they paid (what the meter actually gained: it is full
//! at 1).
//!
//! `--check` also holds the report to the stated envelopes (`assets/items/balance.json`: every race item's value in its
//! band, a hit's cost under its cap, no hit inside the hit shield, aimed weapons landing their share, and the pack's
//! lead changes, last-car gap and fastest-bot share) and lists each one in the report.
//!
//! `--bank` (br-654o.1.1) is the subset the scenario bank holds in CI (`crates/jj-tools/tests/balance_cli.rs`): the few
//! seeds named by the envelopes' `bank`, checked against that section's own bands (wider where four races are too few
//! to say; what it leaves out is stated there).
//!
//! Exit 0 written (and inside every envelope with `--check`), 1 an envelope is broken, 2 usage or I/O.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::ExitCode;

use jj_map::{LoadedMap, canonical_bytes, load_canonical};
use jj_sim::assist::{BotSkills, CatchUp};
use jj_sim::items::EventKind;
use jj_sim::{CarId, Sim, TICK_HZ, VehicleProfile};
use jj_types::{SeatId, items::ItemId};
use serde_json::{Value, json};

const USAGE: &str = "usage: jj balance [--cars <n>] [--seeds <n>] [--from <seed>] [--out <dir>] [--print] [--check] [--bank] [--levels]";
/// The stated envelopes (br-654o.1), chosen from docs/evidence/br-654o.1's before and after reports.
const ENVELOPES: &str = include_str!("../../../assets/items/balance.json");

/// Holds a report to the envelopes: one row each (`name`, `value`, `min`, `max`, `ok`). A missing value is not ok.
pub fn check(report: &Value, envelopes: &Value) -> Vec<Value> {
    let mut rows = Vec::new();
    let mut row = |name: String, value: &Value, min: &Value, max: &Value| {
        let v = value.as_f64();
        let ok = v.is_some_and(|v| {
            min.as_f64().is_none_or(|m| v >= m) && max.as_f64().is_none_or(|m| v <= m)
        });
        rows.push(json!({ "name": name, "value": value, "min": min, "max": max, "ok": ok }));
    };
    let (items, e) = (&report["items"], envelopes);
    for (id, s) in items.as_object().into_iter().flatten() {
        // An item no race table gives (the roo bar) has no race value to hold.
        if s["uses"].as_u64().unwrap_or(0) == 0 {
            continue;
        }
        row(
            format!("{id}: value per use (s)"),
            &s["valueS"],
            &e["valueS"]["min"],
            &e["valueS"]["max"],
        );
        if !s["victimLossS"]["all"].is_null() {
            row(
                format!("{id}: a hit costs, median (s)"),
                &s["victimLossS"]["all"],
                &Value::Null,
                &e["hitCostMedianMaxS"],
            );
        }
        if e["aimed"]
            .as_array()
            .is_some_and(|a| a.iter().any(|x| x == id))
        {
            row(
                format!("{id}: lands when used in range"),
                &s["hitRateInRange"],
                &e["inRangeHitShareMin"],
                &Value::Null,
            );
        }
    }
    let (p, pe) = (&report["pack"], &e["pack"]);
    let none = Value::Null;
    row(
        "hits inside the hit shield".into(),
        &p["reHitsWithin3S"],
        &none,
        &json!(0),
    );
    row(
        "lead changes per race".into(),
        &p["leadChangesPerRace"],
        &pe["leadChangesPerRaceMin"],
        &none,
    );
    row(
        "last car's gap, median (s)".into(),
        &p["lastGapMedianS"],
        &none,
        &pe["lastGapMedianMaxS"],
    );
    row(
        "last car's worst gap, median race (s)".into(),
        &p["lastGapWorstMedianS"],
        &none,
        &pe["lastGapWorstMedianMaxS"],
    );
    row(
        "races where the last car passed someone".into(),
        &p["lastCarOvertakesShare"],
        &pe["lastCarOvertakesShareMin"],
        &none,
    );
    row(
        "races the fastest bot won".into(),
        &p["fastestBotWinShare"],
        &pe["fastestBotWinShareMin"],
        &none,
    );
    rows
}
const S: u64 = TICK_HZ as u64;
/// Progress is sampled this often (ticks): 0.1 s.
const SAMPLE: u64 = S / 10;
/// An event's effect is read over this long after it (s).
const WINDOW_S: f32 = 8.0;
/// Order changes count from this long after GO (s): the grid sorting itself out is not a race.
const SETTLE_S: u64 = 8;
/// One car passes another when it is this far ahead of it (m): side by side is not a pass.
const PASS_M: f32 = 3.0;
/// A race that runs this long (s of game time) is cut off.
const MAX_RACE_S: u64 = 900;
/// A second hit on a car within this of the last (s) is a re-hit.
const REHIT_S: f32 = 3.0;

const LEVELS: [&str; 3] = ["easy", "normal", "hard"];
/// The pace pack (per mille of the autopilot's plan): eight paces a little apart, which is what the host's levels were
/// until 16 Dec 2026 (a hard bot down to between an easy bot and an idle seat). The envelopes were chosen on it.
const PACE: (f32, f32) = (1000.0, 760.0);

/// One car of the pack: a pace of the plan and nothing else, or one of the host's bot levels at its turn in the
/// level's spread ([`BotSkills::turn_milli`]).
#[derive(Clone, Copy)]
enum Role {
    Pace(u16),
    Level(u8, i16),
}

impl Role {
    fn apply(self, sim: &mut Sim, car: CarId) {
        match self {
            Role::Pace(milli) => sim.set_bot_pace(car, milli),
            Role::Level(level, turn) => sim.set_bot_skill(car, level, turn),
        }
    }

    fn name(self) -> String {
        match self {
            Role::Pace(milli) => format!("pace {milli}"),
            Role::Level(level, turn) => format!("{} {turn:+}", LEVELS[usize::from(level.min(2))]),
        }
    }

    fn hard(self) -> bool {
        matches!(self, Role::Level(2, _))
    }
}

/// The pack, by grid slot (slot 0 is the front: slowest first, as the host grids its bots). The pace pack: a spread
/// of paces a few per cent apart, which is a pack that races as one and what the item envelopes were chosen on.
/// `--levels` (br-654o.2.14.1): the host's bot levels instead, a third of the cars each (three Easy, three Normal and
/// two Hard of eight) as `assist.json` `botSkills` makes them. Since 16 Dec 2026 the levels are far apart on purpose,
/// so a room mixing all three is not a pack: its lead changes and its last car's gap say what that mix costs.
fn pack(cars: usize, levels: bool) -> Vec<Role> {
    if !levels {
        let pace = |i: usize| {
            if cars < 2 {
                return PACE.0 as u16;
            }
            (PACE.0 - (PACE.0 - PACE.1) * i as f32 / (cars - 1) as f32).round() as u16
        };
        return (0..cars)
            .map(|slot| Role::Pace(pace(cars - 1 - slot)))
            .collect();
    }
    let counts = [cars.div_ceil(3), (cars + 1) / 3, cars / 3];
    (0..3u8)
        .flat_map(|level| {
            let n = counts[usize::from(level)];
            (0..n).map(move |k| Role::Level(level, BotSkills::turn_milli(k, n)))
        })
        .collect()
}

/// A use is in range when a rival is within this cone (cosine) and distance (m) of the direction it was used in.
fn range(item: ItemId) -> Option<(f32, f32)> {
    use jj_sim::items::{boomerang, bunger, pie, thong};
    match item {
        ItemId::Boomerang => Some((boomerang::AIM_COS, 49.0)),
        ItemId::Thong => Some((thong::AIM_COS, thong::AIM_RANGE_M)),
        ItemId::Bunger => Some((bunger::AIM_COS, bunger::AIM_RANGE_M)),
        ItemId::Pie => Some((pie::AIM_COS, pie::AIM_RANGE_M)),
        ItemId::Esky => Some((0.9, 30.0)),
        ItemId::Magpie => Some((-1.0, f32::MAX)),
        ItemId::Sanga | ItemId::Tinnie | ItemId::RooBar => None,
    }
}

struct Use {
    sample: usize,
    car: u32,
    item: ItemId,
    effect: u64,
    band: usize,
    in_range: bool,
}

struct HitRec {
    sample: usize,
    victim: u32,
    item: ItemId,
    effect: u64,
    band: usize,
}

/// One takedown (br-654o.1.3).
struct TakedownRec {
    wreck: bool,
    /// The attacker's weapon had just hit the victim (see the module's head); else a ram.
    weapon: bool,
    /// What the attacker's boost meter gained.
    boost: f32,
}

struct RaceRun {
    seed: u64,
    laps: u32,
    length_m: f32,
    /// Each car's progress (m) at each sample, from GO.
    progress: Vec<Vec<f32>>,
    /// Each car's finish, in samples from GO.
    finished: Vec<Option<usize>>,
    draws: Vec<(ItemId, usize)>,
    uses: Vec<Use>,
    hits: Vec<HitRec>,
    lead_changes: u32,
    overtakes: Vec<u32>,
    /// Overtakes the car that was last a third of the way through the leader's race made after that.
    last_overtakes: u32,
    winner: u32,
    takedowns: Vec<TakedownRec>,
}

use jj_sim::items::odds::band;

pub(crate) fn load(seed: u64) -> Option<(LoadedMap, f32)> {
    let p = jj_procgen::playtest::prepare(seed);
    if !p.valid {
        return None;
    }
    let map = load_canonical(&canonical_bytes(&p.map), &jj_procgen::registry()).ok()?;
    Some((map, p.course.length_m as f32))
}

/// A lone car of a pack car's level and turn, with no items: its progress at each sample from GO (the ghost).
fn ghost(map: &LoadedMap, seed: u64, laps: u32, role: Role) -> Vec<f32> {
    let mut sim = Sim::new(map, &jj_procgen::registry(), seed, VehicleProfile::cruz());
    let car = sim.spawn_grid(1)[0];
    sim.start_race(laps);
    sim.set_autopilot(car, true);
    role.apply(&mut sim, car);
    let mut out = Vec::new();
    while !sim.race().is_finished(car.0) && sim.tick() < MAX_RACE_S * S {
        sim.step();
        if let Some(go) = sim.race().started_at
            && sim.tick() >= go
            && (sim.tick() - go).is_multiple_of(SAMPLE)
        {
            out.push(sim.race().progress_m(car.0));
        }
    }
    out
}

/// When the ghost reached `progress` (s from GO), running on at its average speed past its finish.
fn ghost_time(ghost: &[f32], progress: f32) -> f32 {
    let dt = SAMPLE as f32 / TICK_HZ as f32;
    let i = ghost.partition_point(|&p| p < progress);
    if i == 0 {
        return 0.0;
    }
    if i >= ghost.len() {
        let last = ghost.last().copied().unwrap_or(1.0).max(1.0);
        return ghost.len() as f32 * dt * progress / last;
    }
    let (a, b) = (ghost[i - 1], ghost[i]);
    (i as f32 - 1.0 + if b > a { (progress - a) / (b - a) } else { 0.0 }) * dt
}

fn race(seed: u64, map: &LoadedMap, length_m: f32, cars: usize, levels: bool) -> RaceRun {
    let laps = jj_procgen::tuning::GeneratorData::shipped().laps_for_length(f64::from(length_m));
    let mut sim = Sim::new(map, &jj_procgen::registry(), seed, VehicleProfile::cruz());
    // Grid slot 0 is the front: slowest first, as the host grids its bots, so pace shows by passing.
    let ids = sim.spawn_grid(cars);
    for (&id, &role) in ids.iter().zip(&pack(cars, levels)) {
        sim.set_autopilot(id, true);
        sim.set_bot(id);
        role.apply(&mut sim, id);
    }
    sim.set_catch_up(CatchUp::Light);
    sim.start_race(laps);
    let seat = |car: u32| SeatId(u32::MAX - car);
    let mut run = RaceRun {
        seed,
        laps,
        length_m,
        progress: vec![Vec::new(); cars],
        finished: vec![None; cars],
        draws: Vec::new(),
        uses: Vec::new(),
        hits: Vec::new(),
        lead_changes: 0,
        overtakes: vec![0; cars],
        last_overtakes: 0,
        winner: 0,
        takedowns: Vec::new(),
    };
    let mut order: Vec<u32> = (0..cars as u32).collect();
    let (mut seen_events, mut seen_hits, mut seen_takedowns) = (0, 0, 0);
    let mut overtakes_at: Vec<Vec<usize>> = vec![Vec::new(); cars];
    let pay = sim.takedown_profile().clone();
    let spin_ticks = (pay.spin_window_s * TICK_HZ as f32) as u64 + 2;
    while sim.race().over.is_none() && sim.tick() < MAX_RACE_S * S {
        let mut meters: Vec<f32> = (0..cars as u32)
            .map(|c| sim.action_state(CarId(c)).map_or(0.0, |a| a.boost))
            .collect();
        sim.step();
        for t in &sim.takedowns()[seen_takedowns..] {
            let wreck = t.how == jj_sim::takedown::TakedownHow::Wreck;
            let reach = if wreck { 10 * S } else { spin_ticks };
            let weapon = sim
                .items()
                .hits()
                .iter()
                .rev()
                .take_while(|h| h.tick + reach >= t.tick)
                .any(|h| h.by == t.attacker && h.victim == t.victim);
            let meter = &mut meters[t.attacker as usize];
            let boost = (*meter + pay.boost).min(1.0) - *meter;
            *meter += boost;
            run.takedowns.push(TakedownRec {
                wreck,
                weapon,
                boost,
            });
        }
        seen_takedowns = sim.takedowns().len();
        // The host's part: each box a car is driving through goes to that car; only a pickup takes the box.
        for o in sim.station_offers().to_vec() {
            if sim.pickup_item(CarId(o.car), seat(o.car), o.item).is_ok() {
                sim.take_station(o.station);
            }
        }
        let Some(go) = sim.race().started_at.filter(|&go| sim.tick() >= go) else {
            continue;
        };
        let sample = ((sim.tick() - go) / SAMPLE) as usize;
        let rank_band = |sim: &Sim, car: u32| {
            let racing: Vec<u32> = sim
                .race()
                .standings()
                .iter()
                .filter(|r| r.finished_at.is_none())
                .map(|r| r.car)
                .collect();
            let rank = racing.iter().position(|&c| c == car).unwrap_or(0);
            band(rank, racing.len())
        };
        let events = sim.items().events();
        for e in &events[seen_events..] {
            let car = u32::MAX - e.owner.seat.0;
            match e.kind {
                EventKind::Picked => run.draws.push((e.item, rank_band(&sim, car))),
                EventKind::Used { direction } => {
                    let in_range = range(e.item).is_none_or(|(cos, reach)| {
                        let Some(me) = sim.car_state(CarId(car)) else {
                            return false;
                        };
                        let sign = if direction == jj_sim::utility::UtilityKind::Rear {
                            -1.0
                        } else {
                            1.0
                        };
                        let (fx, fz) = (me.heading.sin() * sign, me.heading.cos() * sign);
                        (0..cars as u32).filter(|&o| o != car).any(|o| {
                            let Some(s) = sim.car_state(CarId(o)) else {
                                return false;
                            };
                            if sim.is_protected(CarId(o)) || sim.race().is_finished(o) {
                                return false;
                            }
                            let (dx, dz) = (
                                s.position[0] - me.position[0],
                                s.position[2] - me.position[2],
                            );
                            let d = dx.hypot(dz);
                            d <= reach && (cos <= -1.0 || dx * fx + dz * fz >= cos * d)
                        })
                    });
                    run.uses.push(Use {
                        sample,
                        car,
                        item: e.item,
                        effect: e.effect,
                        band: rank_band(&sim, car),
                        in_range,
                    });
                }
                EventKind::Expired => {}
            }
        }
        seen_events = events.len();
        let hits = sim.items().hits();
        for h in &hits[seen_hits..] {
            run.hits.push(HitRec {
                sample,
                victim: h.victim,
                item: h.item,
                effect: h.effect,
                band: rank_band(&sim, h.victim),
            });
        }
        seen_hits = hits.len();
        if !(sim.tick() - go).is_multiple_of(SAMPLE) {
            continue;
        }
        for c in 0..cars {
            run.progress[c].push(sim.race().progress_m(c as u32));
            if run.finished[c].is_none() && sim.race().is_finished(c as u32) {
                run.finished[c] = Some(sample);
            }
        }
        // The order with hysteresis: a car moves up when it is PASS_M ahead of the car above it.
        let p = |c: u32| run.progress[c as usize].last().copied().unwrap_or(0.0);
        loop {
            let mut swapped = false;
            for i in 1..cars {
                if p(order[i]) > p(order[i - 1]) + PASS_M {
                    order.swap(i, i - 1);
                    swapped = true;
                    if sim.tick() >= go + SETTLE_S * S {
                        run.overtakes[order[i - 1] as usize] += 1;
                        overtakes_at[order[i - 1] as usize].push(sample);
                        if i == 1 {
                            run.lead_changes += 1;
                        }
                    }
                }
            }
            if !swapped {
                break;
            }
        }
    }
    run.winner = sim.race().standings().first().map_or(0, |r| r.car);
    // The car that was last a third of the way through the winner's race: what it passed afterwards.
    let third = run.finished[run.winner as usize].unwrap_or(run.progress[0].len()) / 3;
    let last = (0..cars)
        .min_by(|&a, &b| {
            let at = |c: usize| run.progress[c].get(third).copied().unwrap_or(0.0);
            at(a).total_cmp(&at(b))
        })
        .unwrap_or(0);
    run.last_overtakes = overtakes_at[last].iter().filter(|&&s| s > third).count() as u32;
    run
}

fn median(v: &mut [f32]) -> Option<f32> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f32::total_cmp);
    Some(v[v.len() / 2])
}

fn quantile(v: &mut [f32], q: f32) -> Option<f32> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f32::total_cmp);
    Some(v[((v.len() - 1) as f32 * q).round() as usize])
}

fn r2(v: Option<f32>) -> Value {
    v.map_or(Value::Null, |v| {
        json!((f64::from(v) * 100.0).round() / 100.0)
    })
}

#[derive(Default)]
struct ItemStats {
    draws: [u32; 3],
    uses: u32,
    uses_in_range: u32,
    landed: u32,
    landed_in_range: u32,
    hits: u32,
    /// Seconds the user gained per use, and the victim lost per hit, by band (0 front, 1 middle, 2 back).
    gain: [Vec<f32>; 3],
    loss: [Vec<f32>; 3],
}

fn report(runs: &[RaceRun], ghosts: &[Vec<Vec<f32>>], cars: usize, levels: bool) -> Value {
    let roles = pack(cars, levels);
    let dt = SAMPLE as f32 / TICK_HZ as f32;
    let window = (WINDOW_S / dt) as usize;
    let mut items: BTreeMap<usize, ItemStats> = BTreeMap::new();
    let (mut rehits, mut all_hits, mut min_gap) = (0u32, 0u32, f32::MAX);
    let mut races = Vec::new();
    let (mut spread, mut last_gap_s, mut worst_gap_s) = (Vec::new(), Vec::new(), Vec::new());
    for (run, ghosts) in runs.iter().zip(ghosts) {
        // Each car's lag behind its ghost at each sample, and its median change over a window.
        let end = |c: usize| run.finished[c].unwrap_or(run.progress[c].len());
        let lag: Vec<Vec<f32>> = (0..cars)
            .map(|c| {
                run.progress[c]
                    .iter()
                    .enumerate()
                    .map(|(k, &p)| k as f32 * dt - ghost_time(&ghosts[c], p))
                    .collect()
            })
            .collect();
        let base: Vec<f32> = (0..cars)
            .map(|c| {
                let mut d: Vec<f32> = (0..end(c).saturating_sub(window))
                    .step_by(10)
                    .map(|k| lag[c][k + window] - lag[c][k])
                    .collect();
                median(&mut d).unwrap_or(0.0)
            })
            .collect();
        let effect = |c: usize, k: usize| {
            (k + window < end(c)).then(|| lag[c][k + window] - lag[c][k] - base[c])
        };
        for &(item, band) in &run.draws {
            items.entry(item.index()).or_default().draws[band] += 1;
        }
        for u in &run.uses {
            let s = items.entry(u.item.index()).or_default();
            s.uses += 1;
            s.uses_in_range += u32::from(u.in_range);
            if run.hits.iter().any(|h| h.effect == u.effect) {
                s.landed += 1;
                s.landed_in_range += u32::from(u.in_range);
            }
            if let Some(e) = effect(u.car as usize, u.sample) {
                s.gain[u.band].push(-e);
            }
        }
        let mut last_hit: BTreeMap<u32, usize> = BTreeMap::new();
        for h in &run.hits {
            let s = items.entry(h.item.index()).or_default();
            s.hits += 1;
            all_hits += 1;
            if let Some(e) = effect(h.victim as usize, h.sample) {
                s.loss[h.band].push(e);
            }
            if let Some(prev) = last_hit.insert(h.victim, h.sample) {
                let gap = (h.sample - prev) as f32 * dt;
                min_gap = min_gap.min(gap);
                rehits += u32::from(gap < REHIT_S);
            }
        }
        // The pack: the last racing car's gap to the leader until the winner finishes, in seconds at the winner's pace.
        let won = end(run.winner as usize);
        let pace_mps = run.length_m * run.laps as f32 / (won as f32 * dt).max(1.0);
        let mut gaps: Vec<f32> = (0..won)
            .step_by(10)
            .map(|k| {
                let at = |c: usize| run.progress[c].get(k).copied().unwrap_or(0.0);
                let (lead, last) = (0..cars).fold((f32::MIN, f32::MAX), |(hi, lo), c| {
                    (hi.max(at(c)), lo.min(at(c)))
                });
                (lead - last) / pace_mps
            })
            .collect();
        let finishers: Vec<usize> = run.finished.iter().flatten().copied().collect();
        let race_spread = finishers
            .iter()
            .max()
            .zip(finishers.iter().min())
            .map(|(a, b)| (a - b) as f32 * dt);
        let worst = quantile(&mut gaps, 1.0);
        let typical = median(&mut gaps);
        spread.extend(race_spread);
        last_gap_s.extend(typical);
        worst_gap_s.extend(worst);
        races.push(json!({
            "seed": run.seed, "laps": run.laps, "lapM": run.length_m.round(), "winnerS": r2(Some(won as f32 * dt)),
            "leadChanges": run.lead_changes, "overtakes": run.overtakes.iter().sum::<u32>(),
            "finishers": finishers.len(), "finishSpreadS": r2(race_spread),
            "lastGapMedianS": r2(typical), "lastGapWorstS": r2(worst),
            "lastCarOvertakes": run.last_overtakes,
            "takedowns": run.takedowns.len(),
            "takedownBoost": r2(Some(run.takedowns.iter().map(|t| t.boost).sum())),
            "winnerIs": roles[run.winner as usize].name(), "fastestWon": run.winner as usize == cars - 1,
            "hardWon": roles[run.winner as usize].hard(),
        }));
    }
    let n = runs.len().max(1) as f32;
    let mut item_rows = serde_json::Map::new();
    for (i, s) in &mut items {
        let item = ItemId::ALL[*i];
        let by_band = |v: &mut [Vec<f32>; 3]| {
            let mut all: Vec<f32> = v.iter().flatten().copied().collect();
            json!({
                "all": r2(median(&mut all)), "p90": r2(quantile(&mut all, 0.9)), "n": all.len(),
                "front": r2(median(&mut v[0])), "middle": r2(median(&mut v[1])), "back": r2(median(&mut v[2])),
            })
        };
        let mut gains: Vec<f32> = s.gain.iter().flatten().copied().collect();
        let mut losses: Vec<f32> = s.loss.iter().flatten().copied().collect();
        let (gain, loss) = (
            median(&mut gains).unwrap_or(0.0),
            median(&mut losses).unwrap_or(0.0),
        );
        let per_use = if s.uses == 0 {
            0.0
        } else {
            s.hits as f32 / s.uses as f32
        };
        item_rows.insert(
            item.id().into(),
            json!({
                "draws": s.draws.iter().sum::<u32>(),
                "drawsByBand": { "front": s.draws[0], "middle": s.draws[1], "back": s.draws[2] },
                "uses": s.uses, "hits": s.hits,
                // A weapon's uses that hit a car, of all of them and of those used with a rival in range (null for a buff).
                "hitRate": r2((s.uses > 0 && range(item).is_some()).then(|| s.landed as f32 / s.uses as f32)),
                "usesInRange": if range(item).is_some() { json!(s.uses_in_range) } else { Value::Null },
                "hitRateInRange": r2((s.uses_in_range > 0 && range(item).is_some())
                    .then(|| s.landed_in_range as f32 / s.uses_in_range as f32)),
                "userGainS": by_band(&mut s.gain),
                "victimLossS": by_band(&mut s.loss),
                // What one use is worth: for a buff the seconds its user gains, for a weapon the seconds its hits cost
                // the cars they hit. (A weapon doesn't move its user; what its user's lag did after throwing it is
                // reported as userGainS and is the race around it: a car drops an esky because it is being caught.)
                "valueS": r2(Some(if range(item).is_some() { per_use * loss } else { gain })),
            }),
        );
    }
    let total = |f: &dyn Fn(&RaceRun) -> u32| runs.iter().map(f).sum::<u32>() as f32;
    let takedowns = |wreck: bool, weapon: bool| {
        let count = |r: &RaceRun| {
            r.takedowns
                .iter()
                .filter(|t| t.wreck == wreck && t.weapon == weapon)
                .count() as u32
        };
        r2(Some(total(&count) / n))
    };
    let takedown_boost: f32 = runs
        .iter()
        .flat_map(|r| &r.takedowns)
        .map(|t| t.boost)
        .sum();
    json!({
        "report": "jj.balance.v1",
        "what": "Bot packs racing the seed bank with items, as the host runs them (br-654o.1). Seconds are against each car's own ghost (its pace alone on the same track, no items), less the car's median drift.",
        "cars": cars,
        "packIs": roles.iter().map(|r| r.name()).collect::<Vec<_>>(),
        "levels": levels,
        "windowS": WINDOW_S,
        "pack": {
            "races": runs.len(),
            "leadChangesPerRace": r2(Some(total(&|r| r.lead_changes) / n)),
            "overtakesPerCar": r2(Some(total(&|r| r.overtakes.iter().sum()) / n / cars as f32)),
            "finishSpreadMedianS": r2(median(&mut spread)),
            "lastGapMedianS": r2(median(&mut last_gap_s)),
            "lastGapWorstMedianS": r2(median(&mut worst_gap_s.clone())),
            "lastGapWorstS": r2(quantile(&mut worst_gap_s, 1.0)),
            "lastCarOvertakesShare": r2(Some(total(&|r| u32::from(r.last_overtakes > 0)) / n)),
            "fastestBotWinShare": r2(Some(total(&|r| u32::from(r.winner as usize == cars - 1)) / n)),
            "hardBotWinShare": if levels {
                r2(Some(total(&|r| u32::from(roles[r.winner as usize].hard())) / n))
            } else {
                Value::Null
            },
            "hits": all_hits,
            "reHitsWithin3S": rehits,
            "shortestGapBetweenHitsS": r2((min_gap < f32::MAX).then_some(min_gap)),
            "hitsPerRace": r2(Some(all_hits as f32 / n)),
            // br-654o.1.3: takedowns a race (all cars), by how and by what had just hit the car, and the boost meters
            // they paid a race (1 is one full meter).
            "takedownsPerRace": r2(Some(total(&|r| r.takedowns.len() as u32) / n)),
            "takedownSpinsAfterWeaponPerRace": takedowns(false, true),
            "takedownSpinsAfterRamPerRace": takedowns(false, false),
            "takedownWrecksAfterWeaponPerRace": takedowns(true, true),
            "takedownWrecksAfterRamPerRace": takedowns(true, false),
            "takedownBoostPerRace": r2(Some(takedown_boost / n)),
        },
        "items": item_rows,
        "races": races,
    })
}

fn markdown(v: &Value) -> String {
    let n = |v: &Value| match v {
        Value::Null => "-".to_owned(),
        Value::Number(x) => x.to_string(),
        other => other.to_string(),
    };
    let p = &v["pack"];
    let mut out = format!(
        "# Pack-race balance report\n\n{} cars from the front of the grid ({}), over {} bank tracks; an effect is read over {} s.\n\n## Pack\n\n| measure | value |\n|---|---|\n",
        n(&v["cars"]),
        v["packIs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(", "),
        n(&p["races"]),
        n(&v["windowS"])
    );
    for (label, key) in [
        ("Lead changes per race", "leadChangesPerRace"),
        ("Overtakes per car per race", "overtakesPerCar"),
        ("Finishing spread, median (s)", "finishSpreadMedianS"),
        ("Last car's gap to the leader, median (s)", "lastGapMedianS"),
        (
            "Last car's worst gap, median race (s)",
            "lastGapWorstMedianS",
        ),
        ("Last car's worst gap, any race (s)", "lastGapWorstS"),
        (
            "Races where the car last at one third passed someone after",
            "lastCarOvertakesShare",
        ),
        ("Races the fastest bot won", "fastestBotWinShare"),
        ("Races a Hard bot won", "hardBotWinShare"),
        ("Weapon hits", "hits"),
        (
            "Hits within 3 s of the last on the same car",
            "reHitsWithin3S",
        ),
        (
            "Shortest gap between two hits on one car (s)",
            "shortestGapBetweenHitsS",
        ),
        ("Weapon hits per race", "hitsPerRace"),
        ("Takedowns per race", "takedownsPerRace"),
        (
            "Takedowns per race: a spin just after the attacker's weapon hit",
            "takedownSpinsAfterWeaponPerRace",
        ),
        (
            "Takedowns per race: a spin after a ram",
            "takedownSpinsAfterRamPerRace",
        ),
        (
            "Takedowns per race: a wreck after the attacker's weapon hit",
            "takedownWrecksAfterWeaponPerRace",
        ),
        (
            "Takedowns per race: a wreck after a ram",
            "takedownWrecksAfterRamPerRace",
        ),
        (
            "Boost meters takedowns paid per race",
            "takedownBoostPerRace",
        ),
    ] {
        out += &format!("| {label} | {} |\n", n(&p[key]));
    }
    out += "\n## Items\n\nGain: seconds the user gains per use. Loss: seconds a car it hits loses (median; p90). Value: a buff's gain; a weapon's hits per use x loss.\n\n| item | draws f/m/b | uses | hits | hit rate | in range | gain (f/m/b) | loss (f/m/b) | loss p90 | value (s) |\n|---|---|---|---|---|---|---|---|---|---|\n";
    if let Some(items) = v["items"].as_object() {
        for (id, s) in items {
            let bands = |k: &str| {
                format!(
                    "{} ({}/{}/{})",
                    n(&s[k]["all"]),
                    n(&s[k]["front"]),
                    n(&s[k]["middle"]),
                    n(&s[k]["back"])
                )
            };
            out += &format!(
                "| {id} | {}/{}/{} | {} | {} | {} | {} | {} | {} | {} | {} |\n",
                n(&s["drawsByBand"]["front"]),
                n(&s["drawsByBand"]["middle"]),
                n(&s["drawsByBand"]["back"]),
                n(&s["uses"]),
                n(&s["hits"]),
                n(&s["hitRate"]),
                n(&s["hitRateInRange"]),
                bands("userGainS"),
                bands("victimLossS"),
                n(&s["victimLossS"]["p90"]),
                n(&s["valueS"]),
            );
        }
    }
    if let Some(rows) = v["envelopes"].as_array() {
        out += "\n## Envelopes (assets/items/balance.json)\n\n| envelope | value | min | max | |\n|---|---|---|---|---|\n";
        for r in rows {
            out += &format!(
                "| {} | {} | {} | {} | {} |\n",
                r["name"].as_str().unwrap_or(""),
                n(&r["value"]),
                n(&r["min"]),
                n(&r["max"]),
                if r["ok"] == true { "ok" } else { "BROKEN" }
            );
        }
    }
    out += "\n## Races\n\n| seed | laps | lap (m) | winner (s) | winner | lead changes | overtakes | finish spread (s) | last gap median/worst (s) | last car's passes |\n|---|---|---|---|---|---|---|---|---|---|\n";
    for r in v["races"].as_array().into_iter().flatten() {
        out += &format!(
            "| {} | {} | {} | {} | {} | {} | {} | {} | {}/{} | {} |\n",
            n(&r["seed"]),
            n(&r["laps"]),
            n(&r["lapM"]),
            n(&r["winnerS"]),
            r["winnerIs"].as_str().unwrap_or("-").to_owned(),
            n(&r["leadChanges"]),
            n(&r["overtakes"]),
            n(&r["finishSpreadS"]),
            n(&r["lastGapMedianS"]),
            n(&r["lastGapWorstS"]),
            n(&r["lastCarOvertakes"]),
        );
    }
    out
}

pub fn command(args: &[String]) -> ExitCode {
    let mut levels = false;
    let (mut cars, mut seeds, mut from, mut print, mut checking, mut bank) =
        (8usize, 20usize, 0u64, false, false, false);
    let mut envelopes: Value = serde_json::from_str(ENVELOPES).unwrap_or(Value::Null);
    let mut out = PathBuf::from("target/jj-runs/balance");
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut num = || it.next().and_then(|v| v.parse::<u64>().ok());
        match a.as_str() {
            "--cars" => match num() {
                Some(v) if v >= 2 => cars = v as usize,
                _ => return usage(),
            },
            "--seeds" => match num() {
                Some(v) if v >= 1 => seeds = v as usize,
                _ => return usage(),
            },
            "--from" => match num() {
                Some(v) => from = v,
                None => return usage(),
            },
            "--out" => match it.next() {
                Some(d) => out = PathBuf::from(d),
                None => return usage(),
            },
            "--print" => print = true,
            "--check" => checking = true,
            "--bank" => bank = true,
            "--levels" => levels = true,
            _ => return usage(),
        }
    }
    // br-654o.1.1: the scenario bank's subset (`bank` in the envelopes): its own few seeds, held to its own bands.
    if bank {
        envelopes = envelopes["bank"].take();
        seeds = envelopes["seeds"].as_u64().unwrap_or(4) as usize;
        from = envelopes["from"].as_u64().unwrap_or(0);
        checking = true;
    }
    // The first `seeds` bank seeds from `from` that prepare a valid track, each raced on its own thread.
    let tracks: Vec<(u64, LoadedMap, f32)> = (from..from + 10 * seeds as u64 + 50)
        .filter_map(|seed| load(seed).map(|(m, l)| (seed, m, l)))
        .take(seeds)
        .collect();
    let results: Vec<(RaceRun, Vec<Vec<f32>>)> = std::thread::scope(|scope| {
        let handles: Vec<_> = tracks
            .iter()
            .map(|(seed, map, len)| {
                scope.spawn(move || {
                    let run = race(*seed, map, *len, cars, levels);
                    // Car `c` started in grid slot `c` as `pack(cars, levels)[c]`.
                    let ghosts = pack(cars, levels)
                        .into_iter()
                        .map(|role| ghost(map, *seed, run.laps, role))
                        .collect();
                    (run, ghosts)
                })
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    let (runs, ghosts): (Vec<_>, Vec<_>) = results.into_iter().unzip();
    let mut v = report(&runs, &ghosts, cars, levels);
    let mut broken = false;
    if checking {
        let rows = check(&v, &envelopes);
        broken = rows.iter().any(|r| r["ok"] != true);
        v["envelopes"] = Value::Array(rows);
    }
    let (md, js) = (
        markdown(&v),
        serde_json::to_string_pretty(&v).unwrap_or_default(),
    );
    if let Err(e) = std::fs::create_dir_all(&out)
        .and_then(|()| std::fs::write(out.join("balance.md"), &md))
        .and_then(|()| std::fs::write(out.join("balance.json"), &js))
    {
        eprintln!("{}: {e}", out.display());
        return ExitCode::from(2);
    }
    if print {
        println!("{md}\n---json---\n{js}");
    } else {
        println!(
            "{}\n{}",
            out.join("balance.md").display(),
            out.join("balance.json").display()
        );
    }
    if broken {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn usage() -> ExitCode {
    eprintln!("{USAGE}");
    ExitCode::from(2)
}
