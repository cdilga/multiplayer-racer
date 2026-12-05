//! br-bbki.23.2: the fork estimate (`jj_procgen::forks::drive_s`) against the cruz autopilot's own split-to-merge times on
//! 40 prepared one-biome tracks, and a grid fit of its pace numbers (`generator.json` `forks`). A probe, not a gate: rerun
//! it when the cars or the autopilot change, `cargo test --release -p jj-procgen --test fork_pace -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use jj_map::fork::{self, Fork};
use jj_map::{Biome, canonical_bytes, load_canonical};
use jj_procgen::forks::{branch_surface, drive_s};
use jj_procgen::tuning::GeneratorData;
use jj_sim::{Sim, TICK_HZ, VehicleProfile};

/// A fork driven both ways: its road line, its branch, the road's surface, and the best road and branch seconds.
type Case = (Vec<[f64; 2]>, Vec<[f64; 2]>, jj_map::Surface, f64, f64);

#[test]
#[ignore = "probe"]
fn fork_estimate_against_the_autopilot() {
    let data = &GeneratorData::shipped().forks;
    let (mut err_road, mut err_branch, mut err_gain) = (Vec::new(), Vec::new(), Vec::new());
    // (road line, branch path, road surface, measured road s, measured branch s) for the fit below.
    let mut cases: Vec<Case> = Vec::new();
    for biome in [
        Biome::Town,
        Biome::Rocks,
        Biome::OutbackDirt,
        Biome::OutbackBitumen,
    ] {
        for seed in 0..10u64 {
            let p = jj_procgen::prepare(seed, &[biome]);
            let map = load_canonical(&canonical_bytes(&p.map), &jj_procgen::registry()).unwrap();
            let m = &map.map;
            let xz: Vec<[f64; 2]> = m
                .route
                .points
                .iter()
                .map(|q| [f64::from(q.x) / 1000.0, f64::from(q.z) / 1000.0])
                .collect();
            let forks: Vec<(Fork, Vec<[f64; 2]>)> = m
                .features
                .iter()
                .filter_map(Fork::of)
                .filter(|d| !d.cut)
                .map(|d| (d, fork::path_of(m, &d)))
                .collect();
            if forks.is_empty() {
                continue;
            }
            // Best measured time each way, per fork, over a few lone runs (the autopilot's choice re-rolled by the seed).
            let mut best = vec![(f64::INFINITY, f64::INFINITY); forks.len()];
            for sim_seed in 0..6u64 {
                let mut sim = Sim::new(
                    &map,
                    &jj_procgen::registry(),
                    sim_seed,
                    VehicleProfile::cruz(),
                );
                let car = sim.spawn_grid(1)[0];
                sim.start_race(1);
                sim.set_autopilot(car, true);
                let mut open: Vec<Option<(u64, bool)>> = vec![None; forks.len()];
                while !sim.race().is_finished(car.0) && sim.tick() < 300 * u64::from(TICK_HZ) {
                    sim.step();
                    let st = sim.car_state(car).unwrap();
                    let p = [f64::from(st.position[0]), f64::from(st.position[2])];
                    let dist = |q: [f64; 2]| (p[0] - q[0]).hypot(p[1] - q[1]);
                    for (f, (d, line)) in forks.iter().enumerate() {
                        let mid = line[line.len() / 2];
                        let on_branch = dist(mid) < d.width_m / 2.0 + 3.0;
                        match &mut open[f] {
                            None if dist(xz[d.from as usize]) < 6.0 => {
                                open[f] = Some((sim.tick(), false))
                            }
                            Some((_, b)) if on_branch => *b = true,
                            Some((t0, b)) if dist(xz[d.to as usize]) < 6.0 => {
                                let t = (sim.tick() - *t0) as f64 / f64::from(TICK_HZ);
                                if *b {
                                    best[f].1 = best[f].1.min(t);
                                } else {
                                    best[f].0 = best[f].0.min(t);
                                }
                                open[f] = None;
                            }
                            _ => {}
                        }
                    }
                }
            }
            for (f, (d, path)) in forks.iter().enumerate() {
                let (a, b) = (d.from as usize, d.to as usize);
                let road: Vec<[f64; 2]> = if a <= b {
                    xz[a..=b].to_vec()
                } else {
                    xz[a..].iter().chain(&xz[..=b]).copied().collect()
                };
                let rs = m.route.points[a].surface;
                let pr = drive_s(&road, data, 1.0, rs);
                let pb = drive_s(path, data, data.branch_pace, branch_surface(rs));
                let (mr, mb) = best[f];
                println!(
                    "CAL {biome:?} seed {seed} fork {f} {rs:?}: road est {pr:.1} meas {mr:.1} | branch est {pb:.1} meas {mb:.1} | gain est {:.2} meas {:.2}",
                    pr - pb,
                    mr - mb
                );
                if mr.is_finite() {
                    err_road.push(pr / mr);
                }
                if mb.is_finite() {
                    err_branch.push(pb / mb);
                }
                if mr.is_finite() && mb.is_finite() {
                    err_gain.push(((pr - pb) - (mr - mb)) / mr);
                    cases.push((road.clone(), path.clone(), rs, mr, mb));
                }
            }
        }
    }
    let stat = |v: &[f64]| {
        let n = v.len().max(1) as f64;
        let mean = v.iter().sum::<f64>() / n;
        let sd = (v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / n).sqrt();
        (
            mean,
            sd,
            v.iter().copied().fold(0.0f64, |a, b| a.max(b.abs())),
        )
    };
    println!(
        "CAL road est/meas mean/sd/maxabs {:?} n {}",
        stat(&err_road),
        err_road.len()
    );
    println!(
        "CAL branch est/meas {:?} n {}",
        stat(&err_branch),
        err_branch.len()
    );
    println!(
        "CAL gain error share of road {:?} n {}",
        stat(&err_gain),
        err_gain.len()
    );
    let mut fits = Vec::new();
    for grip in [1.19, 1.25, 1.3, 1.35, 1.4, 1.5] {
        for top in [38.0, 40.5, 43.0] {
            for gt in [0.72, 0.8, 0.88, 0.95, 1.0] {
                for gg in [0.73, 0.8, 0.86, 0.93, 1.0] {
                    let mut d = *data;
                    d.grip_g = grip;
                    d.top_speed_mps = top;
                    d.surface_pace.gravel = [gt, gg];
                    let (mut se_r, mut se_b, mut se_g) = (0.0, 0.0, 0.0);
                    for (road, path, rs, mr, mb) in &cases {
                        let pr = drive_s(road, &d, 1.0, *rs);
                        let pb = drive_s(path, &d, d.branch_pace, branch_surface(*rs));
                        se_r += (pr / mr - 1.0).powi(2);
                        se_b += (pb / mb - 1.0).powi(2);
                        se_g += (((pr - pb) - (mr - mb)) / mr).powi(2);
                    }
                    let k = cases.len().max(1) as f64;
                    fits.push((
                        (se_g / k).sqrt(),
                        (se_r / k).sqrt(),
                        (se_b / k).sqrt(),
                        grip,
                        top,
                        gt,
                        gg,
                    ));
                }
            }
        }
    }
    fits.sort_by(|a, b| a.0.total_cmp(&b.0));
    for f in fits.iter().take(12) {
        println!(
            "FIT gain rms {:.4} road rms {:.4} branch rms {:.4} grip {} top {} gravel [{}, {}]",
            f.0, f.1, f.2, f.3, f.4, f.5, f.6
        );
    }
}
