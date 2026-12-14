//! br-654o.1 (R134, absorbing br-bbki.18 AC2): what a box gives is data (`assets/items/odds.json`), validated, and applied
//! by race position. The leader draws light and defensive items, the last car the strong catch-up ones, a derby has its
//! own table. (`stations.rs` asserts the table is applied to a car driving through a box in a running race.)
#![cfg(not(target_arch = "wasm32"))]

use jj_sim::TICK_HZ;
use jj_sim::items::odds::{Odds, band};
use jj_sim::items::stations::Station;
use jj_sim::items::{Cards, HIT_SHIELD_TICKS};
use jj_types::items::ItemId;

/// How often each item comes out of a table over many boxes of one station.
fn shares(weights: &[u32; ItemId::ALL.len()]) -> [f32; ItemId::ALL.len()] {
    let mut n = [0u32; ItemId::ALL.len()];
    let boxes = 4000;
    for taken in 0..boxes {
        let st = Station {
            dressing: 0,
            position: [0.0; 3],
            ready_at: 0,
            taken,
        };
        n[st.draw(7, 3, weights).index()] += 1;
    }
    n.map(|c| c as f32 / boxes as f32)
}

#[test]
fn the_shipped_odds_validate_and_the_bands_are_thirds_by_rank() {
    let odds = Odds::shipped().expect("the shipped odds validate");
    assert_eq!(odds.version, 1);
    // Thirds of the cars still racing: the leader always front, the last car always back, one car alone middle.
    assert_eq!(band(0, 1), 1);
    assert_eq!((band(0, 2), band(1, 2)), (0, 2));
    assert_eq!((band(0, 3), band(1, 3), band(2, 3)), (0, 1, 2));
    let eight: Vec<usize> = (0..8).map(|r| band(r, 8)).collect();
    assert_eq!(eight, [0, 0, 0, 1, 1, 1, 2, 2]);
    // No count is special: 99 cars still have a front, a middle and a back.
    assert_eq!((band(0, 99), band(49, 99), band(98, 99)), (0, 1, 2));
}

#[test]
fn the_front_draws_light_items_and_the_back_the_strong_ones_as_the_table_says() {
    let odds = Odds::shipped().unwrap();
    let strong_share = |weights: &[u32; ItemId::ALL.len()]| -> f32 {
        ItemId::ALL
            .iter()
            .zip(shares(weights))
            .filter(|(i, _)| odds.is_strong(**i))
            .map(|(_, s)| s)
            .sum()
    };
    let (front, middle, back) = (
        strong_share(odds.race(0)),
        strong_share(odds.race(1)),
        strong_share(odds.race(2)),
    );
    assert!(front <= 0.2, "the leader's boxes are mostly light: {front}");
    assert!(
        back >= 0.6,
        "the last third's boxes are mostly strong: {back}"
    );
    assert!(front < middle && middle < back, "{front} {middle} {back}");
    // Each drawn share is its weight's share of the table (4000 boxes: within 3 points).
    for b in 0..3 {
        let w = odds.race(b);
        let total: u32 = w.iter().sum();
        for (i, s) in shares(w).iter().enumerate() {
            let want = w[i] as f32 / total as f32;
            assert!((s - want).abs() < 0.03, "band {b} item {i}: {s} for {want}");
            assert!(w[i] > 0 || *s == 0.0, "a weight of 0 is never drawn");
        }
    }
    // The magpie (it finds whoever is winning) is never the leader's; the roo bar is a derby tool.
    assert_eq!(odds.race(0)[ItemId::Magpie.index()], 0);
    assert!((0..3).all(|b| odds.race(b)[ItemId::RooBar.index()] == 0));
    assert!(
        odds.derby()[ItemId::RooBar.index()] > 0,
        "the derby has its own table"
    );
    assert_ne!(odds.derby(), odds.race(1));
}

#[test]
fn a_bad_table_is_refused() {
    let cards = Cards::shipped().unwrap();
    let shipped = include_str!("../../../assets/items/odds.json");
    // The leader drawing mostly magpies, an item missing from a table, and an unknown item: each is refused.
    let leader_magpies = shipped.replacen("\"magpie\": 0", "\"magpie\": 90", 1);
    assert!(Odds::parse(leader_magpies.as_bytes(), &cards).is_err());
    let missing = shipped.replacen("\"esky\": 5, ", "", 1);
    assert_ne!(missing, shipped);
    assert!(Odds::parse(missing.as_bytes(), &cards).is_err());
    let unknown = shipped.replacen("\"esky\": 5", "\"banana\": 5", 1);
    assert!(Odds::parse(unknown.as_bytes(), &cards).is_err());
    assert!(Odds::parse(shipped.as_bytes(), &cards).is_ok());
}

#[test]
fn the_hit_shield_is_three_seconds() {
    assert_eq!(HIT_SHIELD_TICKS, 3 * TICK_HZ as u64);
}
