//! What a bot derby does to its cars (br-bhkz.1, br-pz5a.4). Six bots, three minutes, three seeds: the wrecks and who
//! caused them, where the damage came from (rivals, junk, scenery), what a ram costs the rammer against the car it hits
//! by zone, and who won against who dealt the most rival damage. The numbers are in docs/evidence/br-pz5a.4/README.md.
//!
//! `what_a_bot_derby_does` prints (`-- --ignored --nocapture`); `a_bot_derby_is_won_by_the_car_that_deals_the_damage`
//! asserts the br-pz5a.4 acceptance on the same rounds.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::BTreeMap;

use jj_procgen::arena::prepare;
use jj_sim::damage::{DamageEvent, OtherBody};
use jj_sim::derby::ScoreKind;
use jj_sim::{Sim, TICK_HZ, VehicleProfile};

const S: u64 = TICK_HZ as u64;
const CARS: usize = 6;
/// The 2026-11-17 baseline (before br-bhkz.1): 28 wrecks a round, every one a wheel loss.
const BASELINE_WRECKS: u32 = 28;

fn group(part: u8) -> &'static str {
    match part {
        0 => "core",
        1 => "front",
        2 => "back",
        3..=6 => "door",
        9 | 10 => "rear wheel",
        _ => "front wheel",
    }
}

/// One seed's round, measured.
struct Round {
    seed: u64,
    points: Vec<f64>,
    /// Rival damage each car dealt (HP the ledger credited it), and the same counted as the rule pays it (a hit on doors
    /// or the back `sideScore` times).
    dealt: Vec<f64>,
    weighted: Vec<f64>,
    /// Damage each car took (HP).
    taken: Vec<f64>,
    /// Wrecks per car, and those nobody scored (the car's own doing: a wall, junk nobody threw, its own ram).
    wrecks: Vec<u32>,
    self_wrecks: Vec<u32>,
    /// Damage taken by cause and part.
    by_cause: BTreeMap<(&'static str, &'static str), (f32, u32)>,
    /// Car on car: damage taken by role (striker, struck, even) and part.
    by_role: BTreeMap<(&'static str, &'static str), (f32, u32)>,
    detached: u32,
    events: usize,
    boxes: usize,
}

fn round(seed: u64) -> Round {
    let map = prepare(seed, CARS, &jj_procgen::registry()).expect("arena");
    let mut sim = Sim::new(&map, &jj_procgen::registry(), seed, VehicleProfile::cruz());
    let ids = sim.spawn_grid_as(&[0; CARS]);
    sim.start_derby(180 * S);
    for (&id, pace) in ids.iter().zip([800u16, 800, 900, 1000, 900, 1000]) {
        sim.set_autopilot(id, true);
        sim.set_bot_pace(id, pace);
    }
    for _ in 0..(180 * S) {
        sim.step();
    }
    let ledger = sim.derby().expect("derby");
    let strike = sim.derby_rules().strike_share;
    let mut r = Round {
        seed,
        points: ids.iter().map(|id| ledger.points(id.0)).collect(),
        dealt: vec![0.0; CARS],
        weighted: vec![0.0; CARS],
        taken: vec![0.0; CARS],
        wrecks: vec![0; CARS],
        self_wrecks: vec![0; CARS],
        by_cause: BTreeMap::new(),
        by_role: BTreeMap::new(),
        detached: 0,
        events: ledger.events().len(),
        boxes: sim.stations().len(),
    };
    let side = f64::from(sim.derby_rules().side_score);
    for e in ledger.events() {
        if let ScoreKind::Damage { damage_units } = e.kind {
            let hp = damage_units as f64 / 1000.0;
            r.dealt[e.scorer as usize] += hp;
            // The Cruz's doors (3..=6) and back (2).
            let per = if matches!(e.part, Some(2..=6)) {
                side
            } else {
                1.0
            };
            r.weighted[e.scorer as usize] += hp * per;
        }
    }
    for (at, e) in sim.damage_events() {
        match e {
            DamageEvent::Episode(ep) => {
                r.taken[ep.car as usize] += f64::from(ep.damage);
                let cause = match ep.other {
                    OtherBody::Car { .. } => "car",
                    OtherBody::Prop { .. } => "prop",
                    OtherBody::Scenery => "scenery",
                };
                let slot = r.by_cause.entry((cause, group(ep.part))).or_default();
                slot.0 += ep.damage;
                slot.1 += 1;
                if cause == "car" {
                    let role = if ep.share >= strike {
                        "striker"
                    } else if ep.share <= 1.0 - strike {
                        "struck"
                    } else {
                        "even"
                    };
                    let slot = r.by_role.entry((role, group(ep.part))).or_default();
                    slot.0 += ep.damage;
                    slot.1 += 1;
                }
            }
            DamageEvent::PartDetached { .. } => r.detached += 1,
            DamageEvent::Wrecked { car, .. } => {
                r.wrecks[*car as usize] += 1;
                let scored = ledger
                    .events()
                    .iter()
                    .any(|s| s.tick == *at && s.victim == *car && s.kind == ScoreKind::Wreck);
                if !scored {
                    r.self_wrecks[*car as usize] += 1;
                }
            }
            DamageEvent::PartLoose { .. } => {}
        }
    }
    r
}

fn print(r: &Round) {
    let wrecks: u32 = r.wrecks.iter().sum();
    let selfw: u32 = r.self_wrecks.iter().sum();
    let total: f32 = r.by_cause.values().map(|v| v.0).sum();
    let env: f32 = r
        .by_cause
        .iter()
        .filter(|(k, _)| k.0 != "car")
        .map(|(_, v)| v.0)
        .sum();
    eprintln!(
        "== seed {}: floor r {:.0} m, {} boxes; {} score events; {} detaches; {wrecks} wrecks ({selfw} nobody scored); junk+walls {:.0} % of {total:.0} HP",
        r.seed,
        jj_procgen::arena::arena_floor_radius(CARS),
        r.boxes,
        r.events,
        r.detached,
        100.0 * env / total.max(1.0),
    );
    eprintln!("  car  points  dealt  as-paid  taken  wrecks  self-wrecks");
    for c in 0..CARS {
        eprintln!(
            "  {c}   {:6.0} {:6.0} {:7.0} {:6.0}  {:6}  {:6}",
            r.points[c], r.dealt[c], r.weighted[c], r.taken[c], r.wrecks[c], r.self_wrecks[c]
        );
    }
    for ((cause, part), (hp, n)) in &r.by_cause {
        eprintln!("  taken from {cause:8} on {part:11}: {hp:7.1} HP in {n} hits");
    }
    for ((role, part), (hp, n)) in &r.by_role {
        eprintln!(
            "  car on car, {role:7} on {part:11}: {hp:7.1} HP in {n} hits ({:.1} a hit)",
            hp / *n as f32
        );
    }
}

fn argmax(v: &[f64]) -> usize {
    (0..v.len())
        .max_by(|&a, &b| v[a].total_cmp(&v[b]).then(b.cmp(&a)))
        .unwrap()
}

#[test]
#[ignore = "a measurement: prints what a bot derby does"]
fn what_a_bot_derby_does() {
    for seed in 1u64..=3 {
        print(&round(seed));
    }
}

/// br-pz5a.4: on the same rounds, the winner is the car that dealt the most rival damage as the rule pays it (side and
/// rear hits `sideScore` times) and within a tenth of the most raw HP dealt, and a round's self-inflicted wrecks are well
/// under the 2026-11-17 baseline's 28 wrecks.
#[test]
#[ignore = "three 3-minute six-car derbies: run in release"]
fn a_bot_derby_is_won_by_the_car_that_deals_the_damage() {
    for seed in 1u64..=3 {
        let r = round(seed);
        print(&r);
        let winner = argmax(&r.points);
        let dealer = argmax(&r.weighted);
        assert_eq!(
            winner, dealer,
            "seed {seed}: the winner (car {winner}, {:.0} pts) dealt the most rival damage as paid (car {dealer}, {:.0})",
            r.points[winner], r.weighted[dealer]
        );
        let most = r.dealt[argmax(&r.dealt)];
        assert!(
            r.dealt[winner] >= 0.9 * most,
            "seed {seed}: the winner dealt {:.0} HP, the most was {most:.0}",
            r.dealt[winner]
        );
        let selfw: u32 = r.self_wrecks.iter().sum();
        assert!(
            selfw * 4 <= BASELINE_WRECKS,
            "seed {seed}: {selfw} self-inflicted wrecks against the baseline's {BASELINE_WRECKS} wrecks a round"
        );
    }
}
