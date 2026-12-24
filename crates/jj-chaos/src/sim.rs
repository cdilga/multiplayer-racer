use std::f32::consts::PI;

use libm::{atan2f, cosf, sinf, sqrtf};
use serde::Serialize;

use crate::{COURSE, Course, Input};

const DT: f32 = 1.0 / 60.0;
const RIDE: f32 = 0.75;
const GRAVITY: f32 = 15.0;
const CAR_RADIUS: f32 = 1.37;
const TUMBLE_S: f32 = 1.35;
const NAMES: &[&str] = &["You", "Macca", "Taz", "Roo"];

#[derive(Clone, Serialize)]
struct Car {
    active: bool,
    x: f32,
    y: f32,
    z: f32,
    yaw: f32,
    pitch: f32,
    roll: f32,
    vx: f32,
    vy: f32,
    vz: f32,
    grounded: bool,
    boost: f32,
    flame: bool,
    tumble: f32,
    life: u32,
    score: u32,
    lap: u32,
    shortcut: bool,
    pitch_rate: f32,
    roll_rate: f32,
    air_time: f32,
    bot_edge: usize,
    player_edge: usize,
}

impl Car {
    fn at_spawn([x, z, yaw, speed]: [f32; 4]) -> Self {
        Self {
            active: true,
            x,
            y: RIDE,
            z,
            yaw,
            pitch: 0.0,
            roll: 0.0,
            vx: speed * sinf(yaw),
            vy: 0.0,
            vz: speed * cosf(yaw),
            grounded: true,
            boost: 1.0,
            flame: false,
            tumble: 0.0,
            life: 0,
            score: 0,
            lap: 1,
            shortcut: false,
            pitch_rate: 0.0,
            roll_rate: 0.0,
            air_time: 0.0,
            bot_edge: 0,
            player_edge: 0,
        }
    }
}

#[derive(Serialize)]
struct Chunk {
    x: f32,
    y: f32,
    z: f32,
    vx: f32,
    vy: f32,
    vz: f32,
    angle: f32,
    spin: f32,
    size: f32,
    kind: usize,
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
}

pub struct Simulation {
    course: Course,
    cars: Vec<Car>,
    broken: Vec<bool>,
    chunks: Vec<Chunk>,
    events: Vec<Event>,
    tick: u32,
}

impl Simulation {
    pub fn new() -> Self {
        let course: Course = serde_json::from_str(COURSE).expect("authored course");
        let cars = course.spawn.iter().copied().map(Car::at_spawn).collect();
        Self {
            broken: vec![false; course.breakables.len()],
            course,
            cars,
            chunks: Vec::new(),
            events: Vec::new(),
            tick: 0,
        }
    }

    pub fn set_driver(&mut self, index: usize, active: bool) {
        if index < self.course.spawn.len() {
            return;
        }
        if !active {
            if let Some(car) = self.cars.get_mut(index) {
                car.active = false;
            }
            return;
        }
        if self.cars.get(index).is_some_and(|car| car.active) {
            return;
        }
        // Scan rows behind the starting line until a clear bay is available.
        let spawn = (0..)
            .flat_map(|row| [-3.5, 0.0, 3.5].map(move |x| [x, -4.0 - row as f32 * 5.0, 0.0, 0.0]))
            .find(|[x, z, ..]| {
                self.cars
                    .iter()
                    .all(|car| !car.active || length(car.x - x, car.z - z) > 3.7)
            })
            .expect("finite cars occupy finitely many bays");
        let car = Car::at_spawn(spawn);
        self.cars
            .resize_with(self.cars.len().max(index + 1), || Car {
                active: false,
                ..Car::at_spawn(spawn)
            });
        self.cars[index] = car;
    }

    #[cfg(test)]
    pub fn step(&mut self, input: Input) {
        self.step_players(&[input]);
    }

    pub fn step_players(&mut self, inputs: &[Input]) {
        self.tick += 1;
        for i in 0..self.cars.len() {
            if !self.cars[i].active {
                continue;
            }
            let input = if i > 0 && i < self.course.spawn.len() {
                self.bot_input(i)
            } else {
                inputs.get(i).copied().unwrap_or_default()
            };
            self.drive(i, input);
            self.roadside_contacts(i);
            self.progress(i);
        }
        for a in 0..self.cars.len() {
            for b in a + 1..self.cars.len() {
                if self.cars[a].active && self.cars[b].active {
                    self.car_contact(a, b);
                }
            }
        }
        for chunk in &mut self.chunks {
            for car in &self.cars {
                if car.active
                    && (car.y - chunk.y).abs() < 0.8
                    && length(car.x - chunk.x, car.z - chunk.z) < CAR_RADIUS + chunk.size
                {
                    chunk.vx += (car.vx - chunk.vx) * 0.35;
                    chunk.vz += (car.vz - chunk.vz) * 0.35;
                    chunk.vy = chunk.vy.max(1.4);
                }
            }
            chunk.vy -= GRAVITY * DT;
            chunk.x += chunk.vx * DT;
            chunk.y += chunk.vy * DT;
            chunk.z += chunk.vz * DT;
            chunk.angle += chunk.spin * DT;
            if chunk.y < chunk.size * 0.45 {
                chunk.y = chunk.size * 0.45;
                chunk.vy = (-chunk.vy * 0.3).max(0.0);
                chunk.vx *= 0.94;
                chunk.vz *= 0.94;
                chunk.spin *= 0.90;
            }
        }
    }

    fn drive(&mut self, i: usize, input: Input) {
        let car = &mut self.cars[i];
        let was_grounded = car.grounded;
        let tumbling = car.tumble > 0.0;
        let previous_z = car.z;
        let steer = finite_axis(input.steer);
        let throttle = finite_axis(input.throttle);
        let speed = length(car.vx, car.vz);
        car.flame = input.boost && car.boost > 0.01 && was_grounded && car.tumble == 0.0;
        car.boost = if car.flame {
            (car.boost - 0.37 * DT).max(0.0)
        } else {
            (car.boost + 0.075 * DT).min(1.0)
        };

        if tumbling {
            car.tumble = (car.tumble - DT).max(0.0);
            car.pitch += car.pitch_rate * DT;
            car.roll += car.roll_rate * DT;
            if car.tumble < 0.20 {
                let ease = 8.0 * DT;
                car.pitch -= wrap(car.pitch) * ease;
                car.roll -= wrap(car.roll) * ease;
            }
            if was_grounded {
                car.vx *= 0.94;
                car.vz *= 0.94;
                car.pitch_rate *= 0.92;
                car.roll_rate *= 0.92;
            }
        } else if was_grounded {
            let forward = car.vx * sinf(car.yaw) + car.vz * cosf(car.yaw);
            let on_road = self.course.nearest(car.x, car.z).1;
            let grip = if input.handbrake {
                2.25
            } else if on_road {
                6.8
            } else {
                4.6
            };
            let direction = if forward < -1.0 { -1.0 } else { 1.0 };
            car.yaw += steer
                * direction
                * (speed / 5.0).min(1.0)
                * (if input.handbrake { 2.7 } else { 1.75 })
                * DT;
            let (sx, cz) = (sinf(car.yaw), cosf(car.yaw));
            let side = car.vx * cz - car.vz * sx;
            let engine = if throttle < 0.0 && forward > 1.0 {
                31.0
            } else {
                13.0
            };
            let bonus = if car.flame { 16.0 } else { 0.0 };
            let drag = if on_road { 0.34 } else { 0.60 };
            let drive = (engine * throttle + bonus - forward * drag) * DT;
            car.vx += sx * drive - cz * side * grip * DT;
            car.vz += cz * drive + sx * side * grip * DT;
            car.pitch += (-self.course.grade(car.x, car.z) - car.pitch) * 0.2;
            car.roll += (-steer * speed * 0.004 - car.roll) * 0.18;
        } else {
            car.yaw += steer * 0.95 * DT;
            car.pitch += (-throttle * 0.26 - car.pitch) * 2.2 * DT;
            car.roll += (-steer * 0.35 - car.roll) * 3.2 * DT;
        }

        car.x += car.vx * DT;
        car.z += car.vz * DT;
        let floor = self.course.height(car.x, car.z) + RIDE;
        let ramp = &self.course.ramp;
        if was_grounded
            && car.tumble == 0.0
            && previous_z <= ramp.lip
            && car.z > ramp.lip
            && (car.x - ramp.x).abs() < ramp.half_width
            && car.vz > 1.0
        {
            car.vy = car.vz * ramp.height / (ramp.lip - ramp.start) + 2.3;
            car.grounded = false;
            car.y = ramp.height + RIDE;
        } else if was_grounded && car.tumble == 0.0 && floor >= car.y - 0.12 {
            car.y = floor;
        } else {
            car.vy -= GRAVITY * DT;
            car.y += car.vy * DT;
            car.grounded = car.y <= floor && car.vy <= 0.0;
            if car.grounded {
                car.y = floor;
                car.vy = 0.0;
            }
        }
        if !car.grounded {
            car.air_time += DT;
        } else if !was_grounded {
            let flight = std::mem::take(&mut car.air_time);
            if flight > 0.38 {
                let points = (flight * 100.0) as u32;
                car.score += points;
                self.emit(i, "air", None, points);
            }
        }

        let car = &mut self.cars[i];
        if tumbling && car.tumble == 0.0 {
            car.pitch = 0.0;
            car.roll = 0.0;
            car.y = floor;
            car.vy = 0.0;
            car.grounded = true;
            car.life += 1;
            car.air_time = 0.0;
            car.vx = sinf(car.yaw) * 6.0;
            car.vz = cosf(car.yaw) * 6.0;
            car.score += 100;
            self.emit(i, "flip", None, 100);
        }
    }

    fn bot_input(&mut self, i: usize) -> Input {
        let car = &mut self.cars[i];
        let mut edge = car.bot_edge;
        let mut target = self.course.nodes[self.course.edges[edge].1];
        let speed = length(car.vx, car.vz);
        if length(target[0] - car.x, target[1] - car.z) < (speed * 0.29).clamp(4.0, 10.0) {
            edge = self.course.next_edge(edge, i % 2 == 1);
            car.bot_edge = edge;
            target = self.course.nodes[self.course.edges[edge].1];
        }
        if edge == 0 {
            let lane = self.course.spawn[i][0];
            target[0] += lane * ((46.0 - car.z) / 10.0).clamp(0.0, 1.0);
        }
        let heading = atan2f(target[0] - car.x, target[1] - car.z);
        let delta = wrap(heading - car.yaw);
        let desired = 29.0 - delta.abs().min(1.7) * 9.0;
        Input {
            steer: (delta * 2.9).clamp(-1.0, 1.0),
            throttle: ((desired - speed) * 0.23).clamp(-0.65, 1.0),
            boost: delta.abs() < 0.13 && speed < 27.0 && (edge == 0 || edge == 6),
            handbrake: delta.abs() > 0.65,
        }
    }

    fn progress(&mut self, i: usize) {
        let car = &mut self.cars[i];
        let (edge, on_road) = self.course.nearest(car.x, car.z);
        if !on_road || edge == car.player_edge {
            return;
        }
        let previous = &self.course.edges[car.player_edge];
        if edge == 0 && previous.1 == self.course.edges[0].0 {
            car.lap += 1;
        }
        car.player_edge = edge;
        if self.course.edges[edge].2 == "shortcut" && edge != 11 {
            if !car.shortcut {
                car.shortcut = true;
                self.emit(i, "shortcut", None, 0);
            }
        } else if self.course.edges[edge].2 != "shortcut" {
            car.shortcut = false;
        }
    }

    fn roadside_contacts(&mut self, i: usize) {
        let car = &self.cars[i];
        if car.y > 3.4 {
            return;
        }
        let (x, z) = (car.x, car.z);
        let barrier = self.course.barriers.iter().find_map(|&[ax, az, bx, bz]| {
            let [px, pz] = closest([x, z], [ax, az], [bx, bz]);
            (length(x - px, z - pz) < CAR_RADIUS + 0.2).then_some((px, pz, 0.2))
        });
        let building = self
            .course
            .buildings
            .iter()
            .find_map(|&(bx, bz, w, _, d, _)| {
                let px = x.clamp(bx - w * 0.5, bx + w * 0.5);
                let pz = z.clamp(bz - d * 0.5, bz + d * 0.5);
                (length(x - px, z - pz) < CAR_RADIUS).then_some((px, pz, 0.0))
            });
        if let Some((px, pz, radius)) = barrier.or(building) {
            self.wall(i, px, pz, radius);
        }
        for j in 0..self.course.breakables.len() {
            let (bx, bz, size, _) = self.course.breakables[j];
            if !self.broken[j] && length(x - bx, z - bz) < CAR_RADIUS + size * 0.64 {
                let car = &self.cars[i];
                let speed = length(car.vx, car.vz);
                if speed + car.tumble * 7.0 > 5.5 {
                    self.break_prop(i, j, speed);
                } else {
                    self.wall(i, bx, bz, size * 0.64);
                }
            }
        }
    }

    fn wall(&mut self, i: usize, x: f32, z: f32, radius: f32) {
        let car = &mut self.cars[i];
        let (mut dx, mut dz) = (car.x - x, car.z - z);
        let mut dist = length(dx, dz);
        if dist < 0.001 {
            dx = -sinf(car.yaw);
            dz = -cosf(car.yaw);
            dist = 1.0;
        }
        let (nx, nz) = (dx / dist, dz / dist);
        car.x = x + nx * (CAR_RADIUS + radius);
        car.z = z + nz * (CAR_RADIUS + radius);
        let closing = -(car.vx * nx + car.vz * nz);
        if closing <= 0.0 {
            return;
        }
        car.vx += nx * closing * 1.22;
        car.vz += nz * closing * 1.22;
        if closing > 12.0 {
            self.launch(i, None, nx, nz, closing);
        }
    }

    fn car_contact(&mut self, a: usize, b: usize) {
        let [first, second] = self.cars.get_disjoint_mut([a, b]).expect("distinct cars");
        let (dx, dz) = (second.x - first.x, second.z - first.z);
        let dist = length(dx, dz);
        if !(0.001..2.0 * CAR_RADIUS).contains(&dist) || (first.y - second.y).abs() > 1.25 {
            return;
        }
        let (nx, nz) = (dx / dist, dz / dist);
        let separate = (2.0 * CAR_RADIUS - dist) * 0.5;
        first.x -= nx * separate;
        first.z -= nz * separate;
        second.x += nx * separate;
        second.z += nz * separate;
        let into_a = first.vx * nx + first.vz * nz;
        let into_b = -(second.vx * nx + second.vz * nz);
        let speed = into_a + into_b;
        if speed <= 0.0 {
            return;
        }
        let impulse = speed * 0.58;
        first.vx -= nx * impulse;
        first.vz -= nz * impulse;
        second.vx += nx * impulse;
        second.vz += nz * impulse;
        if speed >= 7.8 {
            if into_a >= into_b {
                self.launch(b, Some(a), nx, nz, speed);
            } else {
                self.launch(a, Some(b), -nx, -nz, speed);
            }
        }
    }

    fn launch(&mut self, i: usize, by: Option<usize>, nx: f32, nz: f32, speed: f32) {
        let car = &mut self.cars[i];
        if car.tumble > 0.0 {
            return;
        }
        car.tumble = TUMBLE_S;
        car.grounded = false;
        car.vy = (6.9 + speed * 0.17).min(12.0);
        car.vx += nx * 4.8;
        car.vz += nz * 4.8;
        let side = nx * cosf(car.yaw) - nz * sinf(car.yaw);
        car.roll_rate = 7.0 * if side < 0.0 { -1.0 } else { 1.0 };
        car.pitch_rate = 3.0 * (nx * sinf(car.yaw) + nz * cosf(car.yaw));
        if let Some(by) = by {
            self.cars[by].score += 180;
            self.cars[by].boost = (self.cars[by].boost + 0.5).min(1.0);
        }
        self.emit(i, "crash", by, if by.is_some() { 180 } else { 0 });
    }

    fn break_prop(&mut self, i: usize, j: usize, speed: f32) {
        let (x, z, size, ref material) = self.course.breakables[j];
        self.broken[j] = true;
        let car = &mut self.cars[i];
        let kind = match material.as_str() {
            "tank" => 1,
            "hay" => 2,
            _ => 0,
        };
        for n in 0..7 {
            let a = n as f32 * 2.399_963 + j as f32;
            let lateral = size * (0.5 + (n % 3) as f32);
            self.chunks.push(Chunk {
                x: x + cosf(a) * 0.32,
                y: size * 0.45 + n as f32 * 0.08,
                z: z + sinf(a) * 0.32,
                vx: car.vx * 0.42 + cosf(a) * lateral,
                vy: 3.0 + n as f32 * 0.66,
                vz: car.vz * 0.42 + sinf(a) * lateral,
                angle: a,
                spin: lateral * 3.4,
                size: size * (0.23 + (n % 3) as f32 * 0.075),
                kind,
            });
        }
        car.score += 50;
        self.events.push(Event {
            kind: "break",
            car: i,
            by: None,
            x,
            y: size * 0.5,
            z,
            points: 50,
        });
        if kind == 1 && speed > 13.0 {
            let (nx, nz) = (sinf(car.yaw + 0.65), cosf(car.yaw + 0.65));
            self.launch(i, None, nx, nz, speed);
        }
    }

    fn emit(&mut self, i: usize, kind: &'static str, by: Option<usize>, points: u32) {
        let car = &self.cars[i];
        self.events.push(Event {
            kind,
            car: i,
            by,
            x: car.x,
            y: car.y,
            z: car.z,
            points,
        });
    }

    pub fn snapshot(&mut self) -> String {
        #[derive(Serialize)]
        struct Frame<'a> {
            tick: u32,
            cars: &'a [Car],
            broken: &'a [bool],
            chunks: &'a [Chunk],
            events: &'a [Event],
            names: &'a [&'a str],
        }
        let frame = serde_json::to_string(&Frame {
            tick: self.tick,
            cars: &self.cars,
            broken: &self.broken,
            chunks: &self.chunks,
            events: &self.events,
            names: NAMES,
        })
        .expect("finite simulation state");
        self.events.clear();
        frame
    }
}

impl Course {
    fn grade(&self, x: f32, z: f32) -> f32 {
        let r = &self.ramp;
        if (x - r.x).abs() < r.half_width && z >= r.start && z <= r.lip {
            r.height / (r.lip - r.start)
        } else {
            0.0
        }
    }

    fn height(&self, x: f32, z: f32) -> f32 {
        (z - self.ramp.start) * self.grade(x, z)
    }

    fn nearest(&self, x: f32, z: f32) -> (usize, bool) {
        let mut best = (0, false, f32::INFINITY);
        for (i, &(a, b, _, width)) in self.edges.iter().enumerate() {
            let [px, pz] = closest([x, z], self.nodes[a], self.nodes[b]);
            let d = (x - px).powi(2) + (z - pz).powi(2);
            if d < best.2 {
                best = (i, d < width * width, d);
            }
        }
        (best.0, best.1)
    }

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

fn closest([x, z]: [f32; 2], [ax, az]: [f32; 2], [bx, bz]: [f32; 2]) -> [f32; 2] {
    let (dx, dz) = (bx - ax, bz - az);
    let u = (((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)).clamp(0.0, 1.0);
    [ax + dx * u, az + dz * u]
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
    (a + PI).rem_euclid(2.0 * PI) - PI
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bots_complete_the_main_loop_and_cut() {
        let mut sim = Simulation::new();
        // Keep the player on the same controller as the bots for this course check.
        let mut shortest = false;
        for _ in 0..60 * 38 {
            let input = sim.bot_input(0);
            sim.step(input);
            shortest |= sim
                .events
                .iter()
                .any(|e| e.kind == "shortcut" && e.car % 2 == 1);
            sim.events.clear();
        }
        for (index, car) in sim.cars.iter().enumerate() {
            assert!(
                car.lap > 1,
                "car {index} never completed the graph at ({:.1}, {:.1}), edge {}",
                car.x,
                car.z,
                car.bot_edge
            );
        }
        assert!(shortest, "an alternate-edge bot took the dirt cut");
    }

    #[test]
    fn keyboard_inputs_replay_the_ramp() {
        let mut original = Simulation::new();
        let mut replayed = Simulation::new();
        for sim in [&mut original, &mut replayed] {
            sim.cars.truncate(1);
            sim.cars[0].z = 8.0;
            sim.cars[0].vz = 22.0;
        }
        let mut flew = false;
        let mut landed = false;
        for tick in 0..140 {
            let input = Input {
                throttle: 1.0,
                ..Input::default()
            };
            original.step(input);
            replayed.step(input);
            let car = &original.cars[0];
            flew |= !car.grounded && car.y > 3.5;
            landed |= flew && car.grounded && car.tumble == 0.0 && car.vz > 18.0;
            assert_eq!(original.snapshot(), replayed.snapshot(), "tick {tick}");
        }
        assert!(
            flew && landed,
            "the Cruz flew the ramp and drove on upright"
        );
    }

    #[test]
    fn a_ram_flips_a_rival_into_breakable_cargo_and_the_debris_stays() {
        let mut sim = Simulation::new();
        sim.cars.truncate(2);
        sim.course.breakables[0] = (44.0, -29.1, 1.3, "crate".into());
        sim.cars[0].x = 44.0;
        sim.cars[0].z = -32.4;
        sim.cars[0].vz = 4.0;
        sim.cars[1].x = 44.0;
        sim.cars[1].z = -34.95;
        sim.cars[1].vz = 24.0;
        sim.car_contact(0, 1);
        assert_eq!(sim.events[0].by, Some(1));
        sim.cars.truncate(1);
        let mut inverted = false;
        let mut recovered = false;
        for tick in 0..60 * 10 {
            sim.step(Input::default());
            let car = &sim.cars[0];
            inverted |= cosf(car.roll) < 0.0;
            recovered |= tick < 120 && car.tumble == 0.0 && car.grounded;
        }
        assert!(recovered, "back on its wheels in under 2 s");
        assert!(inverted);
        assert!(sim.broken[0]);
        assert!(sim.chunks.len() >= 7);
    }
}
