//! One car: a Rapier rigid body on raycast suspension, with our own tyre, air and recovery model on top.

use libm::{atan2f, sinf, sqrtf};
use rapier3d::control::{DynamicRayCastVehicleController, WheelTuning};
use rapier3d::prelude::*;

use crate::Input;
use crate::sim::{DT, GRAVITY, groups};
use crate::vehicle::Profile;

const REST: f32 = 0.42;
const TRAVEL: f32 = 0.32;

pub struct Car {
    pub active: bool,
    pub vehicle: usize,
    pub profile: Profile,
    pub body: RigidBodyHandle,
    pub rig: DynamicRayCastVehicleController,
    pub input: Input,
    pub boost: f32,
    pub flame: bool,
    pub grounded: bool,
    pub tumble: f32,
    pub air_time: f32,
    pub inverted: bool,
    pub life: u32,
    pub score: u32,
    pub lap: u32,
    pub place: u32,
    pub progress: f32,
    pub player_edge: usize,
    pub bot_edge: usize,
    pub shortcut: bool,
    /// 0 intact, 1 loose, 2 detached; indexed like the profile's parts.
    pub parts: Vec<u8>,
    health: Vec<f32>,
    pub steer: f32,
    pub spin: f32,
    pub stuck: f32,
    pub upside: f32,
    pub repair: f32,
    /// Who last shoved this car, and on which tick.
    pub shoved: Option<(usize, u32)>,
    pub ram_wait: f32,
    /// Seconds a bot keeps reversing out of a wedge.
    pub backing: f32,
    pub before: Vector,
    pub willy: f32,
    pub smashed: (u32, u32),
}

pub fn chassis(profile: &Profile) -> (ColliderBuilder, MassProperties) {
    let points: Vec<Vector> = profile
        .geometry
        .parts
        .iter()
        .filter(|p| !p.name.starts_with("wheel") && p.name != "rider")
        .flat_map(|p| &p.points)
        .map(|&[x, y, z]| Vector::new(x, y.max(0.3), z))
        .collect();
    let (mut lo, mut hi) = (Vector::splat(f32::MAX), Vector::splat(f32::MIN));
    for &p in &points {
        lo = lo.min(p);
        hi = hi.max(p);
    }
    let mut size = hi - lo;
    let mass = profile.tuning.mass;
    if profile.bike() {
        size.x = size.x.max(1.1);
    }
    let inertia = Vector::new(
        size.y * size.y + size.z * size.z,
        size.x * size.x + size.z * size.z,
        size.x * size.x + size.y * size.y,
    ) * (mass / 12.0)
        * 1.25;
    let com = profile.geometry.com;
    let props = MassProperties::new(
        Vector::new(
            com[0],
            (com[1] - profile.tuning.com_lower_m).max(0.25),
            com[2],
        ),
        mass,
        inertia,
    );
    let shape = ColliderBuilder::convex_hull(&points)
        .unwrap_or_else(|| ColliderBuilder::cuboid(size.x * 0.5, size.y * 0.5, size.z * 0.5))
        .density(0.0)
        .friction(0.3)
        .restitution(0.12)
        .collision_groups(groups::car());
    (shape, props)
}

pub fn rig(body: RigidBodyHandle, profile: &Profile) -> DynamicRayCastVehicleController {
    let mut rig = DynamicRayCastVehicleController::new(body);
    rig.index_up_axis = 1;
    rig.index_forward_axis = 2;
    let wheels = profile.contact_wheels();
    let stiffness = if profile.bike() { 34.0 } else { 27.0 };
    let tuning = WheelTuning {
        suspension_stiffness: stiffness,
        suspension_compression: 2.4,
        suspension_damping: 3.1,
        max_suspension_travel: TRAVEL,
        side_friction_stiffness: 0.0,
        friction_slip: 0.0,
        max_suspension_force: profile.tuning.mass * GRAVITY * 2.4,
    };
    let sag = GRAVITY / (wheels.len() as f32 * stiffness);
    for [x, y, z] in wheels {
        rig.add_wheel(
            Vector::new(x, y + REST - sag, z),
            Vector::new(0.0, -1.0, 0.0),
            Vector::new(-1.0, 0.0, 0.0),
            REST,
            profile.geometry.wheel_radius,
            &tuning,
        );
    }
    rig
}

impl Car {
    pub fn new(vehicle: usize, profile: Profile, body: RigidBodyHandle) -> Self {
        let parts = profile.geometry.parts.len();
        Self {
            active: true,
            vehicle,
            rig: rig(body, &profile),
            profile,
            body,
            input: Input::default(),
            boost: 1.0,
            flame: false,
            grounded: true,
            tumble: 0.0,
            air_time: 0.0,
            inverted: false,
            life: 0,
            score: 0,
            lap: 1,
            place: 1,
            progress: 0.0,
            player_edge: 0,
            bot_edge: 0,
            shortcut: false,
            parts: vec![0; parts],
            health: vec![100.0; parts],
            steer: 0.0,
            spin: 0.0,
            stuck: 0.0,
            upside: 0.0,
            repair: 0.0,
            shoved: None,
            ram_wait: 0.0,
            backing: 0.0,
            before: Vector::ZERO,
            willy: 0.0,
            smashed: (0, 0),
        }
    }

    pub fn restore(&mut self) {
        self.parts.iter_mut().for_each(|p| *p = 0);
        self.health.iter_mut().for_each(|h| *h = 100.0);
        self.rig = rig(self.body, &self.profile);
        self.tumble = 0.0;
        self.stuck = 0.0;
        self.upside = 0.0;
        self.repair = 0.0;
        self.air_time = 0.0;
        self.inverted = false;
    }

    pub fn part(&self, name: &str) -> Option<usize> {
        self.profile
            .geometry
            .parts
            .iter()
            .position(|p| p.name == name)
    }

    pub fn missing_wheels(&self) -> usize {
        self.profile
            .geometry
            .parts
            .iter()
            .zip(&self.parts)
            .filter(|(p, state)| p.name.starts_with("wheel") && **state == 2)
            .count()
    }

    pub fn rider_off(&self) -> bool {
        self.part("rider").is_some_and(|i| self.parts[i] == 2)
    }

    /// Hurts the part facing a hit from `from` (car space). Returns parts that just came off.
    pub fn damage(&mut self, from: Vector, hurt: f32) -> Vec<usize> {
        let fore = if from.z > 0.0 { "F" } else { "R" };
        let side = if from.x > 0.0 { "L" } else { "R" };
        let mut targets = Vec::new();
        if self.profile.bike() {
            if from.z > from.x.abs() {
                targets.push(("front".into(), 1.0));
                targets.push(("wheel_F".into(), 0.55));
            } else {
                targets.push(("back".into(), 1.0));
                targets.push((String::from("wheel_R"), 0.45));
            }
        } else if from.z.abs() > from.x.abs() * 1.2 {
            targets.push((
                String::from(if from.z > 0.0 { "front" } else { "back" }),
                1.0,
            ));
            targets.push((format!("wheel_{fore}{side}"), 0.4));
        } else {
            targets.push((format!("door_{fore}{side}"), 1.4));
            targets.push((format!("wheel_{fore}{side}"), 0.75));
        }
        let mut off = Vec::new();
        for (name, share) in targets {
            let Some(i) = self.part(&name) else { continue };
            if self.parts[i] == 2 {
                continue;
            }
            self.health[i] -= hurt * share;
            if self.health[i] <= 0.0 {
                self.parts[i] = 2;
                off.push(i);
            } else if self.health[i] < 62.0 {
                self.parts[i] = 1;
            }
        }
        off
    }

    /// Takes the physics wheels under a lost wheel away, so that corner drops and drags.
    pub fn drop_wheel(&mut self, part: usize) {
        let pivot = self.profile.geometry.parts[part].pivot;
        let points = self.profile.contact_wheels();
        let bike = self.profile.bike();
        for (wheel, at) in self.rig.wheels_mut().iter_mut().zip(points) {
            if (bike || at[0] * pivot[0] > 0.0) && at[2] * pivot[2] > 0.0 {
                wheel.max_suspension_force = 0.0;
                wheel.radius = 0.05;
            }
        }
    }

    /// Wheel drop below its design position, spin and steer, one per drawn wheel.
    pub fn wheel_poses(&self) -> Vec<[f32; 3]> {
        let one = |i: usize| {
            let w = &self.rig.wheels()[i];
            let hard = w.chassis_connection_point_cs.y;
            let length = w
                .raycast_info()
                .suspension_length
                .clamp(0.02, REST + TRAVEL);
            hard - length
        };
        let pivots = &self.profile.geometry.wheels;
        pivots
            .iter()
            .enumerate()
            .map(|(i, pivot)| {
                let centre = if self.profile.bike() {
                    (one(i * 2) + one(i * 2 + 1)) * 0.5
                } else {
                    one(i)
                };
                [
                    (centre - pivot[1]).clamp(-0.34, 0.3),
                    self.spin,
                    if pivot[2] > 0.0 { self.steer } else { 0.0 },
                ]
            })
            .collect()
    }

    /// Suspension, then tyres, engine and air control, all as impulses on the body before the step.
    pub fn drive(&mut self, world: &mut PhysicsWorld) {
        let queries = world.broad_phase.as_query_pipeline_mut(
            world.narrow_phase.query_dispatcher(),
            &mut world.bodies,
            &mut world.colliders,
            QueryFilter::default()
                .exclude_rigid_body(self.body)
                .groups(groups::wheel_ray()),
        );
        self.rig.update_vehicle(DT, queries);
        let Some(body) = world.bodies.get_mut(self.body) else {
            return;
        };
        let t = &self.profile.tuning;
        let input = self.input;
        let q = *body.rotation();
        let (up, fwd) = (q * Vector::Y, q * Vector::Z);
        let v = body.linvel();
        let speed = sqrtf(v.x * v.x + v.z * v.z);
        let along = v.dot(fwd);
        let com = body.center_of_mass();
        let mass = body.mass();
        let contacts: Vec<_> = self
            .rig
            .wheels()
            .iter()
            .enumerate()
            .filter(|(_, w)| w.raycast_info().is_in_contact && w.wheel_suspension_force > 0.0)
            .map(|(i, w)| {
                (
                    i,
                    w.raycast_info().contact_point_ws,
                    w.raycast_info().contact_normal_ws,
                    w.wheel_suspension_force,
                )
            })
            .collect();
        self.grounded = contacts.len() >= 2 && up.y > 0.35;
        let wrecked = self.tumble > 0.0 || self.rider_off();
        let throttle = if wrecked { 0.0 } else { input.throttle };
        let steer_in = if wrecked { 0.0 } else { input.steer };
        self.flame = input.boost && self.boost > 0.01 && !wrecked;
        self.boost = if self.flame {
            (self.boost - 0.34 * DT).max(0.0)
        } else {
            (self.boost + 0.08 * DT).min(1.0)
        };
        let lock = t.max_steer_rad / (1.0 + speed / t.steer_falloff_mps);
        let wobble = if self
            .parts
            .iter()
            .zip(&self.profile.geometry.parts)
            .any(|(s, p)| *s == 1 && p.name.starts_with("wheel"))
        {
            sinf(self.spin * 0.9) * 0.05
        } else {
            0.0
        };
        self.steer += (steer_in * lock + wobble - self.steer) * 0.35;
        self.spin += along * DT / self.profile.geometry.wheel_radius;

        let points = self.profile.contact_wheels();
        let driven = |i: usize| match t.drive.as_str() {
            "Front" => points[i][2] > 0.0,
            "Rear" => points[i][2] < 0.0,
            _ => true,
        };
        let driving = contacts.iter().filter(|c| driven(c.0)).count() as f32;
        let force = if throttle > 0.0 {
            if along < -1.0 {
                t.max_brake_force * throttle
            } else {
                t.max_engine_force
                    .min(t.max_engine_power_w / along.max(1.0))
                    * throttle
            }
        } else if along > 1.0 {
            t.max_brake_force * throttle
        } else {
            t.max_reverse_force * 2.2 * throttle
        };
        let off_road = contacts.iter().all(|c| c.1.y < 0.01);
        for &(i, contact, normal, load) in &contacts {
            let rear = points[i][2] < 0.0;
            let angle = if rear { 0.0 } else { self.steer };
            let heading = Rotation::from_axis_angle(up, angle) * fwd;
            let ahead = (heading - normal * heading.dot(normal)).normalize_or_zero();
            let side = normal.cross(ahead);
            let slide = input.handbrake && rear;
            let (bite, mu) = if slide {
                (0.05, 0.55)
            } else {
                (0.34, t.friction_slip * 0.9)
            };
            let mu = if off_road { mu * 0.8 } else { mu };
            let lateral = body.velocity_at_point(contact).dot(side);
            let grip = (-lateral * mass / points.len() as f32 * bite)
                .clamp(-mu * load * DT, mu * load * DT);
            let height = (com - contact).dot(up).max(0.0);
            if !wrecked {
                // Bikes are held up by the grip acting low; cars lean on their springs.
                let lean = if self.profile.bike() { 0.12 } else { 0.55 };
                body.apply_impulse_at_point(side * grip, contact + up * (height * lean), true);
            }
            if driven(i) && driving > 0.0 {
                body.apply_impulse_at_point(
                    ahead * (force / driving * DT),
                    contact + up * (height * 0.1),
                    true,
                );
            }
        }
        let flat = Vector::new(v.x, 0.0, v.z);
        if !contacts.is_empty() {
            let rolling =
                if throttle == 0.0 { 1.6 } else { 0.0 } + if off_road { 0.7 } else { 0.0 };
            body.apply_impulse(
                -flat * (mass * (0.07 + 0.0062 * speed) * DT)
                    - flat.normalize_or_zero() * (mass * rolling * (speed / 4.0).min(1.0) * DT),
                true,
            );
        }
        if self.flame {
            let push = if self.grounded { 15.0 } else { 9.0 };
            body.apply_impulse(fwd * (mass * push * DT), true);
        }

        let mut w = body.angvel();
        if self.grounded && !wrecked {
            let normal = contacts
                .iter()
                .fold(Vector::ZERO, |a, c| a + c.2)
                .normalize_or_zero();
            // Yaw follows the stick; the rear letting go lets it spin further.
            let direction = if along < -1.0 { -1.0 } else { 1.0 };
            let turn =
                if input.handbrake { 3.3 } else { 2.15 } * (1.0 - 0.3 * (speed / 40.0).min(1.0));
            let want = steer_in * direction * (speed / 7.0).min(1.0) * turn;
            let yaw = w.dot(up);
            w += up * ((want - yaw) * if input.handbrake { 0.08 } else { 0.16 });
            // Anti-roll: lean on the springs, don't fall over on a corner.
            let hold = if self.profile.bike() { 30.0 } else { 9.0 };
            w += up.cross(normal) * (hold * DT);
            w -= fwd * (w.dot(fwd) * 3.0 * DT);
            let right = q * Vector::X;
            if fwd.y > 0.3 {
                // Wheelie bar: the front can come up, not over.
                w += right * ((fwd.y - 0.3) * 7.0 - w.dot(right)).max(0.0);
            }
            if self.profile.bike() {
                // The rider balances it; the lean is drawn, not simulated.
                w += fwd * (up.cross(normal).dot(fwd) * 9.0 - w.dot(fwd));
            }
        } else if !self.grounded && !wrecked {
            let right = q * Vector::X;
            let trick = input.handbrake;
            let yaw = steer_in * if trick { 4.6 } else { 1.3 };
            w += up * ((yaw - w.dot(up)) * 3.5 * DT);
            if trick {
                w += right * ((throttle * 4.8 - w.dot(right)) * 4.0 * DT);
            } else {
                // Level the car to its flight path so landing it is the easy default.
                let pitch = atan2f(-fwd.y, sqrtf(fwd.x * fwd.x + fwd.z * fwd.z));
                let path = -atan2f(v.y, speed.max(4.0)) * 0.55 + throttle * 0.2;
                w += right * ((path - pitch) * 14.0 * DT - w.dot(right) * 4.0 * DT);
                w += up.cross(Vector::Y) * (12.0 * DT);
                w -= fwd * (w.dot(fwd) * 3.0 * DT);
            }
        } else if self.tumble <= 0.0 {
            w += up.cross(Vector::Y) * (8.0 * DT);
        }
        body.set_angvel(w, true);
    }
}
