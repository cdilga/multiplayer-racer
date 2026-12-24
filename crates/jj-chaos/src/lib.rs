use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

mod sim;
use sim::Simulation;

pub const COURSE: &str = include_str!("course.json");

#[derive(Deserialize)]
struct Course {
    nodes: Vec<[f32; 2]>,
    edges: Vec<(usize, usize, String, f32)>,
    ramp: Ramp,
    spawn: Vec<[f32; 4]>,
    breakables: Vec<(f32, f32, f32, String)>,
    barriers: Vec<[f32; 4]>,
    buildings: Vec<(f32, f32, f32, f32, f32, String)>,
}

#[derive(Deserialize)]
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

    pub fn course() -> String {
        COURSE.into()
    }

    pub fn step(&mut self, steer: f32, throttle: f32, boost: bool, handbrake: bool) {
        self.0.step(Input {
            steer,
            throttle,
            boost,
            handbrake,
        });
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
