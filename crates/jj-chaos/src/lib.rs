use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

mod car;
mod hazard;
mod road;
mod room_wire;
mod sim;
mod vehicle;
mod world;
use sim::Simulation;

pub const COURSE: &str = include_str!("course.json");

#[derive(Deserialize, Serialize)]
struct Course {
    nodes: Vec<[f32; 2]>,
    elevations: Vec<f32>,
    edges: Vec<(usize, usize, String, f32)>,
    ramp: Ramp,
    spawn: Vec<[f32; 4]>,
    breakables: Vec<(f32, f32, f32, String)>,
    barriers: Vec<[f32; 4]>,
    buildings: Vec<(f32, f32, f32, f32, f32, String)>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Ramp {
    x: f32,
    start: f32,
    lip: f32,
    height: f32,
    half_width: f32,
}

#[derive(Clone, Copy, Default, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub steer: f32,
    pub throttle: f32,
    pub boost: bool,
    pub handbrake: bool,
}

#[wasm_bindgen]
pub struct Chaos(Simulation);

#[wasm_bindgen]
impl Chaos {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self(Simulation::new())
    }

    /// Everything that doesn't change in a round: course, road mesh, standing pieces and the roster's parts.
    pub fn course() -> String {
        let (course, road, pieces) = sim::load_course();
        let mut data = serde_json::to_value(&course).expect("course JSON");
        data["road"] = serde_json::to_value(road.paths).expect("road JSON");
        data["pieces"] = serde_json::to_value(pieces).expect("pieces JSON");
        data["vehicles"] = (0..vehicle::ROSTER.len())
            .map(|i| {
                let profile = vehicle::Profile::load(i);
                let parts: Vec<_> = profile
                    .geometry
                    .parts
                    .iter()
                    .map(
                        |p| serde_json::json!({"name": p.name, "pivot": p.pivot, "hinge": p.hinge}),
                    )
                    .collect();
                serde_json::json!({"id": profile.vehicle, "parts": parts})
            })
            .collect();
        serde_json::to_string(&data).expect("course JSON")
    }

    /// Transforms of loose pieces that moved since the last call.
    pub fn moved(&mut self) -> Vec<f32> {
        self.0.moved()
    }

    pub fn set_driver(&mut self, index: usize, active: bool, vehicle: &str) {
        self.0.set_driver(index, active, vehicle);
    }

    pub fn place(&mut self, car: usize, x: f32, z: f32, yaw: f32, speed: f32) {
        self.0.place(car, x, z, yaw, speed);
    }

    pub fn step_players(&mut self, axes: &[f32]) {
        let inputs: Vec<_> = axes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|axis| Input {
                steer: axis[0],
                throttle: axis[1],
                boost: axis[2] != 0.0,
                handbrake: axis[3] != 0.0,
            })
            .collect();
        self.0.step_players(&inputs);
    }

    pub fn snapshot(&mut self) -> String {
        self.0.snapshot()
    }
}

impl Default for Chaos {
    fn default() -> Self {
        Self::new()
    }
}
