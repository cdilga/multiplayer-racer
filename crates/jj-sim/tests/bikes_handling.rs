//! br-pz5a.2: the two-wheelers drive like the cars (handling_pz5a.rs and handling_bbki26.rs hold their turn-in, high-speed
//! steer and corner-entry envelopes, bikes included) and stay on their wheels doing it. On the flat skidpad:
//! - **lean:** full steer at 25 m/s leans the bike visibly into the turn (at least `LEAN_MIN_DEG`), and it stands back
//!   up when the stick centres;
//! - **slalom:** full lock flicked left and right every 0.7 s at 35 m/s for 6 s never tips it;
//! - **jumps:** thrown off a 25 m/s, 0.9 s flight off the throttle (steer neutral, or full steer held through the flight),
//!   it lands clean or OK, upright, and rides on.
//!
//! `JJ_EVIDENCE_DIR` writes the table to `bikes-handling.json`.

use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::air::LandingTier;
use jj_sim::{DriveInput, Sim, SpawnPose, TICK_HZ, VehicleProfile};
use jj_types::axis::quantise_axis;

const S: u64 = TICK_HZ as u64;
/// A lean the camera reads from behind (deg): before br-pz5a.2 a bike leaned 8 degrees at full steer. R122's flat bank
/// (jj-procgen tests/handling.rs) holds every roster vehicle, bikes included, to 15 degrees of roll.
const LEAN_MIN_DEG: f32 = 11.0;
/// Tipping: the body's up axis under this.
const TIP_UP_Y: f32 = 0.6;

fn skidpad() -> LoadedMap {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../maps/test/skidpad.json");
    load_json(&std::fs::read(path).unwrap(), &Registry::generic()).expect("the skidpad loads")
}

fn bikes() -> Vec<(String, VehicleProfile)> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let bikes: Vec<_> = VehicleProfile::roster(&root)
        .expect("the roster loads")
        .into_iter()
        .filter(|(_, p)| p.tuning.bike_balance.is_some())
        .collect();
    assert!(!bikes.is_empty(), "the roster has two-wheelers");
    bikes
}

fn input(steer: f32, throttle: f32) -> DriveInput {
    DriveInput {
        steer: quantise_axis(steer),
        throttle: quantise_axis(throttle),
        ..Default::default()
    }
}

fn hold(speed: f32, target: f32) -> f32 {
    (0.4 + (target - speed) * 0.5).clamp(0.0, 1.0)
}

fn placed(map: &LoadedMap, p: &VehicleProfile, y: f32, v: [f32; 3]) -> (Sim, jj_sim::CarId) {
    let mut sim = Sim::new(map, &Registry::generic(), 3, p.clone());
    let car = sim.spawn_grid(1)[0];
    sim.place_car(
        car,
        SpawnPose {
            x: 0.0,
            y,
            z: -400.0,
            heading: 0.0,
        },
        0.0,
        v,
    );
    (sim, car)
}

fn step(sim: &mut Sim, car: jj_sim::CarId, i: DriveInput) -> jj_sim::CarState {
    sim.set_input(car, i);
    sim.step();
    sim.car_state(car).unwrap()
}

/// The body's lean off vertical (deg).
fn lean(st: &jj_sim::CarState) -> f32 {
    libm::acosf(st.up_y.clamp(-1.0, 1.0)).to_degrees()
}

#[derive(Debug, serde::Serialize)]
struct Row {
    bike: String,
    /// Steady lean at full steer, 25 m/s, and the lean 1 s after centring (deg).
    lean_deg: f32,
    lean_after_deg: f32,
    slalom_min_up_y: f32,
    slalom_kept: f32,
    /// Landing tier, lowest up_y in the 2 s after, speed 2 s after (stick neutral; full steer held).
    jump_neutral: (Option<String>, f32, f32),
    jump_steer: (Option<String>, f32, f32),
}

fn lean_run(map: &LoadedMap, p: &VehicleProfile) -> (f32, f32) {
    let (mut sim, car) = placed(map, p, 0.1, [0.0, 0.0, 25.0]);
    let mut st = sim.car_state(car).unwrap();
    for _ in 0..S / 2 {
        st = step(&mut sim, car, input(0.0, hold(st.forward_speed, 25.0)));
    }
    let mut leaned = 0.0f32;
    for t in 0..3 * S / 2 {
        st = step(&mut sim, car, input(1.0, hold(st.forward_speed, 25.0)));
        if t >= S {
            leaned = leaned.max(lean(&st));
        }
    }
    for _ in 0..S {
        st = step(&mut sim, car, input(0.0, hold(st.forward_speed, 25.0)));
    }
    (leaned, lean(&st))
}

fn slalom(map: &LoadedMap, p: &VehicleProfile) -> (f32, f32) {
    let (mut sim, car) = placed(map, p, 0.1, [0.0, 0.0, 35.0]);
    let mut st = sim.car_state(car).unwrap();
    for _ in 0..S / 2 {
        st = step(&mut sim, car, input(0.0, hold(st.forward_speed, 35.0)));
    }
    let mut min_up = 1.0f32;
    for t in 0..6 * S {
        let side = if (t / (7 * S / 10)).is_multiple_of(2) {
            1.0
        } else {
            -1.0
        };
        st = step(&mut sim, car, input(side, hold(st.forward_speed, 35.0)));
        min_up = min_up.min(st.up_y);
    }
    (min_up, st.forward_speed / 35.0)
}

fn tier(t: LandingTier) -> String {
    format!("{t:?}")
}

fn jump(map: &LoadedMap, p: &VehicleProfile, steer: f32) -> (Option<String>, f32, f32) {
    // 3.4 m/s up from 1.5 m: about 0.9 s in the air, well past the judge's minimum.
    let (mut sim, car) = placed(map, p, 1.5, [0.0, 3.4, 25.0]);
    let mut landed = None;
    let mut since = None;
    let mut min_up = 1.0f32;
    let mut st = sim.car_state(car).unwrap();
    for t in 0..5 * S {
        // The stick neutral on the throttle in the air (a pinned throttle raises the nose by design, br-bbki.24), back
        // on it once down.
        st = step(
            &mut sim,
            car,
            input(steer, if since.is_some() { 0.6 } else { 0.0 }),
        );
        let air = sim.air_state(car).unwrap();
        if landed.is_none() && air.landings > 0 {
            landed = air.last.map(|l| tier(l.tier));
            since = Some(t);
        }
        if let Some(s) = since {
            min_up = min_up.min(st.up_y);
            if t >= s + 2 * S {
                break;
            }
        }
    }
    (landed, min_up, st.forward_speed)
}

#[test]
fn bikes_lean_into_turns_never_tip_from_normal_driving_and_land_jumps() {
    let map = skidpad();
    let mut rows = vec![];
    for (id, p) in bikes() {
        let (lean_deg, lean_after_deg) = lean_run(&map, &p);
        let (slalom_min_up_y, slalom_kept) = slalom(&map, &p);
        rows.push(Row {
            bike: id,
            lean_deg,
            lean_after_deg,
            slalom_min_up_y,
            slalom_kept,
            jump_neutral: jump(&map, &p, 0.0),
            jump_steer: jump(&map, &p, 1.0),
        });
    }
    if let Ok(dir) = std::env::var("JJ_EVIDENCE_DIR") {
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            format!("{dir}/bikes-handling.json"),
            serde_json::to_string_pretty(&rows).unwrap(),
        )
        .unwrap();
    }
    let mut fails = vec![];
    for r in &rows {
        eprintln!("{r:?}");
        if r.lean_deg < LEAN_MIN_DEG {
            fails.push(format!("{}: leans {:.1} deg", r.bike, r.lean_deg));
        }
        if r.lean_after_deg > 5.0 {
            fails.push(format!(
                "{}: still {:.1} deg over after centring",
                r.bike, r.lean_after_deg
            ));
        }
        if r.slalom_min_up_y < TIP_UP_Y || r.slalom_kept < 0.8 {
            fails.push(format!(
                "{}: slalom up {:.2} kept {:.2}",
                r.bike, r.slalom_min_up_y, r.slalom_kept
            ));
        }
        for (name, (t, up, v)) in [("neutral", &r.jump_neutral), ("steer", &r.jump_steer)] {
            let ok = matches!(t.as_deref(), Some("Clean" | "Ok"));
            if !ok || *up < TIP_UP_Y || *v < 15.0 {
                fails.push(format!(
                    "{} jump {name}: {t:?} up {up:.2} speed {v:.1}",
                    r.bike
                ));
            }
        }
    }
    assert!(fails.is_empty(), "{fails:#?}");
}
