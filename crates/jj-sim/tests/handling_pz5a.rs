//! br-pz5a.1 (owner 2026-12-05: "it understeers at high speed a lot now"): full stick turns every roster vehicle hard
//! and eagerly at 30 and 40 m/s, at its top speed and at its boost speed, and a lift or brake with steer takes a
//! 90-degree corner from top speed. br-bbki.26's fixtures (handling_bbki26.rs) stop at 35 m/s; this one goes to the
//! speeds the owner actually drives at.
//!
//! Skidpad (flat tarmac, `maps/test/skidpad.json`), the stick driven the way a phone does:
//! - **turn:** half a second straight at the speed (top and boost: throttle pinned, boost held on a full meter), then full
//!   steer for 1.5 s: the yaw rate at 0.3 s, the time to 90 % of the steady yaw rate, the steady rate (mean over
//!   0.7-1.2 s), the path radius over that window, the largest body slip, the speed kept, the lowest `up_y`;
//! - **corner:** from top speed, a lift (throttle off) or a brake pulse with full steer: how far the car runs on along its
//!   first heading and across it before its travel has turned 90 degrees (the box a 90-degree corner must fit in).
//!
//! `JJ_EVIDENCE_DIR` writes the table to `handling-pz5a.json`.

use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::{DriveInput, Sim, SpawnPose, TICK_HZ, VehicleProfile};
use jj_types::axis::quantise_axis;

const S: u64 = TICK_HZ as u64;
const DT: f32 = 1.0 / TICK_HZ as f32;

fn skidpad() -> LoadedMap {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../maps/test/skidpad.json");
    load_json(&std::fs::read(path).unwrap(), &Registry::generic()).expect("the skidpad loads")
}

fn roster() -> Vec<(String, VehicleProfile)> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    VehicleProfile::roster(&root).expect("the roster loads")
}

fn input(steer: f32, throttle: f32, brake: f32, boost: bool) -> DriveInput {
    DriveInput {
        steer: quantise_axis(steer),
        throttle: quantise_axis(throttle),
        brake: quantise_axis(brake),
        boost,
        ..Default::default()
    }
}

struct Run {
    sim: Sim,
    car: jj_sim::CarId,
}

impl Run {
    fn new(map: &LoadedMap, p: &VehicleProfile, speed: f32) -> Self {
        let mut sim = Sim::new(map, &Registry::generic(), 1, p.clone());
        let car = sim.spawn_grid(1)[0];
        sim.place_car(
            car,
            SpawnPose {
                x: 0.0,
                y: 0.1,
                z: -450.0,
                heading: 0.0,
            },
            0.0,
            [0.0, 0.0, speed],
        );
        Self { sim, car }
    }

    fn step(&mut self, i: DriveInput) -> jj_sim::CarState {
        self.sim.set_input(self.car, i);
        self.sim.step();
        self.sim.car_state(self.car).unwrap()
    }
}

fn wrap(mut d: f32) -> f32 {
    while d < -std::f32::consts::PI {
        d += std::f32::consts::TAU;
    }
    while d > std::f32::consts::PI {
        d -= std::f32::consts::TAU;
    }
    d
}

/// Signed body slip (deg), + when the nose points left of the travel; 0 at a crawl.
fn slip(st: &jj_sim::CarState) -> f32 {
    let [vx, _, vz] = st.linvel;
    if libm::hypotf(vx, vz) < 2.0 {
        return 0.0;
    }
    wrap(st.heading - libm::atan2f(vx, vz)).to_degrees()
}

fn travel(st: &jj_sim::CarState) -> f32 {
    libm::atan2f(st.linvel[0], st.linvel[2])
}

fn hspeed(st: &jj_sim::CarState) -> f32 {
    libm::hypotf(st.linvel[0], st.linvel[2])
}

/// Throttle/brake to hold `target` m/s.
fn hold(speed: f32, target: f32) -> (f32, f32) {
    let e = target - speed;
    if e < -1.0 {
        (0.0, (-e * 0.2).min(1.0))
    } else {
        ((0.4 + e * 0.5).clamp(0.0, 1.0), 0.0)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Pace {
    Hold(f32),
    Top,
    Boost,
}

/// The speed a boost on a full meter reaches from top speed on the flat, m/s.
fn boost_speed(map: &LoadedMap, p: &VehicleProfile) -> f32 {
    let mut r = Run::new(map, p, p.top_speed_mps());
    r.sim.set_boost_meter(r.car, 1.0);
    let mut top = 0.0f32;
    for _ in 0..4 * S {
        top = top.max(r.step(input(0.0, 1.0, 0.0, true)).forward_speed);
    }
    top
}

#[derive(Clone, Debug, serde::Serialize)]
struct Turn {
    speed_mps: f32,
    /// The yaw rate the arcade controller asks for at full stick (deg/s; the steady rate for a car without one).
    ask_deg_s: f32,
    at_03_deg_s: f32,
    /// Seconds to 90 % of the ask (None: never within 1.5 s).
    t90_s: Option<f32>,
    steady_deg_s: f32,
    radius_m: f32,
    slip_max_deg: f32,
    kept: f32,
    min_up_y: f32,
}

fn pace_input(pace: Pace, speed: f32, steer: f32) -> DriveInput {
    match pace {
        Pace::Hold(v) => {
            let (t, b) = hold(speed, v);
            input(steer, t, b, false)
        }
        Pace::Top => input(steer, 1.0, 0.0, false),
        Pace::Boost => input(steer, 1.0, 0.0, true),
    }
}

fn turn(map: &LoadedMap, p: &VehicleProfile, pace: Pace, v: f32) -> Turn {
    let mut r = Run::new(map, p, v);
    r.sim.set_boost_meter(r.car, 1.0);
    let mut st = r.sim.car_state(r.car).unwrap();
    for _ in 0..S / 2 {
        st = r.step(pace_input(pace, st.forward_speed, 0.0));
    }
    let v0 = hspeed(&st);
    let ask = p.tuning.arcade.as_ref().map(|a| {
        let th = if matches!(pace, Pace::Hold(_)) {
            0.5
        } else {
            1.0
        };
        let shift = -th;
        (a.grip_yaw(
            1.0,
            st.forward_speed,
            v0,
            p.tuning.max_steer_rad,
            p.tuning.steer_falloff_mps,
            p.wheelbase(),
            1.0,
        ) * a.shift_gain(shift))
        .to_degrees()
    });
    let (mut at03, mut t90, mut slip_max, mut min_up) = (0.0f32, None, 0.0f32, 1.0f32);
    let mut yaws = vec![];
    let (mut dist, mut turned) = (0.0f32, 0.0f32);
    let mut last = travel(&st);
    for t in 0..3 * S / 2 {
        st = r.step(pace_input(pace, st.forward_speed, 1.0));
        let yaw = st.angvel[1].to_degrees();
        yaws.push(yaw);
        if t + 1 == 3 * S / 10 {
            at03 = yaw;
        }
        slip_max = slip_max.max(slip(&st).abs());
        min_up = min_up.min(st.up_y);
        let tr = travel(&st);
        if (7 * S / 10..6 * S / 5).contains(&t) {
            dist += hspeed(&st) * DT;
            turned += wrap(tr - last);
        }
        last = tr;
    }
    let steady = yaws[(7 * S / 10) as usize..(6 * S / 5) as usize]
        .iter()
        .sum::<f32>()
        / (S / 2) as f32;
    let ask = ask.unwrap_or(steady);
    for (t, y) in yaws.iter().enumerate() {
        if *y >= 0.9 * ask {
            t90 = Some((t + 1) as f32 / S as f32);
            break;
        }
    }
    Turn {
        speed_mps: v0,
        ask_deg_s: ask,
        at_03_deg_s: at03,
        t90_s: t90,
        steady_deg_s: steady,
        radius_m: if turned.abs() > 1e-3 {
            dist / turned.abs()
        } else {
            f32::INFINITY
        },
        slip_max_deg: slip_max,
        kept: hspeed(&st) / v0.max(1.0),
        min_up_y: min_up,
    }
}

#[derive(Clone, Debug, serde::Serialize)]
struct Corner {
    /// Metres along the first heading and across it when the travel has turned 90 degrees (None: not within 4 s).
    depth_m: Option<f32>,
    across_m: Option<f32>,
    slip_max_deg: f32,
    min_up_y: f32,
    exit_mps: f32,
}

/// From top speed: a lift (throttle off) or a 0.4 s brake pulse, with full steer, until the travel has turned 90 deg.
fn corner(map: &LoadedMap, p: &VehicleProfile, brake: bool) -> Corner {
    let v = p.top_speed_mps();
    let mut r = Run::new(map, p, v);
    let mut st = r.sim.car_state(r.car).unwrap();
    for _ in 0..S / 2 {
        st = r.step(input(0.0, 1.0, 0.0, false));
    }
    let (x0, z0) = (st.position[0], st.position[2]);
    let h0 = travel(&st);
    let (mut slip_max, mut min_up) = (0.0f32, 1.0f32);
    for t in 0..4 * S {
        let b = if brake && t < 2 * S / 5 { 0.8 } else { 0.0 };
        st = r.step(input(1.0, 0.0, b, false));
        slip_max = slip_max.max(slip(&st).abs());
        min_up = min_up.min(st.up_y);
        if wrap(travel(&st) - h0) >= std::f32::consts::FRAC_PI_2 {
            let (dx, dz) = (st.position[0] - x0, st.position[2] - z0);
            let (s, c) = (libm::sinf(h0), libm::cosf(h0));
            return Corner {
                depth_m: Some(dx * s + dz * c),
                across_m: Some((dx * c - dz * s).abs()),
                slip_max_deg: slip_max,
                min_up_y: min_up,
                exit_mps: hspeed(&st),
            };
        }
    }
    Corner {
        depth_m: None,
        across_m: None,
        slip_max_deg: slip_max,
        min_up_y: min_up,
        exit_mps: hspeed(&st),
    }
}

#[derive(Debug, serde::Serialize)]
struct Row {
    car: String,
    top_mps: f32,
    boost_mps: f32,
    /// 30 m/s, 40 m/s, top speed, boost speed.
    turns: Vec<Turn>,
    lift: Corner,
    brake: Corner,
}

fn table() -> Vec<Row> {
    let map = skidpad();
    let only = std::env::var("JJ_VEHICLES").ok();
    roster()
        .into_iter()
        .filter(|(id, _)| only.as_ref().is_none_or(|o| o.split(',').any(|v| v == id)))
        .map(|(car, p)| {
            let top = p.top_speed_mps();
            let boost = boost_speed(&map, &p);
            let turns = vec![
                turn(&map, &p, Pace::Hold(30.0), 30.0),
                turn(&map, &p, Pace::Hold(40.0), 40.0),
                turn(&map, &p, Pace::Top, top),
                turn(&map, &p, Pace::Boost, boost),
            ];
            Row {
                car,
                top_mps: top,
                boost_mps: boost,
                turns,
                lift: corner(&map, &p, false),
                brake: corner(&map, &p, true),
            }
        })
        .collect()
}

#[test]
fn full_steer_at_top_and_boost_speed_turns_hard_and_a_lift_takes_a_90_degree_corner() {
    let rows = table();
    if let Ok(dir) = std::env::var("JJ_EVIDENCE_DIR") {
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            format!("{dir}/handling-pz5a.json"),
            serde_json::to_string_pretty(&rows).unwrap(),
        )
        .unwrap();
    }
    for r in &rows {
        eprintln!("{:15} top {:.1} boost {:.1}", r.car, r.top_mps, r.boost_mps);
        for (name, t) in ["30", "40", "top", "boost"].iter().zip(&r.turns) {
            eprintln!(
                "  {name:5} v {:5.1} ask {:6.1} @.3 {:6.1} t90 {:?} steady {:6.1} R {:6.1} slip {:5.1} kept {:.2} up {:.2}",
                t.speed_mps,
                t.ask_deg_s,
                t.at_03_deg_s,
                t.t90_s,
                t.steady_deg_s,
                t.radius_m,
                t.slip_max_deg,
                t.kept,
                t.min_up_y
            );
        }
        eprintln!("  lift  {:?}", r.lift);
        eprintln!("  brake {:?}", r.brake);
    }
    let mut fails = vec![];
    for r in &rows {
        for (name, t) in ["30", "40", "top", "boost"].iter().zip(&r.turns) {
            // AC1: full steer reaches 90 % of the yaw the stick asks for within 0.3 s, and holds it with the speed kept.
            if !t.t90_s.is_some_and(|s| s <= 0.3) || t.steady_deg_s < 0.9 * t.ask_deg_s {
                fails.push(format!(
                    "{} {name}: t90 {:?}, steady {:.1} of {:.1}",
                    r.car, t.t90_s, t.steady_deg_s, t.ask_deg_s
                ));
            }
            if t.kept < 0.95 || t.min_up_y < 0.9 {
                fails.push(format!(
                    "{} {name}: kept {:.2} up {:.2}",
                    r.car, t.kept, t.min_up_y
                ));
            }
        }
        // No push: full stick at top speed carves under `TOP_RADIUS_M`, at boost speed under `BOOST_RADIUS_M` (before
        // br-pz5a.1: 58-88 m and 82-125 m for the cars, 85-196 m for the bikes).
        let (top, boost) = (&r.turns[2], &r.turns[3]);
        if top.radius_m > TOP_RADIUS_M || boost.radius_m > BOOST_RADIUS_M {
            fails.push(format!(
                "{}: radius {:.1} m at top, {:.1} m at boost",
                r.car, top.radius_m, boost.radius_m
            ));
        }
        // AC2: a lift or a brake with full steer at top speed takes a 90-degree corner inside `CORNER_M` each way, in
        // a held slide that never spins or tips.
        for (name, c) in [("lift", &r.lift), ("brake", &r.brake)] {
            let inside = c.depth_m.is_some_and(|d| d <= CORNER_M)
                && c.across_m.is_some_and(|a| a <= CORNER_M);
            if !inside || c.slip_max_deg > 40.0 || c.min_up_y < 0.9 {
                fails.push(format!("{} {name}: {c:?}", r.car));
            }
        }
    }
    assert!(fails.is_empty(), "{fails:#?}");
}

/// The widest arc full stick may carve at a vehicle's top speed and at its boost speed (m). The widest are the AU Hawk
/// (its downforce is held low: more turn at 25 m/s presses its body into the road, R122 bank) and the Tradie Ute
/// (heaviest; more turn-in tips its over-driven hairpin on Some past 45 degrees of slip, assist.rs).
const TOP_RADIUS_M: f32 = 55.0;
const BOOST_RADIUS_M: f32 = 72.0;
/// The 90-degree corner box from top speed (m along the first heading and across it).
const CORNER_M: f32 = 45.0;
