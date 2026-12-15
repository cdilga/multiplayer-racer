//! P1-FL19 br-bbki.22 (R134, Burnout lens): carnage pays in every race. A ram that wrecks or spins another car is the
//! attacker's takedown and fills their boost meter; a glancing touch, or a bump that leaves the other car going its way,
//! doesn't. Attribution is the damage records' (the episode's other car, a wreck's instigator), on the damage yard.
//! A weapon's spin-out is the weapon's hit and no takedown; a weapon hit that wrecks the car still is one (br-654o.1.3).
//!   cargo test -p jj-sim --test takedown --release

use std::path::{Path, PathBuf};

use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::damage::{DamageEvent, part_index};
use jj_sim::takedown::{Takedown, TakedownHow};
use jj_sim::utility::UtilityKind;
use jj_sim::{CarId, Sim, SpawnPose, TICK_HZ, VehicleProfile};
use jj_types::SeatId;
use jj_types::items::ItemId;

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn yard() -> LoadedMap {
    load_json(
        &std::fs::read(repo().join("scenarios/damage/yard.json")).expect("map"),
        &Registry::generic(),
    )
    .expect("yard validates")
}

/// Where a car starts on the yard: x, z (m), heading (degrees, 0 = +z, 90 = +x) and speed along it (m/s).
type Start = (f32, f32, f32, f32);

/// A crash: car 0 (the victim) and car 1 (the attacker) at their starts, `weak` a victim part set nearly broken.
struct Crash {
    victim: Start,
    attacker: Start,
    weak: Option<&'static str>,
}

/// What came of a crash: the takedowns, the attacker's boost meter, whether the cars hit at all, and the final hash.
struct Outcome {
    log: Vec<Takedown>,
    meter: f32,
    hit: bool,
    hash: [u8; 32],
}

/// Runs a crash for 4 s, the attacker's boost meter emptied as it starts.
fn run(c: &Crash) -> Outcome {
    let m = yard();
    let mut sim = Sim::new(&m, &Registry::generic(), 7, VehicleProfile::cruz());
    let cars = sim.spawn_grid(2);
    // Out of spawn protection first (it ghosts cars to each other), as the damage bank's t-bone fixture does.
    for _ in 0..240 {
        sim.step();
    }
    let place = |sim: &mut Sim, car: CarId, (x, z, deg, v): Start| {
        let h = deg.to_radians();
        sim.place_car(
            car,
            SpawnPose {
                x,
                y: 0.05,
                z,
                heading: h,
            },
            0.0,
            [v * libm::sinf(h), 0.0, v * libm::cosf(h)],
        );
    };
    place(&mut sim, cars[0], c.victim);
    place(&mut sim, cars[1], c.attacker);
    if let Some(part) = c.weak {
        sim.set_part_health(cars[0], part_index(part).expect("a part") as u8, 1.0);
    }
    sim.set_boost_meter(cars[1], 0.0);
    for _ in 0..480 {
        sim.step();
    }
    Outcome {
        log: sim.takedowns().to_vec(),
        meter: sim.action_state(cars[1]).unwrap().boost,
        hit: sim.damage_events().iter().any(|(_, e)| {
            matches!(e, DamageEvent::Episode(r) if r.car == 0 && r.other == jj_sim::damage::OtherBody::Car { car: 1 })
        }),
        hash: sim.state_hash(),
    }
}

/// A stationary victim facing +z, rammed across its rear quarter at 22 m/s: knocked sideways (about 85 degrees).
const REAR_QUARTER: Crash = Crash {
    victim: (60.0, -30.0, 0.0, 0.0),
    attacker: (50.0, -32.0, 90.0, 22.0),
    weak: None,
};
/// T-boned across its front axle at 40 m/s: spun round.
const T_BONE: Crash = Crash {
    victim: (60.0, -30.0, 0.0, 0.0),
    attacker: (46.0, -28.5, 90.0, 40.0),
    weak: None,
};
/// Its front-left wheel nearly broken, rammed there from its left at 12 m/s: the wheel comes off and the car is wrecked.
const WHEEL_OFF: Crash = Crash {
    victim: (60.0, -30.0, 0.0, 0.0),
    attacker: (72.0, -28.6, -90.0, 12.0),
    weak: Some("wheel_FL"),
};
/// The same rear quarter at 16 m/s: a real hit, but the car only swings about 50 degrees and keeps its line.
const BUMP: Crash = Crash {
    victim: (60.0, -30.0, 0.0, 0.0),
    attacker: (52.0, -31.4, 90.0, 16.0),
    weak: None,
};
/// Both heading +z, the attacker drifting into the victim's side at 8 degrees: a door-to-door rub.
const RUB: Crash = Crash {
    victim: (60.0, -30.0, 0.0, 10.0),
    attacker: (57.6, -36.0, 8.0, 13.0),
    weak: None,
};

#[test]
fn a_ram_that_spins_or_wrecks_the_other_car_fills_the_attackers_boost() {
    for (name, c, how) in [
        ("rear quarter", REAR_QUARTER, TakedownHow::Spin),
        ("t-bone", T_BONE, TakedownHow::Spin),
        ("wheel off", WHEEL_OFF, TakedownHow::Wreck),
    ] {
        let o = run(&c);
        assert_eq!(o.log.len(), 1, "{name}: one takedown {:?}", o.log);
        let t = o.log[0];
        assert_eq!((t.attacker, t.victim, t.how), (1, 0, how), "{name}: {t:?}");
        assert!(
            o.meter > 0.99,
            "{name}: the attacker's boost is full ({})",
            o.meter
        );
    }
}

#[test]
fn a_glancing_touch_or_a_bump_pays_nothing() {
    for (name, c) in [("bump", BUMP), ("rub", RUB)] {
        let o = run(&c);
        assert!(o.log.is_empty(), "{name}: {:?}", o.log);
        assert!(
            o.meter < 0.9,
            "{name}: the meter only recharged ({})",
            o.meter
        );
    }
    assert!(run(&BUMP).hit, "the bump is a real hit (a damage episode)");
}

#[test]
fn a_takedown_replays_bit_for_bit() {
    let (a, b) = (run(&REAR_QUARTER), run(&REAR_QUARTER));
    assert_eq!(a.log, b.log);
    assert_eq!(a.hash, b.hash);
}

/// What came of car 1's magpie on car 0 (br-654o.1.3): the takedowns, the weapon hits, how fast the victim was turned
/// (rad/s), and the thrower's boost meter (emptied as the hit landed) 1.6 s after the hit, past the takedown's spin
/// window, and as the first takedown was credited.
struct Peck {
    log: Vec<Takedown>,
    hits: usize,
    spin: f32,
    meter_after: f32,
    meter_paid: Option<f32>,
    wrecks: usize,
}

/// Car 1 sends a magpie at car 0, both parked on the yard in a race. `wheels_only`: the victim's panels are off and its
/// wheels nearly broken, so the peck takes a wheel and the car is wrecked.
fn peck(wheels_only: bool) -> Peck {
    let m = yard();
    let mut sim = Sim::new(&m, &Registry::generic(), 7, VehicleProfile::cruz());
    let cars = sim.spawn_grid(2);
    sim.start_race(9);
    for _ in 0..480 {
        sim.step();
    }
    assert!(!sim.is_protected(cars[0]) && !sim.is_protected(cars[1]));
    let park = |sim: &mut Sim, car: CarId, x: f32| {
        let pose = SpawnPose {
            x,
            y: 0.05,
            z: -30.0,
            heading: 0.0,
        };
        sim.place_car(car, pose, 0.0, [0.0; 3]);
    };
    park(&mut sim, cars[0], 60.0);
    park(&mut sim, cars[1], 20.0);
    if wheels_only {
        for part in ["front", "back", "door_FL", "door_FR", "door_RL", "door_RR"] {
            sim.set_part_health(cars[0], part_index(part).expect("a part") as u8, 0.0);
        }
        for part in ["wheel_FL", "wheel_FR", "wheel_RL", "wheel_RR"] {
            sim.set_part_health(cars[0], part_index(part).expect("a part") as u8, 1.0);
        }
    }
    sim.pickup_item(cars[1], SeatId(2), ItemId::Magpie)
        .expect("the car takes the magpie");
    assert!(sim.utility(cars[1], UtilityKind::Forward));
    let hz = u64::from(TICK_HZ);
    let (mut hit_at, mut spin, mut meter_after, mut meter_paid) = (None, 0.0f32, None, None);
    let meter = |sim: &Sim| sim.action_state(cars[1]).unwrap().boost;
    while hit_at.is_none_or(|at| sim.tick() < at + 4 * hz) && sim.tick() < 30 * hz {
        sim.step();
        if hit_at.is_none() && !sim.items().hits().is_empty() {
            hit_at = Some(sim.tick());
            sim.set_boost_meter(cars[1], 0.0);
        }
        if hit_at.is_some() {
            spin = spin.max(sim.car_state(cars[0]).unwrap().angvel[1].abs());
        }
        if hit_at.is_some_and(|at| sim.tick() == at + hz * 8 / 5) {
            meter_after = Some(meter(&sim));
        }
        if meter_paid.is_none() && !sim.takedowns().is_empty() {
            meter_paid = Some(meter(&sim));
        }
    }
    Peck {
        log: sim.takedowns().to_vec(),
        hits: sim.items().hits().len(),
        spin,
        meter_after: meter_after.expect("the magpie reached the car"),
        meter_paid,
        wrecks: sim
            .damage_events()
            .iter()
            .filter(|(_, e)| matches!(e, DamageEvent::Wrecked { car: 0, .. }))
            .count(),
    }
}

/// br-654o.1.3: a weapon's own spin-out is a weapon hit, not a takedown: nothing is logged and the thrower's boost only
/// recharges. (Before it, this spin-out was a Spin takedown and the meter was full.)
#[test]
fn a_weapons_spin_out_pays_no_takedown() {
    let p = peck(false);
    assert_eq!(p.hits, 1, "the magpie hit the car once");
    assert!(p.spin > 5.0, "and spun it out: {:.1} rad/s", p.spin);
    assert!(p.log.is_empty(), "no takedown: {:?}", p.log);
    assert_eq!(p.wrecks, 0);
    assert!(
        p.meter_after < 0.5,
        "the thrower's meter only recharged ({})",
        p.meter_after
    );
}

/// br-654o.1.3: a weapon hit that wrecks the car outright is still its thrower's takedown, and fills their boost.
#[test]
fn a_weapon_hit_that_wrecks_the_car_is_still_a_takedown() {
    let p = peck(true);
    assert_eq!(p.hits, 1, "the magpie hit the car once");
    assert_eq!(p.wrecks, 1, "and the wheel it took wrecked the car");
    assert_eq!(p.log.len(), 1, "one takedown: {:?}", p.log);
    let t = p.log[0];
    assert_eq!(
        (t.attacker, t.victim, t.how),
        (1, 0, TakedownHow::Wreck),
        "{t:?}"
    );
    assert!(
        p.meter_paid.is_some_and(|m| m > 0.99),
        "the thrower's boost is full ({:?})",
        p.meter_paid
    );
}
