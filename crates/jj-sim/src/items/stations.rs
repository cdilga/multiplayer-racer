//! P1-W04: item pickup stations. A station is the map's `generic/item-station` dressing: a delivery box over the road.
//! While it is ready, every car inside it is offered a draw each tick; the host claims the offer for the car's seat
//! (`Sim::pickup_item`, journalled) and only a successful pickup takes the box (`Sim::take_station`, journalled), so a
//! full queue or a protected car leaves it for the next car. A taken station recharges for `RECHARGE_TICKS`, visibly.
//! The draw is seeded by the run, the station and how many times it has been taken (deterministic), and weighted by
//! `assets/items/odds.json` (br-654o.1, R134: the back of the pack keeps playing): in a race by where the car taking
//! the box is among the cars still racing, so the box is a mystery until then; a derby has one table and its boxes are
//! printed with what they hold.

use jj_types::items::ItemId;
use serde::{Deserialize, Serialize};

use crate::rng::Rng;

/// A car whose body is within this of the box (in plan) is inside it.
pub const RADIUS_M: f32 = 2.2;
/// ... and within this vertically (the box hovers over the road).
pub const REACH_Y_M: f32 = 2.5;
/// The box hovers this far over the road.
pub const HOVER_M: f32 = 1.1;
/// The snapshot's debris kind words for a station (after the boomerang's 4): its box holding a boomerang, recharging, or
/// its box holding a sanga.
pub const SNAPSHOT_KIND_READY_BOOMERANG: u32 = 5;
pub const SNAPSHOT_KIND_RECHARGING: u32 = 6;
pub const SNAPSHOT_KIND_READY_SANGA: u32 = 7;
/// ... and its box holding a tinnie or an esky (the dropped esky itself is kind 10).
pub const SNAPSHOT_KIND_READY_TINNIE: u32 = 8;
pub const SNAPSHOT_KIND_READY_ESKY: u32 = 9;

/// A derby arena box's `dressing` is this plus its index (it is not map dressing).
pub const ARENA_BASE: u32 = 1_000_000;
/// Arena boxes stay inside this share of the floor radius.
pub const ARENA_SPREAD: f32 = 0.88;
/// An arena box stands only where the ground within this of it (m, each way) rises and falls by no more than
/// `BOX_FLAT_RISE_M`: never on a jump's ramp or table (a dip's gentle edge is flat enough).
pub const BOX_FLAT_M: f32 = 2.0;
pub const BOX_FLAT_RISE_M: f32 = 0.2;

/// ... and its box holding a roo bar, a bunger or a magpie (br-bhkz.3; kinds 14-17 are those items in play).
pub const SNAPSHOT_KIND_READY_ROO_BAR: u32 = 11;
pub const SNAPSHOT_KIND_READY_BUNGER: u32 = 12;
pub const SNAPSHOT_KIND_READY_MAGPIE: u32 = 13;
/// ... and its box holding a thong or a pie (br-pz5a.3; kinds 18-20 are those items in play).
pub const SNAPSHOT_KIND_READY_THONG: u32 = 21;
pub const SNAPSHOT_KIND_READY_PIE: u32 = 22;

/// ... and a race's box: a mystery until a car takes it (br-654o.1: what it gives depends on that car's position).
pub const SNAPSHOT_KIND_READY_MYSTERY: u32 = 23;

/// The snapshot kind of a ready box holding `item`.
pub fn ready_kind(item: ItemId) -> u32 {
    match item {
        ItemId::Boomerang => SNAPSHOT_KIND_READY_BOOMERANG,
        ItemId::Sanga => SNAPSHOT_KIND_READY_SANGA,
        ItemId::Tinnie => SNAPSHOT_KIND_READY_TINNIE,
        ItemId::Esky => SNAPSHOT_KIND_READY_ESKY,
        ItemId::RooBar => SNAPSHOT_KIND_READY_ROO_BAR,
        ItemId::Bunger => SNAPSHOT_KIND_READY_BUNGER,
        ItemId::Magpie => SNAPSHOT_KIND_READY_MAGPIE,
        ItemId::Thong => SNAPSHOT_KIND_READY_THONG,
        ItemId::Pie => SNAPSHOT_KIND_READY_PIE,
    }
}
/// Recharge after a pickup: 5 s of game time.
pub const RECHARGE_TICKS: u64 = 5 * crate::TICK_HZ as u64;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Station {
    /// The map dressing this station is.
    pub dressing: u32,
    pub position: [f32; 3],
    /// Ready from this tick on.
    pub ready_at: u64,
    /// How many boxes it has given.
    pub taken: u32,
}

impl Station {
    pub fn ready(&self, tick: u64) -> bool {
        tick >= self.ready_at
    }

    /// The item its next box gives from a table's `weights` ([`crate::items::odds::Odds`]).
    pub fn draw(&self, seed: u64, index: usize, weights: &[u32; ItemId::ALL.len()]) -> ItemId {
        let key = seed ^ ((index as u64) << 32) ^ u64::from(self.taken);
        let roll = Rng::stream(key, "station").next_u64() >> 8;
        crate::items::odds::Odds::pick(weights, roll)
    }
}

/// A box offered to a car this tick.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub station: u32,
    pub car: u32,
    pub item: ItemId,
}
