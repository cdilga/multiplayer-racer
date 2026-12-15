//! The thong (br-pz5a.3): a flip-flop flung low. It needs no aim: a forward flick picks the nearest rival ahead (a rear
//! flick the nearest behind) and it homes in at bonnet height over the ground, at a fixed speed and turning only so fast;
//! the first rival it reaches is slapped sideways (away from the side it came in on), spun, and the part it hits is
//! damaged. One hit, then it drops. It never hits its thrower, a protected car or a finished one. Plain data: the sim
//! steps it, hashes it and reports it (R90).

use serde::{Deserialize, Serialize};

/// Its speed over the ground: the thrower's own speed plus `SPEED_OVER_MPS`, never less than `MIN_SPEED_MPS`.
pub const SPEED_OVER_MPS: f32 = 24.0;
pub const MIN_SPEED_MPS: f32 = 40.0;
/// How fast its heading turns, rad/s (in plan).
/// br-654o.1: 3.4 -> 5.0 rad/s, so one flung at a car in range lands more often than 6 in 10.
pub const TURN_RAD_S: f32 = 5.0;
/// It flies this far over the ground under it, m.
pub const HEIGHT_M: f32 = 0.7;
/// Its target: the nearest rival within this cone of the flick's direction (half-angle cosine, 60 degrees) and range.
pub const AIM_COS: f32 = 0.5;
pub const AIM_RANGE_M: f32 = 120.0;
/// A car within this of it (body origin to thong, in plan, and `HIT_REACH_Y_M` vertically) is slapped.
pub const HIT_RADIUS_M: f32 = 2.6;
pub const HIT_REACH_Y_M: f32 = 2.2;
/// The slap: a sideways speed change, m/s, with a little lift; a yaw kick, rad/s; and damage to the part it hits.
pub const HIT_DV_MPS: f32 = 7.0;
pub const HIT_LIFT: f32 = 0.15;
pub const HIT_SPIN_RAD_S: f32 = 4.5;
/// br-654o.1.1: the slap takes this share of the car's speed (when that is more than `HIT_DV_MPS`) and spins it out
/// (`items::spin_out`); the yaw kick above is what a sanga'd car or a body the arcade controller doesn't drive gets.
/// Before, the slap and the kick cost 0.13 s on a straight and whatever the car then ran into (p90 6.5 s).
pub const HIT_SLOW_SHARE: f32 = 0.4;
pub const HIT_DAMAGE: f32 = 18.0;
/// A sanga'd car takes this share of all three (W03).
pub const SANGA_SCALE: f32 = 0.2;
/// How fast it tumbles as drawn: 5 turns a second, at 120 Hz.
pub const SPIN_RAD_PER_TICK: f32 = core::f32::consts::TAU * 5.0 / 120.0;
/// The snapshot's debris kind word for a thong in flight (after the roo bar's 17).
pub const SNAPSHOT_KIND: u32 = 18;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum End {
    /// It slapped its target.
    Slapped,
    /// Its time ran out, the round ended or the ground rose into it: it drops.
    Dropped,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub tick: u64,
    pub car: u32,
    pub part: u8,
    pub dv_mps: f32,
    pub damage: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fling {
    /// The item effect this thong is (its identity and expiry).
    pub effect: u64,
    /// The thrower's car and the life it threw from.
    pub car: u32,
    pub life: u32,
    pub position: [f32; 3],
    /// Its heading in plan: a unit (x, z).
    pub heading: [f32; 2],
    pub speed_mps: f32,
    /// Forward (true) or rear: which cone it keeps looking in when it has no target.
    pub forward: bool,
    pub target: Option<u32>,
    pub armed_at: u64,
    pub expires_at: u64,
    pub hit: Option<Hit>,
    pub ended: Option<(u64, End)>,
}

impl Fling {
    pub fn active(&self) -> bool {
        self.ended.is_none()
    }

    pub(crate) fn hash_into(&self, out: &mut Vec<u8>) {
        out.extend(postcard::to_allocvec(self).expect("a thong serialises"));
    }
}

/// Heading `from` (a unit (x, z)) turned toward `to` by at most `max` radians.
pub fn turn_toward(from: [f32; 2], to: [f32; 2], max: f32) -> [f32; 2] {
    let a = libm::atan2f(from[1], from[0]);
    let b = libm::atan2f(to[1], to[0]);
    let mut d = b - a;
    while d > core::f32::consts::PI {
        d -= core::f32::consts::TAU;
    }
    while d < -core::f32::consts::PI {
        d += core::f32::consts::TAU;
    }
    let h = a + d.clamp(-max, max);
    [libm::cosf(h), libm::sinf(h)]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_turn_is_limited_and_reaches_its_target() {
        let step = turn_toward([1.0, 0.0], [0.0, 1.0], 0.1);
        assert!((libm::atan2f(step[1], step[0]) - 0.1).abs() < 1e-5);
        let there = turn_toward([1.0, 0.0], [0.0, 1.0], 2.0);
        assert!(there[0].abs() < 1e-5 && (there[1] - 1.0).abs() < 1e-5);
        // Across the +-pi seam it takes the short way round.
        let seam = turn_toward([-1.0, 0.01], [-1.0, -0.01], 0.5);
        assert!(seam[0] < -0.99);
    }
}
