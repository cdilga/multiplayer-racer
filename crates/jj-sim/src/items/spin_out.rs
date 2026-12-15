//! The spin-out (br-654o.1.1): what a weapon's spin does to a car. The tyres let go, so the car keeps travelling the way
//! it was going, turns once round on the spot of its own motion, scrubs speed like sliding tyres, and is caught pointing
//! the way it was: about a second with no drive and no steering, then the car is the player's again.
//!
//! Why a state and not a yaw kick: the arcade controller holds a car's line with several g of grip and keeps the speed
//! (`Arcade::grip_g`, `carry`), so a yaw kick was never a spin. The grip turned the car's travel to wherever the kick
//! left its nose and it drove off the road at full speed: a magpie's 5 rad/s turned a Cruz at 38 m/s through 106 degrees
//! and it left a 14 m road at 32 m/s, 3.5 rad/s turned it 50 degrees and the autopilot caught it (the "cliff" of
//! docs/evidence/br-654o.1). What a hit then cost was whatever stood beside the road. Plain data; `Sim` steps it.

use serde::{Deserialize, Serialize};

/// The yaw rate a spin-out starts at, rad/s: a full turn in about a second.
pub const SPIN_RAD_S: f32 = 9.0;
/// How hard the spin is caught at its end, rad/s²: the rate falls along `sqrt(2 x this x what is left of the turn)`.
pub const CATCH_RAD_S2: f32 = 14.0;
/// The turn: once round.
pub const TURN_RAD: f32 = core::f32::consts::TAU;
/// Sliding tyres scrub the car's speed at this, g, while it spins (its wheels' share on the ground).
pub const SLIDE_G: f32 = 0.8;
/// A spin-out that can't finish (the car is in the air, wedged or on its side) ends after this long, ticks.
pub const MAX_TICKS: u64 = 2 * crate::TICK_HZ as u64;
/// Within this of the full turn (rad) the spin is over and the controller has the car again.
pub const DONE_RAD: f32 = 0.05;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpinOut {
    /// +1 turning left (anticlockwise from above), -1 right.
    pub sign: f32,
    /// What is left of the turn, rad.
    pub left_rad: f32,
    pub ends_at: u64,
}

impl SpinOut {
    pub fn new(sign: f32, tick: u64) -> Self {
        Self {
            sign: if sign < 0.0 { -1.0 } else { 1.0 },
            left_rad: TURN_RAD,
            ends_at: tick + MAX_TICKS,
        }
    }

    /// The yaw rate (signed) the spin asks for with `left_rad` of the turn to go.
    pub fn ask(&self) -> f32 {
        self.sign * libm::sqrtf(2.0 * CATCH_RAD_S2 * self.left_rad.max(0.0)).min(SPIN_RAD_S)
    }

    pub fn over(&self, tick: u64) -> bool {
        self.left_rad <= DONE_RAD || tick >= self.ends_at
    }

    pub(crate) fn hash_into(&self, out: &mut Vec<u8>) {
        out.extend(self.sign.to_bits().to_le_bytes());
        out.extend(self.left_rad.to_bits().to_le_bytes());
        out.extend(self.ends_at.to_le_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_spin_starts_fast_and_is_caught_at_the_full_turn() {
        let mut s = SpinOut::new(-1.0, 100);
        assert_eq!(
            s.ask(),
            -SPIN_RAD_S,
            "a full turn to go: flat out, to the right"
        );
        s.left_rad = 0.5;
        assert!(
            s.ask().abs() < SPIN_RAD_S && s.ask() < 0.0,
            "nearly round: slowing"
        );
        assert!(!s.over(101));
        s.left_rad = 0.01;
        assert!(s.over(101), "round: over");
        assert!(
            SpinOut::new(1.0, 100).over(100 + MAX_TICKS),
            "or out of time"
        );
    }
}
