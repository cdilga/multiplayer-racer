//! Crashables (br-pz5a.5; owner 2026-12-05: "We should support all sorts of multiple objects ... more focus on crashes"):
//! loose dynamic props put where cars meet them. Every one is a `jj.map.v1` prop, so the sim makes it a dynamic body that
//! stays for the round wherever it is knocked (the debris rule: never removed, merged or made static).
//!
//! - **Corner stacks:** at a share of the lap's corners, a stack of one biome kit piece (wheelie bins, cones, guide
//!   posts...) stands just off the road on the outside of the corner's exit, between the road and its chevrons, where a
//!   car that runs wide meets it.
//! - **Roadworks:** runs of cones and guide posts along a road edge on the straights, a density per kilometre.
//!
//! Each biome lists the kit pieces it uses (`crashables.kits` in `assets/profiles/generator.json`). Nothing is placed on
//! the road, in the start corridor, on a set piece, jump, loop, fork or bridge's stretch, or on anything already placed;
//! the later corridor passes clear their own footprints as for any prop. Densities, never counts: a longer lap or one with
//! more corners gets more. Its own stream; integers out and `libm` maths, so native and WASM agree.

use std::collections::BTreeMap;

use jj_map::{Biome, FeatureKind, Map, Pose, Prop, Registry};
use serde::{Deserialize, Serialize};

use crate::scatter::{RoadIndex, reach_m};
use crate::seed::Rng;
use crate::terrain::ground_height_m;

/// `crashables` in `assets/profiles/generator.json`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrashData {
    /// Share of the lap's corners (0..1) that get a stack on the outside of their exit, and of their apex.
    pub corner_share: f64,
    pub apex_share: f64,
    /// Pieces in a stack, drawn per stack.
    pub corner_items: [f64; 2],
    /// From the road edge to a piece's near edge, m.
    pub corner_offset_m: [f64; 2],
    /// Between a stack's pieces along the road, m.
    pub corner_spacing_m: [f64; 2],
    /// Roadworks runs per kilometre of lap.
    pub roadworks_per_km: f64,
    pub roadworks_items: [f64; 2],
    pub roadworks_spacing_m: [f64; 2],
    pub roadworks_offset_m: [f64; 2],
    /// Nothing comes nearer any part of the road than this, m (its near edge past the road's edge).
    pub min_clear_m: f64,
    /// Each biome's stack pieces and roadworks pieces (kit ids), by biome name (`town`, `outback-dirt`...).
    pub kits: BTreeMap<String, Kits>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Kits {
    pub stacks: Vec<String>,
    pub roadworks: Vec<String>,
}

impl CrashData {
    pub fn problems(&self, registry: &Registry) -> Vec<String> {
        let mut bad = Vec::new();
        let range = |n: &str, [lo, hi]: [f64; 2], min: f64, bad: &mut Vec<String>| {
            if !(lo.is_finite() && hi.is_finite() && lo >= min && hi >= lo) {
                bad.push(format!("crashables.{n}: needs {min} <= lo <= hi"));
            }
        };
        if !(0.0..=1.0).contains(&self.corner_share) || !(0.0..=1.0).contains(&self.apex_share) {
            bad.push("crashables.cornerShare, apexShare: 0..1".into());
        }
        if !(self.roadworks_per_km >= 0.0 && self.roadworks_per_km.is_finite()) {
            bad.push("crashables.roadworksPerKm: must not be negative".into());
        }
        if !(self.min_clear_m >= 0.0 && self.min_clear_m.is_finite()) {
            bad.push("crashables.minClearM: must not be negative".into());
        }
        range("cornerItems", self.corner_items, 1.0, &mut bad);
        range("cornerOffsetM", self.corner_offset_m, 0.0, &mut bad);
        range("cornerSpacingM", self.corner_spacing_m, 0.3, &mut bad);
        range("roadworksItems", self.roadworks_items, 1.0, &mut bad);
        range("roadworksSpacingM", self.roadworks_spacing_m, 0.3, &mut bad);
        range("roadworksOffsetM", self.roadworks_offset_m, 0.0, &mut bad);
        for (biome, k) in &self.kits {
            for id in k.stacks.iter().chain(&k.roadworks) {
                if registry
                    .get(id)
                    .and_then(|p| p.footprint(&BTreeMap::new()))
                    .is_none()
                {
                    bad.push(format!(
                        "crashables.kits.{biome}: {id} isn't a kit piece with a footprint"
                    ));
                }
            }
        }
        bad
    }
}

/// The biome's kebab name (`outback-dirt`).
fn biome_name(b: Biome) -> String {
    serde_json::to_value(b)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// Placed footprints, bucketed.
struct Taken {
    cell: f64,
    x0: f64,
    z0: f64,
    cols: usize,
    rows: usize,
    grid: Vec<Vec<(f64, f64, f64)>>,
}

impl Taken {
    fn new(x0: f64, z0: f64, w: f64, h: f64) -> Self {
        let cell = 16.0;
        let (cols, rows) = (
            libm::ceil(w / cell) as usize + 1,
            libm::ceil(h / cell) as usize + 1,
        );
        Self {
            cell,
            x0,
            z0,
            cols,
            rows,
            grid: vec![Vec::new(); cols * rows],
        }
    }

    fn at(&self, x: f64, z: f64) -> (usize, usize) {
        (
            ((libm::floor((x - self.x0) / self.cell)).max(0.0) as usize).min(self.cols - 1),
            ((libm::floor((z - self.z0) / self.cell)).max(0.0) as usize).min(self.rows - 1),
        )
    }

    fn add(&mut self, x: f64, z: f64, r: f64) {
        let (c, rr) = self.at(x, z);
        self.grid[rr * self.cols + c].push((x, z, r));
    }

    /// Big pieces (houses, domes) reach up to this far, m: the search looks this far out.
    const MAX_REACH_M: f64 = 40.0;

    fn clash(&self, x: f64, z: f64, r: f64) -> bool {
        let (c, rr) = self.at(x, z);
        let span = libm::ceil((r + Self::MAX_REACH_M) / self.cell) as usize;
        (rr.saturating_sub(span)..=(rr + span).min(self.rows - 1)).any(|row| {
            (c.saturating_sub(span)..=(c + span).min(self.cols - 1)).any(|col| {
                self.grid[row * self.cols + col]
                    .iter()
                    .any(|&(px, pz, pr)| libm::hypot(x - px, z - pz) < r + pr + 0.15)
            })
        })
    }
}

/// Places the lap's crashables on `map` (after its dressing and scatter), from `rng`. `biome_at(i)`: the biome that
/// rules route point `i`. Returns how many.
pub fn place(
    map: &mut Map,
    rng: &mut Rng,
    data: &CrashData,
    biome_at: &dyn Fn(usize) -> Biome,
    registry: &Registry,
) -> usize {
    let n = map.route.points.len();
    if n < 16 || data.kits.is_empty() {
        return 0;
    }
    let pts: Vec<(f64, f64)> = map
        .route
        .points
        .iter()
        .map(|q| (f64::from(q.x) / 1000.0, f64::from(q.z) / 1000.0))
        .collect();
    let half = f64::from(map.route.points[0].width) / 2000.0;
    let (s, total) = crate::assemble::arc_lengths(&pts);
    let index_at = |v: f64| {
        let v = v.rem_euclid(total);
        s.iter().position(|&x| x >= v).unwrap_or(n - 1)
    };
    // Stretches of the lap nothing goes on: the start corridor and every set piece, jump, loop and fork, with margins.
    let mut keep_out: Vec<(f64, f64)> = Vec::new();
    {
        let st = map.route.start;
        let front = s[(st.at as usize).min(n - 1)];
        keep_out.push((front - f64::from(st.length) / 1000.0 - 20.0, front + 20.0));
        let nearest = |x: i32, z: i32| {
            let (x, z) = (f64::from(x) / 1000.0, f64::from(z) / 1000.0);
            (0..n)
                .min_by(|&a, &b| {
                    libm::hypot(pts[a].0 - x, pts[a].1 - z)
                        .total_cmp(&libm::hypot(pts[b].0 - x, pts[b].1 - z))
                })
                .unwrap_or(0)
        };
        for f in &map.features {
            let span = match f.kind {
                FeatureKind::Jump => {
                    let at = s[nearest(f.pose.x, f.pose.z)];
                    Some((at - 20.0, at + 120.0))
                }
                FeatureKind::SetPiece => jj_map::setpiece::GapLeap::of(f).map(|d| {
                    (
                        s[(d.from as usize).min(n - 1)] - 30.0,
                        s[(d.to as usize).min(n - 1)] + 30.0,
                    )
                }),
                FeatureKind::Fork => jj_map::fork::Fork::of(f).map(|d| {
                    (
                        s[(d.from as usize).min(n - 1)] - 15.0,
                        s[(d.to as usize).min(n - 1)] + 15.0,
                    )
                }),
                FeatureKind::Loop => jj_map::looping::LoopDesign::of(f)
                    .map(|d| (s[d.entry.min(n - 1)] - 110.0, s[d.exit.min(n - 1)] + 40.0)),
                FeatureKind::Bridge => jj_map::bridge::BridgeDesign::of(f).map(|d| {
                    let (a, b) = (
                        s[(d.upper.from as usize).min(n - 1)],
                        s[(d.upper.to as usize).min(n - 1)],
                    );
                    (a.min(b) - 40.0, a.max(b) + 40.0)
                }),
                _ => None,
            };
            keep_out.extend(span);
            // A bridge's lower road passes under the deck: keep off it too.
            if let Some(d) = jj_map::bridge::BridgeDesign::of(f) {
                let (a, b) = (
                    s[(d.lower.from as usize).min(n - 1)],
                    s[(d.lower.to as usize).min(n - 1)],
                );
                keep_out.push((a.min(b) - 40.0, a.max(b) + 40.0));
            }
        }
    }
    let kept_out = |v: f64| {
        let v = v.rem_euclid(total);
        keep_out.iter().any(|&(a, b)| {
            (v >= a && v <= b)
                || (v + total >= a && v + total <= b)
                || (v - total >= a && v - total <= b)
        })
    };
    let b = map.header.bounds;
    let (x0, z0) = (f64::from(b.min_x) / 1000.0, f64::from(b.min_z) / 1000.0);
    let (w, h) = (
        f64::from(b.max_x - b.min_x) / 1000.0,
        f64::from(b.max_z - b.min_z) / 1000.0,
    );
    let road = RoadIndex::new(pts.clone(), x0, z0, w, h);
    let mut taken = Taken::new(x0, z0, w, h);
    let reach_of = |id: &str, params: &jj_map::Params| {
        registry
            .get(id)
            .and_then(|k| k.footprint(params))
            .map(|fp| reach_m(&fp))
    };
    for d in &map.dressing {
        let r = reach_of(&d.kit_piece, &d.params).unwrap_or(0.5);
        taken.add(
            f64::from(d.pose.x) / 1000.0,
            f64::from(d.pose.z) / 1000.0,
            r,
        );
    }
    for p in &map.props {
        let r = reach_of(&p.kit_piece, &p.params).unwrap_or(0.5);
        taken.add(
            f64::from(p.pose.x) / 1000.0,
            f64::from(p.pose.z) / 1000.0,
            r,
        );
    }
    let tangent = |i: usize| {
        let (a, c) = (pts[(i + n - 1) % n], pts[(i + 1) % n]);
        let l = libm::hypot(c.0 - a.0, c.1 - a.1).max(1e-9);
        ((c.0 - a.0) / l, (c.1 - a.1) / l)
    };
    let kits_at = |i: usize| data.kits.get(&biome_name(biome_at(i)));
    let mut placed: Vec<Prop> = Vec::new();
    // One piece `off` m past the road edge on `side` (+1 the right of travel) at arc length `at`; false if refused.
    let mut put =
        |id: &str, at: f64, side: f64, off: f64, yaw_draw: u64, taken: &mut Taken| -> bool {
            if kept_out(at) {
                return false;
            }
            let params = jj_map::Params::new();
            let Some(reach) = reach_of(id, &params) else {
                return false;
            };
            let i = index_at(at);
            let (tx, tz) = tangent(i);
            let (nx, nz) = (-tz, tx);
            let lateral = side * (half + off + reach);
            let (cx, cz) = (pts[i].0 + nx * lateral, pts[i].1 + nz * lateral);
            if cx < x0 + reach + 1.0
                || cz < z0 + reach + 1.0
                || cx > x0 + w - reach - 1.0
                || cz > z0 + h - reach - 1.0
            {
                return false;
            }
            let (near, _) = road.nearest((cx, cz));
            if near - half - reach < data.min_clear_m - 1e-6 || taken.clash(cx, cz, reach) {
                return false;
            }
            taken.add(cx, cz, reach);
            let ground = ground_height_m(
                &map.terrain,
                libm::round(cx * 1000.0) / 1000.0,
                libm::round(cz * 1000.0) / 1000.0,
            );
            placed.push(Prop {
                kit_piece: id.into(),
                pose: Pose {
                    x: libm::round(cx * 1000.0) as i32,
                    y: libm::round(ground * 1000.0) as i32,
                    z: libm::round(cz * 1000.0) as i32,
                    yaw: (yaw_draw % 36_000) as i32,
                },
                params,
            });
            true
        };
    let pick = |list: &[String], u: f64| -> Option<String> {
        if list.is_empty() {
            None
        } else {
            Some(list[((u * list.len() as f64) as usize).min(list.len() - 1)].clone())
        }
    };
    // Corner stacks: on the outside at the exit and at the apex.
    let corners = crate::biome::wayfinding::corners(&pts);
    let (share, apex_share) = (data.corner_share, data.apex_share);
    for c in &corners {
        let (u, apex_u) = (rng.unit(), rng.unit());
        let outside = if c.left { 1.0 } else { -1.0 };
        let mid = (s[c.from] + s[c.to.min(n - 1)]) / 2.0;
        let exit = s[c.to.min(n - 1)];
        for (want, at) in [
            (u < share, exit + rng.range(-6.0, 10.0)),
            (apex_u < apex_share, mid + rng.range(-4.0, 4.0)),
        ] {
            let count = libm::round(rng.range(data.corner_items[0], data.corner_items[1])) as usize;
            let spacing = rng.range(data.corner_spacing_m[0], data.corner_spacing_m[1]);
            let off = rng.range(data.corner_offset_m[0], data.corner_offset_m[1]);
            let kind_u = rng.unit();
            if !want {
                continue;
            }
            let Some(kits) = kits_at(index_at(at)) else {
                continue;
            };
            let Some(kind) = pick(&kits.stacks, kind_u) else {
                continue;
            };
            for k in 0..count {
                // A stack two deep when it's long: the second row a step further out.
                let row = if count > 4 && k % 2 == 1 { 0.9 } else { 0.0 };
                let mix = rng.unit();
                let id = if mix < 0.2 {
                    pick(&kits.stacks, rng.unit()).unwrap_or_else(|| kind.clone())
                } else {
                    kind.clone()
                };
                let along = at + (k as f64 - (count as f64 - 1.0) / 2.0) * spacing;
                put(&id, along, outside, off + row, rng.next_u64(), &mut taken);
            }
        }
    }
    // Roadworks: runs along an edge, anywhere on the lap the keep-outs allow.
    let want = data.roadworks_per_km * total / 1000.0;
    let runs = libm::floor(want) as usize + usize::from(rng.unit() < want - libm::floor(want));
    for _ in 0..runs {
        let at = rng.range(0.0, total);
        let side = if rng.unit() < 0.5 { -1.0 } else { 1.0 };
        let count =
            libm::round(rng.range(data.roadworks_items[0], data.roadworks_items[1])) as usize;
        let spacing = rng.range(data.roadworks_spacing_m[0], data.roadworks_spacing_m[1]);
        let off = rng.range(data.roadworks_offset_m[0], data.roadworks_offset_m[1]);
        let kind_u = rng.unit();
        let Some(kits) = kits_at(index_at(at)) else {
            continue;
        };
        let Some(kind) = pick(&kits.roadworks, kind_u) else {
            continue;
        };
        for k in 0..count {
            put(
                &kind,
                at + k as f64 * spacing,
                side,
                off,
                rng.next_u64(),
                &mut taken,
            );
        }
    }
    let count = placed.len();
    map.props.extend(placed);
    map.props.sort();
    count
}
