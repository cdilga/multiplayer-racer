//! One Rapier world: ground, the drawn road, every standing thing, the cars and the hazards.

use std::collections::HashMap;

use libm::{atan2f, cosf, sinf, sqrtf};
use rapier3d::prelude::*;
use serde::Serialize;

use crate::car::{self, Car};
use crate::hazard::{self, Loop, MAIN_EDGES, TRAIN, Train};
use crate::road::Road;
use crate::vehicle::{Profile, ROSTER};
use crate::world::{self, Piece, Shape};
use crate::{COURSE, Course, Input};

pub const DT: f32 = 1.0 / 60.0;
/// Heavier than Earth: snappier flights and landings.
pub const GRAVITY: f32 = 17.0;
const CELL: f32 = 6.0;
const NAMES: [&str; 7] = ["You", "Macca", "Taz", "Roo", "Shazza", "Dazza", "Kev"];
const CRASH_DV: f32 = 11.0;

pub mod groups {
    use rapier3d::prelude::*;

    const TERRAIN: Group = Group::GROUP_1;
    const CAR: Group = Group::GROUP_2;
    const PIECE: Group = Group::GROUP_3;
    const RAY: Group = Group::GROUP_4;

    fn of(member: Group, with: Group) -> InteractionGroups {
        InteractionGroups::new(member, with, InteractionTestMode::And)
    }
    pub fn terrain() -> InteractionGroups {
        of(TERRAIN, CAR | PIECE | RAY)
    }
    pub fn car() -> InteractionGroups {
        of(CAR, TERRAIN | CAR | PIECE)
    }
    pub fn piece() -> InteractionGroups {
        of(PIECE, TERRAIN | CAR | PIECE)
    }
    /// Wheels stand on the ground and the road only, never on loose junk.
    pub fn wheel_ray() -> InteractionGroups {
        of(RAY, TERRAIN)
    }
}

#[derive(Serialize)]
struct Event {
    kind: &'static str,
    car: usize,
    by: Option<usize>,
    x: f32,
    y: f32,
    z: f32,
    points: u32,
    power: f32,
}

struct Body {
    handle: RigidBodyHandle,
    half: Vector,
    free: bool,
    sent: bool,
}

/// A part that has come off a car: drawn with that car's own mesh.
#[derive(Serialize)]
struct Spawned {
    id: usize,
    vehicle: &'static str,
    part: String,
    car: usize,
    origin: [f32; 3],
}

pub struct Simulation {
    course: Course,
    road: Road,
    route: Loop,
    world: PhysicsWorld,
    pieces: Vec<Piece>,
    bodies: Vec<Body>,
    dependents: Vec<Vec<usize>>,
    lost: Vec<u8>,
    falling: Vec<(u32, usize)>,
    grid: HashMap<(i32, i32), Vec<usize>>,
    spawned: Vec<Spawned>,
    cars: Vec<Car>,
    train: Train,
    events: Vec<Event>,
    tick: u32,
}

fn cell(v: f32) -> i32 {
    (v / CELL).floor() as i32
}

/// A repeatable pseudo-random number in -1..1.
fn noise(n: u32) -> f32 {
    let h = n
        .wrapping_mul(2_654_435_761)
        .rotate_left(13)
        .wrapping_mul(1_274_126_177);
    (h >> 8) as f32 / 8_388_608.0 - 1.0
}

pub fn load_course() -> (Course, Road, Vec<Piece>) {
    let course: Course = serde_json::from_str(COURSE).expect("authored course");
    let road = Road::build(&course);
    let pieces = world::build(&course, &road);
    (course, road, pieces)
}

impl Simulation {
    pub fn new() -> Self {
        let (course, road, pieces) = load_course();
        let mut world = PhysicsWorld::new();
        world.gravity = Vector::new(0.0, -GRAVITY, 0.0);
        world.integration_parameters.dt = DT;
        world.insert(
            RigidBodyBuilder::fixed().translation(Vector::new(0.0, -2.0, 0.0)),
            ColliderBuilder::cuboid(1500.0, 2.0, 1500.0)
                .collision_groups(groups::terrain())
                .friction(0.7),
        );
        let (vertices, indices) = road.mesh();
        world.insert(
            RigidBodyBuilder::fixed(),
            // Without this a sliding chassis catches on the seams between triangles.
            ColliderBuilder::trimesh_with_flags(
                vertices,
                indices,
                TriMeshFlags::FIX_INTERNAL_EDGES,
            )
            .expect("road mesh")
            .collision_groups(groups::terrain())
            .friction(0.7),
        );
        let route = Loop::new(&road);
        let train = Train::new(&mut world, &route);
        let mut sim = Self {
            road,
            route,
            world,
            bodies: Vec::with_capacity(pieces.len()),
            dependents: vec![Vec::new(); pieces.len()],
            lost: vec![0; pieces.len()],
            falling: Vec::new(),
            grid: HashMap::new(),
            spawned: Vec::new(),
            cars: Vec::new(),
            train,
            events: Vec::new(),
            tick: 0,
            pieces: Vec::new(),
            course,
        };
        for (id, piece) in pieces.iter().enumerate() {
            let shape = match piece.shape {
                Shape::Box([x, y, z]) => ColliderBuilder::cuboid(x, y, z),
                Shape::Cylinder(h, r) => ColliderBuilder::cylinder(h, r),
            };
            let half = match piece.shape {
                Shape::Box(h) => Vector::from_array(h),
                Shape::Cylinder(h, r) => Vector::new(r, h, r),
            };
            let [x, y, z, w] = piece.q;
            let body = RigidBodyBuilder::fixed()
                .pose(Pose::from_parts(
                    Vector::from_array(piece.p),
                    Rotation::from_xyzw(x, y, z, w).normalize(),
                ))
                .linear_damping(0.15)
                .angular_damping(0.3);
            let collider = shape
                .mass(piece.mass.max(1.0))
                .friction(0.65)
                .restitution(0.12)
                .collision_groups(groups::piece());
            let (handle, _) = sim.world.insert(body, collider);
            sim.bodies.push(Body {
                handle,
                half,
                free: false,
                sent: false,
            });
            for &on in &piece.supports {
                sim.dependents[on].push(id);
            }
            let reach = sqrtf(half.x * half.x + half.y * half.y + half.z * half.z);
            for gx in cell(piece.p[0] - reach)..=cell(piece.p[0] + reach) {
                for gz in cell(piece.p[2] - reach)..=cell(piece.p[2] + reach) {
                    sim.grid.entry((gx, gz)).or_default().push(id);
                }
            }
        }
        sim.pieces = pieces;
        for i in 0..sim.course.spawn.len() {
            let spawn = sim.course.spawn[i];
            sim.add_car(i, i % ROSTER.len(), spawn);
        }
        sim
    }

    fn add_car(&mut self, index: usize, vehicle: usize, [x, z, yaw, speed]: [f32; 4]) {
        let profile = Profile::load(vehicle);
        let (collider, mass) = car::chassis(&profile);
        let y = self.road.surface(x, z).height + 0.05;
        let body = RigidBodyBuilder::dynamic()
            .translation(Vector::new(x, y, z))
            .rotation(Vector::new(0.0, yaw, 0.0))
            .linvel(Vector::new(speed * sinf(yaw), 0.0, speed * cosf(yaw)))
            .angular_damping(0.5)
            .additional_mass_properties(mass)
            .ccd_enabled(true)
            .can_sleep(false);
        let (handle, _) = self.world.insert(body, collider);
        let car = Car::new(vehicle, profile, handle);
        if index < self.cars.len() {
            let old = self.cars[index].body;
            self.world.remove_body(old);
            self.cars[index] = car;
        } else {
            self.cars.push(car);
        }
    }

    pub fn set_driver(&mut self, index: usize, active: bool, vehicle: &str) {
        let wanted = Profile::index_of(vehicle);
        if !active {
            // Bots and the keyboard car stay; a departed phone's car leaves the road.
            if index >= self.course.spawn.len()
                && let Some(car) = self.cars.get_mut(index)
            {
                car.active = false;
                if let Some(body) = self.world.bodies.get_mut(car.body) {
                    body.set_enabled(false);
                }
            }
            return;
        }
        if let Some(car) = self.cars.get(index)
            && car.active
        {
            if let Some(v) = wanted
                && v != car.vehicle
            {
                let p = self.world.bodies[car.body].translation();
                let yaw = yaw_of(*self.world.bodies[car.body].rotation());
                let speed = self.world.bodies[car.body].linvel().length();
                let (score, lap, life) = (car.score, car.lap, car.life);
                self.add_car(index, v, [p.x, p.z, yaw, speed]);
                let car = &mut self.cars[index];
                car.score = score;
                car.lap = lap;
                car.life = life + 1;
            }
            return;
        }
        // Rows behind the start line until a clear bay turns up.
        let spawn = (0..)
            .flat_map(|row| [-3.5, 0.0, 3.5].map(move |x| [x, -12.0 - row as f32 * 6.0, 0.0, 0.0]))
            .find(|[x, z, ..]| {
                self.cars.iter().all(|car| {
                    let p = self.world.bodies[car.body].translation();
                    !car.active || length(p.x - x, p.z - z) > 4.0
                })
            })
            .expect("finite cars occupy finitely many bays");
        while self.cars.len() < index {
            self.add_car(self.cars.len(), 0, spawn);
            let car = self.cars.last_mut().expect("just added");
            car.active = false;
            let body = car.body;
            self.world.bodies[body].set_enabled(false);
        }
        let vehicle = wanted.unwrap_or(index % ROSTER.len());
        self.add_car(index, vehicle, spawn);
    }

    /// Sets a car down at a spot, heading and speed: for staging a shot or reproducing a moment.
    pub fn place(&mut self, i: usize, x: f32, z: f32, yaw: f32, speed: f32) {
        let y = self.road.surface(x, z).height + 0.05;
        let Some(car) = self.cars.get_mut(i) else {
            return;
        };
        car.restore();
        let body = &mut self.world.bodies[car.body];
        body.set_position(
            Pose::from_parts(Vector::new(x, y, z), Rotation::from_rotation_y(yaw)),
            true,
        );
        body.set_linvel(Vector::new(sinf(yaw), 0.0, cosf(yaw)) * speed, true);
        body.set_angvel(Vector::ZERO, true);
    }

    pub fn step_players(&mut self, inputs: &[Input]) {
        self.tick += 1;
        let tick = self.tick;
        self.train.step(&mut self.world, &self.route);
        let bots = self.course.spawn.len();
        for i in 0..self.cars.len() {
            if !self.cars[i].active {
                continue;
            }
            let input = if i > 0 && i < bots {
                self.bot_input(i)
            } else {
                inputs.get(i).copied().unwrap_or_default()
            };
            let car = &mut self.cars[i];
            car.input = Input {
                steer: finite_axis(input.steer),
                throttle: finite_axis(input.throttle),
                ..input
            };
            car.drive(&mut self.world);
        }
        self.rams();
        self.willy();
        for i in 0..self.cars.len() {
            if self.cars[i].active {
                self.smash(i);
                let car = &mut self.cars[i];
                car.before = self.world.bodies[car.body].linvel();
            }
        }
        self.train_smash();
        self.debris_smash();
        while let Some(at) = self.falling.iter().position(|f| f.0 <= tick) {
            let (_, id) = self.falling.swap_remove(at);
            self.free(
                id,
                Vector::new(noise(id as u32), -0.5, noise(id as u32 + 9)),
            );
        }
        self.world.step();
        for i in 0..self.cars.len() {
            if self.cars[i].active {
                self.aftermath(i);
                self.progress(i);
            }
        }
        self.rank();
    }

    /// Cars meeting: a nudge is a shove, a real hit launches the one who got hit.
    fn rams(&mut self) {
        for a in 0..self.cars.len() {
            for b in a + 1..self.cars.len() {
                if !(self.cars[a].active && self.cars[b].active) {
                    continue;
                }
                let (ha, hb) = (self.cars[a].body, self.cars[b].body);
                let delta =
                    self.world.bodies[hb].translation() - self.world.bodies[ha].translation();
                let flat = Vector::new(delta.x, 0.0, delta.z);
                let d = flat.length();
                let reach = if self.cars[a].profile.bike() || self.cars[b].profile.bike() {
                    3.0
                } else {
                    3.9
                };
                if !(0.01..reach).contains(&d) || delta.y.abs() > 1.8 {
                    continue;
                }
                let n = flat / d;
                let into_a = self.world.bodies[ha].linvel().dot(n);
                let into_b = -self.world.bodies[hb].linvel().dot(n);
                let closing = into_a + into_b;
                if closing < 2.5 {
                    continue;
                }
                let (attacker, victim, n) = if into_a >= into_b {
                    (a, b, n)
                } else {
                    (b, a, -n)
                };
                if self.cars[victim].ram_wait > 0.0 {
                    continue;
                }
                self.cars[victim].ram_wait = 0.6;
                self.cars[attacker].ram_wait = self.cars[attacker].ram_wait.max(0.25);
                self.cars[victim].shoved = Some((attacker, self.tick));
                let weight = sqrtf(
                    self.cars[attacker].profile.tuning.mass / self.cars[victim].profile.tuning.mass,
                )
                .clamp(0.5, 2.2);
                // Off the line everyone is bunched up: shoving yes, launches not yet.
                let big = closing > 8.5 && self.tick > 240;
                let handle = self.cars[victim].body;
                let body = &mut self.world.bodies[handle];
                let kick = if big {
                    n * (closing * 0.5 * weight)
                        + Vector::new(0.0, (3.5 + closing * 0.3) * weight.min(1.4), 0.0)
                } else {
                    n * (closing * 0.55 * weight) + Vector::new(0.0, 0.6, 0.0)
                };
                body.set_linvel(body.linvel() + kick, true);
                if big {
                    let spin = Vector::Y.cross(n) * (3.0 + closing * 0.18)
                        + Vector::Y * (noise(self.tick + victim as u32) * 5.0);
                    body.set_angvel(body.angvel() + spin, true);
                    self.cars[victim].tumble = 1.2;
                    self.cars[attacker].score += 180;
                    self.cars[attacker].boost = (self.cars[attacker].boost + 0.5).min(1.0);
                    let from = self.world.bodies[handle].rotation().inverse() * -n;
                    self.hurt(victim, from, (closing - 4.0) * 7.0, -n * closing);
                    self.emit(victim, "crash", Some(attacker), 180, closing);
                }
            }
        }
    }

    fn willy(&mut self) {
        let centre = hazard::willy(&self.route, self.tick);
        for i in 0..self.cars.len() {
            self.cars[i].willy = (self.cars[i].willy - DT).max(0.0);
            if !self.cars[i].active {
                continue;
            }
            let handle = self.cars[i].body;
            let body = &mut self.world.bodies[handle];
            if let Some(dv) = hazard::swirl(centre, body.translation(), body.linvel()) {
                body.set_linvel(body.linvel() + dv, true);
                body.set_angvel(body.angvel() + Vector::new(0.0, 3.0 * DT, 1.4 * DT), true);
                if self.cars[i].willy == 0.0 {
                    let by = self.culprit(i);
                    self.emit(i, "willy", by, 0, 10.0);
                }
                self.cars[i].willy = 2.0;
            }
        }
        for id in self.near(centre[0], centre[2], hazard::WILLY_RADIUS) {
            let at = Vector::from_array(self.pieces[id].p);
            if !self.bodies[id].free
                && self.pieces[id].mass < 30.0
                && hazard::swirl(centre, at, Vector::ZERO).is_some()
            {
                self.free(id, Vector::new(0.0, 3.0, 0.0));
            }
        }
        for body in self.bodies.iter().filter(|b| b.free) {
            let b = &mut self.world.bodies[body.handle];
            if let Some(dv) = hazard::swirl(centre, b.translation(), b.linvel()) {
                b.set_linvel(b.linvel() + dv, true);
            }
        }
    }

    fn near(&self, x: f32, z: f32, reach: f32) -> Vec<usize> {
        let mut found = Vec::new();
        for gx in cell(x - reach)..=cell(x + reach) {
            for gz in cell(z - reach)..=cell(z + reach) {
                found.extend(self.grid.get(&(gx, gz)).into_iter().flatten().copied());
            }
        }
        found.sort_unstable();
        found.dedup();
        found
    }

    /// Standing pieces within `radius` of `at`, with the direction from `at` to each.
    fn touching(&self, at: Vector, radius: f32) -> Vec<(usize, Vector)> {
        self.near(at.x, at.z, radius)
            .into_iter()
            .filter(|&id| !self.bodies[id].free)
            .filter_map(|id| {
                let pose = self.world.bodies[self.bodies[id].handle].position();
                let local = pose.rotation.inverse() * (at - pose.translation);
                let half = self.bodies[id].half;
                let clamped = local.clamp(-half, half);
                let away = pose.rotation * (clamped - local);
                let d = away.length();
                (d < radius).then(|| {
                    let towards = if d > 0.01 {
                        away / d
                    } else {
                        (pose.translation - at).normalize_or_zero()
                    };
                    (id, towards)
                })
            })
            .collect()
    }

    fn free(&mut self, id: usize, velocity: Vector) {
        if self.bodies[id].free || self.pieces[id].tough.is_infinite() {
            return;
        }
        self.bodies[id].free = true;
        let body = &mut self.world.bodies[self.bodies[id].handle];
        body.set_body_type(RigidBodyType::Dynamic, true);
        body.set_linvel(velocity, true);
        let n = id as u32 * 3 + self.tick;
        body.set_angvel(
            Vector::new(noise(n), noise(n + 1), noise(n + 2)) * (0.3 * velocity.length()).min(6.0),
            true,
        );
        for k in 0..self.dependents[id].len() {
            let on = self.dependents[id][k];
            self.lost[on] += 1;
            if self.lost[on] == self.pieces[on].need && !self.bodies[on].free {
                self.falling.push((self.tick + 4 + (on as u32 % 9), on));
            }
        }
    }

    /// A car ploughing into standing things knocks them loose just before it reaches them.
    fn smash(&mut self, i: usize) {
        let body = &self.world.bodies[self.cars[i].body];
        let v = body.linvel();
        if v.length() < 1.0 {
            return;
        }
        let q = *body.rotation();
        let centre = body.translation() + q * Vector::Y * 0.75;
        let half = if self.cars[i].profile.bike() {
            0.7
        } else {
            1.25
        };
        let radius = if self.cars[i].profile.bike() {
            0.6
        } else {
            1.05
        };
        let mut hits = Vec::new();
        // A flat-out hit takes the neighbours with it, so a car goes through a wall instead of wedging in it.
        let blast = ((v.length() - 12.0) * 0.07).clamp(0.0, 0.9);
        for z in [-half, 0.0, half] {
            for (id, towards) in
                self.touching(centre + q * Vector::Z * z + v * (DT * 2.0), radius + blast)
            {
                if v.dot(towards) >= self.pieces[id].tough {
                    hits.push(id);
                }
            }
        }
        let mut count = 0;
        for id in hits {
            if self.bodies[id].free {
                continue;
            }
            count += 1;
            let n = id as u32 + self.tick;
            let kick = v * (0.75 + 0.25 * noise(n).abs())
                + Vector::new(
                    noise(n + 1) * 3.0,
                    2.0 + v.length() * 0.14 * noise(n + 2).abs(),
                    noise(n + 3) * 3.0,
                );
            self.free(id, kick);
            if v.length() > 14.0 {
                for k in 0..self.dependents[id].len() {
                    let on = self.dependents[id][k];
                    if self.lost[on] >= self.pieces[on].need {
                        self.free(on, kick * 0.6 + Vector::new(0.0, 1.5, 0.0));
                    }
                }
            }
            // Heavy things cost speed; the crumbs don't.
            let share = self.pieces[id].mass
                / (self.cars[i].profile.tuning.mass * 6.0 + self.pieces[id].mass);
            let body = &mut self.world.bodies[self.cars[i].body];
            body.set_linvel(body.linvel() * (1.0 - share), true);
        }
        if count > 0 {
            let car = &mut self.cars[i];
            car.score += 10 * count;
            car.smashed.0 += count;
            if car.smashed.1 == 0 {
                car.smashed.1 = self.tick + 15;
            }
        }
    }

    fn train_smash(&mut self) {
        for (k, &(length, _)) in TRAIN.iter().enumerate() {
            let [x, y, z, yaw, _] = self.train.poses[k];
            let fwd = Vector::new(sinf(yaw), 0.0, cosf(yaw));
            for step in [-0.4, 0.0, 0.4] {
                let at = Vector::new(x, y + 1.2, z) + fwd * (length * step);
                for (id, _) in self.touching(at, 1.7) {
                    self.free(id, fwd * 16.0 + Vector::new(0.0, 5.0, 0.0));
                }
            }
        }
    }

    /// A rolling tank or a flying wall knocks over what it lands on.
    fn debris_smash(&mut self) {
        let mut hits = Vec::new();
        for body in self.bodies.iter().filter(|b| b.free) {
            let b = &self.world.bodies[body.handle];
            if b.is_sleeping() || b.mass() < 20.0 || b.linvel().length_squared() < 49.0 {
                continue;
            }
            let v = b.linvel();
            let radius = body.half.x.min(body.half.z).max(0.4);
            for (id, towards) in self.touching(b.translation() + v * (DT * 2.0), radius) {
                if v.dot(towards) >= self.pieces[id].tough + 2.0 {
                    hits.push((id, v * 0.5));
                }
            }
        }
        for (id, v) in hits {
            self.free(id, v);
        }
    }

    /// Who gets the credit if this car comes to grief now.
    fn culprit(&self, i: usize) -> Option<usize> {
        self.cars[i]
            .shoved
            .filter(|s| self.tick - s.1 < 200)
            .map(|s| s.0)
    }

    fn hurt(&mut self, i: usize, from: Vector, hurt: f32, hit: Vector) {
        for part in self.cars[i].damage(from, hurt) {
            self.detach(i, part, hit);
        }
    }

    fn detach(&mut self, i: usize, part: usize, hit: Vector) {
        let car = &mut self.cars[i];
        car.parts[part] = 2;
        let geometry = car.profile.geometry.parts[part].clone();
        let wheel = geometry.name.starts_with("wheel");
        if wheel {
            car.drop_wheel(part);
        }
        let mut centre = Vector::ZERO;
        for &p in &geometry.points {
            centre += Vector::from_array(p);
        }
        centre /= geometry.points.len().max(1) as f32;
        let local: Vec<Vector> = geometry
            .points
            .iter()
            .map(|&p| Vector::from_array(p) - centre)
            .collect();
        let (mut lo, mut hi) = (Vector::splat(f32::MAX), Vector::splat(f32::MIN));
        for &p in &local {
            lo = lo.min(p);
            hi = hi.max(p);
        }
        let half = (hi - lo) * 0.5;
        let shape = if wheel {
            ColliderBuilder::cylinder(half.x.max(0.1), car.profile.geometry.wheel_radius)
                .rotation(Vector::new(0.0, 0.0, core::f32::consts::FRAC_PI_2))
        } else {
            ColliderBuilder::convex_hull(&local)
                .unwrap_or_else(|| ColliderBuilder::cuboid(0.4, 0.2, 0.4))
        };
        let parent = &self.world.bodies[car.body];
        let pose = parent.position();
        let at = pose.translation + pose.rotation * centre;
        let out = (pose.rotation * Vector::new(centre.x, 0.0, centre.z)).normalize_or_zero();
        let rider = geometry.name == "rider";
        let mut velocity = parent.velocity_at_point(at) + out * 4.0 + Vector::new(0.0, 4.0, 0.0);
        if rider {
            velocity = parent.linvel() * 0.6 - hit * 0.5 + Vector::new(0.0, 9.0, 0.0);
        }
        let body = RigidBodyBuilder::dynamic()
            .pose(Pose::from_parts(at, pose.rotation))
            .linvel(velocity)
            .angvel(pose.rotation * Vector::new(7.0, 3.0 * noise(self.tick), 2.0))
            .linear_damping(0.15)
            .angular_damping(0.25);
        let mass = if rider { 75.0 } else { 26.0 };
        let vehicle = ROSTER[car.vehicle].0;
        let (handle, _) = self.world.insert(
            body,
            shape
                .mass(mass)
                .friction(0.7)
                .restitution(if wheel { 0.55 } else { 0.15 })
                .collision_groups(groups::piece()),
        );
        self.spawned.push(Spawned {
            id: self.bodies.len(),
            vehicle,
            part: geometry.name.clone(),
            car: i,
            origin: centre.to_array(),
        });
        self.bodies.push(Body {
            handle,
            half,
            free: true,
            sent: false,
        });
        self.emit(i, if rider { "rider" } else { "detach" }, None, 0, 8.0);
    }

    /// What the step did to this car: impacts, landings, flips and getting back on the road.
    fn aftermath(&mut self, i: usize) {
        let tick = self.tick;
        let body = &self.world.bodies[self.cars[i].body];
        let q = *body.rotation();
        let up = q * Vector::Y;
        let v = body.linvel();
        let at = body.translation();
        let dv = v - self.cars[i].before - Vector::new(0.0, -GRAVITY * DT, 0.0);
        let level = sqrtf(dv.x * dv.x + dv.z * dv.z);
        let car = &mut self.cars[i];
        car.ram_wait = (car.ram_wait - DT).max(0.0);
        let was_tumbling = car.tumble > 0.0;
        car.tumble = (car.tumble - DT).max(0.0);
        // Coming down flat is a landing, however hard. Anything from the side is a hit.
        let landing = up.y > 0.75 && dv.y > level * 0.8;
        if !landing && level > 5.0 {
            let from = q.inverse() * -dv;
            self.hurt(i, from, (level - 4.0) * 8.0, dv);
            if level > CRASH_DV && !was_tumbling {
                self.cars[i].tumble = 1.2;
                let handle = self.cars[i].body;
                let body = &mut self.world.bodies[handle];
                let n = Vector::new(dv.x, 0.0, dv.z).normalize_or_zero();
                body.set_linvel(
                    body.linvel() + Vector::new(0.0, 3.0 + level * 0.28, 0.0),
                    true,
                );
                body.set_angvel(
                    body.angvel() + Vector::Y.cross(n) * (2.0 + level * 0.14),
                    true,
                );
                let by = self.culprit(i);
                let train = self
                    .train
                    .poses
                    .iter()
                    .any(|p| length(p[0] - at.x, p[2] - at.z) < 7.5);
                if let Some(by) = by {
                    self.cars[by].score += 180;
                }
                self.emit(i, if train { "train" } else { "crash" }, by, 0, level);
                if let Some(rider) = self.cars[i].part("rider")
                    && self.cars[i].parts[rider] != 2
                {
                    self.detach(i, rider, dv);
                }
            }
        }
        if self.cars[i].smashed.1 != 0 && tick >= self.cars[i].smashed.1 {
            let n = self.cars[i].smashed.0;
            self.cars[i].smashed = (0, 0);
            self.emit(i, "smash", None, 10 * n, n as f32);
        }
        let car = &mut self.cars[i];
        if !car.grounded {
            car.air_time += DT;
            car.inverted |= up.y < -0.1;
        } else {
            let flight = std::mem::take(&mut car.air_time);
            let flipped = std::mem::take(&mut car.inverted);
            if flight > 0.45 {
                let points = (flight * 100.0) as u32 * if flipped { 3 } else { 1 };
                car.score += points;
                let kind = if flipped { "flip" } else { "air" };
                self.emit(i, kind, None, points, flight * 8.0);
            }
        }
        let car = &mut self.cars[i];
        let speed = v.length();
        car.upside = if up.y < 0.35 && speed < 6.0 && car.tumble == 0.0 {
            car.upside + DT
        } else {
            0.0
        };
        car.stuck = if speed < 1.5 && car.input.throttle.abs() > 0.5 {
            car.stuck + DT
        } else {
            0.0
        };
        if car.upside > 0.5 {
            // Hop back onto the wheels.
            let handle = car.body;
            car.upside = 0.0;
            car.stuck += 0.9;
            let body = &mut self.world.bodies[handle];
            let axis = up.cross(Vector::Y);
            let axis = if axis.length() < 0.2 {
                q * Vector::Z
            } else {
                axis.normalize()
            };
            body.set_linvel(v + Vector::new(0.0, 7.0, 0.0), true);
            body.set_angvel(axis * 5.5, true);
        }
        let car = &mut self.cars[i];
        let wheels = car.missing_wheels();
        let rider = car.rider_off();
        if wheels > 0 || rider {
            car.repair += DT;
        }
        let back = at.y < -6.0
            || car.stuck > 2.4
            || (rider && car.repair > 2.4)
            || (wheels > 1 && car.repair > 3.0);
        if back {
            self.respawn(i);
        } else if wheels == 1 && self.cars[i].repair > 6.0 {
            self.cars[i].restore();
            self.cars[i].life += 1;
        }
    }

    fn respawn(&mut self, i: usize) {
        let here = self.world.bodies[self.cars[i].body].translation();
        let mut s = self.route.nearest(here.x, here.z);
        let (p, [dx, dz]) = loop {
            let spot = self.route.at(s);
            let clear = self.cars.iter().enumerate().all(|(j, c)| {
                let other = self.world.bodies[c.body].translation();
                j == i || !c.active || length(other.x - spot.0[0], other.z - spot.0[2]) > 5.0
            });
            if clear {
                break spot;
            }
            s -= 6.0;
        };
        let car = &mut self.cars[i];
        car.restore();
        car.life += 1;
        let body = &mut self.world.bodies[car.body];
        body.set_position(
            Pose::from_parts(
                Vector::new(p[0], p[1] + 0.8, p[2]),
                Rotation::from_rotation_y(atan2f(dx, dz)),
            ),
            true,
        );
        body.set_linvel(Vector::new(dx * 10.0, 0.0, dz * 10.0), true);
        body.set_angvel(Vector::ZERO, true);
    }

    fn progress(&mut self, i: usize) {
        let at = self.world.bodies[self.cars[i].body].translation();
        let surface = self.road.surface(at.x, at.z);
        let Some(edge) = surface.edge else { return };
        let s = if edge < MAIN_EDGES {
            self.route.nearest(at.x, at.z)
        } else {
            // A cut counts as the stretch of loop it skips.
            let ends = |n: usize| {
                self.route
                    .nearest(self.course.nodes[n][0], self.course.nodes[n][1])
            };
            let (from, to) = (ends(self.course.edges[MAIN_EDGES].0), ends(4));
            let [ax, az] = self.course.nodes[1];
            let [bx, bz] = self.course.nodes[4];
            let u = ((at.x - ax) * (bx - ax) + (at.z - az) * (bz - az))
                / ((bx - ax).powi(2) + (bz - az).powi(2));
            from + (to - from) * u.clamp(0.0, 1.0)
        };
        let car = &mut self.cars[i];
        car.progress = s;
        if edge == car.player_edge {
            return;
        }
        let previous = &self.course.edges[car.player_edge];
        if edge == 0 && previous.1 == self.course.edges[0].0 {
            car.lap += 1;
        }
        car.player_edge = edge;
        if edge >= MAIN_EDGES {
            if !car.shortcut {
                car.shortcut = true;
                self.emit(i, "shortcut", None, 0, 0.0);
            }
        } else {
            car.shortcut = false;
        }
    }

    fn distance_run(&self, i: usize) -> f32 {
        let car = &self.cars[i];
        // The first metres of the loop sit just ahead of the grid; the grid itself is the end of the last lap.
        let s = if car.player_edge == 0 && car.progress > self.route.length * 0.5 {
            car.progress - self.route.length
        } else {
            car.progress
        };
        car.lap as f32 * self.route.length + s
    }

    fn rank(&mut self) {
        let mut order: Vec<_> = (0..self.cars.len())
            .filter(|&i| self.cars[i].active)
            .map(|i| (self.distance_run(i), i))
            .collect();
        order.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (place, (_, i)) in order.into_iter().enumerate() {
            self.cars[i].place = place as u32 + 1;
        }
    }

    fn bot_input(&mut self, i: usize) -> Input {
        let lead = self.distance_run(i) - self.distance_run(0);
        let body = &self.world.bodies[self.cars[i].body];
        let at = body.translation();
        let fwd = *body.rotation() * Vector::Z;
        let speed = length(body.linvel().x, body.linvel().z);
        let yaw = atan2f(fwd.x, fwd.z);
        let mut edge = self.cars[i].bot_edge;
        let end = self.course.nodes[self.course.edges[edge].1];
        if length(end[0] - at.x, end[1] - at.z) < (speed * 0.3).clamp(7.0, 13.0) {
            edge = self.course.next_edge(edge, i % 2 == 1);
            self.cars[i].bot_edge = edge;
        } else if length(end[0] - at.x, end[1] - at.z) > 75.0
            && let Some(found) = self.road.surface(at.x, at.z).edge
        {
            edge = found;
            self.cars[i].bot_edge = edge;
        }
        let ahead = (speed * 0.45).clamp(7.0, 15.0);
        let (mut target, over) = self.road.target(at.x, at.z, edge, ahead);
        if over > 0.0 {
            let next = self.course.next_edge(edge, i % 2 == 1);
            target = self.road.target(at.x, at.z, next, over).0;
        }
        for pose in &self.train.poses {
            let (dx, dz) = (pose[0] - at.x, pose[2] - at.z);
            let forward = dx * fwd.x + dz * fwd.z;
            let side = dx * fwd.z - dz * fwd.x;
            if (0.0..24.0).contains(&forward) && side.abs() < 4.0 {
                let away = if side > -0.5 { -5.0 } else { 5.0 };
                target[0] += fwd.z * away;
                target[1] -= fwd.x * away;
                break;
            }
        }
        let delta = wrap(atan2f(target[0] - at.x, target[1] - at.z) - yaw);
        // Look further down the road than we steer, and slow for what's there.
        let far = (speed * 1.2).clamp(14.0, 40.0);
        let (mut beyond, over) = self.road.target(at.x, at.z, edge, far);
        if over > 0.0 {
            let next = self.course.next_edge(edge, i % 2 == 1);
            beyond = self.road.target(at.x, at.z, next, over).0;
        }
        let coming = wrap(atan2f(beyond[0] - at.x, beyond[1] - at.z) - yaw).abs();
        let car = &mut self.cars[i];
        if car.stuck > 0.7 && car.backing <= 0.0 {
            car.backing = 0.9;
        }
        car.backing = (car.backing - DT).max(0.0);
        if car.backing > 0.0 {
            return Input {
                steer: if delta > 0.0 { -1.0 } else { 1.0 },
                throttle: -1.0,
                ..Input::default()
            };
        }
        // The pack keeps close to the player so there's always someone to shove.
        let pace = (31.0 - lead * 0.09).clamp(22.0, 38.0);
        let desired = pace - delta.abs().min(1.5) * 10.0 - coming.min(1.6) * 9.0;
        Input {
            steer: (delta * 2.6).clamp(-1.0, 1.0),
            throttle: if delta.abs() > 2.4 && speed < 4.0 {
                -1.0
            } else {
                ((desired - speed) * 0.25).clamp(-0.6, 1.0)
            },
            boost: delta.abs() < 0.1 && lead < -25.0,
            handbrake: delta.abs() > 0.75 && speed > 15.0,
        }
    }

    fn emit(&mut self, i: usize, kind: &'static str, by: Option<usize>, points: u32, power: f32) {
        let p = self.world.bodies[self.cars[i].body].translation();
        self.events.push(Event {
            kind,
            car: i,
            by,
            x: p.x,
            y: p.y,
            z: p.z,
            points,
            power,
        });
    }

    /// `[id, x, y, z, qx, qy, qz, qw]` for every loose piece that moved since it was last asked.
    pub fn moved(&mut self) -> Vec<f32> {
        let mut out = Vec::new();
        for (id, body) in self.bodies.iter_mut().enumerate() {
            if !body.free {
                continue;
            }
            let b = &self.world.bodies[body.handle];
            let asleep = b.is_sleeping();
            if asleep && body.sent {
                continue;
            }
            body.sent = asleep;
            let p = b.translation();
            let q = b.rotation();
            out.extend_from_slice(&[id as f32, p.x, p.y, p.z, q.x, q.y, q.z, q.w]);
        }
        out
    }

    pub fn snapshot(&mut self) -> String {
        #[derive(Serialize)]
        struct Out {
            active: bool,
            vehicle: &'static str,
            x: f32,
            y: f32,
            z: f32,
            q: [f32; 4],
            yaw: f32,
            vx: f32,
            vy: f32,
            vz: f32,
            grounded: bool,
            flame: bool,
            boost: f32,
            life: u32,
            score: u32,
            lap: u32,
            place: u32,
            tumble: f32,
            damage: Vec<u8>,
            wheels: Vec<[f32; 3]>,
        }
        #[derive(Serialize)]
        struct Frame<'a> {
            tick: u32,
            cars: Vec<Out>,
            events: &'a [Event],
            names: &'a [&'a str],
            spawned: &'a [Spawned],
            train: &'a [[f32; 5]],
            willy: [f32; 3],
        }
        let cars = self
            .cars
            .iter()
            .map(|car| {
                let body = &self.world.bodies[car.body];
                let (p, q, v) = (body.translation(), *body.rotation(), body.linvel());
                Out {
                    active: car.active,
                    vehicle: ROSTER[car.vehicle].0,
                    x: p.x,
                    y: p.y,
                    z: p.z,
                    q: [q.x, q.y, q.z, q.w],
                    yaw: yaw_of(q),
                    vx: v.x,
                    vy: v.y,
                    vz: v.z,
                    grounded: car.grounded,
                    flame: car.flame,
                    boost: car.boost,
                    life: car.life,
                    score: car.score,
                    lap: car.lap,
                    place: car.place,
                    tumble: car.tumble,
                    damage: car.parts.clone(),
                    wheels: car.wheel_poses(),
                }
            })
            .collect();
        let frame = serde_json::to_string(&Frame {
            tick: self.tick,
            cars,
            events: &self.events,
            names: &NAMES,
            spawned: &self.spawned,
            train: &self.train.poses,
            willy: hazard::willy(&self.route, self.tick),
        })
        .expect("finite simulation state");
        self.events.clear();
        frame
    }
}

impl Course {
    fn next_edge(&self, edge: usize, shortcut: bool) -> usize {
        let to = self.edges[edge].1;
        let mut links = self.edges.iter().enumerate().filter(|(_, e)| e.0 == to);
        let first = links.next().expect("connected course").0;
        if shortcut {
            links.next().map_or(first, |(i, _)| i)
        } else {
            first
        }
    }
}

fn yaw_of(q: Rotation) -> f32 {
    let f = q * Vector::Z;
    atan2f(f.x, f.z)
}

fn length(x: f32, z: f32) -> f32 {
    sqrtf(x * x + z * z)
}
fn finite_axis(v: f32) -> f32 {
    if v.is_finite() {
        v.clamp(-1.0, 1.0)
    } else {
        0.0
    }
}
fn wrap(a: f32) -> f32 {
    let tau = core::f32::consts::TAU;
    (a + tau * 0.5).rem_euclid(tau) - tau * 0.5
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(sim: &Simulation, i: usize) -> &RigidBody {
        &sim.world.bodies[sim.cars[i].body]
    }

    fn alone(sim: &mut Simulation, keep: usize) {
        for i in keep..sim.cars.len() {
            sim.cars[i].active = false;
            let handle = sim.cars[i].body;
            sim.world.bodies[handle].set_enabled(false);
        }
    }

    const GO: Input = Input {
        steer: 0.0,
        throttle: 1.0,
        boost: false,
        handbrake: false,
    };

    #[test]
    fn every_car_drives_straight_on_its_springs_and_steers_the_right_way() {
        for (vehicle, (name, _)) in ROSTER.iter().enumerate() {
            let mut sim = Simulation::new();
            alone(&mut sim, 1);
            sim.set_driver(0, true, name);
            assert_eq!(sim.cars[0].vehicle, vehicle);
            // Open paddock, far from anything standing.
            sim.place(0, 600.0, -600.0, 0.0, 0.0);
            for _ in 0..90 {
                sim.step_players(&[Input::default()]);
            }
            let rest = body(&sim, 0).translation().y;
            assert!((-0.12..0.3).contains(&rest), "{name} rests at {rest}");
            assert!(sim.cars[0].grounded, "{name} is on its wheels");
            for _ in 0..150 {
                sim.step_players(&[GO]);
            }
            let b = body(&sim, 0);
            let v = b.linvel().length();
            assert!(v > 18.0 && v < 55.0, "{name} reached {v} m/s");
            assert!(
                (b.translation().x - 600.0).abs() < 6.0,
                "{name} drifted to {}",
                b.translation().x
            );
            assert!((*b.rotation() * Vector::Y).y > 0.9, "{name} stayed upright");
            for _ in 0..30 {
                sim.step_players(&[Input { steer: 1.0, ..GO }]);
            }
            let heading = yaw_of(*body(&sim, 0).rotation());
            assert!(heading > 0.2, "{name} steered left to +yaw, got {heading}");
            assert!(
                (*body(&sim, 0).rotation() * Vector::Y).y > 0.8,
                "{name} upright in the corner"
            );
        }
    }

    #[test]
    fn the_ramp_gives_big_air_and_an_upright_landing() {
        let mut sim = Simulation::new();
        alone(&mut sim, 1);
        sim.place(0, 0.0, -4.0, 0.0, 22.0);
        let mut crashed = false;
        let (mut peak, mut air, mut most) = (0.0f32, 0, 0);
        let mut travel: (f32, f32) = (1.0, -1.0);
        for _ in 0..300 {
            sim.step_players(&[GO]);
            crashed |= sim.cars[0].tumble > 0.0;
            let b = body(&sim, 0);
            peak = peak.max(b.translation().y);
            air = if sim.cars[0].grounded { 0 } else { air + 1 };
            most = most.max(air);
            for w in sim.cars[0].wheel_poses() {
                travel = (travel.0.min(w[0]), travel.1.max(w[0]));
            }
            if b.translation().z > 70.0 {
                break;
            }
        }
        assert!(!crashed, "the run-up, lip and landing are all drivable");
        assert!(
            body(&sim, 0).translation().z > 70.0,
            "it carried on down the road"
        );
        assert!(peak > 5.0, "peak {peak}");
        assert!(most > 50, "airborne ticks {most}");
        assert!(travel.1 - travel.0 > 0.3, "suspension travel {travel:?}");
        assert!(
            (*body(&sim, 0).rotation() * Vector::Y).y > 0.8,
            "landed on the wheels"
        );
        assert_eq!(sim.cars[0].life, 0);
    }

    #[test]
    fn a_car_through_the_pub_brings_it_down_and_the_debris_stays() {
        let mut sim = Simulation::new();
        alone(&mut sim, 1);
        sim.place(0, 36.0, 108.0, 0.0, 32.0);
        let total = sim.pieces.len();
        for _ in 0..240 {
            sim.step_players(&[GO]);
        }
        let loose = sim.bodies.iter().filter(|b| b.free).count();
        assert!(loose > 20, "only {loose} of {total} came loose");
        assert!(body(&sim, 0).translation().z > 122.0, "it ploughed in");
        for _ in 0..600 {
            sim.step_players(&[Input::default()]);
        }
        assert!(sim.bodies.iter().filter(|b| b.free).count() >= loose);
        assert!(sim.bodies.len() >= total);
        for b in sim.bodies.iter().filter(|b| b.free) {
            assert!(
                sim.world.bodies[b.handle].translation().y > -1.0,
                "nothing fell through the world"
            );
        }
    }

    #[test]
    fn a_hard_ram_is_credited_and_parts_come_off() {
        let mut sim = Simulation::new();
        alone(&mut sim, 2);
        sim.place(0, 40.0, -80.0, 0.0, 30.0);
        sim.place(1, 40.0, -71.0, core::f32::consts::FRAC_PI_2, 0.0);
        let mut credited = false;
        sim.tick = 300;
        for _ in 0..120 {
            sim.rams();
            sim.world.step();
            sim.tick += 1;
            for car in &mut sim.cars {
                car.ram_wait = (car.ram_wait - DT).max(0.0);
            }
            credited |= sim
                .events
                .iter()
                .any(|e| e.kind == "crash" && e.car == 1 && e.by == Some(0));
        }
        assert!(credited);
        assert!(sim.cars[1].parts.iter().any(|&p| p > 0), "something bent");
    }

    #[test]
    fn bots_get_round_the_course() {
        let mut sim = Simulation::new();
        for _ in 0..60 * 75 {
            let input = sim.bot_input(0);
            sim.step_players(&[input]);
            sim.events.clear();
        }
        let laps: Vec<_> = sim.cars.iter().map(|c| (c.lap, c.life)).collect();
        let finished = laps.iter().filter(|c| c.0 > 1).count();
        assert!(finished >= 5, "(lap, respawns) {laps:?}");
    }

    #[test]
    fn inputs_replay_bit_for_bit() {
        let mut a = Simulation::new();
        let mut b = Simulation::new();
        for tick in 0..400 {
            let input = Input {
                steer: if tick % 90 > 70 { 1.0 } else { 0.0 },
                ..GO
            };
            a.step_players(&[input]);
            b.step_players(&[input]);
            assert_eq!(a.moved(), b.moved(), "tick {tick}");
            assert_eq!(a.snapshot(), b.snapshot(), "tick {tick}");
        }
    }
}
