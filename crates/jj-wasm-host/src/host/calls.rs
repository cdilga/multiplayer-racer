//! br-654o.2 (owner 2026-12-14: "a clear way to have fun in races"): what a race tells a player as it happens. The last
//! lap starting (br-654o.2.4), a place won or lost (br-654o.2.5) and the gap to the next car, for each seat's TV tile
//! (`SimEvent::FinalLap`, `SimEvent::PlaceChanged`, the room view's `gap`) and its phone (`HostCmd::RaceCall`, the HUD's
//! `gap`). Presentation only: nothing here reaches the sim.
//!
//! **The hold-off** (so two cars swapping back and forth don't spam): a seat's new place is called once it has been
//! held for [`SETTLE_TICKS`] (1 s); a swap undone inside that second is never called. After a call that seat's next one
//! waits from it, and then says the place held by then, so a run of changes is one call: a place won waits
//! [`QUIET_TICKS`] (4 s), a place lost [`QUIET_LOST_TICKS`] (8 s: seen in a live room, a car sinking through a pack
//! was told so every four seconds). Taking the lead skips the wait (never the 1 s hold). Nothing is called for the
//! first [`OPENING_TICKS`] (4 s) after GO, while the grid sorts itself out and the launch callouts are up.
use std::collections::BTreeMap;

use jj_protocol::{
    abi::SimEvent,
    cmd::{HostCmd, RaceCall},
    state::Gap,
};
use jj_sim::{CarId, TICK_HZ};

use super::Host;

/// A new place is called once it has been held this long.
pub(super) const SETTLE_TICKS: u64 = TICK_HZ as u64;
/// After a call, a seat's next call for a place won waits this long (the lead taken is exempt).
pub(super) const QUIET_TICKS: u64 = 4 * TICK_HZ as u64;
/// After a call, a seat's next call for a place lost waits this long: bad news is batched harder than good.
pub(super) const QUIET_LOST_TICKS: u64 = 8 * TICK_HZ as u64;
/// No place calls for this long after GO.
pub(super) const OPENING_TICKS: u64 = 4 * TICK_HZ as u64;

/// A place call the tracker made: `car` holds `place` where it last held `was`; `other` is the car that explains it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct PlaceCall {
    pub car: u32,
    pub place: u32,
    pub was: u32,
    pub other: Option<u32>,
}

#[derive(Clone, Debug)]
struct Tracked {
    /// The place last called (or the place it held when tracking began).
    place: u32,
    /// The cars ahead of it then.
    ahead: Vec<u32>,
    /// A different place it holds now, and the tick it took it.
    pending: Option<(u32, u64)>,
    last_call: Option<u64>,
}

/// Each watched car's place as last called, and the hold-off's clocks.
#[derive(Clone, Debug, Default)]
pub(super) struct PlaceCalls {
    cars: BTreeMap<u32, Tracked>,
}

impl PlaceCalls {
    pub(super) fn clear(&mut self) {
        self.cars.clear();
    }

    /// Reads the standings at `tick`: `order` is every car, best placed first; `watch` the cars to call places for.
    /// A car first seen is only noted (no call). Returns the calls due now.
    pub(super) fn update(&mut self, tick: u64, order: &[u32], watch: &[u32]) -> Vec<PlaceCall> {
        self.cars.retain(|car, _| watch.contains(car));
        let mut calls = Vec::new();
        for &car in watch {
            let Some(at) = order.iter().position(|&c| c == car) else {
                continue;
            };
            let now = at as u32 + 1;
            let Some(t) = self.cars.get_mut(&car) else {
                self.cars.insert(
                    car,
                    Tracked {
                        place: now,
                        ahead: order[..at].to_vec(),
                        pending: None,
                        last_call: None,
                    },
                );
                continue;
            };
            if now == t.place {
                // Back where it was (or never moved): nothing to call, and the cars ahead are the ones ahead now.
                t.pending = None;
                t.ahead = order[..at].to_vec();
                continue;
            }
            let since = match t.pending {
                Some((p, since)) if p == now => since,
                _ => tick,
            };
            t.pending = Some((now, since));
            let settled = tick.saturating_sub(since) >= SETTLE_TICKS;
            let wait = if now < t.place {
                QUIET_TICKS
            } else {
                QUIET_LOST_TICKS
            };
            let quiet = t.last_call.is_some_and(|c| tick.saturating_sub(c) < wait);
            if !settled || (quiet && now != 1) {
                continue;
            }
            let other = if now < t.place {
                // A place won: of the cars that were ahead and are now behind, the one right behind it.
                order[at + 1..]
                    .iter()
                    .find(|c| t.ahead.contains(c))
                    .copied()
            } else {
                // A place lost: of the cars now ahead that weren't, the one right ahead of it.
                order[..at]
                    .iter()
                    .rev()
                    .find(|c| !t.ahead.contains(c))
                    .copied()
            };
            calls.push(PlaceCall {
                car,
                place: now,
                was: t.place,
                other,
            });
            t.place = now;
            t.ahead = order[..at].to_vec();
            t.pending = None;
            t.last_call = Some(tick);
        }
        calls
    }
}

impl Host {
    /// The number car `car` wears on the TV: its seat's, or for a bot the next numbers after the seats' in bot order (as
    /// the host page numbers them).
    pub(super) fn worn_number(&self, car: u32) -> Option<u16> {
        if let Some(seat) = self.seat_of_car(car) {
            return self
                .seats
                .seat(seat)
                .map(|s| s.number.0.min(u32::from(u16::MAX)) as u16);
        }
        let slot = self.round.bot_cars.iter().position(|c| c.0 == car)?;
        let top = self
            .seats
            .seats()
            .filter(|s| s.presence != jj_session::seats::Presence::Left && !s.is_leaving())
            .map(|s| s.number.0)
            .max()
            .unwrap_or(0);
        Some((top + 1 + slot as u32).min(u32::from(u16::MAX)) as u16)
    }

    /// Whether place calls and gaps are live: a race (not a derby) under way and not over.
    fn race_calls_live(&self) -> bool {
        let race = self.sim.race();
        !self.round.derby_now
            && race.over.is_none()
            && race.started_at.is_some()
            && self.phase() == jj_session::director::Phase::Running
    }

    /// The gap from `car` to the next car in the standings, in whole metres of legal progress and by car id: the car
    /// ahead (`true`), or for the leader the car behind. None outside a live race, for a finished car, when the car
    /// ahead has finished, or when it is alone.
    pub(super) fn race_gap(&self, car: u32) -> Option<(u32, u32, bool)> {
        if !self.race_calls_live() {
            return None;
        }
        let order = self.sim.race().standings();
        let at = order.iter().position(|r| r.car == car)?;
        let me = order[at];
        if me.finished_at.is_some() {
            return None;
        }
        let (other, ahead) = if at > 0 {
            (order[at - 1], true)
        } else {
            (*order.get(1)?, false)
        };
        if other.finished_at.is_some() {
            return None;
        }
        let m = (other.progress_m - me.progress_m).abs().round() as u32;
        Some((m, other.car, ahead))
    }

    /// The same gap for a phone's HUD: the other car by the number it wears.
    pub(super) fn hud_gap(&self, car: u32) -> Option<Gap> {
        let (m, other, ahead) = self.race_gap(car)?;
        Some(Gap {
            m: m.min(u32::from(u16::MAX)) as u16,
            number: self.worn_number(other)?,
            ahead,
        })
    }

    /// A seat's car started its last lap (from the race's `LapCompleted`): the TV tile and the phone say so.
    pub(super) fn call_final_lap(&mut self, car: u32) {
        let Some(seat) = self.seat_of_car(car) else {
            return;
        };
        self.events.push(SimEvent::FinalLap { car, seat });
        self.send_seat_phone(seat, HostCmd::RaceCall(RaceCall::FinalLap));
    }

    /// Every HUD beat: the seats' places against the standings, and the calls the hold-off lets through.
    pub(super) fn collect_place_calls(&mut self, tick: u64) {
        let opening = self
            .sim
            .race()
            .started_at
            .is_none_or(|t| tick < t + OPENING_TICKS);
        if !self.race_calls_live() || opening {
            self.place_calls.clear();
            return;
        }
        let race = self.sim.race();
        let order: Vec<u32> = race.standings().iter().map(|r| r.car).collect();
        // The seats' cars still racing in the round (a practising seat's round car is on the autopilot: no calls).
        let watch: Vec<u32> = self
            .inputs
            .iter()
            .filter(|(seat, _)| self.practice_snapshot_id(**seat).is_none())
            .filter_map(|(_, i)| i.car)
            .map(|CarId(c)| c)
            .filter(|&c| !race.is_finished(c))
            .collect();
        for call in self.place_calls.update(tick, &order, &watch) {
            let Some(seat) = self.seat_of_car(call.car) else {
                continue;
            };
            self.events.push(SimEvent::PlaceChanged {
                car: call.car,
                seat,
                place: call.place,
                was: call.was,
                other: call.other,
            });
            let other = call.other.and_then(|c| self.worn_number(c));
            let small = |v: u32| v.min(u32::from(u16::MAX)) as u16;
            self.send_seat_phone(
                seat,
                HostCmd::RaceCall(RaceCall::Place {
                    place: small(call.place),
                    was: small(call.was),
                    other,
                }),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: u64 = TICK_HZ as u64;

    /// Runs `orders` (one per HUD beat, 12 ticks apart from `from`) and returns every call with its tick.
    fn run(
        calls: &mut PlaceCalls,
        from: u64,
        watch: &[u32],
        orders: &[&[u32]],
    ) -> Vec<(u64, PlaceCall)> {
        let mut out = Vec::new();
        for (k, order) in orders.iter().enumerate() {
            let tick = from + k as u64 * 12;
            out.extend(
                calls
                    .update(tick, order, watch)
                    .into_iter()
                    .map(|c| (tick, c)),
            );
        }
        out
    }

    #[test]
    fn a_place_held_for_a_second_is_called_once_with_the_car_passed() {
        let mut calls = PlaceCalls::default();
        // Car 2 starts third behind 0 and 1, then passes 1 and stays there for two seconds.
        let mut orders: Vec<&[u32]> = vec![&[0, 1, 2, 3]];
        orders.extend(std::iter::repeat_n(&[0u32, 2, 1, 3][..], 20));
        let got = run(&mut calls, 1000, &[2, 1], &orders);
        // The pass happened at tick 1012; both cars' calls come one second later, once.
        assert_eq!(
            got,
            vec![
                (
                    1012 + S,
                    PlaceCall {
                        car: 2,
                        place: 2,
                        was: 3,
                        other: Some(1)
                    }
                ),
                (
                    1012 + S,
                    PlaceCall {
                        car: 1,
                        place: 3,
                        was: 2,
                        other: Some(2)
                    }
                ),
            ]
        );
    }

    #[test]
    fn two_cars_swapping_back_and_forth_inside_the_second_are_never_called() {
        let mut calls = PlaceCalls::default();
        // Every half second (five beats) cars 1 and 2 swap, for ten seconds.
        let a: &[u32] = &[0, 1, 2, 3];
        let b: &[u32] = &[0, 2, 1, 3];
        let orders: Vec<&[u32]> = (0..100)
            .map(|k| if (k / 5) % 2 == 0 { a } else { b })
            .collect();
        assert_eq!(run(&mut calls, 1000, &[1, 2], &orders), vec![]);
    }

    #[test]
    fn a_run_of_changes_waits_four_seconds_and_says_the_place_held_by_then() {
        let mut calls = PlaceCalls::default();
        // Car 9 starts fifth, takes fourth at tick 180 and third at 360, and stays third.
        let grid: [&[u32]; 3] = [&[1, 2, 3, 4, 9], &[1, 2, 3, 9, 4], &[1, 2, 9, 3, 4]];
        let orders: Vec<&[u32]> = (0..90).map(|k| grid[(k / 15).min(2)]).collect();
        let got = run(&mut calls, 0, &[9], &orders);
        // 4th is called a second after it was taken; 3rd had been held a second by tick 480 but waits out the four
        // quiet seconds after the first call.
        assert_eq!(
            got,
            vec![
                (
                    180 + S,
                    PlaceCall {
                        car: 9,
                        place: 4,
                        was: 5,
                        other: Some(4)
                    }
                ),
                (
                    180 + S + QUIET_TICKS,
                    PlaceCall {
                        car: 9,
                        place: 3,
                        was: 4,
                        other: Some(3)
                    }
                ),
            ]
        );
    }

    #[test]
    fn the_lead_skips_the_wait_but_not_the_hold() {
        let mut calls = PlaceCalls::default();
        // Car 9 takes a place every 1.5 s from fifth: 4th at 180, 3rd at 360, 2nd at 540, the lead at 720.
        let grid: [&[u32]; 5] = [
            &[1, 2, 3, 4, 9],
            &[1, 2, 3, 9, 4],
            &[1, 2, 9, 3, 4],
            &[1, 9, 2, 3, 4],
            &[9, 1, 2, 3, 4],
        ];
        let orders: Vec<&[u32]> = (0..90).map(|k| grid[(k / 15).min(4)]).collect();
        let got = run(&mut calls, 0, &[9], &orders);
        // 4th at 300. 3rd and 2nd fall inside the quiet four seconds (to 780) and are overtaken by the lead, which is
        // called a second after it was taken, from the place last called, naming the car right behind.
        assert_eq!(
            got,
            vec![
                (
                    180 + S,
                    PlaceCall {
                        car: 9,
                        place: 4,
                        was: 5,
                        other: Some(4)
                    }
                ),
                (
                    720 + S,
                    PlaceCall {
                        car: 9,
                        place: 1,
                        was: 4,
                        other: Some(1)
                    }
                ),
            ]
        );
    }

    #[test]
    fn a_car_sinking_through_the_pack_is_told_every_eight_seconds_not_every_place() {
        let mut calls = PlaceCalls::default();
        // Car 9 leads and loses a place every two seconds: 2nd at 240, 3rd at 480, 4th at 720, 5th at 960.
        let grid: [&[u32]; 5] = [
            &[9, 1, 2, 3, 4],
            &[1, 9, 2, 3, 4],
            &[1, 2, 9, 3, 4],
            &[1, 2, 3, 9, 4],
            &[1, 2, 3, 4, 9],
        ];
        let orders: Vec<&[u32]> = (0..140).map(|k| grid[(k / 20).min(4)]).collect();
        let got = run(&mut calls, 0, &[9], &orders);
        // 2nd a second after it was lost; then nothing for eight seconds, and the call then is the place held: 5th,
        // naming the car right ahead.
        assert_eq!(
            got,
            vec![
                (
                    240 + S,
                    PlaceCall {
                        car: 9,
                        place: 2,
                        was: 1,
                        other: Some(1)
                    }
                ),
                (
                    240 + S + QUIET_LOST_TICKS,
                    PlaceCall {
                        car: 9,
                        place: 5,
                        was: 2,
                        other: Some(4)
                    }
                ),
            ]
        );
    }

    #[test]
    fn a_place_lost_names_the_car_that_got_past_and_a_finished_car_is_dropped() {
        let mut calls = PlaceCalls::default();
        let mut orders: Vec<&[u32]> = vec![&[5, 6, 7]];
        orders.extend(std::iter::repeat_n(&[6u32, 7, 5][..], 12));
        let got = run(&mut calls, 0, &[5], &orders);
        // Two cars got past: the call names the one right ahead now.
        assert_eq!(
            got.iter().map(|(_, c)| *c).collect::<Vec<_>>(),
            vec![PlaceCall {
                car: 5,
                place: 3,
                was: 1,
                other: Some(7)
            }]
        );
        // No longer watched (it finished): forgotten, so a later race starts clean.
        assert_eq!(calls.update(5000, &[6, 7, 5], &[]), vec![]);
        assert!(calls.cars.is_empty());
    }
}
