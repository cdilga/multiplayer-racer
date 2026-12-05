//! br-pz5a.5 variety probe (owner 2026-12-05: "the rng seeded track generation has a very static similar feel"). Over a
//! bank of seeds prepared as the race prepares them (`playtest::prepare`, the drawn biome mix), it reports per seed what a
//! driver meets on a lap (length class, course family, biomes, relief and climb, set pieces, loops, crossings, forks and
//! their branch lengths, small features, crashable props and dressing kinds, prepare time) and, over the bank, the spread
//! of each: a knob whose spread is near zero is what makes seeds feel the same.
//!
//! `cargo test -p jj-procgen --release --test variety_probe -- --ignored --nocapture`; `JJ_SEEDS=N` sizes the bank (a
//! sample, not a limit); `JJ_EVIDENCE_DIR` writes `variety.txt` there.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::time::Instant;

use jj_map::fork::{self, Fork};
use jj_map::setpiece::GapLeap;
use jj_map::{FeatureKind, Map};
use jj_procgen::tuning::GeneratorData;

fn seeds() -> u64 {
    std::env::var("JJ_SEEDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(100)
}

struct Row {
    seed: u64,
    class: String,
    preset: String,
    biomes: String,
    length_m: f64,
    relief_m: f64,
    climb_m: f64,
    max_grade: f64,
    pieces: Vec<String>,
    loops: usize,
    bridges: usize,
    forks: usize,
    cuts: usize,
    branch_m: Vec<f64>,
    small: BTreeMap<&'static str, usize>,
    props: BTreeMap<String, usize>,
    dressing_kinds: usize,
    ms: u128,
    attempts: usize,
    plan: String,
    personality: String,
    fork_rejects: BTreeMap<String, u32>,
    loop_rejects: BTreeMap<String, u32>,
    fp: jj_procgen::variety::Fingerprint,
}

fn route_stats(map: &Map) -> (f64, f64, f64, f64) {
    let p: Vec<(f64, f64, f64)> = map
        .route
        .points
        .iter()
        .map(|q| {
            (
                f64::from(q.x) / 1000.0,
                f64::from(q.y) / 1000.0,
                f64::from(q.z) / 1000.0,
            )
        })
        .collect();
    let n = p.len();
    let (mut len, mut climb, mut lo, mut hi) = (0.0, 0.0, f64::INFINITY, f64::NEG_INFINITY);
    let mut s = vec![0.0; n + 1];
    for i in 0..n {
        let (a, b) = (p[i], p[(i + 1) % n]);
        let d = libm::hypot(b.0 - a.0, b.2 - a.2);
        len += d;
        s[i + 1] = len;
        climb += (b.1 - a.1).max(0.0);
        lo = lo.min(a.1);
        hi = hi.max(a.1);
    }
    // Steepest grade over a 10 m window (a single 2.5 m step is noisy at kickers).
    let at = |j: usize| s[j % n] + (j / n) as f64 * len;
    let mut max_grade: f64 = 0.0;
    for i in 0..n {
        let mut j = i + 1;
        while at(j) - at(i) < 10.0 && j < i + n {
            j += 1;
        }
        let ds = (at(j) - at(i)).max(1e-6);
        max_grade = max_grade.max((p[j % n].1 - p[i].1).abs() / ds);
    }
    (len, hi - lo, climb, max_grade)
}

/// A compact plan of the track for the contact sheet (`docs/evidence/br-pz5a.5/contact_sheet.py` reads the `SKETCH` lines): the route (x, y, z
/// m and the biome segment names), each fork's line, loops, set pieces and features, props.
fn sketch(map: &Map, personality: &str) -> serde_json::Value {
    let m = |v: i32| f64::from(v) / 1000.0;
    let route: Vec<[f64; 3]> = map
        .route
        .points
        .iter()
        .map(|p| [m(p.x), m(p.y), m(p.z)])
        .collect();
    let forks: Vec<serde_json::Value> = map
        .features
        .iter()
        .filter_map(Fork::of)
        .map(|d| serde_json::json!({"cut": d.cut, "path": fork::path_of(map, &d)}))
        .collect();
    let features: Vec<serde_json::Value> = map
        .features
        .iter()
        .filter(|f| f.kind != FeatureKind::Fork)
        .map(|f| serde_json::json!([format!("{:?}", f.kind), m(f.pose.x), m(f.pose.z)]))
        .collect();
    let props: Vec<serde_json::Value> = map
        .props
        .iter()
        .map(|p| serde_json::json!([p.kit_piece, m(p.pose.x), m(p.pose.z)]))
        .collect();
    let segments: Vec<serde_json::Value> = map
        .route
        .segments
        .iter()
        .map(|g| serde_json::json!([g.name, g.span.from, g.span.to]))
        .collect();
    serde_json::json!({
        "seed": map.header.seed, "personality": personality, "route": route, "forks": forks,
        "features": features, "props": props, "segments": segments,
    })
}

fn row(seed: u64, data: &GeneratorData, sketches: bool) -> Row {
    let t = Instant::now();
    let pr = jj_procgen::playtest::prepare_data(seed, data);
    let ms = t.elapsed().as_millis();
    assert!(pr.valid, "seed {seed}");
    let map = &pr.map;
    // The first twelve seeds' plans for the contact sheet, one line each (the probe runs on a remote worker: stdout comes
    // back).
    if sketches && seed < 12 {
        let name = pr.course.personality.clone().unwrap_or_else(|| "-".into());
        println!("SKETCH {}", sketch(map, &name));
    }
    let (length_m, relief_m, climb_m, max_grade) = route_stats(map);
    let mut pieces = Vec::new();
    let (mut loops, mut bridges, mut forks, mut cuts) = (0, 0, 0, 0);
    let mut branch_m = Vec::new();
    let mut small: BTreeMap<&'static str, usize> = BTreeMap::new();
    for f in &map.features {
        match f.kind {
            FeatureKind::SetPiece => {
                if let Some(g) = GapLeap::of(f) {
                    pieces.push(g.kind.name().to_string());
                }
            }
            FeatureKind::Loop => loops += 1,
            FeatureKind::Bridge => bridges += 1,
            FeatureKind::Fork => {
                if let Some(d) = Fork::of(f) {
                    if d.cut {
                        cuts += 1;
                    } else {
                        forks += 1;
                    }
                    branch_m.push(fork::length_m(&fork::path_of(map, &d)));
                }
            }
            FeatureKind::Jump => *small.entry("jump").or_default() += 1,
            FeatureKind::Crest => *small.entry("crest").or_default() += 1,
            FeatureKind::Whoops => *small.entry("whoops").or_default() += 1,
            FeatureKind::CreekDip => *small.entry("creek").or_default() += 1,
            FeatureKind::Kerb => *small.entry("kerb").or_default() += 1,
            FeatureKind::Bowl => {}
        }
    }
    let mut props: BTreeMap<String, usize> = BTreeMap::new();
    for p in &map.props {
        *props.entry(p.kit_piece.clone()).or_default() += 1;
    }
    let dressing_kinds = map
        .dressing
        .iter()
        .map(|d| d.kit_piece.as_str())
        .collect::<BTreeSet<_>>()
        .len();
    let biomes = map
        .header
        .biomes
        .iter()
        .map(|b| {
            serde_json::to_value(b)
                .ok()
                .and_then(|v| v.as_str().map(str::to_owned))
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join("+");
    Row {
        seed,
        class: pr.course.class.name().into(),
        preset: format!("{:?}", pr.course.preset),
        biomes,
        length_m,
        relief_m,
        climb_m,
        max_grade,
        pieces,
        loops,
        bridges,
        forks,
        cuts,
        branch_m,
        small,
        props,
        dressing_kinds,
        ms,
        attempts: pr.attempts.len(),
        plan: match pr.plan {
            jj_procgen::Plan::Requested => "req".into(),
            jj_procgen::Plan::Redrawn(d) => format!("draw{d}"),
            jj_procgen::Plan::Shorter(k) => format!("short{k}"),
            jj_procgen::Plan::Conservative => "cons".into(),
        },
        personality: pr.course.personality.clone().unwrap_or_else(|| "-".into()),
        fork_rejects: pr.course.fork_rejects.clone(),
        loop_rejects: pr.course.loop_rejects.clone(),
        fp: jj_procgen::variety::fingerprint(map),
    }
}

/// min / p10 / median / p90 / max / coefficient of variation.
/// How many of the small feature `k` the row's lap carries.
fn small(r: &Row, k: &str) -> f64 {
    r.small.get(k).copied().unwrap_or(0) as f64
}

fn spread(name: &str, mut v: Vec<f64>, out: &mut String) {
    v.sort_by(f64::total_cmp);
    let n = v.len().max(1);
    let q = |f: f64| v[((n - 1) as f64 * f) as usize];
    let mean = v.iter().sum::<f64>() / n as f64;
    let sd = (v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / n as f64).sqrt();
    let _ = writeln!(
        out,
        "{name:<22} min {:>8.1} p10 {:>8.1} med {:>8.1} p90 {:>8.1} p95 {:>8.1} max {:>8.1}  mean {:>8.2} cv {:>5.2}",
        q(0.0),
        q(0.1),
        q(0.5),
        q(0.9),
        q(0.95),
        q(1.0),
        mean,
        if mean.abs() > 1e-9 { sd / mean } else { 0.0 }
    );
}

fn share<'a>(name: &str, items: impl Iterator<Item = &'a str>, out: &mut String) {
    let mut m: BTreeMap<&str, usize> = BTreeMap::new();
    let mut total = 0;
    for i in items {
        *m.entry(i).or_default() += 1;
        total += 1;
    }
    let parts: Vec<String> = m
        .iter()
        .map(|(k, v)| format!("{k} {:.0}%", 100.0 * *v as f64 / total.max(1) as f64))
        .collect();
    let _ = writeln!(out, "{name:<22} ({total}) {}", parts.join(", "));
}

/// The shipped data as it was before br-pz5a.5: no personalities, no crashables, no cuts, the forks' old gain band (the
/// code paths those take with them absent are the old generator's, so this is the "before" side; loops.json is the
/// current one).
fn before() -> GeneratorData {
    let mut d = GeneratorData::shipped().clone();
    d.personalities.clear();
    d.crashables = Default::default();
    d.forks.cut = Default::default();
    d.forks.gain_s[0] = -0.5;
    d
}

#[test]
#[ignore = "a probe: run with --ignored --release"]
fn variety_probe() {
    probe("after", GeneratorData::shipped(), true);
}

#[test]
#[ignore = "a probe: run with --ignored --release"]
fn variety_probe_before() {
    probe("before", &before(), false);
}

fn probe(label: &str, data: &GeneratorData, sketches: bool) {
    let rows: Vec<Row> = (0..seeds()).map(|s| row(s, data, sketches)).collect();
    let mut out = String::new();
    let _ = writeln!(
        out,
        "{label}: generator {} — {} seeds (playtest::prepare_data)\n",
        jj_procgen::GENERATOR_VERSION,
        rows.len()
    );
    let _ = writeln!(
        out,
        "seed class    preset       len  relief  climb grade  loops brg forks cuts branches          pieces                         small                       props                                    dk  ms   plan   personality biomes"
    );
    for r in &rows {
        let small: Vec<String> = r.small.iter().map(|(k, v)| format!("{k}{v}")).collect();
        let props: Vec<String> = r
            .props
            .iter()
            .map(|(k, v)| format!("{}{v}", k.rsplit('/').next().unwrap_or(k)))
            .collect();
        let br: Vec<String> = r.branch_m.iter().map(|m| format!("{m:.0}")).collect();
        let _ = writeln!(
            out,
            "{:>4} {:<8} {:<11} {:>5.0} {:>6.1} {:>6.0} {:>5.2} {:>5} {:>3} {:>5} {:>4} {:<17} {:<30} {:<27} {:<40} {:>3} {:>4} {:<6} {:<11} {}",
            r.seed,
            r.class,
            r.preset,
            r.length_m,
            r.relief_m,
            r.climb_m,
            r.max_grade,
            r.loops,
            r.bridges,
            r.forks,
            r.cuts,
            br.join(","),
            r.pieces.join(","),
            small.join(" "),
            props.join(" "),
            r.dressing_kinds,
            r.ms,
            r.plan,
            r.personality,
            r.biomes
        );
    }
    let _ = writeln!(out, "\n== spread over the bank ==");
    let f = |g: fn(&Row) -> f64| rows.iter().map(g).collect::<Vec<f64>>();
    spread("length m", f(|r| r.length_m), &mut out);
    spread("relief m", f(|r| r.relief_m), &mut out);
    spread("climb m", f(|r| r.climb_m), &mut out);
    spread(
        "climb m per km",
        f(|r| r.climb_m / r.length_m * 1000.0),
        &mut out,
    );
    spread("max grade %", f(|r| r.max_grade * 100.0), &mut out);
    spread("gap-leaps", f(|r| r.pieces.len() as f64), &mut out);
    spread("jumps", f(|r| small(r, "jump")), &mut out);
    spread("crests", f(|r| small(r, "crest")), &mut out);
    spread(
        "leaps+jumps+crests",
        f(|r| r.pieces.len() as f64 + small(r, "jump") + small(r, "crest")),
        &mut out,
    );
    spread("loops", f(|r| r.loops as f64), &mut out);
    spread("bridges", f(|r| r.bridges as f64), &mut out);
    spread("forks", f(|r| r.forks as f64), &mut out);
    spread("cuts", f(|r| r.cuts as f64), &mut out);
    spread("forks+cuts", f(|r| (r.forks + r.cuts) as f64), &mut out);
    let _ = writeln!(
        out,
        "laps with a fork or cut     {} of {}",
        rows.iter().filter(|r| r.forks + r.cuts > 0).count(),
        rows.len()
    );
    spread(
        "forks+cuts per km",
        f(|r| (r.forks + r.cuts) as f64 / r.length_m * 1000.0),
        &mut out,
    );
    spread(
        "set pieces all",
        f(|r| (r.pieces.len() + r.loops + r.bridges) as f64),
        &mut out,
    );
    spread(
        "small features",
        f(|r| r.small.values().sum::<usize>() as f64),
        &mut out,
    );
    spread(
        "props",
        f(|r| r.props.values().sum::<usize>() as f64),
        &mut out,
    );
    spread(
        "props per km",
        f(|r| r.props.values().sum::<usize>() as f64 / r.length_m * 1000.0),
        &mut out,
    );
    spread("prop kinds", f(|r| r.props.len() as f64), &mut out);
    spread("dressing kinds", f(|r| r.dressing_kinds as f64), &mut out);
    spread("prepare ms", f(|r| r.ms as f64), &mut out);
    spread("attempts", f(|r| r.attempts as f64), &mut out);
    // The WASM budget test's draw guards are on seeds 0..24 (worst <= 9, mean <= 3.5).
    let first: Vec<usize> = rows
        .iter()
        .filter(|r| r.seed < 24)
        .map(|r| r.attempts)
        .collect();
    if !first.is_empty() {
        let _ = writeln!(
            out,
            "attempts seeds 0..24        worst {} mean {:.2} (wasm guard 9 / 3.5)",
            first.iter().max().unwrap_or(&0),
            first.iter().sum::<usize>() as f64 / first.len() as f64
        );
    }
    let all_branch: Vec<f64> = rows.iter().flat_map(|r| r.branch_m.clone()).collect();
    if !all_branch.is_empty() {
        spread("branch m", all_branch, &mut out);
    }
    let _ = writeln!(out);
    share("class", rows.iter().map(|r| r.class.as_str()), &mut out);
    share("preset", rows.iter().map(|r| r.preset.as_str()), &mut out);
    share("biomes", rows.iter().map(|r| r.biomes.as_str()), &mut out);
    share("plan", rows.iter().map(|r| r.plan.as_str()), &mut out);
    share(
        "personality",
        rows.iter().map(|r| r.personality.as_str()),
        &mut out,
    );
    let mut fr: BTreeMap<String, u32> = BTreeMap::new();
    let mut lr: BTreeMap<String, u32> = BTreeMap::new();
    for r in &rows {
        for (k, v) in &r.fork_rejects {
            *fr.entry(k.clone()).or_default() += v;
        }
        for (k, v) in &r.loop_rejects {
            *lr.entry(k.clone()).or_default() += v;
        }
    }
    let _ = writeln!(out, "fork rejects (accepted draws) {fr:?}");
    let _ = writeln!(out, "loop rejects (accepted draws) {lr:?}");
    // Per personality: the means that personality moves.
    let names: BTreeSet<&str> = rows.iter().map(|r| r.personality.as_str()).collect();
    for name in names {
        let g: Vec<&Row> = rows.iter().filter(|r| r.personality == name).collect();
        let m = |f: &dyn Fn(&Row) -> f64| g.iter().map(|r| f(r)).sum::<f64>() / g.len() as f64;
        let _ = writeln!(
            out,
            "  {name:<11} n {:>3}  relief {:>5.1}  climb/km {:>5.1}  leaps {:.2}  loops {:.2}  bridges {:.2}  forks {:.2}  cuts {:.2}  small {:.2}  props/km {:>5.1}  prop kinds {:.1}  ms {:>5.0}",
            g.len(),
            m(&|r| r.relief_m),
            m(&|r| r.climb_m / r.length_m * 1000.0),
            m(&|r| r.pieces.len() as f64),
            m(&|r| r.loops as f64),
            m(&|r| r.bridges as f64),
            m(&|r| r.forks as f64),
            m(&|r| r.cuts as f64),
            m(&|r| r.small.values().sum::<usize>() as f64),
            m(&|r| r.props.values().sum::<usize>() as f64 / r.length_m * 1000.0),
            m(&|r| r.props.len() as f64),
            m(&|r| r.ms as f64),
        );
    }
    share(
        "gap-leap kinds",
        rows.iter()
            .flat_map(|r| r.pieces.iter().map(String::as_str)),
        &mut out,
    );
    let small_names: Vec<&str> = rows
        .iter()
        .flat_map(|r| {
            r.small
                .iter()
                .flat_map(|(k, v)| std::iter::repeat_n(*k, *v))
        })
        .collect();
    share("small feature kinds", small_names.into_iter(), &mut out);
    let prop_names: Vec<String> = rows
        .iter()
        .flat_map(|r| {
            r.props
                .iter()
                .flat_map(|(k, v)| std::iter::repeat_n(k.clone(), *v))
        })
        .collect();
    share(
        "prop kinds",
        prop_names.iter().map(String::as_str),
        &mut out,
    );
    // Pairwise lap similarity (jj_procgen::variety, R28) over the bank.
    let fps: Vec<_> = rows.iter().map(|r| r.fp.clone()).collect();
    let mut sims = Vec::new();
    for i in 0..fps.len() {
        for j in i + 1..fps.len() {
            sims.push(jj_procgen::variety::similarity(&fps[i], &fps[j]));
        }
    }
    if !sims.is_empty() {
        let _ = writeln!(out);
        spread("pair similarity", sims, &mut out);
    }
    println!("{out}");
    if let Ok(dir) = std::env::var("JJ_EVIDENCE_DIR") {
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(format!("{dir}/variety-{label}.txt"), &out).unwrap();
    }
}
