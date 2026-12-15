//! The servo pie (br-pz5a.3): splatted on the road behind the car (a rear flick) or lobbed onto the road ahead of the
//! nearest rival in front (a forward flick), it leaves a puddle of gravy for its card's lifetime. Every rival that drives
//! into the puddle (once each) is spun out, harder the faster it was going, and loses a little speed. Its thrower is
//! never spun by its own pie, nor a protected or finished car. The puddle is a mark on the road, not debris: it never
//! collides. Plain data: the sim steps it, hashes it and reports it (R90).

use serde::{Deserialize, Serialize};

/// The puddle's radius (in plan), and how far above or below it a car's body origin may be, m.
pub const RADIUS_M: f32 = 3.2;
pub const REACH_Y_M: f32 = 2.0;
/// The spin: a yaw kick of `SPIN_BASE_RAD_S` plus `SPIN_PER_MPS` for each m/s of the car's speed, at most `SPIN_MAX_RAD_S`.
/// br-654o.1: 3.5 + 0.2 per m/s (at most 8) -> 2.5 + 0.12 (at most 6): the report measured a puddle at 4.7 s a car and
/// 1.8 cars a pie, 8.4 s a use against every other item's 1.2 s or less. The puddle also lasts 6 s, not 20 (its card).
pub const SPIN_BASE_RAD_S: f32 = 2.5;
pub const SPIN_PER_MPS: f32 = 0.12;
pub const SPIN_MAX_RAD_S: f32 = 6.0;
/// The speed it costs: this share of the car's speed.
/// br-654o.1.1: 0.15 (at most 4 m/s) -> 0.3, and the car spins out (`items::spin_out`) instead of taking the yaw kick
/// above, which a sanga'd car still gets a fifth of. The kick turned a car at 38 m/s 53 degrees off the road and it
/// drove into whatever was there: 3.0 s on the greybox's straight, 0.7 s median and 6.5 s at p90 in the pack report.
pub const SLOW_SHARE: f32 = 0.3;
/// Damage to the part nearest the puddle (a little: the spin is the point).
pub const DAMAGE: f32 = 3.0;
/// A sanga'd car takes this share of the spin, the slowing and the damage (W03).
pub const SANGA_SCALE: f32 = 0.2;
/// A rear splat lands this far behind the rear bumper, m; a plain forward lob this far ahead of the car's nose.
pub const BEHIND_M: f32 = 2.5;
pub const AHEAD_M: f32 = 18.0;
/// A forward lob's target: the nearest rival within this cone ahead (half-angle cosine, 35 degrees) and range; the pie
/// lands where that car will be `LEAD_S` after it lands.
pub const AIM_COS: f32 = 0.82;
pub const AIM_RANGE_M: f32 = 70.0;
pub const LEAD_S: f32 = 0.35;
/// A lob is in the air this long, s.
pub const FLIGHT_S: f32 = 0.6;
/// It rests this far over the ground, m.
pub const REST_M: f32 = 0.03;
/// The snapshot's debris kind words: a pie in the air (drawn as the pie), and its puddle on the road.
pub const SNAPSHOT_KIND_FLYING: u32 = 19;
pub const SNAPSHOT_KIND_PUDDLE: u32 = 20;

/// The yaw kick a car going `speed_mps` gets from a puddle, rad/s.
pub fn spin_for(speed_mps: f32) -> f32 {
    (SPIN_BASE_RAD_S + SPIN_PER_MPS * speed_mps.max(0.0)).min(SPIN_MAX_RAD_S)
}

/// The speed a car going `speed_mps` loses in a puddle, m/s.
pub fn slow_for(speed_mps: f32) -> f32 {
    SLOW_SHARE * speed_mps.max(0.0)
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub tick: u64,
    pub car: u32,
    pub spin_rad_s: f32,
    pub slow_mps: f32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Splat {
    /// The item effect this pie is (its identity and expiry).
    pub effect: u64,
    /// The thrower's car and the life it threw from.
    pub car: u32,
    pub life: u32,
    pub position: [f32; 3],
    pub velocity: [f32; 3],
    pub landed: bool,
    pub armed_at: u64,
    /// The puddle dries at this tick.
    pub expires_at: u64,
    pub hits: Vec<Hit>,
}

impl Splat {
    /// Still a puddle (or still in the air) at `tick`.
    pub fn wet(&self, tick: u64) -> bool {
        tick < self.expires_at
    }

    pub fn spun(&self, car: u32) -> bool {
        self.hits.iter().any(|h| h.car == car)
    }

    pub(crate) fn hash_into(&self, out: &mut Vec<u8>) {
        out.extend(postcard::to_allocvec(self).expect("a pie serialises"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn faster_spins_harder_within_bounds() {
        assert!(spin_for(0.0) >= SPIN_BASE_RAD_S);
        assert!(spin_for(20.0) > spin_for(10.0));
        assert_eq!(spin_for(500.0), SPIN_MAX_RAD_S);
        assert_eq!(slow_for(100.0), 100.0 * SLOW_SHARE);
        assert!(slow_for(10.0) > 0.0);
    }
}
