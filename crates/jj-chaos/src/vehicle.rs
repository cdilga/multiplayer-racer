//! The roster's measured geometry and tuning (`assets/profiles/<id>.json`), shared with the models.

use serde::Deserialize;

/// Roster order (`web/shared/src/roster.json`); bots take one each.
pub const ROSTER: [(&str, &str); 7] = [
    (
        "cruz-missile",
        include_str!("../../../assets/profiles/cruz-missile.json"),
    ),
    (
        "tradie-ute",
        include_str!("../../../assets/profiles/tradie-ute.json"),
    ),
    (
        "hawk-dash",
        include_str!("../../../assets/profiles/hawk-dash.json"),
    ),
    (
        "lion-president",
        include_str!("../../../assets/profiles/lion-president.json"),
    ),
    (
        "au-hawk",
        include_str!("../../../assets/profiles/au-hawk.json"),
    ),
    (
        "postie-bike",
        include_str!("../../../assets/profiles/postie-bike.json"),
    ),
    (
        "pig-catcher",
        include_str!("../../../assets/profiles/pig-catcher.json"),
    ),
];

#[derive(Clone, Deserialize)]
pub struct Profile {
    pub vehicle: String,
    pub geometry: Geometry,
    pub tuning: Tuning,
}

#[derive(Clone, Deserialize)]
pub struct Geometry {
    pub wheels: Vec<[f32; 3]>,
    pub wheel_radius: f32,
    pub com: [f32; 3],
    pub parts: Vec<Part>,
}

#[derive(Clone, Deserialize)]
pub struct Part {
    pub name: String,
    pub pivot: [f32; 3],
    pub hinge: Option<([f32; 3], f32, f32)>,
    pub points: Vec<[f32; 3]>,
}

#[derive(Clone, Deserialize)]
pub struct Tuning {
    pub mass: f32,
    pub friction_slip: f32,
    pub max_engine_force: f32,
    pub max_engine_power_w: f32,
    pub max_reverse_force: f32,
    pub max_brake_force: f32,
    pub max_steer_rad: f32,
    pub steer_falloff_mps: f32,
    pub drive: String,
    pub com_lower_m: f32,
}

impl Profile {
    pub fn load(index: usize) -> Self {
        serde_json::from_str(ROSTER[index % ROSTER.len()].1).expect("roster profile")
    }

    pub fn index_of(id: &str) -> Option<usize> {
        ROSTER.iter().position(|(name, _)| *name == id)
    }

    pub fn bike(&self) -> bool {
        self.geometry.wheels.len() == 2
    }

    /// Bikes stand on an invisible pair of wheels per axle so they stay up without a balancing trick.
    pub fn contact_wheels(&self) -> Vec<[f32; 3]> {
        if self.bike() {
            self.geometry
                .wheels
                .iter()
                .flat_map(|&[_, y, z]| [[0.5, y, z], [-0.5, y, z]])
                .collect()
        } else {
            self.geometry.wheels.clone()
        }
    }
}
