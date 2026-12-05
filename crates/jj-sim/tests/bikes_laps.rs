//! br-pz5a.2 (owner 2026-12-05: "I want all cars and esp 2 wheelers fixed so they can be competitive and driven ok"): the
//! two-wheelers race the field on the autopilot. Every roster vehicle drives three laps of each race map in the repo on
//! the autopilot from the grid; each two-wheeler finishes with no wreck, no recovery and never tipped past `TIP_UP_Y`,
//! and its race time is within `PACE` of the field's median on that map.
//!
//! The maps are the repo's fixed race tracks (the greybox loop and the lab tracks, loaded with every kit piece in the repo):
//! the seed bank's generated tracks live in jj-procgen, which this crate can't depend on.
//! `JJ_EVIDENCE_DIR` writes the table to `bikes-laps.json`.

use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::{Sim, TICK_HZ, VehicleProfile};

const S: u64 = TICK_HZ as u64;
const LAPS: u32 = 3;
/// A two-wheeler's race may take at most this much longer than the field's median (the bead's "within 5 %").
const PACE: f32 = 1.05;
/// Tipped over: the body's up axis under this (a bike's lean in a corner is well above it).
const TIP_UP_Y: f32 = 0.5;
const MAPS: [&str; 4] = [
    "maps/greybox-loop.json",
    "maps/lab/hairpin-cut.json",
    "maps/lab/canyon-leap.json",
    "maps/lab/start-line.json",
];

fn root() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Every kit piece in the repo (`assets/kit/**`, and the generator's wayfinding in `crates/jj-procgen/kit/**`), by its
/// path id (`rocks/dome`): the lab tracks dress with biome pieces the generic registry doesn't carry.
fn registry() -> Registry {
    fn walk(dir: &std::path::Path, base: &std::path::Path, out: &mut Vec<(String, Vec<u8>)>) {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        entries.sort();
        for p in entries {
            // `signs/data/` holds the signs' copy, not kit pieces.
            if p.is_dir() && !p.ends_with("data") {
                walk(&p, base, out);
            } else if p.extension().is_some_and(|x| x == "json") {
                let id = p.strip_prefix(base).unwrap().with_extension("");
                out.push((
                    id.to_string_lossy().replace('\\', "/"),
                    std::fs::read(&p).unwrap(),
                ));
            }
        }
    }
    let mut pieces = vec![];
    for kit in ["assets/kit", "crates/jj-procgen/kit"] {
        let base = root().join(kit);
        walk(&base, &base, &mut pieces);
    }
    Registry::from_json(pieces.iter().map(|(id, b)| (id.as_str(), b.as_slice())))
}

#[derive(Debug, serde::Serialize)]
struct Race {
    map: String,
    car: String,
    bike: bool,
    /// Seconds to the finish (None: not within the limit).
    time_s: Option<f32>,
    wrecks: u32,
    recoveries: u32,
    min_up_y: f32,
    /// Race time over the field's median on this map.
    vs_median: f32,
}

fn race(map: &LoadedMap, p: &VehicleProfile) -> (Option<f32>, u32, u32, f32) {
    let mut sim = Sim::new(map, &registry(), 5, p.clone());
    let car = sim.spawn_grid(1)[0];
    sim.start_race(LAPS);
    sim.set_autopilot(car, true);
    let mut min_up = 1.0f32;
    let start = sim.tick();
    while !sim.race().is_finished(car.0) && sim.tick() < start + 150 * S * u64::from(LAPS) {
        sim.step();
        min_up = min_up.min(sim.car_state(car).unwrap().up_y);
    }
    let rc = sim.race().car(car.0).unwrap();
    (
        rc.finished_at
            .map(|_| (sim.tick() - start) as f32 / TICK_HZ as f32),
        rc.wrecks,
        rc.recoveries,
        min_up,
    )
}

#[test]
fn every_two_wheeler_races_three_clean_laps_within_5_percent_of_the_field() {
    let roster = VehicleProfile::roster(&root()).expect("the roster loads");
    assert!(
        roster.iter().any(|(_, p)| p.tuning.bike_balance.is_some()),
        "the roster has two-wheelers"
    );
    let mut rows = vec![];
    for path in MAPS {
        let map = load_json(&std::fs::read(root().join(path)).unwrap(), &registry())
            .unwrap_or_else(|e| panic!("{path} loads: {e:?}"));
        let mut here: Vec<Race> = roster
            .iter()
            .map(|(id, p)| {
                let (time_s, wrecks, recoveries, min_up_y) = race(&map, p);
                Race {
                    map: path.into(),
                    car: id.clone(),
                    bike: p.tuning.bike_balance.is_some(),
                    time_s,
                    wrecks,
                    recoveries,
                    min_up_y,
                    vs_median: 0.0,
                }
            })
            .collect();
        let mut times: Vec<f32> = here
            .iter()
            .map(|r| r.time_s.unwrap_or(f32::INFINITY))
            .collect();
        times.sort_by(f32::total_cmp);
        let median = times[times.len() / 2];
        for r in &mut here {
            r.vs_median = r.time_s.unwrap_or(f32::INFINITY) / median;
        }
        rows.extend(here);
    }
    if let Ok(dir) = std::env::var("JJ_EVIDENCE_DIR") {
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            format!("{dir}/bikes-laps.json"),
            serde_json::to_string_pretty(&rows).unwrap(),
        )
        .unwrap();
    }
    let mut fails = vec![];
    for r in &rows {
        eprintln!(
            "{:28} {:15} {:>7} x{:.3} wrecks {} recov {} up {:.2}",
            r.map,
            r.car,
            r.time_s.map_or("DNF".into(), |t| format!("{t:.1}")),
            r.vs_median,
            r.wrecks,
            r.recoveries,
            r.min_up_y
        );
        if !r.bike {
            continue;
        }
        if r.time_s.is_none() || r.wrecks > 0 || r.recoveries > 0 || r.min_up_y < TIP_UP_Y {
            fails.push(format!("{} {}: not a clean race {r:?}", r.map, r.car));
        }
        if r.vs_median > PACE {
            fails.push(format!(
                "{} {}: {:.3} of the median",
                r.map, r.car, r.vs_median
            ));
        }
    }
    assert!(fails.is_empty(), "{fails:#?}");
}
