//! br-654o.2.2, br-654o.2.7 (owner 2026-12-14: "a clear way to have fun in races"): something to cheer in every
//! finishing position. When a round's results are committed every seat that had a car gets one named award, judged
//! from records the round already keeps: the race's event log (flights, laps, launches, takedowns), the weapons' hits,
//! each car's wrecks and recoveries, the derby ledger, and two notes the host takes at the HUD's beat (each car's worst
//! place and time in the lead, and its top forward speed). Presentation only: nothing here reaches the sim or the points.
//!
//! **Who it is judged against:** the other players, as the points are (br-epyj: bots fill the grid and take nothing).
//! A player alone in the room is judged against the bots. A seat that did something best holds that title
//! (`Award::best`); it gets the first title it holds alone in [`RULES`]' order, else the first it shares. A seat with no title gets its own best number
//! from the round, the one it ranks highest in, said as a number and not as a title. Every car that drove has a top
//! speed, so no seat with a car is left out, and nothing is awarded that did not happen.
use std::collections::BTreeMap;

use jj_protocol::cmd::{Award, AwardKind};
use jj_sim::{CarId, race::Event};
use jj_types::SeatId;

use super::{HUD_EVERY_TICKS, Host, calls::OPENING_TICKS, tick_ms};

/// A flight shorter than this is a bump, not air (ms).
const AIR_MIN_MS: u32 = 600;
/// A comeback is at least this many places.
const COMEBACK_MIN: u32 = 2;
/// Two cars this close across the line are a photo finish (ms).
const PHOTO_FINISH_MS: u32 = 500;
/// Leading for less than this is not leading (ms).
const LED_MIN_MS: u32 = 3_000;

/// What the host notes about a car at the HUD's beat, since no log keeps it.
#[derive(Clone, Copy, Debug, Default)]
struct Noted {
    /// The worst place it held once the grid had sorted itself out (0: never noted).
    worst_place: u32,
    /// HUD beats spent first.
    lead_beats: u32,
    /// Its highest forward speed, mm/s.
    top_mm_s: u32,
}

/// The host's own notes for the round, per car.
#[derive(Clone, Debug, Default)]
pub(super) struct RoundTally {
    cars: BTreeMap<u32, Noted>,
}

impl RoundTally {
    pub(super) fn clear(&mut self) {
        self.cars.clear();
    }

    /// `order`: every car still racing or finished, best placed first.
    fn note_places(&mut self, order: &[u32]) {
        for (at, &car) in order.iter().enumerate() {
            let n = self.cars.entry(car).or_default();
            n.worst_place = n.worst_place.max(at as u32 + 1);
            if at == 0 {
                n.lead_beats += 1;
            }
        }
    }

    fn note_speed(&mut self, car: u32, forward_mps: f32) {
        let mm_s = (forward_mps.max(0.0) * 1000.0).round() as u32;
        let n = self.cars.entry(car).or_default();
        n.top_mm_s = n.top_mm_s.max(mm_s);
    }
}

/// One car's round in numbers: all an award is judged from.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct CarFacts {
    /// A seat's car (a bot's otherwise).
    pub player: bool,
    /// Places won from its worst place to where it ended up.
    pub gained: u32,
    /// The gap across the line to the nearest car ahead or behind (ms), if it finished and another did.
    pub finish_gap_ms: Option<u32>,
    pub hits: u32,
    pub hit_by: u32,
    pub takedowns: u32,
    pub air_ms: u32,
    pub best_lap_ms: Option<u32>,
    pub led_ms: u32,
    pub perfect_launch: bool,
    pub top_kmh: u32,
    pub wrecks: u32,
    /// Finished with no wreck, no recovery and no hit taken.
    pub clean: bool,
    /// A derby's biggest single hit, in half points.
    pub big_hit: u32,
}

struct Rule {
    kind: AwardKind,
    /// The car's number for this award, if it has one worth saying.
    value: fn(&CarFacts) -> Option<u32>,
    /// A lap time and a finish gap are better smaller.
    lower_wins: bool,
    /// Said to a seat that is not the best at it ("Top speed 143 km/h"). The awards for being hit and wrecked are
    /// only ever titles: second most wrecked is nothing to tell anyone.
    personal: bool,
}

const fn at_least(v: u32, min: u32) -> Option<u32> {
    if v >= min { Some(v) } else { None }
}

/// Every award, in the order a seat holding several titles is given one.
const RULES: &[Rule] = &[
    Rule {
        kind: AwardKind::Comeback,
        value: |f| at_least(f.gained, COMEBACK_MIN),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::PhotoFinish,
        value: |f| f.finish_gap_ms.filter(|&g| g <= PHOTO_FINISH_MS),
        lower_wins: true,
        personal: true,
    },
    Rule {
        kind: AwardKind::BiggestHit,
        value: |f| at_least(f.big_hit, 1),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::MostHits,
        value: |f| at_least(f.hits, 1),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::Takedowns,
        value: |f| at_least(f.takedowns, 1),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::BiggestAir,
        value: |f| at_least(f.air_ms, AIR_MIN_MS),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::FastestLap,
        value: |f| f.best_lap_ms,
        lower_wins: true,
        personal: true,
    },
    Rule {
        kind: AwardKind::LedMost,
        value: |f| at_least(f.led_ms, LED_MIN_MS),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::PerfectLaunch,
        value: |f| f.perfect_launch.then_some(1),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::TopSpeed,
        value: |f| at_least(f.top_kmh, 1),
        lower_wins: false,
        personal: true,
    },
    Rule {
        kind: AwardKind::MostHit,
        value: |f| at_least(f.hit_by, 2),
        lower_wins: false,
        personal: false,
    },
    Rule {
        kind: AwardKind::Wrecks,
        value: |f| at_least(f.wrecks, 2),
        lower_wins: false,
        personal: false,
    },
    Rule {
        kind: AwardKind::CleanRun,
        value: |f| f.clean.then_some(1),
        lower_wins: false,
        personal: true,
    },
];

/// Each player car's award (see the module's words). `facts`: every car of the round, by car id.
pub(super) fn judge(facts: &BTreeMap<u32, CarFacts>) -> BTreeMap<u32, Award> {
    let players = facts.values().filter(|f| f.player).count();
    // The cars a player is judged against: the players, or every car when it plays alone.
    let rivals: Vec<&CarFacts> = facts.values().filter(|f| f.player || players < 2).collect();
    // How many rivals did strictly better than `v` at `rule`.
    let beaten_by = |rule: &Rule, v: u32| {
        rivals
            .iter()
            .filter_map(|r| (rule.value)(r))
            .filter(|&o| if rule.lower_wins { o < v } else { o > v })
            .count()
    };
    let mut out = BTreeMap::new();
    for (&car, f) in facts.iter().filter(|(_, f)| f.player) {
        let mine = RULES
            .iter()
            .filter_map(|rule| Some((rule, (rule.value)(f)?)))
            .map(|(rule, v)| (rule, v, beaten_by(rule, v)));
        // A title it holds alone, the first in the rules' order; else the first it shares (seen in a live room: two
        // players who both came from the back of the grid were both told "Best comeback" while one of them had led
        // the most); else the number it ranks highest in (the rules' order breaks a tie).
        let alone = |rule: &Rule, v: u32| {
            facts
                .values()
                .filter(|o| o.player && (rule.value)(o) == Some(v))
                .count()
                == 1
        };
        let titles = || mine.clone().filter(|&(_, _, worse)| worse == 0);
        let title = titles()
            .find(|&(rule, v, _)| alone(rule, v))
            .or_else(|| titles().next());
        let own = || {
            mine.clone()
                .filter(|(rule, ..)| rule.personal)
                .min_by_key(|&(_, _, worse)| worse)
        };
        if let Some((rule, value, worse)) = title.or_else(own) {
            out.insert(
                car,
                Award {
                    kind: rule.kind,
                    value,
                    best: worse == 0,
                },
            );
        }
    }
    out
}

impl Host {
    /// The HUD's beat while a round runs: each car's place (a race, once the grid has sorted itself out) and speed.
    pub(super) fn note_round_tally(&mut self, tick: u64) {
        if self.phase() != jj_session::director::Phase::Running {
            return;
        }
        let race = self.sim.race();
        let racing = !self.round.derby_now
            && race.over.is_none()
            && race.started_at.is_some_and(|t| tick >= t + OPENING_TICKS);
        if racing {
            let order: Vec<u32> = race.standings().iter().map(|r| r.car).collect();
            self.tally.note_places(&order);
        }
        let speeds: Vec<(u32, f32)> = self
            .sim
            .cars()
            .filter_map(|c| Some((c.0, self.sim.car_state(c)?.forward_speed)))
            .collect();
        for (car, mps) in speeds {
            self.tally.note_speed(car, mps);
        }
    }

    /// Every car's round in numbers, from the round's records as they stand (call it as the results are committed).
    fn car_facts(&self) -> BTreeMap<u32, CarFacts> {
        let race = self.sim.race();
        let start = race.started_at.unwrap_or(0);
        let standings = race.standings();
        let seat_cars: Vec<u32> = self
            .inputs
            .values()
            .filter_map(|i| i.car)
            .map(|CarId(c)| c)
            .collect();
        let mut facts: BTreeMap<u32, CarFacts> = self
            .sim
            .cars()
            .map(|CarId(c)| {
                let f = CarFacts {
                    // br-654o.2.13: a seat's car the host's autopilot drove for most of the round is judged as a bot is:
                    // it takes no title from a player and gets no award.
                    player: seat_cars.contains(&c) && race.is_driven(c),
                    ..CarFacts::default()
                };
                (c, f)
            })
            .collect();
        // The race's own log: flights, laps, launches and takedowns.
        let mut lap_from: BTreeMap<u32, u64> = BTreeMap::new();
        for &(tick, e) in race.events() {
            match e {
                Event::Landed {
                    car, airtime_ms, ..
                } => {
                    if let Some(f) = facts.get_mut(&car) {
                        f.air_ms = f.air_ms.max(airtime_ms);
                    }
                }
                Event::LapCompleted { car, .. } => {
                    let from = lap_from.insert(car, tick).unwrap_or(start);
                    let ms = tick_ms(tick.saturating_sub(from)) as u32;
                    if let Some(f) = facts.get_mut(&car) {
                        f.best_lap_ms = Some(f.best_lap_ms.map_or(ms, |b| b.min(ms)));
                    }
                }
                Event::StartLaunch {
                    car,
                    outcome: jj_sim::race::StartLaunch::Perfect,
                } => {
                    if let Some(f) = facts.get_mut(&car) {
                        f.perfect_launch = true;
                    }
                }
                Event::Takedown { attacker, .. } => {
                    if let Some(f) = facts.get_mut(&attacker) {
                        f.takedowns += 1;
                    }
                }
                _ => {}
            }
        }
        // Weapons that landed on another car.
        for h in self.sim.items().hits().iter().filter(|h| h.by != h.victim) {
            if let Some(f) = facts.get_mut(&h.by) {
                f.hits += 1;
            }
            if let Some(f) = facts.get_mut(&h.victim) {
                f.hit_by += 1;
            }
        }
        // A derby's scoring hits.
        if let Some(ledger) = self.sim.derby() {
            let half = (jj_sim::derby::UNITS_PER_POINT / 2).max(1);
            for e in ledger.events().iter().filter(|e| e.scorer != e.victim) {
                if let Some(f) = facts.get_mut(&e.scorer) {
                    f.hits += 1;
                    f.big_hit = f.big_hit.max((e.units / half) as u32);
                }
                if let Some(f) = facts.get_mut(&e.victim) {
                    f.hit_by += 1;
                }
            }
        }
        let beat_ms = tick_ms(HUD_EVERY_TICKS) as u32;
        let finishes: Vec<u64> = standings.iter().filter_map(|s| s.finished_at).collect();
        for (at, s) in standings.iter().enumerate() {
            let Some(f) = facts.get_mut(&s.car) else {
                continue;
            };
            let noted = self.tally.cars.get(&s.car).copied().unwrap_or_default();
            let place = at as u32 + 1;
            f.gained = noted.worst_place.saturating_sub(place);
            f.led_ms = noted.lead_beats.saturating_mul(beat_ms);
            f.top_kmh = (f64::from(noted.top_mm_s) * 3.6 / 1000.0).round() as u32;
            let r = race.car(s.car);
            f.wrecks = r.map_or(0, |r| r.wrecks);
            f.clean = s.finished_at.is_some()
                && r.is_some_and(|r| r.wrecks == 0 && r.recoveries == 0)
                && f.hit_by == 0;
            // Finishers lead the standings in finish order: the nearer of the car ahead and the car behind.
            f.finish_gap_ms = s.finished_at.and_then(|t| {
                let ahead = at.checked_sub(1).and_then(|k| finishes.get(k));
                let behind = finishes.get(at + 1);
                [ahead, behind]
                    .into_iter()
                    .flatten()
                    .map(|&o| tick_ms(o.abs_diff(t)) as u32)
                    .min()
            });
        }
        // A derby has no places or laps to judge; its ledger and the notes above are its facts.
        if self.round.derby_now {
            for f in facts.values_mut() {
                f.gained = 0;
                f.led_ms = 0;
                f.finish_gap_ms = None;
                f.best_lap_ms = None;
                f.clean = false;
            }
        }
        facts
    }

    /// Each seat's award for the round being committed.
    pub(super) fn round_awards(&self) -> BTreeMap<SeatId, Award> {
        let by_car = judge(&self.car_facts());
        let race = self.sim.race();
        self.inputs
            .iter()
            .filter(|(_, i)| i.car.is_some_and(|c| race.is_driven(c.0)))
            .filter_map(|(&seat, i)| Some((seat, *by_car.get(&i.car?.0)?)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn player() -> CarFacts {
        CarFacts {
            player: true,
            top_kmh: 100,
            ..CarFacts::default()
        }
    }

    fn judged(cars: &[CarFacts]) -> Vec<Option<(AwardKind, u32, bool)>> {
        let facts: BTreeMap<u32, CarFacts> = (0u32..).zip(cars.iter().copied()).collect();
        let got = judge(&facts);
        (0..cars.len() as u32)
            .map(|c| got.get(&c).map(|a| (a.kind, a.value, a.best)))
            .collect()
    }

    #[test]
    fn every_player_gets_one_award_and_last_place_gets_a_real_one() {
        // The winner led and lapped fastest; the middle car threw the most; the last car flew furthest and was hit most.
        let winner = CarFacts {
            best_lap_ms: Some(71_050),
            led_ms: 62_000,
            top_kmh: 148,
            clean: true,
            ..player()
        };
        let middle = CarFacts {
            hits: 3,
            best_lap_ms: Some(74_200),
            top_kmh: 141,
            ..player()
        };
        let last = CarFacts {
            air_ms: 1_840,
            hit_by: 4,
            wrecks: 3,
            top_kmh: 139,
            ..player()
        };
        assert_eq!(
            judged(&[winner, middle, last]),
            vec![
                Some((AwardKind::FastestLap, 71_050, true)),
                Some((AwardKind::MostHits, 3, true)),
                Some((AwardKind::BiggestAir, 1_840, true)),
            ]
        );
    }

    #[test]
    fn a_seat_with_no_title_gets_its_own_best_number_not_a_title() {
        // Second at everything: its award is the number it ranks highest in, said as its own.
        let ace = CarFacts {
            hits: 4,
            air_ms: 2_000,
            best_lap_ms: Some(70_000),
            led_ms: 90_000,
            top_kmh: 150,
            ..player()
        };
        let second = CarFacts {
            hits: 2,
            air_ms: 1_200,
            best_lap_ms: Some(72_000),
            top_kmh: 140,
            ..player()
        };
        let got = judged(&[ace, second]);
        assert_eq!(got[0], Some((AwardKind::MostHits, 4, true)));
        assert_eq!(got[1], Some((AwardKind::MostHits, 2, false)));
    }

    #[test]
    fn being_hit_or_wrecked_most_is_a_title_only() {
        // The battered car that did nothing else still has a top speed to its name; the title goes to the most hit.
        let battered = CarFacts {
            hit_by: 5,
            wrecks: 2,
            top_kmh: 120,
            ..player()
        };
        let less = CarFacts {
            hit_by: 3,
            wrecks: 2,
            top_kmh: 130,
            ..player()
        };
        let got = judged(&[battered, less]);
        assert_eq!(got[0], Some((AwardKind::MostHit, 5, true)));
        // Fastest of the two, so that is its title; "second most hit" is never said.
        assert_eq!(got[1], Some((AwardKind::TopSpeed, 130, true)));
    }

    #[test]
    fn bots_take_no_title_from_players_but_judge_a_player_alone() {
        let bot = CarFacts {
            player: false,
            best_lap_ms: Some(60_000),
            top_kmh: 160,
            air_ms: 900,
            ..CarFacts::default()
        };
        let a = CarFacts {
            best_lap_ms: Some(70_000),
            ..player()
        };
        let b = CarFacts {
            best_lap_ms: Some(75_000),
            top_kmh: 110,
            ..player()
        };
        // Two players: the faster bot is not in it.
        assert_eq!(
            judged(&[bot, a, b]),
            vec![
                None,
                Some((AwardKind::FastestLap, 70_000, true)),
                Some((AwardKind::TopSpeed, 110, true)),
            ]
        );
        // One player among bots: the bot's lap and speed are better, so those are the player's own numbers, and a
        // flight the bot never matched is a title.
        let solo = CarFacts { air_ms: 1_500, ..a };
        assert_eq!(
            judged(&[bot, solo]),
            vec![None, Some((AwardKind::BiggestAir, 1_500, true))]
        );
        assert_eq!(
            judged(&[bot, a]),
            vec![None, Some((AwardKind::FastestLap, 70_000, false))]
        );
    }

    #[test]
    fn thresholds_keep_nothings_out() {
        // A bump, one place and a second in front are not air, a comeback or leading.
        let f = CarFacts {
            air_ms: AIR_MIN_MS - 1,
            gained: COMEBACK_MIN - 1,
            led_ms: LED_MIN_MS - 1,
            finish_gap_ms: Some(PHOTO_FINISH_MS + 1),
            hit_by: 1,
            wrecks: 1,
            ..player()
        };
        assert_eq!(
            judged(&[f, player()])[0],
            Some((AwardKind::TopSpeed, 100, true))
        );
        // A car that never moved and did nothing has nothing to be told.
        let still = CarFacts {
            player: true,
            ..CarFacts::default()
        };
        assert_eq!(judged(&[still, player()])[0], None);
    }

    #[test]
    fn a_title_held_alone_comes_before_a_shared_one() {
        // Both came from the back of the grid; one of them also led the most. Each is told something of its own.
        let led = CarFacts {
            gained: 9,
            led_ms: 40_000,
            ..player()
        };
        let other = CarFacts {
            gained: 9,
            ..player()
        };
        assert_eq!(
            judged(&[led, other]),
            vec![
                Some((AwardKind::LedMost, 40_000, true)),
                Some((AwardKind::Comeback, 9, true)),
            ]
        );
    }

    #[test]
    fn a_tie_is_shared() {
        let a = CarFacts {
            perfect_launch: true,
            ..player()
        };
        let got = judged(&[a, a]);
        assert_eq!(got[0], Some((AwardKind::PerfectLaunch, 1, true)));
        assert_eq!(got[1], got[0]);
    }

    #[test]
    fn the_tally_keeps_the_worst_place_the_lead_and_the_top_speed() {
        let mut t = RoundTally::default();
        t.note_places(&[0, 1, 2]);
        t.note_places(&[1, 2, 0]);
        t.note_places(&[1, 0, 2]);
        t.note_speed(0, 20.0);
        t.note_speed(0, 41.5);
        t.note_speed(0, -3.0);
        let n = t.cars[&0];
        assert_eq!((n.worst_place, n.lead_beats, n.top_mm_s), (3, 1, 41_500));
        assert_eq!(t.cars[&1].lead_beats, 2);
    }
}
