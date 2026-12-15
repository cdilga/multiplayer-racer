//! Part health and damage episodes (P1-S04a, plan §6.3, R86): every part of a car is its own collider on the chassis
//! body, so a contact's collider names the part. Contacts that close fast enough aggregate over a short game-time
//! window per (car, part, other body) into an **episode**; an episode turns its summed normal impulse into health loss
//! (`damage = k × Σ impulse`). A part goes intact → loose (health at or below half) → detached (health 0), and this
//! module only records that *state*: springs, detaching and debris are S04b, wrecks S04c. No dents.
//!
//! Part indices follow the vehicle contract's order (`jj_contracts::vehicle::PARTS`): `core`, `front`, `back`, the four
//! doors (FL, FR, RL, RR), the four wheels (FL, FR, RL, RR). `core` has a collider but no health.

pub mod episodes;
pub mod springs;

use serde::{Deserialize, Serialize};

use crate::profile::DamageTuning;

/// The contract's part names, in index order.
pub const PART_NAMES: [&str; PARTS] = [
    "core", "front", "back", "door_FL", "door_FR", "door_RL", "door_RR", "wheel_FL", "wheel_FR",
    "wheel_RL", "wheel_RR",
];
pub const PARTS: usize = 11;
pub const CORE: usize = 0;
pub const FRONT: usize = 1;
pub const BACK: usize = 2;
/// The first door and the first wheel.
pub const DOOR_FL: usize = 3;
pub const WHEEL_FL: usize = 7;

/// The part named `name` (`front`, `door_FL`…).
pub fn part_index(name: &str) -> Option<usize> {
    PART_NAMES.iter().position(|&n| n == name)
}

pub fn is_wheel(part: usize) -> bool {
    part >= WHEEL_FL
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PartState {
    Intact,
    /// Health at or below `loose_fraction` of its start: still attached (the swing is S04b).
    Loose,
    /// Health 0.
    Detached,
}

impl PartState {
    pub fn name(self) -> &'static str {
        match self {
            Self::Intact => "intact",
            Self::Loose => "loose",
            Self::Detached => "detached",
        }
    }
}

/// What a car's part hit, for the wire's cause and the instigator's attribution.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum OtherBody {
    /// Another car's chassis (any of its parts).
    Car { car: u32 },
    /// A dynamic prop or debris body (its index in the sim's props).
    Prop { prop: u32 },
    /// Static scenery, barriers, buildings and the ground.
    Scenery,
}

impl OtherBody {
    /// The key that orders and distinguishes other bodies inside an episode key.
    fn key(self) -> (u8, u32) {
        match self {
            Self::Car { car } => (0, car),
            Self::Prop { prop } => (1, prop),
            Self::Scenery => (2, 0),
        }
    }
}

/// The car that last put a qualifying impulse into a body, and when (the causal owner, for S10/W02 attribution).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Owner {
    pub car: u32,
    pub tick: u64,
}

/// One finished episode: a part took a window's worth of qualifying impulse from one other body.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpisodeRecord {
    pub car: u32,
    /// The part's index (see [`PART_NAMES`]).
    pub part: u8,
    pub other: OtherBody,
    /// The other body's causal owner: the car itself for a car, the car that last hit it for a prop, none for scenery.
    /// In a derby a car shoved into scenery or junk by another car's hit names that car (`derby::rules`).
    pub other_owner: Option<Owner>,
    /// Σ of the normal impulses counted in the window, N·s.
    pub impulse: f32,
    /// The fastest closing speed among the counted contacts, m/s.
    pub closing_mps: f32,
    /// The first and the last tick a qualifying impulse landed in the window (the tick counter after that step).
    pub start_tick: u64,
    pub last_tick: u64,
    /// The tick the window closed and the health was charged.
    pub tick: u64,
    /// Health lost to this episode, and the part's health after it.
    pub damage: f32,
    pub health: f32,
    /// The share of the closing speed this car brought (impulse-weighted over the window), for a car-on-car hit: 1 it did
    /// all the driving, 0 it was hit. 0 for anything else. A derby's ledger reads it: a car's own ram scores nobody.
    #[serde(default)]
    pub share: f32,
    /// br-654o.1.3: a weapon's hit (`Sim::weapon_hit`), not a contact: `other` is the thrower's car, which never touched
    /// this one. The derby scores it and a wreck it causes is the thrower's, but its spin-out is not a takedown
    /// (`crate::takedown`). Absent from a contact episode's JSON.
    #[serde(default, skip_serializing_if = "core::ops::Not::not")]
    pub weapon: bool,
}

/// What changed in a car's part states, with the cause (what it hit) and the instigator (the causal owner's car).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "event")]
pub enum DamageEvent {
    Episode(EpisodeRecord),
    PartLoose {
        car: u32,
        part: u8,
        cause: OtherBody,
        instigator: Option<u32>,
    },
    PartDetached {
        car: u32,
        part: u8,
        cause: OtherBody,
        instigator: Option<u32>,
    },
    /// The car was wrecked: its husk stays, its parts popped off, and it respawns at its anchor after the hold.
    /// `cause` is what took the last wheel for a wheel-loss wreck; `instigator` the car whose hit it was (or that last
    /// hit this car, for the others).
    Wrecked {
        car: u32,
        why: WreckWhy,
        cause: Option<OtherBody>,
        instigator: Option<u32>,
    },
}

/// Why a car was wrecked (P1-S04c).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WreckWhy {
    OutOfBounds,
    Flipped,
    /// Two or more wheels detached.
    WheelLoss,
}

/// A car's part health.
#[derive(Clone, Debug, PartialEq)]
pub struct CarDamage {
    pub health: Vec<f32>,
    pub start: Vec<f32>,
    wheel: Vec<bool>,
    /// The nose: the front bumper and the front wheels (a derby's armoured ram, `derby::rules`).
    nose: Vec<bool>,
}

impl CarDamage {
    pub fn new(t: &DamageTuning) -> Self {
        Self::with_parts(t, &PART_NAMES)
    }

    pub fn for_profile(p: &crate::profile::VehicleProfile) -> Self {
        let names: Vec<_> = (0..p.part_count()).map(|i| p.part_name(i)).collect();
        Self::with_parts(&p.tuning.damage, &names)
    }

    fn with_parts(t: &DamageTuning, names: &[&str]) -> Self {
        let wheel: Vec<_> = names.iter().map(|n| n.starts_with("wheel_")).collect();
        let nose = names
            .iter()
            .map(|n| *n == "front" || n.starts_with("wheel_F"))
            .collect();
        let mut start = vec![0.0; names.len()];
        for (i, s) in start.iter_mut().enumerate() {
            *s = match i {
                CORE => 0.0,
                FRONT => t.health_front,
                BACK => t.health_back,
                i if wheel[i] => t.health_wheel,
                _ => t.health_door,
            };
        }
        Self {
            health: start.clone(),
            start,
            wheel,
            nose,
        }
    }

    /// Whether `part` is on the car's nose (the front bumper or a front wheel).
    pub fn is_nose(&self, part: usize) -> bool {
        self.nose.get(part).copied().unwrap_or(false)
    }

    /// Patches the most-damaged part still on the car (the lowest share of its starting health) by `hp`, never past new;
    /// returns the part, if any was damaged. A part that is off stays off.
    pub fn repair(&mut self, hp: f32) -> Option<usize> {
        if hp <= 0.0 {
            return None;
        }
        let mut worst: Option<(f32, usize)> = None;
        for i in 1..self.health.len() {
            let (h, s) = (self.health[i], self.start[i]);
            if s <= 0.0 || h <= 0.0 || h >= s {
                continue;
            }
            if worst.is_none_or(|(w, _)| h / s < w) {
                worst = Some((h / s, i));
            }
        }
        let (_, i) = worst?;
        self.health[i] = (self.health[i] + hp).min(self.start[i]);
        Some(i)
    }

    /// The part's state now (the core is always intact: it has no health).
    pub fn state(&self, part: usize, t: &DamageTuning) -> PartState {
        if part == CORE {
            PartState::Intact
        } else if self.health[part] <= 0.0 {
            PartState::Detached
        } else if self.health[part] <= self.start[part] * t.loose_fraction {
            PartState::Loose
        } else {
            PartState::Intact
        }
    }

    /// Every part's state, in index order.
    pub fn states(&self, t: &DamageTuning) -> Vec<PartState> {
        (0..self.health.len()).map(|i| self.state(i, t)).collect()
    }

    /// The damage constant for `part`.
    pub fn k(&self, part: usize, t: &DamageTuning) -> f32 {
        match part {
            CORE => 0.0,
            FRONT => t.k_front,
            BACK => t.k_back,
            i if self.wheel[i] => t.k_wheel,
            _ => t.k_door,
        }
    }

    /// Charges `damage` to `part` (never below 0).
    pub fn charge(&mut self, part: usize, damage: f32) {
        self.health[part] = (self.health[part] - damage).max(0.0);
    }

    pub(crate) fn hash_into(&self, out: &mut Vec<u8>) {
        for h in &self.health {
            out.extend(h.to_bits().to_le_bytes());
        }
    }
}
