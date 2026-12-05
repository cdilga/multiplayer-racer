//! br-xlvx.6.4: a loop laid into a generated map. On a stadium course (two long straights), `loops::jog` moves the
//! centreline under and after the loop, the map is assembled and its terrain undulated as the generator does, and
//! `loops::place` lays the loop: the map validates (the loop's contract included), and a bot laps it through the loop
//! upside down at the top without a recovery.
//!   cargo test -p jj-procgen --test loops --release

use jj_map::model::{Biome, FeatureKind, Surface};
use jj_map::{LoadedMap, canonical_bytes, load_canonical};
use jj_procgen::assemble::{TrackSpec, arc_lengths, assemble};
use jj_procgen::course::{STEP_M, WIDTH_M};
use jj_procgen::seed::Rng;
use jj_procgen::{loops, terrain};
use jj_sim::{Sim, TICK_HZ, VehicleProfile};

const STRAIGHT_M: f64 = 240.0;
const BEND_R_M: f64 = 60.0;

/// A centreline, m (x, z).
type Line = Vec<(f64, f64)>;

/// A stadium: two straights joined by half circles, evenly spaced at `STEP_M`, starting at the left bend's middle (so
/// neither straight crosses the lap's seam). Returns the points and the straights' arc-length spans.
fn stadium() -> (Line, Vec<(f64, f64)>) {
    let half = STRAIGHT_M / 2.0;
    let mut dense = Vec::new();
    let arc = |dense: &mut Vec<(f64, f64)>, cx: f64, from: f64, to: f64| {
        for k in 0..200 {
            let a = from + (to - from) * f64::from(k) / 200.0;
            dense.push((
                cx + BEND_R_M * libm::cos(a),
                BEND_R_M + BEND_R_M * libm::sin(a),
            ));
        }
    };
    let pi = core::f64::consts::PI;
    arc(&mut dense, -half, pi, 1.5 * pi);
    for k in 0..400 {
        dense.push((-half + STRAIGHT_M * f64::from(k) / 400.0, 0.0));
    }
    arc(&mut dense, half, 1.5 * pi, 2.5 * pi);
    for k in 0..400 {
        dense.push((half - STRAIGHT_M * f64::from(k) / 400.0, 2.0 * BEND_R_M));
    }
    arc(&mut dense, -half, 0.5 * pi, pi);
    let (s, total) = arc_lengths(&dense);
    let count = libm::round(total / STEP_M) as usize;
    let mut pts = Vec::with_capacity(count);
    let mut j = 0;
    for k in 0..count {
        let want = total * k as f64 / count as f64;
        while j + 1 < s.len() && s[j + 1] < want {
            j += 1;
        }
        let (a, b) = (dense[j], dense[(j + 1) % dense.len()]);
        let seg = if j + 1 < s.len() {
            s[j + 1] - s[j]
        } else {
            total - s[j]
        };
        let t = if seg > 0.0 { (want - s[j]) / seg } else { 0.0 };
        pts.push((a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t));
    }
    let quarter = pi / 2.0 * BEND_R_M;
    let spans = vec![
        (quarter, quarter + STRAIGHT_M),
        (3.0 * quarter + STRAIGHT_M, 3.0 * quarter + 2.0 * STRAIGHT_M),
    ];
    (pts, spans)
}

fn generated(seed: u64) -> (LoadedMap, usize) {
    let data = loops::shipped();
    let (mut centerline, spans) = stadium();
    let (sites, rejects) = loops::jog(
        &mut centerline,
        &spans,
        WIDTH_M,
        &mut Rng::stream(seed, "loops"),
        data,
    );
    assert_eq!(sites.len(), data.per_lap as usize, "{rejects:?}");
    let mut map = assemble(&TrackSpec {
        seed,
        generator_id: "loops-test".into(),
        generator_version: "1".into(),
        biomes: vec![Biome::OutbackDirt],
        centerline,
        width_m: WIDTH_M,
        surface: Surface::PackedDirt,
        point_surfaces: Vec::new(),
        dressing: Vec::new(),
        props: Vec::new(),
    });
    terrain::undulate(
        &mut map,
        &mut Rng::stream(seed, "terrain"),
        &terrain::params(Biome::OutbackDirt),
    );
    let (placed, rejects) = loops::place(&mut map, &sites, data);
    loops::clear_footprints(&mut map, &jj_procgen::registry());
    let placed = placed.len();
    assert!(
        placed > 0 || !rejects.is_empty(),
        "a site neither placed nor rejected"
    );
    (
        load_canonical(&canonical_bytes(&map), &jj_procgen::registry())
            .unwrap_or_else(|r| panic!("seed {seed}: {:?}", r.violations)),
        placed,
    )
}

#[test]
fn a_loop_laid_on_a_generated_straight_validates() {
    let mut placed = 0;
    for seed in 0..8 {
        let (m, n) = generated(seed);
        placed += n;
        let report = jj_map::validate(&m.map, &jj_procgen::registry());
        assert!(report.ok, "seed {seed}: {:?}", report.violations);
        assert_eq!(
            m.map
                .features
                .iter()
                .filter(|f| f.kind == FeatureKind::Loop)
                .count(),
            n
        );
    }
    assert!(placed >= 6, "loops placed on {placed} of 8 seeds");
}

#[test]
fn a_bot_laps_a_generated_loop_upside_down_at_the_top() {
    for seed in [1, 4] {
        let (m, n) = generated(seed);
        assert_eq!(n, 1, "seed {seed}");
        let mut sim = Sim::new(&m, &jj_procgen::registry(), seed, VehicleProfile::cruz());
        let car = sim.spawn_grid(1)[0];
        sim.start_race(1);
        sim.set_autopilot(car, true);
        let mut min_up = 1.0f32;
        while !sim.race().is_finished(car.0) && sim.tick() < 120 * u64::from(TICK_HZ) {
            sim.step();
            min_up = min_up.min(sim.car_state(car).unwrap().up_y);
        }
        let rc = sim.race().car(car.0).unwrap();
        assert!(
            rc.finished_at.is_some(),
            "seed {seed}: the bot never finished"
        );
        assert_eq!((rc.recoveries, rc.wrecks), (0, 0), "seed {seed}");
        assert!(min_up < -0.9, "seed {seed}: never upside down ({min_up})");
    }
}

// ---- The procgen bank (br-xlvx.6.4 AC1): loops in the generated, race-prepared maps.

const BIOMES: [Biome; 4] = [
    Biome::Town,
    Biome::Rocks,
    Biome::OutbackDirt,
    Biome::OutbackBitumen,
];
const BANK_SEEDS: u64 = 16;
/// A debug build (CI's quick lane) checks this many seeds per biome, then stops at the first that shows a loop (Rocks'
/// first two seeds draw none since set pieces keep off loops, GENERATOR_VERSION 32).
const QUICK_SEEDS: u64 = 2;

/// A seed's race-prepared map, loaded as the game loads it.
fn prepared(seed: u64, biome: Biome) -> (LoadedMap, jj_procgen::Prepared) {
    // Loops ship off by default until br-xlvx.6.5 (generator.loopsPerLap 0); the bank studies them at one a lap.
    let data = jj_procgen::tuning::GeneratorData::shipped()
        .with_fields(&[("loopsPerLap".to_string(), "1".to_string())])
        .unwrap();
    let p = jj_procgen::prepare_tuned(seed, &[biome], 5, &data);
    let m = load_canonical(&canonical_bytes(&p.map), &jj_procgen::registry())
        .unwrap_or_else(|r| panic!("{biome:?} seed {seed}: {:?}", r.violations));
    (m, p)
}

#[test]
fn loops_appear_in_the_prepared_maps_and_every_one_validates() {
    let mut lines = Vec::new();
    for biome in BIOMES {
        let mut with = 0;
        let mut tried = 0;
        for seed in 0..BANK_SEEDS {
            if cfg!(debug_assertions) && seed >= QUICK_SEEDS && with >= 1 {
                break;
            }
            tried += 1;
            let (m, p) = prepared(seed, biome);
            assert!(p.valid, "{biome:?} seed {seed}: {:?}", p.attempts);
            let loops: Vec<_> = m
                .map
                .features
                .iter()
                .filter(|f| f.kind == FeatureKind::Loop)
                .collect();
            for f in &loops {
                let problems = jj_map::looping::problems(&m.map, &f.params);
                assert!(problems.is_empty(), "{biome:?} seed {seed}: {problems:?}");
            }
            let report = jj_map::validate(&m.map, &jj_procgen::registry());
            assert!(report.ok, "{biome:?} seed {seed}: {:?}", report.violations);
            let rhythm = jj_procgen::rhythm::of(&m.map);
            let notes = jj_procgen::rhythm::notes(&rhythm, jj_procgen::rhythm::shipped());
            eprintln!(
                "{biome:?} seed {seed}: {} loop(s), {} set piece(s) {:?}, {:.0} m {:?}, plan {:?}, loop rejects {:?}, notes {notes:?}",
                loops.len(),
                p.course.set_pieces.len(),
                p.course.set_pieces,
                p.course.length_m,
                p.course.preset,
                p.plan,
                p.course.loop_rejects,
            );
            with += usize::from(!loops.is_empty());
        }
        lines.push(format!("{biome:?}: loops on {with} of {tried} seeds"));
        assert!(
            with >= 1,
            "{biome:?}: no loop on any of {tried} seeds at loopsPerLap 1"
        );
    }
    eprintln!("{}", lines.join("\n"));
}

// ---- br-8h3u.4 (owner 2026-10-24: "weird geometry bits off the edges of the loop"): nothing placed beside the road
// reaches into a loop's footprint. A building or rock dome posed just outside it used to stand through the deck and its
// barriers (only the pose was checked); every piece's reach is now.
#[test]
fn nothing_placed_beside_the_road_reaches_into_a_loop() {
    let registry = jj_procgen::registry();
    let mut checked = 0;
    for biome in BIOMES {
        let mut with = 0;
        for seed in 0..BANK_SEEDS {
            if cfg!(debug_assertions) && seed >= QUICK_SEEDS && with >= 1 {
                break;
            }
            let (m, _) = prepared(seed, biome);
            if !m.map.features.iter().any(|f| f.kind == FeatureKind::Loop) {
                continue;
            }
            with += 1;
            checked += 1;
            let hits = loops::intrusions(&m.map, &registry);
            assert!(
                hits.is_empty(),
                "{biome:?} seed {seed}: pieces reach into a loop: {hits:?}"
            );
        }
    }
    assert!(checked > 0, "no generated loop to check");
}

// ---- br-8h3u.3: every roster vehicle rides every generated loop (owner 2026-10-24: "loop the loops are too small
// radius"). The radius is `assets/profiles/loops.json` `radiusM`; the posted speed (jj_map::looping::posted_entry_mps)
// grows with it, so a bigger loop must still be completed by every car at its posted speed, and a car too slow for it
// must still fall off and respawn before it.

/// What a run at a generated loop did.
#[derive(Debug, Clone, Copy)]
struct Ride {
    completed: bool,
    min_up_y: f32,
    max_rise_m: f32,
    respawned: bool,
    /// Where a respawn put the car, m along the loop's forward from its entry (negative: before it).
    respawn_along_m: Option<f32>,
}

/// A point of the route, m.
fn route_point(m: &LoadedMap, i: usize) -> (f32, f32, f32) {
    let p = &m.map.route.points[i];
    (
        p.x as f32 / 1000.0,
        p.y as f32 / 1000.0,
        p.z as f32 / 1000.0,
    )
}

/// The unit direction (x, z) from route point `a` to `b`.
fn heading_between(m: &LoadedMap, a: usize, b: usize) -> (f32, f32) {
    let (pa, pb) = (route_point(m, a), route_point(m, b));
    let (dx, dz) = (pb.0 - pa.0, pb.2 - pa.2);
    let len = (dx * dx + dz * dz).sqrt();
    (dx / len, dz / len)
}

/// Starts `profile` 5 m before the loop's entry, heading into it at `speed` with the wheel straight (the throttle held or
/// not), and runs it up to 12 s: out of the exit and 25 m on along the road, upright and moving, or respawned.
fn ride(
    m: &LoadedMap,
    d: &jj_map::looping::LoopDesign,
    profile: VehicleProfile,
    seed: u64,
    speed: f32,
    throttle: bool,
) -> Ride {
    let e = route_point(m, d.entry);
    let f = heading_between(m, d.entry - 1, d.entry);
    let x = route_point(m, d.exit);
    let g = heading_between(m, d.exit, d.exit + 1);
    let mut sim = Sim::with_profiles(m, &jj_procgen::registry(), seed, vec![profile]);
    let car = sim.spawn_grid(1)[0];
    let pose = jj_sim::SpawnPose {
        x: e.0 - 5.0 * f.0,
        y: e.1 + 0.3,
        z: e.2 - 5.0 * f.1,
        heading: f.0.atan2(f.1),
    };
    sim.place_car(car, pose, 0.0, [speed * f.0, 0.0, speed * f.1]);
    sim.set_input(
        car,
        jj_sim::DriveInput {
            throttle: if throttle { i16::MAX } else { 0 },
            ..Default::default()
        },
    );
    let life = sim.car_life(car);
    let mut r = Ride {
        completed: false,
        min_up_y: 1.0,
        max_rise_m: f32::MIN,
        respawned: false,
        respawn_along_m: None,
    };
    for _ in 0..12 * u64::from(TICK_HZ) {
        sim.step();
        let st = sim.car_state(car).unwrap();
        let p = st.position;
        if sim.car_life(car) != life {
            r.respawned = true;
            r.respawn_along_m = Some((p[0] - e.0) * f.0 + (p[2] - e.2) * f.1);
            break;
        }
        r.min_up_y = r.min_up_y.min(st.up_y);
        r.max_rise_m = r.max_rise_m.max(p[1] - e.1);
        let past = (p[0] - x.0) * g.0 + (p[2] - x.2) * g.1;
        let off = ((p[0] - x.0) * g.1 - (p[2] - x.2) * g.0).abs();
        if past > 25.0 && off < 6.0 && st.up_y > 0.9 && st.forward_speed > 3.0 {
            r.completed = true;
            break;
        }
    }
    r
}

/// AC2: on the bank's generated loops (every biome; a debug build takes the first seed that has one), every roster vehicle
/// arriving at the posted speed on the throttle completes the loop upside down at the top, and a Cruz coasting in well
/// under it falls off and is respawned. Prints each loop's radius and posted speed (the radius pick's record).
#[test]
fn every_roster_vehicle_completes_every_generated_loop_at_its_posted_speed() {
    let roster =
        VehicleProfile::roster(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .unwrap();
    let (mut bad, mut rows, mut loops_ridden) = (Vec::new(), Vec::new(), 0);
    for biome in BIOMES {
        let mut found = 0;
        for seed in 0..BANK_SEEDS {
            if cfg!(debug_assertions) && found >= 1 {
                break;
            }
            let (m, _) = prepared(seed, biome);
            let designs: Vec<_> = m
                .map
                .features
                .iter()
                .filter_map(jj_map::looping::LoopDesign::of)
                .collect();
            found += designs.len();
            for d in &designs {
                loops_ridden += 1;
                let v = jj_map::looping::posted_entry_mps(d, 9.81) as f32;
                // Over the top: the car hangs inside the loop at its crown (under the deck), and the helix's exit
                // height moves the crown, so the bar is well past half way up rather than the full 2R.
                let top = 2.0 * d.radius_m as f32;
                let over = 1.5 * d.radius_m as f32;
                for (name, profile) in &roster {
                    let r = ride(&m, d, profile.clone(), seed, v, true);
                    if !(r.completed && r.min_up_y < -0.9 && r.max_rise_m > over && !r.respawned) {
                        bad.push(format!(
                            "{biome:?} seed {seed} R {:.1} m posted {v:.1} m/s: {name} {r:?}",
                            d.radius_m
                        ));
                    }
                }
                let slow = ride(&m, d, VehicleProfile::cruz(), seed, v - 7.0, false);
                // No race runs here, so the respawn is the start grid's anchor (wherever it is round the lap; the
                // race's own anchor before the loop is jj-sim tests/loops.rs's): it falls off and is put back.
                if !(slow.respawned && !slow.completed) {
                    bad.push(format!(
                        "{biome:?} seed {seed}: too slow ({:.1} m/s) {slow:?}",
                        v - 7.0
                    ));
                }
                rows.push(format!(
                    "{biome:?} seed {seed}: R {:.1} m, height {top:.1} m, posted {v:.1} m/s",
                    d.radius_m
                ));
            }
        }
    }
    eprintln!("{}", rows.join("\n"));
    assert!(
        loops_ridden >= BIOMES.len() - 1,
        "only {loops_ridden} generated loops to ride"
    );
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

// ---- br-8h3u.5: the exit throws the car off the track (owner 2026-10-24: "The loop the loop boost was so powerful I
// always went off the edge of the track right afterwards!").

/// What a car did after a loop's exit, hands off the wheel.
#[derive(Debug, Clone, Copy)]
struct RunOut {
    entry_mps: f32,
    exit_mps: Option<f32>,
    /// What the same car on the throttle reaches over the same distance on the flat (its engine, power and drag), with
    /// the height it lost from entry to exit given back: the loop itself adds nothing.
    flat_mps: f32,
    /// The straight after the exit the car was judged on, m.
    straight_m: f32,
    /// How far along it the car got, m.
    along_m: f32,
    /// The furthest the car's centre strayed from the road's centre line, m, and the road's half width there.
    worst_off_m: f32,
    half_width_m: f32,
    respawned: bool,
}

/// The straight after a loop's exit: route points from the exit until the road has turned more than 10 degrees from the
/// exit's heading (capped at 120 m: that is "the following straight").
fn straight_after(m: &LoadedMap, exit: usize) -> Vec<usize> {
    let n = m.map.route.points.len();
    let g = heading_between(m, exit, (exit + 1) % n);
    let x0 = route_point(m, exit);
    let mut out = vec![exit];
    for k in 1..n {
        let i = (exit + k) % n;
        let (a, b) = (out[out.len() - 1], i);
        let h = heading_between(m, a, b);
        let p = route_point(m, i);
        let along = (p.0 - x0.0) * g.0 + (p.2 - x0.2) * g.1;
        if h.0 * g.0 + h.1 * g.1 < 10f32.to_radians().cos() || along > 120.0 {
            break;
        }
        out.push(i);
    }
    out
}

/// Plan distance from `p` to the polyline through route points `pts`, and the half width at the nearest point.
fn off_road(m: &LoadedMap, pts: &[usize], p: (f32, f32)) -> (f32, f32) {
    let mut best = (f32::INFINITY, 0.0);
    for w in pts.windows(2) {
        let (a, b) = (route_point(m, w[0]), route_point(m, w[1]));
        let (dx, dz) = (b.0 - a.0, b.2 - a.2);
        let len2 = dx * dx + dz * dz;
        let t = (((p.0 - a.0) * dx + (p.1 - a.2) * dz) / len2).clamp(0.0, 1.0);
        let (cx, cz) = (a.0 + dx * t, a.2 + dz * t);
        let d = ((p.0 - cx).powi(2) + (p.1 - cz).powi(2)).sqrt();
        if d < best.0 {
            best = (d, m.map.route.points[w[0]].width as f32 / 2000.0);
        }
    }
    best
}

/// Starts `profile` 5 m before the loop's entry at `speed`, throttle held and the wheel straight throughout, and follows
/// it out of the exit to the end of the straight after it.
fn run_out(
    m: &LoadedMap,
    d: &jj_map::looping::LoopDesign,
    profile: VehicleProfile,
    seed: u64,
    speed: f32,
) -> RunOut {
    let e = route_point(m, d.entry);
    let f = heading_between(m, d.entry - 1, d.entry);
    let straight = straight_after(m, d.exit);
    let x = route_point(m, d.exit);
    let g = heading_between(m, d.exit, d.exit + 1);
    let last = route_point(m, *straight.last().unwrap());
    let straight_m = (last.0 - x.0) * g.0 + (last.2 - x.2) * g.1;
    let t = profile.tuning.clone();
    let mut sim = Sim::with_profiles(m, &jj_procgen::registry(), seed, vec![profile]);
    let car = sim.spawn_grid(1)[0];
    let mut path_m = 0.0f32;
    let mut entry_y = None;
    sim.place_car(
        car,
        jj_sim::SpawnPose {
            x: e.0 - 5.0 * f.0,
            y: e.1 + 0.3,
            z: e.2 - 5.0 * f.1,
            heading: f.0.atan2(f.1),
        },
        0.0,
        [speed * f.0, 0.0, speed * f.1],
    );
    sim.set_input(
        car,
        jj_sim::DriveInput {
            throttle: i16::MAX,
            ..Default::default()
        },
    );
    let life = sim.car_life(car);
    let mut r = RunOut {
        entry_mps: speed,
        exit_mps: None,
        flat_mps: 0.0,
        straight_m,
        along_m: f32::MIN,
        worst_off_m: 0.0,
        half_width_m: m.map.route.points[d.exit].width as f32 / 2000.0,
        respawned: false,
    };
    for _ in 0..20 * u64::from(TICK_HZ) {
        sim.step();
        let st = sim.car_state(car).unwrap();
        let p = st.position;
        if sim.car_life(car) != life {
            r.respawned = true;
            break;
        }
        let past = (p[0] - x.0) * g.0 + (p[2] - x.2) * g.1;
        let into = (p[0] - e.0) * f.0 + (p[2] - e.2) * f.1;
        if past < 0.0 {
            if into >= 0.0 {
                entry_y.get_or_insert(p[1]);
                let v = st.linvel;
                path_m += (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt() / TICK_HZ as f32;
            }
            continue;
        }
        if r.exit_mps.is_none() {
            r.exit_mps = Some(st.forward_speed);
            let drop = entry_y.unwrap_or(p[1]) - p[1];
            r.flat_mps = flat_speed(&t, speed, path_m, drop);
        }
        r.along_m = r.along_m.max(past);
        let (off, half) = off_road(m, &straight, (p[0], p[2]));
        if off - half > r.worst_off_m - r.half_width_m {
            r.worst_off_m = off;
            r.half_width_m = half;
        }
        if past >= straight_m {
            break;
        }
    }
    r
}

#[test]
fn a_car_leaves_every_generated_loop_onto_the_road_and_stays_on_the_straight() {
    let roster =
        VehicleProfile::roster(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .unwrap();
    let (mut bad, mut rows) = (Vec::new(), Vec::new());
    for biome in BIOMES {
        let mut found = 0;
        for seed in 0..BANK_SEEDS {
            if cfg!(debug_assertions) && found >= 1 {
                break;
            }
            let (m, _) = prepared(seed, biome);
            let designs: Vec<_> = m
                .map
                .features
                .iter()
                .filter_map(jj_map::looping::LoopDesign::of)
                .collect();
            found += designs.len();
            for d in &designs {
                let v = jj_map::looping::posted_entry_mps(d, 9.81) as f32;
                for (name, profile) in &roster {
                    let r = run_out(&m, d, profile.clone(), seed, v);
                    rows.push(format!(
                        "{biome:?} seed {seed} R {:.1} {name}: {r:?}",
                        d.radius_m
                    ));
                    let exit = r.exit_mps.unwrap_or(0.0);
                    if r.respawned
                        || r.along_m < r.straight_m
                        || r.worst_off_m > r.half_width_m - CAR_HALF_WIDTH_M
                        || exit > r.flat_mps + EXIT_SPEED_BAND_MPS
                        || exit < r.entry_mps - EXIT_SPEED_BAND_MPS
                    {
                        bad.push(format!(
                            "{biome:?} seed {seed} R {:.1} m {name}: {r:?}",
                            d.radius_m
                        ));
                    }
                }
            }
        }
    }
    eprintln!("{}", rows.join("\n"));
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// A car leaves a loop no faster than its flat-road speed over the same distance (`RunOut::flat_mps`) and no slower than
/// it went in, give or take this, m/s: gravity gives back what the climb took and the engine adds what it would on the
/// road. The reference integrates the ride's own model in a straight line over the sampled path; on the 2026-11-01 bank
/// the roster left 0.9-3.0 m/s over it (under 8 %). Before br-8h3u.5 the ride ignored the body's drag and cars left at
/// about twice their entry speed (24 m/s in, 46-52 out, 12-15 m/s over the reference).
const EXIT_SPEED_BAND_MPS: f32 = 3.5;
/// The widest roster car's half width, m: its centre this far inside the edge keeps its wheels on the road.
const CAR_HALF_WIDTH_M: f32 = 1.0;

/// A car at `v0` on the throttle covering `dist_m` on the flat (the engine's force capped by its power, less its body's
/// drag), then given back `drop_m` of height: its speed, m/s.
fn flat_speed(t: &jj_sim::profile::Tuning, v0: f32, dist_m: f32, drop_m: f32) -> f32 {
    let (mut v, mut x, dt) = (v0, 0.0f32, 1.0 / TICK_HZ as f32);
    while x < dist_m {
        let a = t.max_engine_force.min(t.max_engine_power_w / v.max(1.0)) / t.mass
            - t.linear_damping * v;
        v += a * dt;
        x += v * dt;
    }
    (v * v + 2.0 * 9.81 * drop_m).max(0.0).sqrt()
}

// ---- br-8h3u.3 / br-pz5a.5 (owner 2026-12-05: "the loops need to be made better"): the whole approach, not just the
// deck. A bot of every roster vehicle starts on the road well before the step aside, drives it and the run-in on the
// autopilot as a race would, and rides the loop: the speed it reaches the deck at (the step aside costs some) and
// whether it got round (2026-12-05: 119 of 119 round, reaching the deck at 1.25-1.64x the posted speed: the road's width
// lets a car straighten the step aside). The loop's assist (jj-sim looping.rs) is for a car that arrives slower.

/// What one approach did.
#[derive(Debug, Clone, Copy)]
struct Approach {
    /// Speed (m/s) on the tick the car started riding the deck, and the posted entry speed.
    lock_mps: Option<f32>,
    posted_mps: f32,
    completed: bool,
    respawned: bool,
}

fn approach(
    m: &LoadedMap,
    d: &jj_map::looping::LoopDesign,
    profile: VehicleProfile,
    seed: u64,
) -> Approach {
    let (s, _) = arc_lengths(
        &m.map
            .route
            .points
            .iter()
            .map(|p| (f64::from(p.x) / 1000.0, f64::from(p.z) / 1000.0))
            .collect::<Vec<_>>(),
    );
    let data = loops::shipped();
    // Well before the step aside: the back, the run-in and 40 m more.
    let from = s[d.entry] - data.back_m - data.run_in_m - 40.0;
    let i = s.iter().position(|&v| v >= from).unwrap_or(0).max(1);
    let p = route_point(m, i);
    let f = heading_between(m, i - 1, i + 1);
    let x = route_point(m, d.exit);
    let g = heading_between(m, d.exit, d.exit + 1);
    let mut sim = Sim::with_profiles(m, &jj_procgen::registry(), seed, vec![profile]);
    let car = sim.spawn_grid(1)[0];
    sim.start_race(1);
    sim.set_autopilot(car, true);
    let speed = 20.0;
    sim.place_car(
        car,
        jj_sim::SpawnPose {
            x: p.0,
            y: p.1 + 0.4,
            z: p.2,
            heading: f.0.atan2(f.1),
        },
        0.0,
        [speed * f.0, 0.0, speed * f.1],
    );
    let life = sim.car_life(car);
    let posted = jj_map::looping::posted_entry_mps(d, 9.81) as f32;
    let mut r = Approach {
        lock_mps: None,
        posted_mps: posted,
        completed: false,
        respawned: false,
    };
    let mut last_speed = 0.0;
    for _ in 0..25 * u64::from(TICK_HZ) {
        sim.step();
        let st = sim.car_state(car).unwrap();
        if sim.car_life(car) != life {
            r.respawned = true;
            break;
        }
        if r.lock_mps.is_none() && sim.riding_loop(car) {
            r.lock_mps = Some(last_speed);
        }
        last_speed = st.forward_speed;
        let q = st.position;
        let past = (q[0] - x.0) * g.0 + (q[2] - x.2) * g.1;
        let off = ((q[0] - x.0) * g.1 - (q[2] - x.2) * g.0).abs();
        if r.lock_mps.is_some()
            && !sim.riding_loop(car)
            && past > 25.0
            && off < 6.0
            && st.up_y > 0.9
        {
            r.completed = true;
            break;
        }
    }
    r
}

#[test]
fn every_roster_bot_drives_the_step_aside_and_completes_every_generated_loop() {
    let roster =
        VehicleProfile::roster(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .unwrap();
    let (mut bad, mut rows, mut ridden, mut assisted) = (Vec::new(), Vec::new(), 0, 0);
    for biome in BIOMES {
        let mut found = 0;
        for seed in 0..BANK_SEEDS {
            if cfg!(debug_assertions) && found >= 1 {
                break;
            }
            let (m, _) = prepared(seed, biome);
            let designs: Vec<_> = m
                .map
                .features
                .iter()
                .filter_map(jj_map::looping::LoopDesign::of)
                .collect();
            found += designs.len();
            for d in &designs {
                for (name, profile) in &roster {
                    let r = approach(&m, d, profile.clone(), seed);
                    ridden += 1;
                    if r.lock_mps.is_some_and(|v| v < r.posted_mps) {
                        assisted += 1;
                    }
                    rows.push(format!(
                        "{biome:?} seed {seed} R {:.1} {name}: reached the deck at {:?} m/s (posted {:.1}), completed {}",
                        d.radius_m,
                        r.lock_mps.map(|v| (v * 10.0).round() / 10.0),
                        r.posted_mps,
                        r.completed
                    ));
                    if !r.completed || r.respawned {
                        bad.push(format!(
                            "{biome:?} seed {seed} R {:.1} {name}: {r:?}",
                            d.radius_m
                        ));
                    }
                }
            }
        }
    }
    eprintln!(
        "{}\n{ridden} approaches, {assisted} reached the deck under the posted speed",
        rows.join("\n")
    );
    assert!(ridden > 0, "no generated loop to approach");
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// The loop's assist (jj-sim looping.rs, br-8h3u.3): on the generated loops, a Cruz on the throttle reaching the deck at
/// 80 % of the posted speed is carried round, and the same car coasting in at that speed still falls off (AC2's "too
/// slow falls").
#[test]
fn a_committed_car_at_four_fifths_of_the_posted_speed_is_carried_round_and_a_coasting_one_falls() {
    let mut bad = Vec::new();
    let mut checked = 0;
    for biome in BIOMES {
        for seed in 0..BANK_SEEDS {
            let (m, _) = prepared(seed, biome);
            let Some(d) = m
                .map
                .features
                .iter()
                .find_map(jj_map::looping::LoopDesign::of)
            else {
                continue;
            };
            let v = 0.8 * jj_map::looping::posted_entry_mps(&d, 9.81) as f32;
            let on = ride(&m, &d, VehicleProfile::cruz(), seed, v, true);
            let off = ride(&m, &d, VehicleProfile::cruz(), seed, v, false);
            checked += 1;
            if !(on.completed && !on.respawned) {
                bad.push(format!(
                    "{biome:?} seed {seed}: on the throttle at {v:.1} m/s {on:?}"
                ));
            }
            if !(off.respawned && !off.completed) {
                bad.push(format!(
                    "{biome:?} seed {seed}: coasting at {v:.1} m/s {off:?}"
                ));
            }
            break;
        }
    }
    assert!(checked > 0, "no generated loop");
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}
