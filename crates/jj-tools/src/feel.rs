//! `jj feel [--vehicles <id>,…] [--out <dir>] [--print] [--check]` (br-654o.3): the feel table. For every roster
//! vehicle, as data from one command: how fast the yaw answers the stick, how hard it turns at 10, 20 and 30 m/s, at
//! its top speed and under boost, how much of that turn each part of the stick gives, how a lift-off slide starts and
//! ends, what a weapon's spin, a sideways moment, a wall brush, a nose-on wall, a roof and a 1.5 s jump cost, and
//! whether a noisy first-time thumb on the phone's stick (the phone's curve and the host's steer profile in the way)
//! holds a straight and takes a 90-degree bend.
//!
//! `--carry` (br-654o.3.6) adds the fastest entry speed at which a practised hand, its steering a quarter of a second
//! late, carries a 90-degree bend of 25, 50 and 100 m radius on a 12 m road without braking: flat, with a lift and with
//! the corner-entry slide. It is not in the default table: it is another 180 runs a vehicle.
//!
//! Writes `feel.json` and `feel.md` to `target/jj-runs/feel/` (or `--out`). `--check` holds the table against the
//! targets in `assets/profiles/feel.json` (each with the arcade game it is taken from) and exits 1 on a miss.
//! Everything is the native sim on flat tarmac (`maps/test/skidpad.json`), the greybox straight
//! (`maps/greybox-loop.json`, with a line of guard rail along its edge for the wall rows) or, for the `road` rows, a
//! generated bank track driven from the grid at each learner-assist level (`feel/road.rs`); nothing here is a browser.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use jj_input::{InputProfile, StickCurve};
use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::{CarId, CarState, DriveInput, Sim, SpawnPose, TICK_HZ, UtilityKind, VehicleProfile};
use jj_types::axis::quantise_axis;
use serde_json::{Value, json};

pub(crate) mod road;

const S: u64 = TICK_HZ as u64;
const DT: f32 = 1.0 / TICK_HZ as f32;
const PI: f32 = std::f32::consts::PI;
const SKIDPAD: &[u8] = include_bytes!("../../../maps/test/skidpad.json");
const GREYBOX: &str = include_str!("../../../maps/greybox-loop.json");
/// The targets, the phone's stick and the scripted thumb (data; the controller reads the same file).
pub const FEEL_JSON: &str = include_str!("../../../assets/profiles/feel.json");
/// The phone stick's throw and response presets: the file the controller imports (one copy, br-654o.3.2).
pub const STICK_JSON: &str = include_str!("../../../web/shared/src/stick.json");

/// The scripted thumb's data as `jj feel` drives with it: `thumb` of the built-in feel data, with the controller's own
/// stick throw and presets.
pub(crate) fn thumb_data() -> Option<Value> {
    let mut data: Value = serde_json::from_str(FEEL_JSON).ok()?;
    let stick: Value = serde_json::from_str(STICK_JSON).ok()?;
    data["thumb"]["throwShare"] = stick["throwShare"].clone();
    data["thumb"]["presets"] = stick["presets"].clone();
    Some(data["thumb"].take())
}

fn inp(steer: f32, throttle: f32, brake: f32, boost: bool) -> DriveInput {
    DriveInput {
        steer: quantise_axis(steer),
        throttle: quantise_axis(throttle),
        brake: quantise_axis(brake),
        boost,
        ..Default::default()
    }
}

fn wrap(mut d: f32) -> f32 {
    while d < -PI {
        d += 2.0 * PI;
    }
    while d > PI {
        d -= 2.0 * PI;
    }
    d
}

fn hspeed(st: &CarState) -> f32 {
    f32::hypot(st.linvel[0], st.linvel[2])
}

fn travel(st: &CarState) -> f32 {
    f32::atan2(st.linvel[0], st.linvel[2])
}

/// Signed body slip (deg), + when the nose points left of the travel; 0 at a crawl.
fn slip(st: &CarState) -> f32 {
    if hspeed(st) < 2.0 {
        return 0.0;
    }
    wrap(st.heading - travel(st)).to_degrees()
}

fn r2(v: f32) -> Value {
    if v.is_finite() {
        json!((f64::from(v) * 100.0).round() / 100.0)
    } else {
        Value::Null
    }
}

fn opt(v: Option<f32>) -> Value {
    v.map_or(Value::Null, r2)
}

struct Run {
    sim: Sim,
    car: CarId,
    wheels: u8,
}

impl Run {
    fn on(
        map: &LoadedMap,
        reg: &Registry,
        p: &VehicleProfile,
        pose: SpawnPose,
        roll: f32,
        v: [f32; 3],
    ) -> Self {
        let mut sim = Sim::new(map, reg, 1, p.clone());
        let car = sim.spawn_grid(1)[0];
        sim.place_car(car, pose, roll, v);
        Self {
            sim,
            car,
            wheels: p.geometry.wheels.len() as u8,
        }
    }

    /// On the skidpad at its south end, heading north (+z) at `speed`.
    fn pad(map: &LoadedMap, p: &VehicleProfile, speed: f32) -> Self {
        let pose = SpawnPose {
            x: 0.0,
            y: 0.1,
            z: -450.0,
            heading: 0.0,
        };
        Self::on(map, &Registry::generic(), p, pose, 0.0, [0.0, 0.0, speed])
    }

    fn state(&self) -> CarState {
        self.sim
            .car_state(self.car)
            .unwrap_or_else(|| unreachable!("the car exists"))
    }

    fn step(&mut self, i: DriveInput) -> CarState {
        self.sim.set_input(self.car, i);
        self.sim.step();
        self.state()
    }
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

#[derive(Clone, Copy, PartialEq)]
enum Pace {
    Hold(f32),
    Top,
    Boost,
}

fn paced(pace: Pace, speed: f32, steer: f32) -> DriveInput {
    match pace {
        Pace::Hold(v) => {
            let (t, b) = hold(speed, v);
            inp(steer, t, b, false)
        }
        Pace::Top => inp(steer, 1.0, 0.0, false),
        Pace::Boost => inp(steer, 1.0, 0.0, true),
    }
}

fn boost_speed(map: &LoadedMap, p: &VehicleProfile) -> f32 {
    let mut r = Run::pad(map, p, p.top_speed_mps());
    r.sim.set_boost_meter(r.car, 1.0);
    (0..4 * S).fold(0.0f32, |top, _| {
        top.max(r.step(inp(0.0, 1.0, 0.0, true)).forward_speed)
    })
}

/// From rest at full throttle: seconds to 20 m/s and the speed after 1 s.
fn launch(map: &LoadedMap, p: &VehicleProfile) -> Value {
    let mut r = Run::pad(map, p, 0.0);
    for _ in 0..S {
        r.step(inp(0.0, 0.0, 0.0, false));
    }
    let (mut t20, mut at1) = (None, 0.0);
    for t in 0..6 * S {
        let st = r.step(inp(0.0, 1.0, 0.0, false));
        if t + 1 == S {
            at1 = st.forward_speed;
        }
        if t20.is_none() && st.forward_speed >= 20.0 {
            t20 = Some((t + 1) as f32 * DT);
        }
    }
    json!({ "to20S": opt(t20), "at1SMps": r2(at1) })
}

struct Turn {
    speed: f32,
    yaw: f32,
    peak: f32,
    t90: Option<f32>,
    radius: f32,
    slip_max: f32,
    kept: f32,
    min_up: f32,
}

/// Half a second straight at the pace, then `stick` of steer for 1.5 s.
fn turn(map: &LoadedMap, p: &VehicleProfile, pace: Pace, v: f32, stick: f32) -> Turn {
    let mut r = Run::pad(map, p, v);
    r.sim.set_boost_meter(r.car, 1.0);
    let mut st = r.state();
    for _ in 0..S / 2 {
        st = r.step(paced(pace, st.forward_speed, 0.0));
    }
    let v0 = hspeed(&st);
    let (mut slip_max, mut min_up, mut yaws) = (0.0f32, 1.0f32, vec![]);
    let (mut dist, mut turned, mut last) = (0.0f32, 0.0f32, travel(&st));
    for t in 0..3 * S / 2 {
        st = r.step(paced(pace, st.forward_speed, stick));
        yaws.push(st.angvel[1].to_degrees());
        slip_max = slip_max.max(slip(&st).abs());
        min_up = min_up.min(st.up_y);
        let tr = travel(&st);
        if (7 * S / 10..6 * S / 5).contains(&t) {
            dist += hspeed(&st) * DT;
            turned += wrap(tr - last);
        }
        last = tr;
    }
    let window = &yaws[(7 * S / 10) as usize..(6 * S / 5) as usize];
    let yaw = window.iter().sum::<f32>() / window.len() as f32;
    let peak = yaws.iter().copied().fold(0.0f32, f32::max);
    let t90 = yaws
        .iter()
        .position(|y| *y >= 0.9 * peak)
        .map(|t| (t + 1) as f32 * DT);
    Turn {
        speed: v0,
        yaw,
        peak,
        t90,
        radius: if turned.abs() > 1e-3 {
            dist / turned.abs()
        } else {
            f32::INFINITY
        },
        slip_max,
        kept: hspeed(&st) / v0.max(1.0),
        min_up,
    }
}

/// The steer the sim gets for a thumb `raw` of the way across the phone's stick: the default preset's curve
/// (`web/shared/src/stick.json`), then the host's steer profile.
fn through_phone(t: &Value, raw: f32) -> f32 {
    let preset = &t["presets"][t["preset"].as_str().unwrap_or("gentle")];
    let curve = StickCurve {
        deadzone: preset["deadzone"].as_f64().unwrap_or(0.0) as f32,
        gamma: preset["gamma"].as_f64().unwrap_or(1.0) as f32,
    };
    jj_input::dual::steer(
        [quantise_axis(curve.apply(raw)), 0],
        &InputProfile::standard().resolve(),
    )
}

fn turns(map: &LoadedMap, p: &VehicleProfile, t: &Value, top: f32, boost: f32) -> Value {
    let paces = [
        ("10", Pace::Hold(10.0), 10.0),
        ("20", Pace::Hold(20.0), 20.0),
        ("30", Pace::Hold(30.0), 30.0),
        ("top", Pace::Top, top),
        ("boost", Pace::Boost, boost),
    ];
    let mut out = serde_json::Map::new();
    for (name, pace, v) in paces {
        let full = turn(map, p, pace, v, 1.0);
        // How much of the full turn a quarter, half and three quarters of the stick give (1 = the stick's top end adds
        // nothing), and the stick that already gives 90 % of it.
        let share = |s: f32| turn(map, p, pace, v, s).yaw / full.yaw.max(1e-3);
        let shares = [share(0.25), share(0.5), share(0.75)];
        let sat = (1..=20)
            .map(|i| i as f32 / 20.0)
            .find(|s| share(*s) >= 0.9)
            .unwrap_or(1.0);
        // The same through the phone: what half the thumb's travel turns, and the travel that gives 90 % of the turn.
        let half_thumb = turn(map, p, pace, v, through_phone(t, 0.5)).yaw;
        let quarter_thumb = turn(map, p, pace, v, through_phone(t, 0.25)).yaw;
        let three_quarter_thumb = turn(map, p, pace, v, through_phone(t, 0.75)).yaw;
        // Every tenth of the thumb's travel adds turn up to the rim: the least any tenth from 0.2 on adds, as a share
        // of the full turn (0: a dead stretch).
        let tenths: Vec<f32> = (1..=10)
            .map(|i| share(through_phone(t, i as f32 / 10.0)))
            .collect();
        let least_tenth = tenths
            .windows(2)
            .map(|w| w[1] - w[0])
            .fold(f32::MAX, f32::min);
        let thumb_sat = (1..=20)
            .map(|i| i as f32 / 20.0)
            .find(|s| share(through_phone(t, *s)) >= 0.9)
            .unwrap_or(1.0);
        out.insert(
            name.into(),
            json!({
                "speedMps": r2(full.speed), "yawDegS": r2(full.yaw), "peakDegS": r2(full.peak), "t90S": opt(full.t90),
                "radiusM": r2(full.radius), "lateralG": r2(full.speed * full.yaw.to_radians() / 9.81),
                "slipMaxDeg": r2(full.slip_max), "kept": r2(full.kept), "minUpY": r2(full.min_up),
                "quarterStick": r2(shares[0]), "halfStick": r2(shares[1]), "threeQuarterStick": r2(shares[2]),
                "stickFor90": r2(sat), "halfThumbDegS": r2(half_thumb),
                "halfThumbShare": r2(half_thumb / full.yaw.max(1e-3)), "thumbFor90": r2(thumb_sat),
                "quarterThumbDegS": r2(quarter_thumb), "threeQuarterThumbDegS": r2(three_quarter_thumb),
                "thumbTenths": tenths.iter().map(|x| r2(*x)).collect::<Vec<_>>(), "leastTenth": r2(least_tenth),
            }),
        );
    }
    Value::Object(out)
}

/// Seconds from `from` until `ok` has held for a quarter of a second without a break (None: never by the end).
fn settled(flags: &[bool], from: usize) -> Option<f32> {
    let need = (S / 4) as usize;
    let mut run = 0;
    for (i, ok) in flags.iter().enumerate().skip(from) {
        run = if *ok { run + 1 } else { 0 };
        if run >= need {
            return Some((i + 1 - need - from) as f32 * DT);
        }
    }
    None
}

/// At 30 m/s: lift off with full steer for 1 s (the corner-entry slide), then either centre the stick on the throttle
/// (the exit) or steer full against it (the catch).
fn slide(map: &LoadedMap, p: &VehicleProfile) -> Value {
    let run = |catch: bool, hold: bool| {
        let mut r = Run::pad(map, p, 30.0);
        let mut st = r.state();
        for _ in 0..S / 2 {
            st = r.step(paced(Pace::Hold(30.0), st.forward_speed, 0.0));
        }
        let v0 = hspeed(&st);
        let (mut entry, mut peak, mut state, mut turned, mut last) =
            (None, 0.0f32, 0.0f32, 0.0f32, travel(&st));
        for t in 0..S {
            st = r.step(inp(1.0, 0.0, 0.0, false));
            let s = slip(&st);
            if entry.is_none() && s.abs() >= 10.0 {
                entry = Some((t + 1) as f32 * DT);
            }
            peak = peak.max(s.abs());
            state = state.max(r.sim.action_state(r.car).map_or(0.0, |a| a.slide()));
            turned += wrap(travel(&st) - last);
            last = travel(&st);
        }
        let v1 = hspeed(&st);
        let (mut calm, mut over, mut min_up) = (vec![], 0.0f32, 1.0f32);
        for _ in 0..3 * S {
            // The held catch is on half throttle: flooring it with full stick is a rear-driven car's throttle punch,
            // a slide that is asked for.
            st = r.step(inp(
                if catch { -1.0 } else { 0.0 },
                if hold { 0.5 } else { 1.0 },
                0.0,
                false,
            ));
            let s = slip(&st);
            // Past straight the other way: how far the catch overshoots.
            over = over.max(-s);
            min_up = min_up.min(st.up_y);
            calm.push(s.abs() < 3.0 && (catch || st.angvel[1].to_degrees().abs() < 8.0));
            if catch && !hold && s.abs() < 3.0 {
                break;
            }
        }
        (
            entry,
            peak,
            state,
            turned.to_degrees(),
            v1 / v0,
            settled(&calm, 0),
            over,
            min_up,
            calm.len(),
        )
    };
    let (entry, peak, state, turned, kept, exit, _, min_up, _) = run(false, false);
    let (.., over, _, ticks) = run(true, false);
    // A late catch that is held on (a first-time thumb's): how far the tail goes out the other way.
    let (.., held_over, _, _) = run(true, true);
    json!({
        "entryS": opt(entry), "peakSlipDeg": r2(peak), "slideState": r2(state), "turnedDegIn1S": r2(turned),
        "keptIn1S": r2(kept), "exitS": opt(exit), "catchS": r2(ticks as f32 * DT), "catchOvershootDeg": r2(over.max(0.0)),
        "catchHeldOvershootDeg": r2(held_over.max(0.0)),
        "minUpY": r2(min_up),
    })
}

fn driving(st: &CarState, wheels: u8) -> bool {
    st.forward_speed >= 5.0
        && slip(st).abs() < 8.0
        && st.wheels_in_contact >= wheels
        && st.up_y > 0.9
}

/// The one-hit fixtures' set-up (`scenarios/items/one-hit-magpie.json`): on the greybox straight at 35 m/s on the
/// autopilot, hit by a magpie thrown from 25 m behind. Seconds from the hit until the car is driving again (forward
/// at 5 m/s or more, under 8 degrees of slip, on all its wheels) and stays so, and until it is back at 18 m/s.
fn spin(grey: &LoadedMap, p: &VehicleProfile) -> Value {
    let mut sim = Sim::new(grey, &jj_procgen::registry(), 654, p.clone());
    let cars = sim.spawn_grid(2);
    sim.start_race(99);
    for _ in 0..2 * S {
        sim.step();
    }
    let at = |x: f32| SpawnPose {
        x,
        y: 0.1,
        z: 0.0,
        heading: PI / 2.0,
    };
    sim.place_car(cars[0], at(-20.0), 0.0, [35.0, 0.0, 0.0]);
    sim.place_car(cars[1], at(-45.0), 0.0, [35.0, 0.0, 0.0]);
    sim.set_autopilot(cars[0], true);
    sim.set_input(cars[1], inp(0.0, 1.0, 0.0, false));
    sim.step();
    let _ = sim.pickup_item(
        cars[1],
        jj_types::SeatId(2),
        jj_types::items::ItemId::Magpie,
    );
    for _ in 0..9 {
        sim.step();
    }
    sim.utility(cars[1], UtilityKind::Forward);
    let wheels = p.geometry.wheels.len() as u8;
    let (mut hit, mut flags, mut speeds, mut min_up, mut turned, mut last) =
        (None, vec![], vec![], 1.0f32, 0.0f32, 0.0f32);
    for t in 0..8 * S {
        if t == 12 {
            let away = SpawnPose {
                x: -31.1,
                y: 0.1,
                z: 55.0,
                heading: -PI / 2.0,
            };
            sim.place_car(cars[1], away, 0.0, [0.0; 3]);
            sim.set_input(cars[1], DriveInput::default());
        }
        sim.step();
        let Some(st) = sim.car_state(cars[0]) else {
            break;
        };
        if hit.is_none() && !sim.items().hits().is_empty() {
            hit = Some(flags.len());
            last = st.heading;
        }
        if hit.is_some() {
            turned += wrap(st.heading - last).abs();
            last = st.heading;
            min_up = min_up.min(st.up_y);
        }
        flags.push(driving(&st, wheels));
        speeds.push(st.forward_speed);
    }
    let Some(h) = hit else {
        return json!({ "hit": false });
    };
    // The spin itself takes a moment to show: the car is "driving" again only after it has stopped being so.
    let lost = flags.iter().skip(h).position(|ok| !ok).map(|i| h + i);
    let back = lost.and_then(|l| settled(&flags, l).map(|s| s + (l - h) as f32 * DT));
    let low = speeds[h..].iter().copied().fold(f32::MAX, f32::min);
    let fast = lost.and_then(|l| {
        speeds
            .iter()
            .skip(l)
            .position(|v| *v >= 18.0)
            .map(|i| (l + i - h) as f32 * DT)
    });
    json!({
        "hit": true, "entryMps": r2(speeds[h]), "drivingAgainS": opt(back), "backAt18MpsS": opt(fast),
        "lowestMps": r2(low), "spunDeg": r2(turned.to_degrees()), "minUpY": r2(min_up),
    })
}

/// Thrown sideways: at 25 m/s with the nose 90 degrees left of the travel and no hands on the sticks.
fn sideways(map: &LoadedMap, p: &VehicleProfile) -> Value {
    let pose = SpawnPose {
        x: 0.0,
        y: 0.1,
        z: -450.0,
        heading: PI / 2.0,
    };
    let mut r = Run::on(map, &Registry::generic(), p, pose, 0.0, [0.0, 0.0, 25.0]);
    let (mut flags, mut min_up, mut speeds) = (vec![], 1.0f32, vec![]);
    for _ in 0..5 * S {
        let st = r.step(DriveInput::default());
        min_up = min_up.min(st.up_y);
        flags.push(slip(&st).abs() < 8.0 && st.up_y > 0.9);
        speeds.push(hspeed(&st));
    }
    let t = settled(&flags, 0);
    let kept = t.map(|t| speeds[((t / DT) as usize).min(speeds.len() - 1)] / 25.0);
    json!({ "straightS": opt(t), "kept": opt(kept), "minUpY": r2(min_up) })
}

/// The greybox with guard rail end to end along the south edge of its main straight (z = −7.5 m, x −70..170 m).
fn wall_map() -> LoadedMap {
    let mut map: Value = serde_json::from_str(GREYBOX).unwrap_or_default();
    let rails: Vec<Value> = (0..30)
        .map(|i| {
            json!({ "kitPiece": "wayfinding/guard-rail", "pose": { "x": -66_000 + 8000 * i, "y": 0, "z": -7500, "yaw": 0 },
                "params": { "lengthMm": 8000 }, "collides": true })
        })
        .collect();
    map["dressing"] = Value::Array(rails);
    load_json(
        &serde_json::to_vec(&map).unwrap_or_default(),
        &jj_procgen::registry(),
    )
    .unwrap_or_else(|e| unreachable!("the wall map loads: {e:?}"))
}

/// Into the rail at `deg` off its line at `v` m/s, throttle held and the stick centred, for 2.5 s. `fixed` makes the
/// rail a wall.
fn wall(map: &LoadedMap, p: &VehicleProfile, v: f32, deg: f32, fixed: bool) -> Value {
    let a = deg.to_radians();
    let half = p.chassis_half();
    let reach = half[0] * a.cos() + half[2] * a.sin();
    let pose = SpawnPose {
        x: -50.0,
        y: 0.1,
        z: -7.5 + 0.15 + reach + 0.02,
        heading: PI / 2.0 + a,
    };
    let mut r = Run::on(
        map,
        &jj_procgen::registry(),
        p,
        pose,
        0.0,
        [v * a.cos(), 0.0, -v * a.sin()],
    );
    if fixed {
        for d in 0..30 {
            r.sim.set_rail_fixed(d, true);
        }
    }
    let (mut low, mut at1, mut min_up, mut yaw_max, mut st) =
        (f32::MAX, 0.0, 1.0f32, 0.0f32, r.state());
    for t in 0..5 * S / 2 {
        st = r.step(inp(0.0, 1.0, 0.0, false));
        low = low.min(hspeed(&st));
        min_up = min_up.min(st.up_y);
        yaw_max = yaw_max.max(st.angvel[1].to_degrees().abs());
        if t + 1 == S {
            at1 = hspeed(&st);
        }
    }
    json!({
        "angleDeg": r2(deg), "entryMps": r2(v), "wall": fixed, "keptAt1S": r2(at1 / v), "lowestShare": r2(low / v),
        "headingOffWallDeg": r2(wrap(st.heading - PI / 2.0).to_degrees()), "yawMaxDegS": r2(yaw_max), "minUpY": r2(min_up),
        "wheelsOnAtEnd": st.wheels_in_contact,
    })
}

/// Nose against the wall from rest, full throttle and full steer: seconds until it is driving along at 8 m/s.
fn stuck(map: &LoadedMap, p: &VehicleProfile) -> Value {
    let half = p.chassis_half();
    let pose = SpawnPose {
        x: 0.0,
        y: 0.1,
        z: -7.5 + 0.15 + half[2] + 0.05,
        heading: PI,
    };
    let mut r = Run::on(map, &jj_procgen::registry(), p, pose, 0.0, [0.0; 3]);
    for d in 0..30 {
        r.sim.set_rail_fixed(d, true);
    }
    for _ in 0..S / 2 {
        r.step(DriveInput::default());
    }
    let free = (0..8 * S).find(|_| hspeed(&r.step(inp(1.0, 1.0, 0.0, false))) >= 8.0);
    json!({ "freeS": opt(free.map(|t| (t + 1) as f32 * DT)) })
}

/// On its roof at rest in a race, throttle held: seconds until it is on its wheels driving at 5 m/s.
fn flip(grey: &LoadedMap, p: &VehicleProfile) -> Value {
    let mut sim = Sim::new(grey, &jj_procgen::registry(), 1, p.clone());
    let car = sim.spawn_grid(1)[0];
    sim.start_race(99);
    for _ in 0..S {
        sim.step();
    }
    let pose = SpawnPose {
        x: 40.0,
        y: 1.6,
        z: 0.0,
        heading: PI / 2.0,
    };
    sim.place_car(car, pose, PI, [0.0; 3]);
    sim.set_input(car, inp(0.0, 1.0, 0.0, false));
    let wheels = p.geometry.wheels.len() as u8;
    let (mut up, mut back) = (None, None);
    for t in 0..15 * S {
        sim.step();
        let Some(st) = sim.car_state(car) else { break };
        if up.is_none() && st.up_y > 0.9 && t > S / 4 {
            up = Some((t + 1) as f32 * DT);
        }
        if st.up_y > 0.9 && st.forward_speed >= 5.0 && st.wheels_in_contact >= wheels && t > S / 4 {
            back = Some((t + 1) as f32 * DT);
            break;
        }
    }
    json!({ "uprightS": opt(up), "drivingS": opt(back) })
}

/// Thrown up at 30 m/s for a 1.5 s flight on the flat, nose `yaw_deg` off the travel; throttle `throttle` all the way.
fn landing(map: &LoadedMap, p: &VehicleProfile, throttle: f32, yaw_deg: f32) -> Value {
    let pose = SpawnPose {
        x: 0.0,
        y: 0.3,
        z: -450.0,
        heading: yaw_deg.to_radians(),
    };
    let mut r = Run::on(
        map,
        &Registry::generic(),
        p,
        pose,
        0.0,
        [0.0, 0.75 * 9.81, 30.0],
    );
    let mut seen = vec![];
    for _ in 0..5 * S {
        let st = r.step(inp(0.0, throttle, 0.0, false));
        seen.push(st);
    }
    let off = seen
        .iter()
        .position(|s| s.wheels_in_contact == 0)
        .unwrap_or(0);
    let Some(down) = seen
        .iter()
        .skip(off)
        .position(|s| s.wheels_in_contact > 0)
        .map(|i| off + i)
    else {
        return json!({ "landed": false });
    };
    let after = &seen[down..];
    let bounces = after
        .windows(2)
        .filter(|w| w[0].wheels_in_contact > 0 && w[1].wheels_in_contact == 0)
        .count();
    let calm: Vec<bool> = after
        .iter()
        .map(|s| {
            s.wheels_in_contact >= r.wheels
                && s.linvel[1].abs() < 0.6
                && slip(s).abs() < 5.0
                && s.up_y > 0.95
        })
        .collect();
    let v_down = hspeed(&seen[down.saturating_sub(1)]);
    let at1 = after.get(S as usize).map_or(0.0, hspeed);
    json!({
        "landed": true, "airS": r2((down - off) as f32 * DT), "settleS": opt(settled(&calm, 0)), "bounces": bounces,
        "keptAt1S": r2(at1 / v_down.max(1.0)), "minUpY": r2(after.iter().map(|s| s.up_y).fold(1.0, f32::min)),
        "slipMaxDeg": r2(after.iter().map(|s| slip(s).abs()).fold(0.0, f32::max)),
        "lineOffDeg": r2(after.last().map_or(0.0, |s| travel(s).to_degrees().abs())),
    })
}

// ---- the phone thumb -----------------------------------------------------------------------------------------------

struct Rng(u64);

impl Rng {
    fn unit(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        ((self.0 >> 40) as f32 / (1u64 << 24) as f32) * 2.0 - 1.0
    }

    /// Roughly normal, unit variance.
    fn normal(&mut self) -> f32 {
        (self.unit() + self.unit() + self.unit()) * 1.0
    }
}

/// A straight north, a 90-degree left-hand arc of `radius`, a straight east: the point, heading and left normal at
/// arc length `s`.
struct Bend {
    lead: f32,
    radius: f32,
}

impl Bend {
    fn at(&self, s: f32) -> ([f32; 2], f32) {
        let (z0, arc) = (-450.0, self.radius * PI / 2.0);
        if s < self.lead || self.radius <= 0.0 {
            ([0.0, z0 + s], 0.0)
        } else if s < self.lead + arc {
            let f = (s - self.lead) / self.radius;
            (
                [
                    self.radius * (1.0 - f32::cos(f)),
                    z0 + self.lead + self.radius * f32::sin(f),
                ],
                f,
            )
        } else {
            (
                [
                    self.radius + s - self.lead - arc,
                    z0 + self.lead + self.radius,
                ],
                PI / 2.0,
            )
        }
    }

    /// Arc length of the point nearest (`x`, `z`), searched forward from `s`, and the offset left of the line there.
    fn project(&self, mut s: f32, x: f32, z: f32) -> (f32, f32) {
        for _ in 0..4 {
            let ([px, pz], h) = self.at(s);
            s += (x - px) * f32::sin(h) + (z - pz) * f32::cos(h);
        }
        let ([px, pz], h) = self.at(s);
        (s, (x - px) * f32::cos(h) - (z - pz) * f32::sin(h))
    }
}

/// A first-time thumb: it points the stick in proportion to how far off its aim the nose is, a reaction time late,
/// through a hand that takes time to move, with tremor and a thumb that rests off centre; the phone then quantises it
/// to pixels, sends it at its change rate and the link delays it. It lifts when the corner looks like too much and
/// gets back on it when it doesn't; it never brakes. Every number is `thumb` in `assets/profiles/feel.json`.
pub(crate) struct Thumb {
    curve: StickCurve,
    host: jj_input::Resolved,
    throw_px: f32,
    rng: Rng,
    seeing: VecDeque<f32>,
    link: VecDeque<f32>,
    full_stick_deg: f32,
    full_stick_s: f32,
    hand_ms: f32,
    hand_per_s: f32,
    tremor_amp: f32,
    rest_amp: f32,
    lift_deg: f32,
    back_on_deg: f32,
    pub look_s: f32,
    pub look_min_m: f32,
    pub swing_deg: f32,
    hand: f32,
    tremor: f32,
    rest: f32,
    sent: f32,
    /// The thumb is off the throttle.
    pub lifted: bool,
    /// The stick's raw deflection this tick (−1..1 of its throw) and what the thumb saw (deg off its aim).
    pub raw: f32,
    pub seen_deg: f32,
}

impl Thumb {
    pub(crate) fn new(t: &Value, seed: u64) -> Self {
        let f = |k: &str| t[k].as_f64().unwrap_or(0.0) as f32;
        let preset = &t["presets"][t["preset"].as_str().unwrap_or("gentle")];
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15 ^ (seed.wrapping_mul(0xD134_2543_DE82_EF95) | 1));
        let delay = |ms: f32| ((ms / 1000.0) * TICK_HZ as f32).round() as usize;
        let rest = f("restOffset") * rng.unit();
        Self {
            curve: StickCurve {
                deadzone: preset["deadzone"].as_f64().unwrap_or(0.0) as f32,
                gamma: preset["gamma"].as_f64().unwrap_or(1.0) as f32,
            },
            host: InputProfile::standard().resolve(),
            throw_px: (f("basePx") * f("throwShare")).max(1.0),
            rng,
            seeing: std::iter::repeat_n(0.0, delay(f("reactionMs"))).collect(),
            link: std::iter::repeat_n(0.0, delay(f("inputAgeMs"))).collect(),
            full_stick_deg: f("fullStickDeg"),
            full_stick_s: f("fullStickS"),
            hand_ms: f("handMs"),
            hand_per_s: f("handPerS"),
            tremor_amp: f("tremor"),
            rest_amp: f("restOffset"),
            lift_deg: f("liftDeg"),
            back_on_deg: f("backOnDeg"),
            look_s: f("lookS"),
            look_min_m: f("lookMinM"),
            swing_deg: f("swingDeg"),
            hand: 0.0,
            tremor: 0.0,
            rest,
            sent: 0.0,
            lifted: false,
            raw: 0.0,
            seen_deg: 0.0,
        }
    }

    /// How far ahead along its line the thumb aims at `v` m/s.
    pub(crate) fn look(&self, v: f32) -> f32 {
        (self.look_s * v).max(self.look_min_m)
    }

    /// The turn full stick gives `p` at `v` m/s, deg/s: what the thumb has learned of the car it is driving.
    pub(crate) fn turn_of(p: &VehicleProfile, v: f32) -> f32 {
        (v.abs() * f32::tan(p.steer_lock(v)) / p.wheelbase().max(0.5)).to_degrees()
    }

    /// One tick: `aim` is the angle from the nose to the thumb's aim point now (rad) and `turn` the turn full stick
    /// gives the car at its speed (deg/s, [`Thumb::turn_of`]). The input the sim gets.
    ///
    /// With `fullStickS` set in the thumb's data, the thumb asks for the turn that would bring the nose onto its aim
    /// in that time, as a share of the turn the car has, and never goes to the rim sooner than `fullStickDeg` off its
    /// aim (br-654o.3.6). Without it (the shipped data) it goes to the rim at `fullStickDeg` whatever the car does
    /// with that: right for a car turning 75 deg/s, and on a candidate turning 127 deg/s at top speed it held the rim
    /// until the car was off the inside of the reference bend. 0.3 (half the look-ahead time: pure pursuit) is the
    /// value that candidate was measured with (`docs/evidence/br-654o.3.6`).
    pub(crate) fn step(&mut self, tick: u64, aim: f32, turn: f32) -> DriveInput {
        self.seeing.push_back(aim);
        let seen = self.seeing.pop_front().unwrap_or(0.0);
        let rim_deg = if self.full_stick_s > 0.0 {
            (self.full_stick_s * turn).max(self.full_stick_deg)
        } else {
            self.full_stick_deg
        };
        let want = (seen.to_degrees() / rim_deg).clamp(-1.0, 1.0);
        let steer = self.send(tick, want);
        // A first-timer lifts when the corner looks like too much and gets back on it when it doesn't.
        self.lifted = if self.lifted {
            seen.to_degrees().abs() > self.back_on_deg
        } else {
            seen.to_degrees().abs() > self.lift_deg
        };
        self.seen_deg = seen.to_degrees();
        inp(steer, if self.lifted { 0.0 } else { 1.0 }, 0.0, false)
    }

    /// The steer the sim gets for a thumb `raw` of the way across the stick (0..1): the phone's curve, then the
    /// host's steer profile.
    pub(crate) fn through(&self, raw: f32) -> f32 {
        jj_input::dual::steer([quantise_axis(self.curve.apply(raw)), 0], &self.host)
    }

    /// The thumb travel (−1..1) that sends `stick`: [`Thumb::through`] read backwards.
    pub(crate) fn travel_for(&self, stick: f32) -> f32 {
        let (mut lo, mut hi) = (0.0f32, 1.0f32);
        for _ in 0..16 {
            let mid = (lo + hi) / 2.0;
            if self.through(mid) < stick.abs() {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        hi * stick.signum()
    }

    /// One tick of a thumb that knows where it wants the stick: `travel` (−1..1 of its throw) is what it decided on
    /// what it saw this tick, so it gets there a reaction time late, through the same hand, tremor, pixels and link as
    /// the first-time thumb. `lift` is on time: a hand that sees the bend coming has its other thumb ready. It never
    /// brakes.
    pub(crate) fn hold(&mut self, tick: u64, travel: f32, lift: bool) -> DriveInput {
        self.seeing.push_back(travel);
        let want = self.seeing.pop_front().unwrap_or(0.0);
        let steer = self.send(tick, want);
        self.lifted = lift;
        inp(steer, if lift { 0.0 } else { 1.0 }, 0.0, false)
    }

    /// The hand moves toward `want` (−1..1 of the stick's throw); what the sim gets this tick.
    fn send(&mut self, tick: u64, want: f32) -> f32 {
        let step = ((want - self.hand) * (DT / (self.hand_ms / 1000.0)).min(1.0))
            .clamp(-self.hand_per_s * DT, self.hand_per_s * DT);
        self.hand += step;
        self.tremor += -self.tremor * DT / 0.08
            + self.tremor_amp * f32::sqrt(2.0 * DT / 0.08) * self.rng.normal();
        self.rest += -self.rest * DT / 2.0
            + self.rest_amp * f32::sqrt(2.0 * DT / 2.0) * self.rng.normal() * 0.5;
        let raw = (((self.hand + self.tremor + self.rest).clamp(-1.0, 1.0) * self.throw_px)
            .round()
            / self.throw_px)
            .clamp(-1.0, 1.0);
        if tick.is_multiple_of((S / 60).max(1)) {
            self.sent = self.through(raw);
        }
        self.link.push_back(self.sent);
        self.raw = raw;
        self.link.pop_front().unwrap_or(0.0)
    }
}

/// The first-time thumb ([`Thumb`]) on the skidpad along `bend` from `v0` m/s.
fn thumb_run(
    map: &LoadedMap,
    p: &VehicleProfile,
    t: &Value,
    bend: &Bend,
    seed: u64,
    v0: f32,
    secs: u64,
) -> Value {
    let mut thumb = Thumb::new(t, seed);
    let mut r = Run::pad(map, p, v0);
    let mut st = r.state();
    let (mut s, mut off_max, mut off_sq, mut n) = (0.0f32, 0.0f32, 0.0f32, 0u32);
    // Swings: each time the nose crosses the line's heading having been at least `swingDeg` off it since the last time.
    let (mut swings, mut side, mut far, mut slip_max, mut low, mut stick_flips, mut last_stick) =
        (0u32, 0.0f32, 0.0f32, 0.0f32, f32::MAX, 0u32, 0.0f32);
    let exit_s = bend.lead + bend.radius * PI / 2.0;
    // `JJ_FEEL_TRACE=<seed>` prints that seed's bend tick by tick to stderr (it found the slide a reversed stick held,
    // br-654o.3.2); run it with `--vehicles` for one vehicle.
    let trace =
        bend.radius > 0.0 && std::env::var("JJ_FEEL_TRACE").is_ok_and(|w| w == seed.to_string());
    let (mut exit_swings, mut done) = (0u32, false);
    for tick in 0..secs * S {
        let (ps, off) = bend.project(s, st.position[0], st.position[2]);
        s = ps;
        let v = hspeed(&st);
        let ([ax, az], _) = bend.at(s + thumb.look(v));
        let aim = wrap(f32::atan2(ax - st.position[0], az - st.position[2]) - st.heading);
        let input = thumb.step(tick, aim, Thumb::turn_of(p, st.forward_speed));
        let (raw, lifted) = (thumb.raw, thumb.lifted);
        st = r.step(input);
        if trace {
            eprintln!(
                "{:.3} s={:.1} off={:.2} seen={:.1} raw={:.2} steer={:.2} lift={} v={:.1} slip={:.1} slide={:.2} yaw={:.0}",
                tick as f32 * DT,
                s,
                off,
                thumb.seen_deg,
                raw,
                jj_types::axis::dequantise_axis(input.steer),
                u8::from(lifted),
                v,
                slip(&st),
                r.sim.action_state(r.car).map_or(0.0, |a| a.slide()),
                st.angvel[1].to_degrees()
            );
        }
        off_max = off_max.max(off.abs());
        off_sq += off * off;
        n += 1;
        slip_max = slip_max.max(slip(&st).abs());
        low = low.min(v);
        let (_, line) = bend.at(s);
        let e = wrap(st.heading - line).to_degrees();
        far = far.max(e.abs());
        if e * side < 0.0 {
            if far >= thumb.swing_deg {
                swings += 1;
                if s > exit_s {
                    exit_swings += 1;
                }
            }
            far = 0.0;
        }
        if e != 0.0 {
            side = e;
        }
        if raw * last_stick < 0.0 && raw.abs() > 0.3 {
            stick_flips += 1;
        }
        if raw.abs() > 0.3 {
            last_stick = raw;
        }
        if st.up_y < 0.5 {
            break;
        }
        if s > exit_s + 120.0 {
            done = true;
            break;
        }
    }
    json!({
        "seed": seed, "offMaxM": r2(off_max), "offRmsM": r2(f32::sqrt(off_sq / n.max(1) as f32)), "swings": swings,
        "exitSwings": exit_swings, "stickFlips": stick_flips, "slipMaxDeg": r2(slip_max), "lowestMps": r2(low),
        "throughBend": done, "upright": st.up_y > 0.9,
    })
}

fn worst(rows: &[Value], key: &str) -> Value {
    r2(rows
        .iter()
        .filter_map(|r| r[key].as_f64())
        .fold(0.0, f64::max) as f32)
}

fn thumb(map: &LoadedMap, p: &VehicleProfile, data: &Value, top: f32) -> Value {
    let t = &data["thumb"];
    let seeds = t["seeds"].as_u64().unwrap_or(6);
    let straight = Bend {
        lead: 1e6,
        radius: 0.0,
    };
    let bend = Bend {
        lead: 150.0,
        radius: t["bendRadiusM"].as_f64().unwrap_or(60.0) as f32,
    };
    let a: Vec<Value> = (0..seeds)
        .map(|k| thumb_run(map, p, t, &straight, k, top, 8))
        .collect();
    let b: Vec<Value> = (0..seeds)
        .map(|k| thumb_run(map, p, t, &bend, k, top, 14))
        .collect();
    json!({
        "straight": { "offMaxM": worst(&a, "offMaxM"), "offRmsM": worst(&a, "offRmsM"), "swings": worst(&a, "swings"),
            "stickFlips": worst(&a, "stickFlips"), "slipMaxDeg": worst(&a, "slipMaxDeg") },
        "bend": { "offMaxM": worst(&b, "offMaxM"), "exitSwings": worst(&b, "exitSwings"), "swings": worst(&b, "swings"),
            "slipMaxDeg": worst(&b, "slipMaxDeg"),
            "lowestMps": r2(b.iter().filter_map(|r| r["lowestMps"].as_f64()).fold(f64::MAX, f64::min) as f32),
            "through": b.iter().filter(|r| r["throughBend"] == true && r["upright"] == true).count(), "of": seeds },
    })
}

// ---- carrying a bend -------------------------------------------------------------------------------------------------

/// Half the width of the road the carry rows paint on the skidpad, m (a generated track's road is 12 m).
const CARRY_HALF_M: f32 = 6.0;

/// What a practised hand does with the throttle and the stick at a bend (br-654o.3.6). None of them brakes.
#[derive(Clone, Copy, PartialEq)]
enum Hand {
    /// Throttle pinned all the way round.
    Flat,
    /// Off the throttle from a quarter of a second before the bend to 0.6 of the way round it.
    Lift,
    /// Lifts and throws the stick to the rim together at the same point (the corner-entry slide, R138), holds it there
    /// while its travel still has to come round, then steers again and gets back on the throttle.
    /// A first script, not a practised drift: its rows are erratic (docs/evidence/br-654o.3.6) and are no verdict on
    /// whether the slide is the fast way round.
    Slide,
}

/// One pass of a 90-degree bend of `radius` m, arriving on its line at `v` m/s (`pace` says how that speed is held on
/// the way in): the most the car left the line by (m), its slowest speed from turn-in to 60 m past the bend, and
/// whether it stayed on its wheels. The hand pursues the line `lookS` ahead through a hand's own stick
/// (`VehicleProfile::steer_lock`); its steering is the scripted thumb's reaction time and link age late and moves no
/// faster than that thumb's hand (`thumb` in `assets/profiles/feel.json`), with no tremor and no phone curve. The lift
/// and the throw are on time: a practised hand sees the bend coming. An instant hand carries every one of these bends
/// at every vehicle's boost speed, so it says nothing about the turn a person can use.
fn carry_run(
    map: &LoadedMap,
    p: &VehicleProfile,
    t: &Value,
    radius: f32,
    v: f32,
    pace: Pace,
    hand: Hand,
) -> (f32, f32, bool) {
    let f = |k: &str| t[k].as_f64().unwrap_or(0.0) as f32;
    let late = (((f("reactionMs") + f("inputAgeMs")) / 1000.0) * TICK_HZ as f32).round() as usize;
    let mut seeing: VecDeque<f32> = std::iter::repeat_n(0.0, late).collect();
    let (hand_per_s, look_s, mut stick) = (f("handPerS").max(1.0), f("lookS").max(0.2), 0.0f32);
    let bend = Bend { lead: 90.0, radius };
    let arc = radius * PI / 2.0;
    let mut r = Run::pad(map, p, v);
    r.sim.set_boost_meter(r.car, 1.0);
    let mut st = r.state();
    let (mut s, mut off_max, mut low, mut thrown) = (0.0f32, 0.0f32, f32::MAX, false);
    let turn_in = bend.lead - 0.25 * v;
    for _ in 0..20 * S {
        let (ps, off) = bend.project(s, st.position[0], st.position[2]);
        s = ps;
        let speed = hspeed(&st);
        let look = (look_s * speed).max(6.0);
        let ([ax, az], _) = bend.at(s + look);
        let to_aim = f32::atan2(ax - st.position[0], az - st.position[2]);
        let alpha = wrap(to_aim - st.heading);
        let dist = f32::hypot(ax - st.position[0], az - st.position[2]).max(1.0);
        let wheel = f32::atan(2.0 * f32::sin(alpha) / dist * p.wheelbase());
        let share = (wheel / p.steer_lock(st.forward_speed).max(1e-3)).clamp(-1.0, 1.0);
        seeing.push_back(p.hand_stick(share, speed));
        let want = seeing.pop_front().unwrap_or(0.0);
        stick += (want - stick).clamp(-hand_per_s * DT, hand_per_s * DT);
        let pursuit = stick;
        let in_bend = s >= turn_in && s <= bend.lead + 0.6 * arc;
        let mut input = paced(pace, st.forward_speed, pursuit);
        match hand {
            Hand::Flat => {}
            Hand::Lift => {
                if in_bend {
                    input = inp(pursuit, 0.0, 0.0, false);
                }
            }
            Hand::Slide => {
                // The slide is held while the car's travel (not its nose, which is inside it) still points outside the
                // aim; once it has come round the hand steers again, which catches it.
                let round = wrap(to_aim - travel(&st)).to_degrees();
                if s >= turn_in && !thrown && s <= bend.lead + arc {
                    thrown = true;
                }
                if thrown && round > 3.0 && s <= bend.lead + arc {
                    input = inp(1.0, 0.0, 0.0, false);
                } else if thrown {
                    thrown = s < turn_in;
                }
            }
        }
        st = r.step(input);
        if s >= turn_in - 10.0 {
            off_max = off_max.max(off.abs());
            low = low.min(hspeed(&st));
        }
        if st.up_y < 0.5 || off.abs() > 40.0 {
            return (off_max.max(off.abs()), low, st.up_y >= 0.5);
        }
        if s > bend.lead + arc + 60.0 {
            break;
        }
    }
    (off_max, low, st.up_y > 0.9)
}

/// The fastest each bend is carried on the road by each hand: entry speeds from 16 m/s in steps of 2 to the top speed,
/// then the boost speed. `at` is "top" or "boost" where the car cannot arrive any faster than it was carried.
fn carry(map: &LoadedMap, p: &VehicleProfile, t: &Value, top: f32, boost: f32) -> Value {
    let mut entries: Vec<(f32, Pace, &str)> = (8..)
        .map(|i| i as f32 * 2.0)
        .take_while(|v| *v < top - 1.0)
        .map(|v| (v, Pace::Hold(v), ""))
        .collect();
    entries.push((top, Pace::Top, "top"));
    entries.push((boost, Pace::Boost, "boost"));
    let mut out = serde_json::Map::new();
    for radius in [25.0f32, 50.0, 100.0] {
        let mut row = serde_json::Map::new();
        for (name, hand) in [
            ("flat", Hand::Flat),
            ("lift", Hand::Lift),
            ("slide", Hand::Slide),
        ] {
            let best = entries
                .iter()
                .filter_map(|(v, pace, at)| {
                    let (off, low, up) = carry_run(map, p, t, radius, *v, *pace, hand);
                    (up && off <= CARRY_HALF_M).then_some((*v, low, off, *at))
                })
                .fold(None, |best: Option<(f32, f32, f32, &str)>, e| match best {
                    Some(b) if b.0 >= e.0 => Some(b),
                    _ => Some(e),
                });
            row.insert(
                name.into(),
                match best {
                    Some((v, low, off, at)) => {
                        json!({ "entryMps": r2(v), "lowMps": r2(low), "offM": r2(off),
                        "at": if at.is_empty() { Value::Null } else { json!(at) } })
                    }
                    None => Value::Null,
                },
            );
        }
        out.insert(format!("r{radius}"), Value::Object(row));
    }
    Value::Object(out)
}

// ---- the table -------------------------------------------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
fn row(
    id: &str,
    p: &VehicleProfile,
    pad: &LoadedMap,
    grey: &LoadedMap,
    walls: &LoadedMap,
    road_map: Option<&LoadedMap>,
    data: &Value,
    carrying: bool,
) -> Value {
    let top = p.top_speed_mps();
    let boost = boost_speed(pad, p);
    json!({
        "car": id, "topMps": r2(top), "boostMps": r2(boost),
        "launch": launch(pad, p),
        "turn": turns(pad, p, &data["thumb"], top, boost),
        "carry": if carrying { carry(pad, p, &data["thumb"], top, boost) } else { Value::Null },
        "slide": slide(pad, p),
        "spin": spin(grey, p),
        "sideways": sideways(pad, p),
        "brush": {
            "rail10": wall(walls, p, 30.0, 10.0, false), "rail20": wall(walls, p, 30.0, 20.0, false),
            "wall10": wall(walls, p, 30.0, 10.0, true), "wall20": wall(walls, p, 30.0, 20.0, true),
            "wall45": wall(walls, p, 30.0, 45.0, true),
        },
        "stuck": stuck(walls, p),
        "flip": flip(grey, p),
        "landing": {
            "pinned": landing(pad, p, 1.0, 0.0), "neutral": landing(pad, p, 0.0, 0.0), "crooked": landing(pad, p, 1.0, 20.0),
        },
        "thumb": thumb(pad, p, data, top),
        "road": road_map.map_or(Value::Null, |m| road::reference(p, data, m)),
    })
}

fn at<'a>(v: &'a Value, path: &str) -> &'a Value {
    path.split('.').fold(v, |v, k| &v[k])
}

/// Every target the table misses: `{car, metric, value, min, max, from}`.
pub fn check(table: &Value, data: &Value) -> Vec<Value> {
    let mut bad = vec![];
    for t in data["targets"].as_array().into_iter().flatten() {
        let metric = t["metric"].as_str().unwrap_or_default();
        for car in table["vehicles"].as_array().into_iter().flatten() {
            let id = car["car"].as_str().unwrap_or_default();
            if t["only"]
                .as_array()
                .is_some_and(|o| !o.iter().any(|v| v == id))
                || t["except"]
                    .as_array()
                    .is_some_and(|o| o.iter().any(|v| v == id))
            {
                continue;
            }
            let v = at(car, metric);
            let n = v
                .as_f64()
                .or(v.as_bool().map(|b| if b { 1.0 } else { 0.0 }));
            let ok = n.is_some_and(|n| {
                t["min"].as_f64().is_none_or(|m| n >= m) && t["max"].as_f64().is_none_or(|m| n <= m)
            });
            if !ok {
                bad.push(json!({ "car": id, "metric": metric, "value": v, "min": t["min"], "max": t["max"], "from": t["from"] }));
            }
        }
    }
    bad
}

fn markdown(table: &Value) -> String {
    let n = |v: &Value| v.as_f64().map_or("-".to_owned(), |x| format!("{x}"));
    let mut md = String::from("# Feel table (`jj feel`)\n\n");
    let mut section = |title: &str, heads: &[&str], cells: &dyn Fn(&Value) -> Vec<String>| {
        md.push_str(&format!(
            "## {title}\n\n| car | {} |\n|---|{}\n",
            heads.join(" | "),
            "---:|".repeat(heads.len())
        ));
        for c in table["vehicles"].as_array().into_iter().flatten() {
            md.push_str(&format!(
                "| {} | {} |\n",
                c["car"].as_str().unwrap_or("?"),
                cells(c).join(" | ")
            ));
        }
        md.push('\n');
    };
    let get = |c: &Value, paths: &[&str]| paths.iter().map(|p| n(at(c, p))).collect::<Vec<_>>();
    section(
        "Speed and turn-in (s to 90 % of peak yaw)",
        &[
            "top m/s",
            "boost m/s",
            "0-20 s",
            "t90 @20",
            "t90 @top",
            "t90 @boost",
        ],
        &|c| {
            get(
                c,
                &[
                    "topMps",
                    "boostMps",
                    "launch.to20S",
                    "turn.20.t90S",
                    "turn.top.t90S",
                    "turn.boost.t90S",
                ],
            )
        },
    );
    section(
        "Full stick: yaw deg/s and radius m",
        &[
            "yaw 10",
            "R 10",
            "yaw 20",
            "R 20",
            "yaw 30",
            "R 30",
            "yaw top",
            "R top",
            "yaw boost",
            "R boost",
        ],
        &|c| {
            ["10", "20", "30", "top", "boost"]
                .iter()
                .flat_map(|s| [n(&c["turn"][*s]["yawDegS"]), n(&c["turn"][*s]["radiusM"])])
                .collect()
        },
    );
    section(
        "How much of the full turn half the stick gives, and the stick that gives 90 % of it",
        &[
            "half @20",
            "for 90 % @20",
            "half @30",
            "for 90 % @30",
            "half @top",
            "for 90 % @top",
            "half @boost",
            "for 90 % @boost",
        ],
        &|c| {
            ["20", "30", "top", "boost"]
                .iter()
                .flat_map(|s| {
                    [
                        n(&c["turn"][*s]["halfStick"]),
                        n(&c["turn"][*s]["stickFor90"]),
                    ]
                })
                .collect()
        },
    );
    let carried = table["vehicles"][0]["carry"].is_object();
    let mut section = |title: &str, heads: &[&str], cells: &dyn Fn(&Value) -> Vec<String>| {
        if carried || !title.starts_with("The fastest a 90-degree bend") {
            section(title, heads, cells);
        }
    };
    section(
        "The fastest a 90-degree bend is carried on a 12 m road without braking: entry m/s (slowest m/s in it); flat, with a lift, with the entry slide",
        &[
            "25 m flat",
            "25 m lift",
            "25 m slide",
            "50 m flat",
            "50 m lift",
            "50 m slide",
            "100 m flat",
            "100 m lift",
            "100 m slide",
        ],
        &|c| {
            ["r25", "r50", "r100"]
                .iter()
                .flat_map(|r| {
                    ["flat", "lift", "slide"].map(|h| {
                        let e = &c["carry"][*r][h];
                        match e["entryMps"].as_f64() {
                            Some(v) => format!(
                                "{v}{} ({})",
                                e["at"].as_str().map_or(String::new(), |a| format!(" {a}")),
                                n(&e["lowMps"])
                            ),
                            None => "under 16".to_owned(),
                        }
                    })
                })
                .collect()
        },
    );
    section(
        "Through the phone (the default preset): yaw deg/s at a quarter, half and three quarters of the thumb's travel and at the rim, and the least share of the turn any tenth of the travel adds",
        &["@20", "@top", "@boost", "least tenth @20", "@top", "@boost"],
        &|c| {
            let at = |s: &str| {
                let t = &c["turn"][s];
                format!(
                    "{} / {} / {} / {}",
                    n(&t["quarterThumbDegS"]),
                    n(&t["halfThumbDegS"]),
                    n(&t["threeQuarterThumbDegS"]),
                    n(&t["yawDegS"])
                )
            };
            let least = |s: &str| n(&c["turn"][s]["leastTenth"]);
            vec![
                at("20"),
                at("top"),
                at("boost"),
                least("20"),
                least("top"),
                least("boost"),
            ]
        },
    );
    section(
        "Through the phone (the default preset): yaw deg/s at half the thumb's travel, and the travel that gives 90 % of the turn",
        &[
            "half @20",
            "for 90 % @20",
            "half @30",
            "for 90 % @30",
            "half @top",
            "for 90 % @top",
            "half @boost",
            "for 90 % @boost",
        ],
        &|c| {
            ["20", "30", "top", "boost"]
                .iter()
                .flat_map(|s| {
                    [
                        n(&c["turn"][*s]["halfThumbDegS"]),
                        n(&c["turn"][*s]["thumbFor90"]),
                    ]
                })
                .collect()
        },
    );
    section(
        "Lift-off slide at 30 m/s, a weapon's spin at 35 m/s, thrown sideways at 25 m/s",
        &[
            "slide in s",
            "peak deg",
            "turned deg/1 s",
            "exit s",
            "catch overshoot deg",
            "held catch overshoot deg",
            "spin: driving s",
            "back at 18 m/s s",
            "lowest m/s",
            "sideways: straight s",
            "kept",
        ],
        &|c| {
            get(
                c,
                &[
                    "slide.entryS",
                    "slide.peakSlipDeg",
                    "slide.turnedDegIn1S",
                    "slide.exitS",
                    "slide.catchOvershootDeg",
                    "slide.catchHeldOvershootDeg",
                    "spin.drivingAgainS",
                    "spin.backAt18MpsS",
                    "spin.lowestMps",
                    "sideways.straightS",
                    "sideways.kept",
                ],
            )
        },
    );
    section(
        "Walls at 30 m/s (speed kept 1 s on; lowest share), stuck, roof",
        &[
            "rail 10",
            "rail 20",
            "wall 10",
            "wall 20",
            "wall 20 low",
            "wall 45",
            "wall 45 low",
            "nose-on: free s",
            "roof: driving s",
        ],
        &|c| {
            get(
                c,
                &[
                    "brush.rail10.keptAt1S",
                    "brush.rail20.keptAt1S",
                    "brush.wall10.keptAt1S",
                    "brush.wall20.keptAt1S",
                    "brush.wall20.lowestShare",
                    "brush.wall45.keptAt1S",
                    "brush.wall45.lowestShare",
                    "stuck.freeS",
                    "flip.drivingS",
                ],
            )
        },
    );
    section(
        "Landing a 1.5 s jump at 30 m/s (throttle pinned; off it; nose 20 degrees off)",
        &[
            "air s",
            "settle s",
            "bounces",
            "kept 1 s",
            "min up",
            "neutral settle s",
            "crooked settle s",
            "crooked slip deg",
            "crooked min up",
        ],
        &|c| {
            get(
                c,
                &[
                    "landing.pinned.airS",
                    "landing.pinned.settleS",
                    "landing.pinned.bounces",
                    "landing.pinned.keptAt1S",
                    "landing.pinned.minUpY",
                    "landing.neutral.settleS",
                    "landing.crooked.settleS",
                    "landing.crooked.slipMaxDeg",
                    "landing.crooked.minUpY",
                ],
            )
        },
    );
    section(
        "A noisy first-time thumb at top speed, assists Off (worst of the seeds)",
        &[
            "straight: off m",
            "swings",
            "stick flips",
            "bend: off m",
            "swings after",
            "slip deg",
            "lowest m/s",
            "through",
        ],
        &|c| {
            get(
                c,
                &[
                    "thumb.straight.offMaxM",
                    "thumb.straight.swings",
                    "thumb.straight.stickFlips",
                    "thumb.bend.offMaxM",
                    "thumb.bend.exitSwings",
                    "thumb.bend.slipMaxDeg",
                    "thumb.bend.lowestMps",
                    "thumb.bend.through",
                ],
            )
        },
    );
    for (level, title) in [
        (
            "newcomer",
            "The same thumb from the grid to the first fast bend of a real track, on the help a new phone starts with (worst of the seeds)",
        ),
        ("off", "The same, assists Off"),
        ("lots", "The same, assists Lots"),
        (
            "comfortable",
            "The comfortable thumb at the same bend, assists Off: it sees the bend 100 m out, turns in on time, keeps to 70 % of the stick, lifts and never brakes (lowest m/s is the speed the bend is carried at)",
        ),
    ] {
        let keys: Vec<String> = [
            "through",
            "arriveMps",
            "lowestMps",
            "offMaxM",
            "halfM",
            "overEdgeM",
            "rail",
            "stopped",
            "putBack",
            "slowedFromM",
            "seconds",
            "lostS",
        ]
        .iter()
        .map(|k| format!("road.{level}.{k}"))
        .collect();
        section(
            title,
            &[
                "through",
                "arrive m/s",
                "lowest m/s",
                "off m",
                "half road m",
                "past the edge m",
                "rail (thumbs of 3)",
                "stopped dead",
                "put back",
                "help brakes from m",
                "150 m in to 100 m out, s",
                "behind a Normal bot, s",
            ],
            &|c| get(c, &keys.iter().map(String::as_str).collect::<Vec<_>>()),
        );
    }
    md
}

fn root() -> Option<PathBuf> {
    let here = std::env::current_dir().ok()?;
    here.ancestors()
        .find(|a| a.join("web/shared/src/roster.json").is_file())
        .map(Path::to_path_buf)
}

pub fn command(args: &[String]) -> ExitCode {
    const USAGE: &str = "usage: jj feel [--vehicles <id>,…] [--out <dir>] [--print] [--check] [--carry] [--road [--tracks <seed>,<seed>…]]";
    let (mut only, mut out, mut print, mut checking) =
        (None, PathBuf::from("target/jj-runs/feel"), false, false);
    let (mut survey, mut tracks, mut carrying) = (false, vec![3u64, 12, 24, 9], false);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match (a.as_str(), it.clone().next()) {
            ("--vehicles", Some(v)) => {
                only = Some(v.split(',').map(str::to_owned).collect::<Vec<_>>());
                it.next();
            }
            ("--out", Some(d)) => {
                out = PathBuf::from(d);
                it.next();
            }
            ("--print", _) => print = true,
            ("--check", _) => checking = true,
            ("--road", _) => survey = true,
            ("--carry", _) => carrying = true,
            ("--tracks", Some(v)) => {
                tracks = v.split(',').filter_map(|s| s.parse().ok()).collect();
                it.next();
            }
            _ => {
                eprintln!("{USAGE}");
                return ExitCode::from(2);
            }
        }
    }
    // `JJ_STEER_JSON=<file>`: measure with that stick response in place of the built-in one (assets/profiles/steer.json),
    // so a candidate curve, or the plain share the stick was before br-654o.3.6, needs no rebuild.
    if let Ok(path) = std::env::var("JJ_STEER_JSON") {
        let installed = std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|j| jj_sim::steer::StickSpeed::parse(&j))
            .map(jj_sim::steer::install);
        if installed != Ok(true) {
            eprintln!("jj feel: JJ_STEER_JSON {path}: {installed:?}");
            return ExitCode::from(2);
        }
    }
    let roster = match root()
        .ok_or_else(|| "run jj feel inside the repository".to_owned())
        .and_then(|r| VehicleProfile::roster(&r))
    {
        Ok(r) => r,
        Err(e) => {
            eprintln!("jj feel: {e}");
            return ExitCode::from(2);
        }
    };
    // The checkout's copy of the data when there is one (so a tuning edit needs no rebuild), else the built-in one.
    let on_disk =
        root().and_then(|r| std::fs::read_to_string(r.join("assets/profiles/feel.json")).ok());
    let mut data: Value = match serde_json::from_str(on_disk.as_deref().unwrap_or(FEEL_JSON)) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("assets/profiles/feel.json: {e}");
            return ExitCode::from(2);
        }
    };
    // The thumb's throw and presets are the controller's own file.
    let on_disk =
        root().and_then(|r| std::fs::read_to_string(r.join("web/shared/src/stick.json")).ok());
    match serde_json::from_str::<Value>(on_disk.as_deref().unwrap_or(STICK_JSON)) {
        Ok(stick) => {
            data["thumb"]["throwShare"] = stick["throwShare"].clone();
            data["thumb"]["presets"] = stick["presets"].clone();
        }
        Err(e) => {
            eprintln!("web/shared/src/stick.json: {e}");
            return ExitCode::from(2);
        }
    }
    let Ok(pad) = load_json(SKIDPAD, &Registry::generic()) else {
        eprintln!("jj feel: the skidpad does not load");
        return ExitCode::from(2);
    };
    let Ok(grey) = load_json(GREYBOX.as_bytes(), &jj_procgen::registry()) else {
        eprintln!("jj feel: the greybox does not load");
        return ExitCode::from(2);
    };
    let walls = wall_map();
    let picked: Vec<_> = roster
        .into_iter()
        .filter(|(id, _)| only.as_ref().is_none_or(|o| o.iter().any(|v| v == id)))
        .collect();
    if survey {
        let v = road::survey(&picked, &data, &tracks);
        let md = road::survey_markdown(&v);
        let written = std::fs::create_dir_all(&out)
            .and_then(|()| {
                std::fs::write(
                    out.join("road.json"),
                    serde_json::to_string(&v).unwrap_or_default() + "\n",
                )
            })
            .and_then(|()| std::fs::write(out.join("road.md"), &md));
        if let Err(e) = written {
            eprintln!("{}: {e}", out.display());
            return ExitCode::from(2);
        }
        if print {
            println!("{md}");
        }
        println!("{}", out.join("road.md").display());
        return ExitCode::SUCCESS;
    }
    // The reference road: the bank track `road.trackSeed` names (a generated track, as a race prepares it).
    let road_map = data["road"]["trackSeed"]
        .as_u64()
        .and_then(crate::balance::load)
        .map(|(m, _)| m);
    // One vehicle a thread: each row is its own sims.
    let rows: Vec<Value> = std::thread::scope(|s| {
        let hands: Vec<_> = picked
            .iter()
            .map(|(id, p)| {
                let (pad, grey, walls, data, road_map) =
                    (&pad, &grey, &walls, &data, road_map.as_ref());
                s.spawn(move || row(id, p, pad, grey, walls, road_map, data, carrying))
            })
            .collect();
        hands.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    let mut table = json!({ "format": "jj-feel.v1", "tickHz": TICK_HZ, "thumb": data["thumb"], "vehicles": rows });
    let misses = check(&table, &data);
    table["misses"] = json!(misses);
    let md = markdown(&table);
    let written = std::fs::create_dir_all(&out)
        .and_then(|()| {
            std::fs::write(
                out.join("feel.json"),
                serde_json::to_string_pretty(&table).unwrap_or_default() + "\n",
            )
        })
        .and_then(|()| std::fs::write(out.join("feel.md"), &md));
    if let Err(e) = written {
        eprintln!("{}: {e}", out.display());
        return ExitCode::from(2);
    }
    if print {
        println!("{md}");
    }
    println!("{}", out.join("feel.md").display());
    for m in &misses {
        println!(
            "{} {}: {} not in [{}, {}] ({})",
            m["car"].as_str().unwrap_or("?"),
            m["metric"].as_str().unwrap_or("?"),
            m["value"],
            m["min"],
            m["max"],
            m["from"].as_str().unwrap_or("")
        );
    }
    if checking && !misses.is_empty() {
        return ExitCode::from(1);
    }
    ExitCode::SUCCESS
}
