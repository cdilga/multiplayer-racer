use std::collections::HashMap;

use libm::sqrtf;
use rapier3d::prelude::Vector;
use serde::Serialize;

use crate::Course;

type Point = [f32; 3];
type Ring = [Point; 4];
const CELL: f32 = 8.0;
const VERGE: f32 = 2.2;

#[derive(Serialize)]
pub struct RoadPath {
    pub rings: Vec<Ring>,
    pub centers: Vec<Point>,
    pub dirt: bool,
}

#[derive(Default)]
pub struct Road {
    pub paths: Vec<RoadPath>,
    cells: HashMap<(i32, i32), Vec<Triangle>>,
}

#[derive(Clone, Copy)]
struct Triangle {
    p: [Point; 3],
    edge: usize,
    paved: bool,
    center: [Point; 2],
}

#[derive(Default)]
pub struct Surface {
    pub height: f32,
    pub edge: Option<usize>,
    pub dirt: bool,
}

impl Road {
    pub fn build(course: &Course) -> Self {
        let mut road = Self::default();
        let n = course.nodes.len();
        let mut tangents = vec![[0.0; 2]; n];
        let mut widths = vec![0.0f32; n];
        for &(a, b, _, w) in &course.edges {
            let dir = unit([
                course.nodes[b][0] - course.nodes[a][0],
                course.nodes[b][1] - course.nodes[a][1],
            ]);
            for node in [a, b] {
                tangents[node][0] += dir[0];
                tangents[node][1] += dir[1];
                widths[node] = widths[node].max(w);
            }
        }
        // The launch approach begins parallel to its straight ramp.
        tangents[0] = [0.0, 1.0];
        for (edge, &(a, b, ref kind, width)) in course.edges.iter().enumerate() {
            let [ax, az] = course.nodes[a];
            let [bx, bz] = course.nodes[b];
            let length = sqrtf((bx - ax).powi(2) + (bz - az).powi(2));
            let segments = (length / 0.65).ceil() as usize;
            let dirs = [unit(tangents[a]), unit(tangents[b])];
            let path = |t: f32| {
                let u = t * t;
                let v = u * t;
                let h = [
                    2.0 * v - 3.0 * u + 1.0,
                    v - 2.0 * u + t,
                    -2.0 * v + 3.0 * u,
                    v - u,
                ];
                let d = [
                    6.0 * u - 6.0 * t,
                    3.0 * u - 4.0 * t + 1.0,
                    -6.0 * u + 6.0 * t,
                    3.0 * u - 2.0 * t,
                ];
                let eval = |c: [f32; 4], p: f32, q: f32, k: usize| {
                    c[0] * p + c[1] * dirs[0][k] * length + c[2] * q + c[3] * dirs[1][k] * length
                };
                (
                    [eval(h, ax, bx, 0), eval(h, az, bz, 1)],
                    unit([eval(d, ax, bx, 0), eval(d, az, bz, 1)]),
                )
            };
            let ramp = &course.ramp;
            let mut ts: Vec<_> = (0..=segments)
                .map(|s| (s as f32 / segments as f32, false))
                .collect();
            if edge == 0 {
                for z in [ramp.start, ramp.lip] {
                    let (mut lo, mut hi) = (0.0, 1.0);
                    for _ in 0..20 {
                        let t = (lo + hi) * 0.5;
                        if path(t).0[1] < z {
                            lo = t;
                        } else {
                            hi = t;
                        }
                    }
                    ts.push((hi, false));
                    if z == ramp.lip {
                        ts.push((hi, true));
                    }
                }
                ts.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
            }
            let h = |node| course.elevations.get(node).copied().unwrap_or(0.0);
            let mut rings = Vec::with_capacity(ts.len());
            let mut centers = Vec::with_capacity(ts.len());
            for (t, drop) in ts {
                let ([x, z], [dx, dz]) = path(t);
                let smooth = |v: f32| {
                    let v = v.clamp(0.0, 1.0);
                    v * v * (3.0 - 2.0 * v)
                };
                let rise = h(a) + (h(b) - h(a)) * smooth(t);
                let z_to_lip = (z - ramp.start) / (ramp.lip - ramp.start);
                let on_ramp = edge == 0 && !drop && (0.0..=1.00001).contains(&z_to_lip);
                let y = rise
                    + if on_ramp {
                        ramp.height * z_to_lip.powi(2)
                    } else {
                        0.0
                    };
                let corner = dirs[0][1] * dirs[1][0] - dirs[0][0] * dirs[1][1];
                let bank = if edge == 0 {
                    0.0
                } else {
                    corner * 0.13 * 4.0 * t * (1.0 - t)
                };
                let w = if on_ramp {
                    ramp.half_width + (width - ramp.half_width) * (1.0 - z_to_lip.min(1.0))
                } else {
                    width
                        + (widths[a] - width) * (1.0 - smooth(t * 6.0))
                        + (widths[b] - width) * smooth((t - 0.84) * 6.25)
                };
                let outer = if on_ramp { 0.03 } else { VERGE };
                let at = |offset: f32, y| [x + dz * offset, y, z - dx * offset];
                rings.push([
                    at(-w - outer, 0.0),
                    at(-w, y - bank * w),
                    at(w, y + bank * w),
                    at(w + outer, 0.0),
                ]);
                centers.push([x, y, z]);
            }
            for (i, pair) in rings.windows(2).enumerate() {
                for lane in 0..3 {
                    let a = pair[0][lane];
                    let b = pair[0][lane + 1];
                    let c = pair[1][lane];
                    let d = pair[1][lane + 1];
                    for p in [[a, c, b], [b, c, d]] {
                        road.add(Triangle {
                            p,
                            edge,
                            paved: lane == 1,
                            center: [centers[i], centers[i + 1]],
                        });
                    }
                }
            }
            road.paths.push(RoadPath {
                rings,
                centers,
                dirt: kind == "shortcut",
            });
        }
        road
    }

    /// The drawn triangles, for the collider.
    pub fn mesh(&self) -> (Vec<Vector>, Vec<[u32; 3]>) {
        let (mut vertices, mut indices) = (Vec::new(), Vec::new());
        for path in &self.paths {
            let base = vertices.len() as u32;
            vertices.extend(path.rings.iter().flatten().map(|&p| Vector::from_array(p)));
            for i in 0..path.rings.len() as u32 - 1 {
                for lane in 0..3 {
                    let a = base + i * 4 + lane;
                    indices.push([a, a + 4, a + 1]);
                    indices.push([a + 1, a + 4, a + 5]);
                }
            }
        }
        (vertices, indices)
    }

    fn add(&mut self, triangle: Triangle) {
        let [a, b, c] = triangle.p;
        let left = cell(a[0].min(b[0]).min(c[0]));
        let right = cell(a[0].max(b[0]).max(c[0]));
        let near = cell(a[2].min(b[2]).min(c[2]));
        let far = cell(a[2].max(b[2]).max(c[2]));
        for x in left..=right {
            for z in near..=far {
                self.cells.entry((x, z)).or_default().push(triangle);
            }
        }
    }

    pub fn surface(&self, x: f32, z: f32) -> Surface {
        let mut result = Surface::default();
        let mut closest = f32::INFINITY;
        for tri in self.cells.get(&(cell(x), cell(z))).into_iter().flatten() {
            let [a, b, c] = tri.p;
            let (px, pz) = (x - a[0], z - a[2]);
            let (bx, bz) = (b[0] - a[0], b[2] - a[2]);
            let (cx, cz) = (c[0] - a[0], c[2] - a[2]);
            let det = bx * cz - bz * cx;
            if det.abs() < 0.00001 {
                continue;
            }
            let v = (px * cz - pz * cx) / det;
            let w = (bx * pz - bz * px) / det;
            if v < 0.0 || w < 0.0 || v + w > 1.00001 {
                continue;
            }
            result.height = result
                .height
                .max(a[1] + v * (b[1] - a[1]) + w * (c[1] - a[1]));
            if tri.paved {
                let d = nearest_center(x, z, tri.center).2;
                if d < closest {
                    closest = d;
                    result.edge = Some(tri.edge);
                    result.dirt = self.paths[tri.edge].dirt;
                }
            }
        }
        result
    }

    pub fn target(&self, x: f32, z: f32, edge: usize, ahead: f32) -> ([f32; 2], f32) {
        let points = &self.paths[edge].centers;
        let (at, (cx, cz, _)) = points
            .windows(2)
            .enumerate()
            .map(|(i, w)| (i, nearest_center(x, z, [w[0], w[1]])))
            .min_by(|a, b| a.1.2.total_cmp(&b.1.2))
            .expect("road centers");
        let mut remaining = ahead;
        let mut p = [cx, cz];
        for &[nx, _, nz] in &points[at + 1..] {
            let d = sqrtf((nx - p[0]).powi(2) + (nz - p[1]).powi(2));
            if d > remaining {
                return (
                    [
                        p[0] + (nx - p[0]) * remaining / d,
                        p[1] + (nz - p[1]) * remaining / d,
                    ],
                    0.0,
                );
            }
            remaining -= d;
            p = [nx, nz];
        }
        (p, remaining)
    }
}

fn nearest_center(x: f32, z: f32, [a, b]: [Point; 2]) -> (f32, f32, f32) {
    let (dx, dz) = (b[0] - a[0], b[2] - a[2]);
    let u =
        (((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz).max(0.00001)).clamp(0.0, 1.0);
    let (px, pz) = (a[0] + u * dx, a[2] + u * dz);
    (px, pz, (x - px).powi(2) + (z - pz).powi(2))
}

fn unit([x, z]: [f32; 2]) -> [f32; 2] {
    let l = sqrtf(x * x + z * z).max(0.001);
    [x / l, z / l]
}

fn cell(x: f32) -> i32 {
    (x / CELL).floor() as i32
}
