//! br-pz5a.3 (owner 2026-12-05: "there aren't enough weapons ... make it easier to use them and clearer when you do"): two
//! new weapons for races and the derby, and the hit record the TV and the phones call out (who hit whom with what).
//!
//! - **Thong**: no aim needed. Flicked forward it finds the nearest rival ahead (behind for a rear flick), homes in low and
//!   slaps it sideways with a spin; never its thrower.
//! - **Servo pie**: splatted behind (or lobbed ahead of the car in front), its gravy puddle spins out every rival that
//!   drives into it, once each, harder the faster it was going; never its thrower.
//! - **Hits**: every weapon hit (thong, pie, boomerang, bunger, magpie, a sprung esky) is in `Items::hits` with its
//!   thrower, victim and item.
//!
//! The yard (`scenarios/damage/yard.json`) is the damage bank's flat pad.

use std::path::Path;

use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::items::{pie, thong};
use jj_sim::utility::UtilityKind;
use jj_sim::{CarId, DriveInput, Sim, SpawnPose, TICK_HZ, VehicleProfile};
use jj_types::SeatId;
use jj_types::items::ItemId;

const S: u64 = TICK_HZ as u64;
const EAST: f32 = core::f32::consts::FRAC_PI_2;

fn yard() -> LoadedMap {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scenarios/damage/yard.json");
    load_json(&std::fs::read(path).expect("yard"), &Registry::generic()).expect("yard validates")
}

/// `n` cars in the yard, settled and out of spawn protection, in a race (or a derby).
fn cars(map: &LoadedMap, n: usize, derby: bool) -> Sim {
    let mut sim = Sim::new(map, &Registry::generic(), 1, VehicleProfile::cruz());
    for i in 0..n {
        sim.spawn_car(SpawnPose {
            x: -60.0 + 12.0 * i as f32,
            y: 0.1,
            z: -20.0,
            heading: 0.0,
        });
    }
    if derby {
        sim.start_derby(120 * S);
    } else {
        sim.start_race(9);
    }
    for _ in 0..(4 * S) {
        sim.step();
    }
    assert!((0..n).all(|i| !sim.is_protected(CarId(i as u32))));
    sim
}

fn pose(x: f32, z: f32, heading: f32) -> SpawnPose {
    SpawnPose {
        x,
        y: 0.05,
        z,
        heading,
    }
}

fn run(sim: &mut Sim, seconds: f32) {
    for _ in 0..(seconds * TICK_HZ as f32) as u64 {
        sim.step();
    }
}

fn give(sim: &mut Sim, car: u32, item: ItemId) {
    sim.pickup_item(CarId(car), SeatId(car + 1), item)
        .expect("the car takes the item");
}

fn replays(map: &LoadedMap, sim: &Sim) {
    let replay = Sim::replay(
        map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        sim.journal(),
        sim.tick(),
    );
    assert_eq!(replay.state_hash(), sim.state_hash(), "it replays exactly");
}

fn yaw_rate(sim: &Sim, car: u32) -> f32 {
    sim.car_state(CarId(car)).unwrap().angvel[1]
}

/// The weapon hits recorded so far: (thrower's car, car hit, item).
fn hits(sim: &Sim) -> Vec<(u32, u32, ItemId)> {
    sim.items()
        .hits()
        .iter()
        .map(|h| (h.by, h.victim, h.item))
        .collect()
}

#[test]
fn a_thong_finds_the_car_ahead_off_its_line_and_slaps_it_sideways() {
    let map = yard();
    let mut sim = cars(&map, 3, false);
    // Car 0 faces east; car 1 stands 30 m ahead and 8 m off its line (a straight throw misses it by far); car 2 is far
    // behind and to the side.
    sim.place_car(CarId(0), pose(0.0, -30.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(30.0, -22.0, 0.0), 0.0, [0.0; 3]);
    sim.place_car(CarId(2), pose(-50.0, -70.0, 0.0), 0.0, [0.0; 3]);
    run(&mut sim, 1.0);
    let before = sim.car_state(CarId(1)).unwrap();
    give(&mut sim, 0, ItemId::Thong);
    assert!(
        sim.utility(CarId(0), UtilityKind::Forward),
        "one flick fires it"
    );
    assert_eq!(sim.items().queue(0).front, None, "the thong is used");
    assert_eq!(sim.thongs()[0].target, Some(1), "it picked the car ahead");
    let mut peak_yaw = 0.0f32;
    for _ in 0..(2 * S) {
        sim.step();
        peak_yaw = peak_yaw.max(yaw_rate(&sim, 1).abs());
    }
    let t = &sim.thongs()[0];
    let hit = t.hit.expect("it reached the car ahead");
    assert_eq!(hit.car, 1);
    assert!(matches!(t.ended, Some((_, thong::End::Slapped))));
    let after = sim.car_state(CarId(1)).unwrap();
    let moved = libm::hypotf(
        after.position[0] - before.position[0],
        after.position[2] - before.position[2],
    );
    eprintln!(
        "thong: hit at tick {}, dv {:.1} m/s, damage {:.1}; car 1 moved {moved:.2} m, peak yaw {peak_yaw:.2} rad/s",
        hit.tick, hit.dv_mps, hit.damage
    );
    assert!(
        hit.dv_mps >= thong::HIT_DV_MPS - 0.01 && hit.damage > 5.0,
        "a full slap: {hit:?}"
    );
    assert!(moved > 0.5, "the slap visibly knocks the car: {moved:.2} m");
    assert!(peak_yaw > 1.5, "and spins it: {peak_yaw:.2} rad/s");
    assert_eq!(
        hits(&sim),
        vec![(0, 1, ItemId::Thong)],
        "the hit is recorded: who hit whom with what"
    );
    replays(&map, &sim);
}

#[test]
fn a_rear_thong_goes_for_the_car_behind_and_never_its_thrower() {
    let map = yard();
    let mut sim = cars(&map, 2, true);
    sim.place_car(CarId(0), pose(0.0, -30.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(-20.0, -27.0, EAST), 0.0, [0.0; 3]);
    run(&mut sim, 1.0);
    give(&mut sim, 0, ItemId::Thong);
    assert!(sim.utility(CarId(0), UtilityKind::Rear));
    assert_eq!(
        sim.thongs()[0].target,
        Some(1),
        "a rear flick picks the car behind"
    );
    run(&mut sim, 2.0);
    assert_eq!(sim.thongs()[0].hit.map(|h| h.car), Some(1));
    // A derby scores it as the thrower's hit.
    assert!(sim.derby().unwrap().points(0) > 0.0, "the slap scores");
    // Alone, a thong flies on and drops: it never comes back for its thrower.
    let mut lone = cars(&map, 1, false);
    give(&mut lone, 0, ItemId::Thong);
    assert!(lone.utility(CarId(0), UtilityKind::Forward));
    run(&mut lone, 4.0);
    let t = &lone.thongs()[0];
    assert!(t.hit.is_none() && matches!(t.ended, Some((_, thong::End::Dropped))));
    assert!(hits(&lone).is_empty());
    replays(&map, &sim);
}

/// Car 1 coasts east at `v` m/s through where car 0 (parked facing east, ahead of it) splats a pie behind itself.
/// Returns the sim, the map and car 1's biggest swing off its heading, radians.
fn through_a_puddle(v: f32) -> (Sim, LoadedMap, f32) {
    let map = yard();
    let mut sim = cars(&map, 2, false);
    sim.place_car(CarId(0), pose(20.0, -30.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(-30.0, -30.0, EAST), 0.0, [0.0; 3]);
    run(&mut sim, 1.0);
    give(&mut sim, 0, ItemId::Pie);
    assert!(sim.utility(CarId(0), UtilityKind::Rear));
    run(&mut sim, 1.0);
    // Car 0 drives off, out of the way.
    let full = DriveInput {
        throttle: i16::MAX,
        ..Default::default()
    };
    // Car 1 comes from 12 m short of the puddle at `v`, coasting (so it meets it at about that speed).
    let at = sim.pies()[0].position[0] - 12.0;
    sim.place_car(CarId(1), pose(at, -30.0, EAST), 0.0, [v, 0.0, 0.0]);
    let mut swing = 0.0f32;
    for _ in 0..(3 * S) {
        sim.set_input(CarId(0), full);
        sim.step();
        let h = sim.car_state(CarId(1)).unwrap().heading;
        let mut d = h - EAST;
        while d > core::f32::consts::PI {
            d -= core::f32::consts::TAU;
        }
        while d < -core::f32::consts::PI {
            d += core::f32::consts::TAU;
        }
        swing = swing.max(d.abs());
    }
    (sim, map, swing)
}

#[test]
fn a_pie_behind_spins_out_the_car_that_drives_through_it_once() {
    let (sim, map, swing) = through_a_puddle(18.0);
    let p = &sim.pies()[0];
    assert!(p.landed, "it splatted on the road");
    let behind = 20.0 - p.position[0];
    assert!(
        (3.0..8.0).contains(&behind),
        "behind the thrower's tail: {behind:.1} m"
    );
    assert_eq!(
        p.hits.len(),
        1,
        "car 1 is spun once, however long it sits in it: {:?}",
        p.hits
    );
    let h = p.hits[0];
    eprintln!(
        "pie at 18 m/s: spin {:.2} rad/s, slowed {:.1} m/s, swung {:.0} degrees off its line",
        h.spin_rad_s,
        h.slow_mps,
        swing.to_degrees()
    );
    // br-654o.1: 0.6 rad at the old spin (7.1 rad/s at this speed, 4.7 s lost a puddle in the pack report, 8.4 s a pie
    // against 1.2 s for the next item); the pie's spin is 4.7 rad/s here now.
    assert!(
        swing > 0.35,
        "the car visibly spins out: {:.0} degrees",
        swing.to_degrees()
    );
    assert_eq!(h.car, 1, "never the thrower");
    assert!(
        h.spin_rad_s.abs() >= pie::spin_for(10.0) && h.slow_mps > 1.0,
        "a real spin-out: {h:?}"
    );
    assert_eq!(hits(&sim), vec![(0, 1, ItemId::Pie)]);
    replays(&map, &sim);
}

#[test]
fn a_faster_car_spins_harder_in_the_gravy() {
    let (slow, _, _) = through_a_puddle(8.0);
    let (fast, _, _) = through_a_puddle(24.0);
    let (s, f) = (slow.pies()[0].hits[0], fast.pies()[0].hits[0]);
    eprintln!(
        "pie spin: 8 m/s {:.2}, 24 m/s {:.2} rad/s",
        s.spin_rad_s, f.spin_rad_s
    );
    assert!(f.spin_rad_s.abs() > s.spin_rad_s.abs() + 1.0);
}

#[test]
fn a_pie_lobbed_ahead_lands_on_the_road_in_front_of_the_car_ahead() {
    let map = yard();
    let mut sim = cars(&map, 2, false);
    sim.place_car(CarId(0), pose(0.0, -30.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(25.0, -28.0, EAST), 0.0, [0.0; 3]);
    run(&mut sim, 1.0);
    let ahead = sim.car_state(CarId(1)).unwrap().position;
    give(&mut sim, 0, ItemId::Pie);
    assert!(sim.utility(CarId(0), UtilityKind::Forward));
    run(&mut sim, 1.0);
    let p = &sim.pies()[0];
    let off = libm::hypotf(p.position[0] - ahead[0], p.position[2] - ahead[2]);
    assert!(
        p.landed && off < pie::RADIUS_M,
        "it lands under the car ahead: {off:.1} m off"
    );
    // Parked in it, car 1 is spun (once) as soon as the puddle arms.
    assert_eq!(p.hits.iter().map(|h| h.car).collect::<Vec<_>>(), vec![1]);
    // Twenty seconds on, the puddle has dried and it is no longer in the snapshot.
    run(&mut sim, 20.0);
    assert!(!sim.pies()[0].wet(sim.tick()));
    assert!(
        !sim.weapon_poses()
            .iter()
            .any(|(_, _, k)| *k == pie::SNAPSHOT_KIND_PUDDLE)
    );
    replays(&map, &sim);
}

#[test]
fn a_sanga_shrugs_off_most_of_a_thong() {
    let map = yard();
    let slap = |sanga: bool| {
        let mut sim = cars(&map, 2, false);
        sim.place_car(CarId(0), pose(0.0, -30.0, EAST), 0.0, [0.0; 3]);
        sim.place_car(CarId(1), pose(20.0, -30.0, 0.0), 0.0, [0.0; 3]);
        run(&mut sim, 1.0);
        if sanga {
            give(&mut sim, 1, ItemId::Sanga);
            assert!(sim.utility(CarId(1), UtilityKind::Forward));
        }
        give(&mut sim, 0, ItemId::Thong);
        assert!(sim.utility(CarId(0), UtilityKind::Forward));
        run(&mut sim, 1.5);
        sim.thongs()[0].hit.expect("it hits")
    };
    let (plain, tanked) = (slap(false), slap(true));
    assert!((tanked.dv_mps / plain.dv_mps - thong::SANGA_SCALE).abs() < 0.01);
}

#[test]
fn every_weapon_hit_is_recorded_with_its_thrower_and_item() {
    let map = yard();
    // A boomerang at a car straight ahead.
    let mut sim = cars(&map, 2, false);
    sim.place_car(CarId(0), pose(0.0, -30.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(15.0, -30.0, 0.0), 0.0, [0.0; 3]);
    run(&mut sim, 1.0);
    give(&mut sim, 0, ItemId::Boomerang);
    assert!(sim.utility(CarId(0), UtilityKind::Forward));
    run(&mut sim, 1.5);
    assert!(
        hits(&sim).contains(&(0, 1, ItemId::Boomerang)),
        "a boomerang hit: {:?}",
        hits(&sim)
    );
    // An esky dropped in front of a follower: the car that springs it is the dropper's hit.
    let mut sim = cars(&map, 2, false);
    sim.place_car(CarId(0), pose(0.0, -30.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(-25.0, -30.0, EAST), 0.0, [0.0; 3]);
    run(&mut sim, 1.0);
    give(&mut sim, 0, ItemId::Esky);
    assert!(sim.utility(CarId(0), UtilityKind::Rear));
    run(&mut sim, 1.0);
    sim.place_car(CarId(0), pose(40.0, -60.0, EAST), 0.0, [0.0; 3]);
    sim.place_car(CarId(1), pose(-25.0, -30.0, EAST), 0.0, [15.0, 0.0, 0.0]);
    run(&mut sim, 3.0);
    assert_eq!(hits(&sim), vec![(0, 1, ItemId::Esky)], "a sprung esky");
    replays(&map, &sim);
}

#[test]
fn stations_hand_out_the_new_weapons() {
    use jj_sim::items::stations::{SNAPSHOT_KIND_READY_PIE, SNAPSHOT_KIND_READY_THONG, ready_kind};
    assert_eq!(ready_kind(ItemId::Thong), SNAPSHOT_KIND_READY_THONG);
    assert_eq!(ready_kind(ItemId::Pie), SNAPSHOT_KIND_READY_PIE);
    // Every item's kind words are distinct (in play and in a box).
    let mut kinds: Vec<u32> = ItemId::ALL.iter().map(|&i| ready_kind(i)).collect();
    kinds.extend([
        thong::SNAPSHOT_KIND,
        pie::SNAPSHOT_KIND_FLYING,
        pie::SNAPSHOT_KIND_PUDDLE,
    ]);
    let n = kinds.len();
    kinds.sort();
    kinds.dedup();
    assert_eq!(kinds.len(), n);
    // The shipped cards load with both.
    let cards = jj_sim::items::Cards::shipped().unwrap();
    assert_eq!(cards.get(ItemId::Thong).id, "thong");
    assert_eq!(cards.get(ItemId::Pie).id, "pie");
}
