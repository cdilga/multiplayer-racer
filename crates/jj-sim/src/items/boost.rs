//! Self-use drive boosts (sanga, tinnie): extra engine force along the level heading while the car is on the ground,
//! on top of the car's own drive. Plain data; the sim applies it once per tick as an impulse, like the arcade boost.

use jj_types::items::ItemId;

use super::Items;

/// Extra engine force as a share of the car's `max_engine_force` (and of its power cap).
/// br-pz5a.3 (owner: "the sandwich doesn't seem to do anything noticeable"): 0.5 -> 0.8, a burst you feel off every corner.
pub const SANGA_GAIN: f32 = 0.8;
/// br-654o.1: an autopilot car on a boost plans this much faster (`Sim::step`), never past the fastest bot's plan. At
/// 1.15 an Easy bot on a boost was as fast as a Normal one and the two finished level over four races
/// (crates/jj-wasm-host `bots_pick_up_and_use_items_and_pass_so_skill_decides_the_order`).
pub const BOT_PLAN_SCALE: f32 = 1.08;
/// br-654o.1: the tinnie 1.4 -> 2.2, for 6 s, not 2.5 (its card): it is the back of the pack's way back into the race
/// and was worth 0.6 s a use, no more than a sanga.
pub const TINNIE_GAIN: f32 = 2.2;

pub fn gain_of(item: ItemId) -> f32 {
    match item {
        ItemId::Sanga => SANGA_GAIN,
        ItemId::Tinnie => TINNIE_GAIN,
        _ => 0.0,
    }
}

/// The drive a car gets from its live boosts at `tick` and a throttle in 0..1. Both follow the throttle (extra drive, not
/// a push: lift or brake for a corner and it eases); boosts never stack (the stronger one counts).
pub fn active_gain(items: &Items, car: u32, tick: u64, throttle: f32) -> f32 {
    items
        .effects()
        .filter(|e| e.car == car && e.expires_at > tick)
        .map(|e| match e.item {
            // br-654o.1: the tinnie follows the pedal too. Six seconds of push whatever the pedal did carried a car
            // through the first corner after the straight it was cracked on (crates/jj-sim/tests/autopilot.rs).
            other => gain_of(other) * throttle.clamp(0.0, 1.0),
        })
        .fold(0.0, f32::max)
}

/// Remaining ticks of `item`'s newest effect on `car`.
pub fn remaining(items: &Items, car: u32, item: ItemId, tick: u64) -> Option<u64> {
    items
        .effects()
        .filter(|e| e.item == item && e.car == car && e.expires_at > tick)
        .map(|e| e.expires_at - tick)
        .max()
}

/// The thrust (N) of a boost `gain` at `forward_speed`, with the profile's engine limits.
pub fn thrust(gain: f32, max_force: f32, max_power_w: f32, forward_speed: f32) -> f32 {
    if gain <= 0.0 {
        return 0.0;
    }
    let force = max_force * gain;
    if max_power_w > 0.0 {
        force.min(max_power_w * gain / forward_speed.max(1.0))
    } else {
        force
    }
}
