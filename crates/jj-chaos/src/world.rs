//! Everything standing around the course, as physical pieces. A piece rests as a fixed body until something hits it
//! hard enough, then it is an ordinary rigid body for the rest of the round: nothing is ever removed or expired.

use libm::{atan2f, cosf, sinf, sqrtf};
use serde::Serialize;

use crate::Course;
use crate::road::Road;

pub const BOX: u8 = 0;
pub const CYL: u8 = 1;
pub const BALL: u8 = 2;

/// A drawn primitive, relative to its piece. `d` is its full width, height and depth.
#[derive(Clone, Serialize)]
pub struct Vis {
    pub s: u8,
    pub p: [f32; 3],
    pub r: [f32; 3],
    pub d: [f32; 3],
    pub c: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<&'static str>,
}

#[derive(Clone, Copy)]
pub enum Shape {
    Box([f32; 3]),
    /// Half height and radius, along the piece's y axis.
    Cylinder(f32, f32),
}

#[derive(Clone, Serialize)]
pub struct Piece {
    pub p: [f32; 3],
    pub q: [f32; 4],
    pub vis: Vec<Vis>,
    #[serde(skip)]
    pub shape: Shape,
    #[serde(skip)]
    pub mass: f32,
    /// Closing speed (m/s) that knocks it loose.
    #[serde(skip)]
    pub tough: f32,
    /// What holds it up, and how many of those must give way before it falls.
    #[serde(skip)]
    pub supports: Vec<usize>,
    #[serde(skip)]
    pub need: u8,
}

fn vis(s: u8, p: [f32; 3], d: [f32; 3], c: u32) -> Vis {
    Vis {
        s,
        p,
        r: [0.0; 3],
        d,
        c,
        label: None,
    }
}

/// Quaternion for a rotation about y, then about the body's own x.
fn yaw_pitch(yaw: f32, pitch: f32) -> [f32; 4] {
    let (sy, cy) = (sinf(yaw * 0.5), cosf(yaw * 0.5));
    let (sx, cx) = (sinf(pitch * 0.5), cosf(pitch * 0.5));
    [cy * sx, sy * cx, -sy * sx, cy * cx]
}

struct Builder<'a> {
    pieces: Vec<Piece>,
    road: &'a Road,
}

impl Builder<'_> {
    #[allow(clippy::too_many_arguments)]
    fn push(
        &mut self,
        p: [f32; 3],
        q: [f32; 4],
        shape: Shape,
        mass: f32,
        tough: f32,
        vis: Vec<Vis>,
    ) -> usize {
        self.pieces.push(Piece {
            p,
            q,
            vis,
            shape,
            mass,
            tough,
            supports: Vec::new(),
            need: 1,
        });
        self.pieces.len() - 1
    }

    fn rests(&mut self, piece: usize, on: &[usize], need: u8) {
        self.pieces[piece].supports = on.to_vec();
        self.pieces[piece].need = need;
    }

    fn slab(&mut self, p: [f32; 3], yaw: f32, d: [f32; 3], mass: f32, tough: f32, c: u32) -> usize {
        self.push(
            p,
            yaw_pitch(yaw, 0.0),
            Shape::Box([d[0] * 0.5, d[1] * 0.5, d[2] * 0.5]),
            mass,
            tough,
            vec![vis(BOX, [0.0; 3], d, c)],
        )
    }

    fn floor(&self, x: f32, z: f32) -> f32 {
        self.road.surface(x, z).height
    }

    fn crate_box(&mut self, x: f32, z: f32, size: f32) {
        let y = self.floor(x, z);
        let body = |b: &mut Self, at: [f32; 3], s: f32, yaw: f32| {
            b.push(
                at,
                yaw_pitch(yaw, 0.0),
                Shape::Box([s * 0.5; 3]),
                28.0,
                2.0,
                vec![
                    vis(BOX, [0.0; 3], [s, s, s], 0xa8_6138),
                    vis(
                        BOX,
                        [0.0, s * 0.33, 0.0],
                        [s * 1.04, s * 0.1, s * 1.04],
                        0x62_402e,
                    ),
                    vis(
                        BOX,
                        [0.0, -s * 0.33, 0.0],
                        [s * 1.04, s * 0.1, s * 1.04],
                        0x62_402e,
                    ),
                ],
            )
        };
        let s = size * 0.8;
        let a = body(self, [x - s * 0.52, y + s * 0.5, z], s, 0.1);
        let b = body(self, [x + s * 0.52, y + s * 0.5, z], s, -0.12);
        let c = body(self, [x, y + s * 1.51, z], s, 0.35);
        self.rests(c, &[a, b], 1);
    }

    /// A corrugated tank or a round hay bale: both roll.
    fn drum(&mut self, x: f32, z: f32, size: f32, hay: bool) {
        let y = self.floor(x, z);
        let r = size * 0.56;
        if hay {
            let q = [
                0.0,
                0.0,
                core::f32::consts::FRAC_1_SQRT_2,
                core::f32::consts::FRAC_1_SQRT_2,
            ];
            self.push(
                [x, y + r, z],
                q,
                Shape::Cylinder(size * 0.55, r),
                45.0,
                3.0,
                vec![
                    vis(CYL, [0.0; 3], [r * 2.0, size * 1.1, r * 2.0], 0xd1_a74c),
                    vis(
                        CYL,
                        [0.0, 0.0, 0.0],
                        [r * 1.2, size * 1.12, r * 1.2],
                        0xb9_8d38,
                    ),
                ],
            );
        } else {
            let mut v = vec![vis(CYL, [0.0; 3], [r * 2.0, size, r * 2.0], 0x62_8a7e)];
            for dy in [-0.33, 0.33] {
                v.push(vis(
                    CYL,
                    [0.0, dy * size, 0.0],
                    [r * 2.06, size * 0.11, r * 2.06],
                    0xcd_a775,
                ));
            }
            self.push(
                [x, y + size * 0.5, z],
                [0.0, 0.0, 0.0, 1.0],
                Shape::Cylinder(size * 0.5, r),
                60.0,
                3.0,
                v,
            );
        }
    }

    /// Posts and rails that burst apart when hit hard and turn you back when brushed.
    fn barrier(&mut self, [ax, az, bx, bz]: [f32; 4]) {
        let (dx, dz) = (bx - ax, bz - az);
        let len = sqrtf(dx * dx + dz * dz);
        let yaw = atan2f(dx, dz);
        let n = (len / 2.6).ceil() as usize;
        let step = len / n as f32;
        for i in 0..n {
            let t = (i as f32 + 0.5) / n as f32;
            let (x, z) = (ax + dx * t, az + dz * t);
            let y = self.floor(x, z);
            let half = step * 0.5 - 0.03;
            self.push(
                [x, y + 0.45, z],
                yaw_pitch(yaw, 0.0),
                Shape::Box([0.11, 0.45, half]),
                55.0,
                11.0,
                vec![
                    vis(BOX, [0.0, 0.19, 0.0], [0.16, 0.26, step - 0.06], 0xbd_b6a0),
                    vis(BOX, [0.0, 0.33, 0.0], [0.22, 0.06, step - 0.06], 0xe0_d3b5),
                    vis(
                        BOX,
                        [0.0, -0.12, -half + 0.12],
                        [0.18, 0.66, 0.18],
                        0x73_665b,
                    ),
                    vis(
                        BOX,
                        [0.0, -0.12, half - 0.12],
                        [0.18, 0.66, 0.18],
                        0x73_665b,
                    ),
                ],
            );
        }
    }

    /// Weatherboard panels, a gable roof in slabs, windows, and a verandah on posts facing the road (-z).
    fn building(&mut self, bx: f32, bz: f32, w: f32, h: f32, d: f32, kind: &'static str) {
        let (paint, trim) = match kind {
            "pub" => (0xd5_a072, 0x76_3a33),
            "servo" => (0xee_e2bf, 0x25_675f),
            "shed" => (0x9a_a39c, 0x8a_4b37),
            _ => (0xb9_8a61, 0x65_514c),
        };
        let y0 = self.floor(bx, bz - d * 0.5).max(0.0);
        let low = h * 0.52;
        let high = h - low;
        let cols = (w / 2.3).round().max(2.0) as usize;
        let cw = w / cols as f32;
        let rows = (d / 2.6).round().max(2.0) as usize;
        let rd = d / rows as f32;
        let mut tops = [Vec::new(), Vec::new()];
        for (face, side) in [-1.0f32, 1.0].into_iter().enumerate() {
            let z = bz + side * (d * 0.5 - 0.16);
            for i in 0..cols {
                let x = bx - w * 0.5 + cw * (i as f32 + 0.5);
                let under = self.slab(
                    [x, y0 + low * 0.5, z],
                    0.0,
                    [cw - 0.03, low, 0.3],
                    42.0,
                    6.0,
                    paint,
                );
                let over = self.slab(
                    [x, y0 + low + high * 0.5, z],
                    0.0,
                    [cw - 0.03, high - 0.02, 0.3],
                    32.0,
                    7.0,
                    paint,
                );
                self.rests(over, &[under], 1);
                tops[face].push(over);
                let face_z = side * 0.17;
                if face == 0 && i == cols / 2 {
                    self.pieces[under].vis.push(vis(
                        BOX,
                        [0.0, -low * 0.08, face_z],
                        [cw * 0.62, low * 0.82, 0.08],
                        0x4c_372b,
                    ));
                } else {
                    self.pieces[under].vis.push(vis(
                        BOX,
                        [0.0, low * 0.08, face_z],
                        [cw * 0.66, low * 0.5, 0.07],
                        0xf0_e0c0,
                    ));
                    self.pieces[under].vis.push(vis(
                        BOX,
                        [0.0, low * 0.08, face_z * 1.2],
                        [cw * 0.54, low * 0.4, 0.07],
                        0x2c_3b44,
                    ));
                }
            }
        }
        for side in [-1.0f32, 1.0] {
            let x = bx + side * (w * 0.5 - 0.16);
            for i in 0..rows {
                let z = bz - d * 0.5 + rd * (i as f32 + 0.5);
                let len = if i == 0 || i == rows - 1 {
                    rd - 0.34
                } else {
                    rd - 0.03
                };
                let z = z + if i == 0 {
                    0.155
                } else if i == rows - 1 {
                    -0.155
                } else {
                    0.0
                };
                let under = self.slab(
                    [x, y0 + low * 0.5, z],
                    0.0,
                    [0.3, low, len],
                    42.0,
                    6.0,
                    paint,
                );
                let over = self.slab(
                    [x, y0 + low + high * 0.5, z],
                    0.0,
                    [0.3, high - 0.02, len],
                    32.0,
                    7.0,
                    paint,
                );
                self.rests(over, &[under], 1);
            }
        }
        let rise = (d * 0.22).min(2.2);
        let slope = sqrtf((d * 0.5 + 0.45).powi(2) + rise * rise);
        let tilt = atan2f(rise, d * 0.5 + 0.45);
        for (face, side) in [-1.0f32, 1.0].into_iter().enumerate() {
            for (i, &on) in tops[face].clone().iter().enumerate() {
                let x = bx - w * 0.5 + cw * (i as f32 + 0.5);
                let roof = self.push(
                    [x, y0 + h + rise * 0.5 + 0.12, bz + side * (d * 0.25 + 0.22)],
                    yaw_pitch(0.0, side * tilt),
                    Shape::Box([cw * 0.5 - 0.01, 0.07, slope * 0.5 - 0.02]),
                    28.0,
                    6.0,
                    vec![
                        vis(BOX, [0.0; 3], [cw - 0.02, 0.14, slope - 0.04], trim),
                        vis(
                            BOX,
                            [-cw * 0.25, 0.09, 0.0],
                            [0.1, 0.06, slope - 0.1],
                            0xc9_c3b4,
                        ),
                        vis(
                            BOX,
                            [cw * 0.25, 0.09, 0.0],
                            [0.1, 0.06, slope - 0.1],
                            0xc9_c3b4,
                        ),
                    ],
                );
                self.rests(roof, &[on], 1);
            }
        }
        if kind == "shed" {
            return;
        }
        // Verandah.
        let front = bz - d * 0.5;
        let reach = 2.6;
        let porch = low + 0.35;
        let bays = (w / 3.4).round().max(2.0) as usize;
        let bay = w / bays as f32;
        let posts: Vec<_> = (0..=bays)
            .map(|i| {
                let x = bx - w * 0.5 + bay * i as f32;
                self.slab(
                    [x, y0 + porch * 0.5, front - reach + 0.15],
                    0.0,
                    [0.2, porch, 0.2],
                    14.0,
                    2.0,
                    0x4c_372b,
                )
            })
            .collect();
        for i in 0..bays {
            let x = bx - w * 0.5 + bay * (i as f32 + 0.5);
            let top = self.push(
                [x, y0 + porch + 0.08, front - reach * 0.5 - 0.01],
                yaw_pitch(0.0, -0.06),
                Shape::Box([bay * 0.5 - 0.01, 0.07, reach * 0.5 - 0.02]),
                35.0,
                5.0,
                vec![
                    vis(BOX, [0.0; 3], [bay - 0.02, 0.14, reach - 0.04], trim),
                    vis(
                        BOX,
                        [0.0, -0.14, -reach * 0.5 + 0.1],
                        [bay - 0.02, 0.2, 0.08],
                        0xee_e2bf,
                    ),
                ],
            );
            self.rests(top, &[posts[i], posts[i + 1]], 1);
        }
        let words = match kind {
            "pub" => Some("COPPER CREEK PUB"),
            "servo" => Some("CREEK SERVO"),
            "shop" => Some("MILK BAR"),
            _ => None,
        };
        if let Some(words) = words {
            let mut v = vis(BOX, [0.0; 3], [w * 0.72, w * 0.72 / 5.0, 0.16], trim);
            v.label = Some(words);
            let height = v.d[1];
            let sign = self.push(
                [bx, y0 + h + rise + height * 0.5, front + 0.3],
                [0.0, 0.0, 0.0, 1.0],
                Shape::Box([w * 0.36, height * 0.5, 0.08]),
                30.0,
                4.0,
                vec![v],
            );
            let on = tops[0].clone();
            self.rests(sign, &on, 1);
        }
    }

    fn tree(&mut self, x: f32, z: f32, h: f32, turn: f32) {
        let y = self.floor(x, z);
        let girth = 0.09 + h * 0.028;
        let stump = 0.55;
        self.push(
            [x, y + stump * 0.5, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Cylinder(stump * 0.5, girth * 1.15),
            0.0,
            f32::INFINITY,
            vec![vis(
                CYL,
                [0.0; 3],
                [girth * 2.3, stump, girth * 2.3],
                0x6b_5844,
            )],
        );
        let trunk = h * 0.68;
        let centre = stump + trunk * 0.5;
        let mut v = vec![vis(
            CYL,
            [0.0; 3],
            [girth * 1.9, trunk, girth * 1.9],
            0x8a_7760,
        )];
        for k in 0..3 {
            let a = turn + k as f32 * 2.1;
            v.push(vis(
                BALL,
                [
                    cosf(a) * h * 0.17,
                    trunk * 0.5 + h * (0.02 + 0.08 * k as f32),
                    sinf(a) * h * 0.17,
                ],
                [h * 0.5, h * 0.29, h * 0.47],
                if k == 0 { 0x56_6448 } else { 0x6e_7950 },
            ));
        }
        self.push(
            [x, y + centre, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Cylinder(trunk * 0.5, girth),
            30.0 + h * 14.0,
            5.0 + h,
            v,
        );
    }

    fn sign(&mut self, x: f32, z: f32, yaw: f32, words: &'static str, width: f32) {
        let y = self.floor(x, z);
        let mut board = vis(BOX, [0.0, 0.75, 0.0], [width, width / 4.0, 0.1], 0x29_4c45);
        board.label = Some(words);
        self.push(
            [x, y + 1.35, z],
            yaw_pitch(yaw, 0.0),
            Shape::Box([width * 0.5, 1.33, 0.09]),
            22.0,
            2.0,
            vec![
                board,
                vis(
                    BOX,
                    [-width * 0.33, -0.45, 0.0],
                    [0.13, 1.8, 0.13],
                    0x4e_3c30,
                ),
                vis(
                    BOX,
                    [width * 0.33, -0.45, 0.0],
                    [0.13, 1.8, 0.13],
                    0x4e_3c30,
                ),
            ],
        );
    }

    fn letterbox(&mut self, x: f32, z: f32) {
        let y = self.floor(x, z);
        self.push(
            [x, y + 0.6, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Box([0.22, 0.58, 0.3]),
            14.0,
            1.0,
            vec![
                vis(BOX, [0.0, -0.2, 0.0], [0.14, 0.76, 0.14], 0x4e_3c30),
                vis(BOX, [0.0, 0.34, 0.0], [0.42, 0.34, 0.6], 0xa4_4631),
                vis(BOX, [0.24, 0.5, 0.1], [0.04, 0.28, 0.1], 0xf0_d26a),
            ],
        );
    }

    fn wheelie_bin(&mut self, x: f32, z: f32, paint: u32) {
        let y = self.floor(x, z);
        self.push(
            [x, y + 0.6, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Box([0.34, 0.58, 0.38]),
            18.0,
            1.0,
            vec![
                vis(BOX, [0.0, -0.04, 0.0], [0.66, 1.05, 0.72], 0x3c_423c),
                vis(BOX, [0.0, 0.52, 0.0], [0.72, 0.13, 0.78], paint),
            ],
        );
    }

    fn fence(&mut self, ax: f32, az: f32, bx: f32, bz: f32) {
        let (dx, dz) = (bx - ax, bz - az);
        let len = sqrtf(dx * dx + dz * dz);
        let n = (len / 1.8).ceil() as usize;
        let step = len / n as f32;
        let yaw = atan2f(dx, dz);
        for i in 0..n {
            let t = (i as f32 + 0.5) / n as f32;
            let (x, z) = (ax + dx * t, az + dz * t);
            let y = self.floor(x, z);
            let mut v = vec![
                vis(BOX, [0.0, 0.18, 0.0], [0.08, 0.12, step - 0.06], 0xd8_cdb0),
                vis(BOX, [0.0, -0.18, 0.0], [0.08, 0.12, step - 0.06], 0xd8_cdb0),
            ];
            for k in 0..4 {
                let off = step * (k as f32 / 4.0 - 0.375);
                v.push(vis(BOX, [0.06, 0.0, off], [0.07, 1.0, 0.17], 0xf2_e8cf));
            }
            self.push(
                [x, y + 0.51, z],
                yaw_pitch(yaw, 0.0),
                Shape::Box([0.09, 0.5, step * 0.5 - 0.03]),
                16.0,
                1.0,
                v,
            );
        }
    }

    fn pole(&mut self, x: f32, z: f32) {
        let y = self.floor(x, z);
        self.push(
            [x, y + 3.4, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Cylinder(3.38, 0.17),
            140.0,
            8.0,
            vec![
                vis(CYL, [0.0; 3], [0.32, 6.76, 0.32], 0x6b_5844),
                vis(BOX, [0.0, 3.0, 0.0], [1.9, 0.14, 0.14], 0x4e_3c30),
                vis(BOX, [-0.8, 3.15, 0.0], [0.1, 0.18, 0.1], 0xcf_d8d8),
                vis(BOX, [0.8, 3.15, 0.0], [0.1, 0.18, 0.1], 0xcf_d8d8),
            ],
        );
    }

    /// A rainwater tank up on a timber stand: take a leg out and it comes down rolling.
    fn water_tower(&mut self, x: f32, z: f32) {
        let y = self.floor(x, z);
        let legs: Vec<_> = [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)]
            .into_iter()
            .map(|(sx, sz)| {
                self.slab(
                    [x + sx * 1.1, y + 1.7, z + sz * 1.1],
                    0.0,
                    [0.3, 3.4, 0.3],
                    45.0,
                    4.0,
                    0x6b_5844,
                )
            })
            .collect();
        let deck = self.slab(
            [x, y + 3.52, z],
            0.0,
            [3.0, 0.22, 3.0],
            90.0,
            6.0,
            0x7d_684e,
        );
        self.rests(deck, &legs, 1);
        let mut v = vec![vis(CYL, [0.0; 3], [2.9, 2.6, 2.9], 0x9f_b0ac)];
        for dy in [-0.9, 0.0, 0.9] {
            v.push(vis(CYL, [0.0, dy, 0.0], [2.98, 0.14, 2.98], 0x7d_8c8a));
        }
        let tank = self.push(
            [x, y + 4.95, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Cylinder(1.3, 1.45),
            320.0,
            6.0,
            v,
        );
        self.rests(tank, &[deck], 1);
    }

    /// The big pie: every good town has a big something.
    fn big_pie(&mut self, x: f32, z: f32) {
        let y = self.floor(x, z);
        let pole = self.push(
            [x, y + 2.3, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Cylinder(2.3, 0.28),
            160.0,
            5.0,
            vec![vis(CYL, [0.0; 3], [0.56, 4.6, 0.56], 0xd8_cdb0)],
        );
        let mut label = vis(BOX, [0.0, -0.1, -2.02], [3.0, 0.75, 0.1], 0x76_3a33);
        label.label = Some("THE BIG PIE");
        let pie = self.push(
            [x, y + 5.35, z],
            [0.0, 0.0, 0.0, 1.0],
            Shape::Cylinder(0.72, 2.0),
            260.0,
            5.0,
            vec![
                vis(CYL, [0.0, -0.18, 0.0], [3.8, 1.05, 3.8], 0xc9_8f4a),
                vis(BALL, [0.0, 0.32, 0.0], [3.3, 1.0, 3.3], 0xe0_a757),
                vis(CYL, [0.0, 0.3, 0.0], [4.1, 0.2, 4.1], 0xd9_a052),
                vis(BALL, [0.3, 0.84, -0.2], [1.1, 0.34, 0.9], 0xb0_3526),
                label,
            ],
        );
        self.rests(pie, &[pole], 1);
    }

    fn stall(&mut self, x: f32, z: f32, yaw: f32) {
        let y = self.floor(x, z);
        let (sx, cz) = (cosf(yaw), -sinf(yaw));
        let table = self.slab([x, y + 0.5, z], yaw, [2.2, 1.0, 0.9], 30.0, 2.0, 0xa8_6138);
        let mut posts = Vec::new();
        for side in [-1.0, 1.0] {
            posts.push(self.slab(
                [x + sx * side * 1.25, y + 1.2, z + cz * side * 1.25],
                yaw,
                [0.12, 2.4, 0.12],
                8.0,
                1.0,
                0x4e_3c30,
            ));
        }
        let awning = self.slab(
            [x, y + 2.48, z],
            yaw,
            [2.9, 0.12, 1.6],
            14.0,
            2.0,
            0xc3_3f2c,
        );
        self.rests(awning, &posts, 1);
        for k in 0..4 {
            let off = -0.75 + k as f32 * 0.5;
            let melon = self.push(
                [x + sx * off, y + 1.22, z + cz * off],
                [0.0, 0.0, 0.0, 1.0],
                Shape::Cylinder(0.2, 0.22),
                6.0,
                1.0,
                vec![vis(
                    BALL,
                    [0.0; 3],
                    [0.48, 0.44, 0.48],
                    if k % 2 == 0 { 0x4f_7d3a } else { 0xe2_9b2f },
                )],
            );
            self.rests(melon, &[table], 1);
        }
    }
}

pub fn build(course: &Course, road: &Road) -> Vec<Piece> {
    let mut b = Builder {
        pieces: Vec::new(),
        road,
    };
    for &(x, z, size, ref kind) in &course.breakables {
        match kind.as_str() {
            "crate" => b.crate_box(x, z, size),
            "hay" => b.drum(x, z, size, true),
            _ => b.drum(x, z, size, false),
        }
    }
    for &barrier in &course.barriers {
        b.barrier(barrier);
    }
    for &(x, z, w, h, d, ref kind) in &course.buildings {
        let kind = match kind.as_str() {
            "pub" => "pub",
            "servo" => "servo",
            "shed" => "shed",
            _ => "shop",
        };
        b.building(x, z, w, h, d, kind);
    }
    b.sign(9.0, 52.0, 0.0, "↖ SHORTCUT", 4.8);
    b.sign(-8.4, 14.0, 0.0, "JUMP AHEAD", 4.3);
    b.sign(13.0, 108.5, -0.7, "COPPER CREEK 40", 4.0);
    b.sign(120.0, 92.0, 0.8, "ROO CROSSING", 3.6);
    b.sign(85.0, -16.0, 1.9, "SLOW DOWN MATE", 3.8);
    for k in 0..9 {
        let x = 27.0 + k as f32 * 4.6;
        b.letterbox(
            x,
            123.8 + 0.3 * (k % 2) as f32 - (k as f32 - 4.0).abs() * 0.25,
        );
        if k % 2 == 0 {
            b.wheelie_bin(
                x + 1.5,
                123.5 - (k as f32 - 4.0).abs() * 0.25,
                if k % 4 == 0 { 0xc9_a227 } else { 0xb0_3526 },
            );
        }
    }
    b.fence(25.0, 106.5, 62.0, 107.5);
    b.fence(14.0, 63.0, 24.0, 71.0);
    b.fence(-9.5, -2.0, -9.5, 34.0);
    b.fence(9.5, -12.0, 9.5, 12.0);
    for k in 0..7 {
        b.pole(-10.5, -6.0 + k as f32 * 13.0);
        b.pole(132.0, 40.0 + k as f32 * 13.0);
    }
    for k in 0..5 {
        b.pole(30.0 + k as f32 * 16.0, 105.0);
    }
    b.water_tower(12.0, 100.0);
    b.water_tower(113.0, 62.0);
    b.big_pie(82.0, 101.0);
    b.stall(52.0, 124.6, 0.0);
    b.stall(63.0, 123.8, 0.1);
    b.stall(22.0, 60.0, 0.9);
    // Stacks across the dirt cut and in the landing zone of the big jump.
    for (x, z) in [
        (17.5, 68.5),
        (33.0, 82.5),
        (44.0, 91.0),
        (-2.6, 86.0),
        (4.0, 93.0),
    ] {
        b.crate_box(x, z, 1.2);
    }

    // Gum trees: thick by the road so they can be clipped, scattered to the horizon.
    let mut seed = 781u32;
    let mut rand = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 8) as f32 / 16_777_216.0
    };
    let mut near = 0;
    for _ in 0..2600 {
        let (x, z) = (rand() * 370.0 - 115.0, rand() * 320.0 - 76.0);
        let (h, turn) = (2.4 + rand() * 5.6, rand() * 6.0);
        let clearance = course
            .edges
            .iter()
            .map(|&(a, c, _, w)| distance([x, z], course.nodes[a], course.nodes[c]) - w)
            .fold(f32::INFINITY, f32::min);
        let built = course.buildings.iter().any(|&(bx, bz, w, _, d, _)| {
            (bx - x).abs() < w * 0.5 + 3.5 && (bz - z).abs() < d * 0.5 + 4.5
        });
        let crowded = b
            .pieces
            .iter()
            .any(|p| (p.p[0] - x).abs() < 2.4 && (p.p[2] - z).abs() < 2.4);
        if built || crowded || clearance < 4.5 {
            continue;
        }
        if clearance < 14.0 {
            if near < 90 {
                near += 1;
                b.tree(x, z, h, turn);
            }
        } else if x.abs() + z.abs() < 260.0 && ((turn * 10.0) as u32).is_multiple_of(6) {
            b.tree(x, z, h + 1.0, turn);
        }
    }
    b.pieces
}

fn distance([x, z]: [f32; 2], [ax, az]: [f32; 2], [bx, bz]: [f32; 2]) -> f32 {
    let (dx, dz) = (bx - ax, bz - az);
    let u = (((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)).clamp(0.0, 1.0);
    sqrtf((x - ax - u * dx).powi(2) + (z - az - u * dz).powi(2))
}
