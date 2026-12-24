//! The shared trouble you shove each other into: a road train on the highway loop and a wandering willy-willy.

use libm::{atan2f, sinf, sqrtf};
use rapier3d::prelude::*;

use crate::road::Road;
use crate::sim::{DT, groups};

/// Edges 0..=10 of the course are the main loop, in order.
pub const MAIN_EDGES: usize = 11;

/// The main loop as a polyline with distance along it.
pub struct Loop {
    points: Vec<(f32, [f32; 3])>,
    pub length: f32,
}

impl Loop {
    pub fn new(road: &Road) -> Self {
        let mut points: Vec<(f32, [f32; 3])> = Vec::new();
        let mut length = 0.0;
        for path in road.paths.iter().take(MAIN_EDGES) {
            for &p in &path.centers {
                if let Some(&(_, last)) = points.last() {
                    let step = sqrtf((p[0] - last[0]).powi(2) + (p[2] - last[2]).powi(2));
                    if step < 0.05 {
                        continue;
                    }
                    length += step;
                }
                points.push((length, p));
            }
        }
        Self { points, length }
    }

    /// Position and unit heading at distance `s`.
    pub fn at(&self, s: f32) -> ([f32; 3], [f32; 2]) {
        let s = s.rem_euclid(self.length);
        let i = self
            .points
            .partition_point(|p| p.0 <= s)
            .clamp(1, self.points.len() - 1);
        let (a, b) = (self.points[i - 1], self.points[i]);
        let u = (s - a.0) / (b.0 - a.0).max(0.001);
        let p = [
            a.1[0] + (b.1[0] - a.1[0]) * u,
            a.1[1] + (b.1[1] - a.1[1]) * u,
            a.1[2] + (b.1[2] - a.1[2]) * u,
        ];
        let (dx, dz) = (b.1[0] - a.1[0], b.1[2] - a.1[2]);
        let l = sqrtf(dx * dx + dz * dz).max(0.001);
        (p, [dx / l, dz / l])
    }

    /// Distance along the loop of the point nearest to (x, z).
    pub fn nearest(&self, x: f32, z: f32) -> f32 {
        self.points
            .iter()
            .min_by(|a, b| {
                let d = |p: &[f32; 3]| (p[0] - x).powi(2) + (p[2] - z).powi(2);
                d(&a.1).total_cmp(&d(&b.1))
            })
            .map_or(0.0, |p| p.0)
    }
}

/// Lengths of the prime mover and its three trailers, and how far each centre trails the cab's.
pub const TRAIN: [(f32, f32); 4] = [(5.0, 0.0), (8.0, 7.2), (8.0, 15.9), (8.0, 24.6)];
const TRAIN_SPEED: f32 = 11.0;
const LANE: f32 = -3.1;

pub struct Train {
    pub bodies: Vec<RigidBodyHandle>,
    s: f32,
    pub poses: Vec<[f32; 5]>,
}

impl Train {
    pub fn new(world: &mut PhysicsWorld, route: &Loop) -> Self {
        let s = route.length * 0.42;
        let mut train = Self {
            bodies: Vec::new(),
            s,
            poses: vec![[0.0; 5]; TRAIN.len()],
        };
        for (i, &(length, back)) in TRAIN.iter().enumerate() {
            let (p, rotation, pose) = Self::place(route, s - back);
            train.poses[i] = pose;
            let body =
                RigidBodyBuilder::kinematic_position_based().pose(Pose::from_parts(p, rotation));
            let shape = ColliderBuilder::cuboid(1.25, 1.35, length * 0.5)
                .translation(Vector::new(0.0, 1.75, 0.0))
                .collision_groups(groups::piece())
                .friction(0.1);
            train.bodies.push(world.insert(body, shape).0);
        }
        train
    }

    fn place(route: &Loop, s: f32) -> (Vector, Rotation, [f32; 5]) {
        let (p, [dx, dz]) = route.at(s);
        let (front, _) = route.at(s + 3.0);
        let (back, _) = route.at(s - 3.0);
        let pitch = -atan2f(front[1] - back[1], 6.0).clamp(-0.25, 0.25);
        let yaw = atan2f(dx, dz);
        let at = Vector::new(p[0] + dz * LANE, p[1], p[2] - dx * LANE);
        let rotation = Rotation::from_rotation_y(yaw) * Rotation::from_rotation_x(pitch);
        (at, rotation, [at.x, at.y, at.z, yaw, pitch])
    }

    pub fn step(&mut self, world: &mut PhysicsWorld, route: &Loop) {
        self.s += TRAIN_SPEED * DT;
        for (i, &(_, back)) in TRAIN.iter().enumerate() {
            let (p, rotation, pose) = Self::place(route, self.s - back);
            self.poses[i] = pose;
            if let Some(body) = world.bodies.get_mut(self.bodies[i]) {
                body.set_next_kinematic_position(Pose::from_parts(p, rotation));
            }
        }
    }
}

pub const WILLY_RADIUS: f32 = 7.0;

/// Where the willy-willy is on `tick`: drifting round the loop the wrong way, weaving across the road.
pub fn willy(route: &Loop, tick: u32) -> [f32; 3] {
    let t = tick as f32 * DT;
    let (p, [dx, dz]) = route.at(route.length * 0.72 - t * 4.0);
    let sway = sinf(t * 0.55) * 9.0;
    [p[0] + dz * sway, p[1], p[2] - dx * sway]
}

/// Velocity change this tick for something at `at` inside the vortex.
pub fn swirl(centre: [f32; 3], at: Vector, v: Vector) -> Option<Vector> {
    let (dx, dz) = (at.x - centre[0], at.z - centre[2]);
    let d = sqrtf(dx * dx + dz * dz);
    if d > WILLY_RADIUS || at.y > centre[1] + 11.0 {
        return None;
    }
    let (nx, nz) = (dx / d.max(0.1), dz / d.max(0.1));
    let pull = 1.0 - d / WILLY_RADIUS;
    let target = Vector::new(-nz * 17.0 - nx * 5.0, v.y, nx * 17.0 - nz * 5.0);
    let lift = if at.y < centre[1] + 6.0 {
        22.0 + 34.0 * pull
    } else {
        8.0
    };
    Some((target - v) * (0.9 + pull * 1.6) * DT + Vector::new(0.0, lift * DT, 0.0))
}
