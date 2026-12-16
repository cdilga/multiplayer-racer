//! `jj finish [--cars N] [--seats N] [--seeds N] [--from SEED] [--tracks A,B,…] [--thumbs] [--out <dir>] [--print] [--check]`
//! (br-654o.2.9): do races end on time? Full grids race the seed bank's generated tracks the way a room runs them: the
//! first `--seats` cars are players' cars the autopilot holds (a phone put down: the idle pace, and its player away, so
//! like a bot's its finish opens no finish window, br-654o.2.14), the rest are the host's bots at easy, normal and hard
//! in turn, gridded as the host grids them, with catch-up on and every station box claimed for the car inside it. Laps
//! are the track's own (`laps_for_length`). `--seat-pace 1000` runs the seats' cars at another pace, as a player's
//! driving (the live capture's phones ran at the autopilot's full pace).
//!
//! `--thumbs` (br-654o.2.14): the seats are driven by `jj feel`'s scripted thumbs instead, the first-time thumb and the
//! comfortable one in turn, on the Driving help a new phone starts with (Some). The report then says where each
//! finished against the bots of each level, and whether the round's clock counted it in: the clock as it is (from the
//! first player home) and as it was until 16 Dec 2026 (from the first car, bot or not). A scripted thumb is not a
//! person: it never brakes, never uses an item and never learns the track.
//!
//! Per seed the report says: the track's length, class and laps, when the first car and the first seat finished, when
//! and why the round ended, each car that did not finish with where it stopped making progress, and every stall (a car
//! that gained under `STALL_GAIN_M` in `STALL_S` or longer) with its place. `finish.json` and `finish.md` go to
//! `target/jj-runs/finish/` (or `--out`); `--print` also writes both to stdout for runs on another machine.
//!
//! `--check` holds the report to `assets/profiles/race.json` `envelope`: few cars are cut off by the clock, no stall
//! outlasts the stated time, and the first finish and the round's end fall inside the stated race length.
//!
//! Exit 0 written (and inside the envelope with `--check`), 1 the envelope is broken, 2 usage or I/O.

use std::path::PathBuf;
use std::process::ExitCode;

use jj_map::LoadedMap;
use jj_sim::assist::CatchUp;
use jj_sim::race::{Event, RaceEnd};
use jj_sim::{CarId, Sim, TICK_HZ, VehicleProfile};
use jj_types::SeatId;
use serde_json::{Value, json};

const USAGE: &str = "usage: jj finish [--cars <n>] [--seats <n>] [--seeds <n>] [--from <seed>] [--tracks <seed>,<seed>…] [--seat-pace <per mille>] [--thumbs] [--bots <easy>,<normal>,<hard>] [--assist <assist.json>] [--no-catch-up] [--no-items] [--out <dir>] [--print] [--check]";

/// What a run races besides its tracks and seats (br-654o.2.14.1: what each of pace, catch-up and items does to how
/// close the bot levels finish).
#[derive(Clone, Copy)]
struct Field {
    /// `--bots e,n,h`: this many bots of each level after the seats, in place of easy, normal, hard in turn up to
    /// `--cars`.
    bots: Option<[usize; 3]>,
    catch_up: bool,
    /// Station boxes go to the cars driving through them.
    items: bool,
    /// `--seat-pace`: the seats' cars drive at this pace (per mille) as players, instead of idle and away.
    seat_pace: Option<u16>,
    /// `--assist <file>`: an `assist.json` to race with in place of the shipped one.
    assist: Assist,
}

/// `--assist <file>`: an `assist.json` to race with in place of the shipped one (trying bot levels before they ship).
type Assist = Option<jj_sim::assist::AssistProfile>;
const S: u64 = TICK_HZ as u64;
/// Cars are sampled this often (ticks): 0.1 s.
const SAMPLE: u64 = S / 10;
/// A race that runs this long (s of game time) is cut off: the report says so.
const MAX_RACE_S: u64 = 900;
/// A car that gains less than this (m of legal progress) ...
const STALL_GAIN_M: f32 = 5.0;
/// ... for this long (s) or longer has stalled.
const STALL_S: f32 = 8.0;

#[derive(Clone, Copy)]
struct Role {
    /// A player's car (not a bot): held by the autopilot, or driven by a scripted thumb (`hand`).
    seat: bool,
    /// 0 easy, 1 normal, 2 hard (bots).
    skill: u8,
    pace: u16,
    /// `--thumbs`: the scripted hand driving this seat.
    hand: Option<&'static str>,
}

const LEVELS: [&str; 3] = ["easy", "normal", "hard"];

impl Role {
    fn name(&self) -> String {
        if let Some(hand) = self.hand {
            format!("{hand} thumb, help Some")
        } else if self.seat {
            format!("seat on autopilot ({})", self.pace)
        } else {
            format!(
                "{} bot ({})",
                LEVELS[usize::from(self.skill.min(2))],
                self.pace
            )
        }
    }
}

/// The host's grid (jj-wasm-host `grid_slots`): easy bots at the front, then seats and normal bots turn about, hard
/// bots at the back. Returns each car's slot, seats first.
fn grid_slots(seats: usize, bot_skills: &[u8]) -> Vec<usize> {
    let mut order: Vec<(u8, usize, usize)> = (0..seats).map(|s| (1, 2 * s + 1, s)).collect();
    let mut normals = 0;
    for (b, &skill) in bot_skills.iter().enumerate() {
        let (group, rank) = match skill {
            0 => (0, b),
            1 => {
                normals += 1;
                (1, 2 * (normals - 1))
            }
            _ => (2, b),
        };
        order.push((group, rank, seats + b));
    }
    order.sort_unstable();
    let mut slots = vec![0; order.len()];
    for (slot, &(_, _, who)) in order.iter().enumerate() {
        slots[who] = slot;
    }
    slots
}

fn r1(v: f32) -> Value {
    json!((f64::from(v) * 10.0).round() / 10.0)
}

fn secs(ticks: u64) -> f32 {
    ticks as f32 / TICK_HZ as f32
}

/// One seed's race, as a report row.
fn race(
    seed: u64,
    map: &LoadedMap,
    length_m: f32,
    cars: usize,
    seats: usize,
    thumbs: Option<&Value>,
    field: Field,
) -> Value {
    use crate::feel::road::{Driver, Hand, Line};
    let data = jj_procgen::tuning::GeneratorData::shipped();
    let laps = data.laps_for_length(f64::from(length_m));
    let class = format!("{:?}", data.class_of_length(f64::from(length_m))).to_lowercase();
    let mut sim = Sim::new(map, &jj_procgen::registry(), seed, VehicleProfile::cruz());
    if let Some(a) = field.assist {
        sim.set_assist_profile(a);
    }
    let seat_pace = field.seat_pace;
    let skills = sim.assist_profile().autopilot.bot_skills;
    let seats = seats.min(cars);
    let bot_skills: Vec<u8> = match field.bots {
        Some(n) => (0..3u8)
            .flat_map(|level| std::iter::repeat_n(level, n[usize::from(level)]))
            .collect(),
        None => (0..cars - seats).map(|b| (b % 3) as u8).collect(),
    };
    let slots = grid_slots(seats, &bot_skills);
    let mut roles = Vec::with_capacity(cars);
    let (line, cruz) = (Line::of(map), VehicleProfile::cruz());
    let mut drivers: Vec<(CarId, Driver)> = Vec::new();
    for (i, &slot) in slots.iter().enumerate() {
        let id = sim.spawn_car(sim.grid_pose(slot));
        if let Some(t) = thumbs.filter(|_| i < seats) {
            // A seat a scripted thumb drives, on the help a new phone starts with.
            let level = jj_sim::assist::AssistLevel::Some;
            let (hand, name) = if i % 2 == 0 {
                (Hand::Thumb(level), "first-time")
            } else {
                (Hand::Comfortable, "comfortable")
            };
            sim.set_assist(id, level);
            drivers.push((id, Driver::new(t, hand, seed * 31 + i as u64)));
            roles.push(Role {
                seat: true,
                skill: 0,
                pace: 1000,
                hand: Some(name),
            });
            continue;
        }
        sim.set_autopilot(id, true);
        let role = if i < seats {
            let pace = seat_pace.unwrap_or(skills.idle_milli());
            // A phone put down: the host's autopilot has the car at the idle pace and says its player is away. At any
            // other pace the autopilot stands for a player driving.
            if seat_pace.is_none() {
                sim.set_absent(id, true);
            }
            Role {
                seat: true,
                skill: 0,
                pace,
                hand: None,
            }
        } else {
            sim.set_bot(id);
            let skill = bot_skills[i - seats];
            Role {
                seat: false,
                skill,
                pace: skills.pace_milli(skill),
                hand: None,
            }
        };
        if role.seat {
            sim.set_bot_pace(id, role.pace);
        } else {
            // The host's spread within a level: this bot's turn among the level's bots.
            let b = i - seats;
            let turn = bot_skills[..b].iter().filter(|&&s| s == role.skill).count();
            let of_level = bot_skills.iter().filter(|&&s| s == role.skill).count();
            let place = jj_sim::assist::BotSkills::turn_milli(turn, of_level);
            sim.set_bot_skill(id, role.skill, place);
        }
        roles.push(role);
    }
    if field.catch_up {
        sim.set_catch_up(CatchUp::Light);
    }
    sim.start_race(laps);
    let seat = |car: u32| SeatId(u32::MAX - car);
    // Each car's stall mark: the progress, tick and place it last gained STALL_GAIN_M at.
    let mut marks: Vec<(f32, u64, [f32; 3])> = vec![(0.0, 0, [0.0; 3]); cars];
    let mut stalls: Vec<Value> = Vec::new();
    let mut longest_stall = 0.0f32;
    let lap_of = |p: f32| ((p / length_m).floor() as u32 + 1, p.rem_euclid(length_m));
    let mut stall = |car: usize,
                     from: u64,
                     to: u64,
                     go: u64,
                     p: f32,
                     at: [f32; 3],
                     open: bool,
                     longest: &mut f32| {
        let dur = secs(to.saturating_sub(from));
        if dur < STALL_S {
            return;
        }
        *longest = longest.max(dur);
        let (lap, lap_m) = lap_of(p);
        stalls.push(json!({
            "car": car, "role": roles[car].name(), "fromS": r1(secs(from.saturating_sub(go))), "forS": r1(dur),
            "lap": lap, "lapM": r1(lap_m), "x": r1(at[0]), "y": r1(at[1]), "z": r1(at[2]),
            // Still stalled when the round ended.
            "open": open,
        }));
    };
    while sim.race().over.is_none() && sim.tick() < MAX_RACE_S * S {
        for (car, driver) in &mut drivers {
            driver.step(&mut sim, *car, &line, &cruz);
        }
        sim.step();
        // The host's part: each box a car is driving through goes to that car.
        if field.items {
            for o in sim.station_offers().to_vec() {
                if sim.pickup_item(CarId(o.car), seat(o.car), o.item).is_ok() {
                    sim.take_station(o.station);
                }
            }
        }
        let Some(go) = sim.race().started_at.filter(|&go| sim.tick() >= go) else {
            continue;
        };
        if !(sim.tick() - go).is_multiple_of(SAMPLE) {
            continue;
        }
        for (c, mark) in marks.iter_mut().enumerate() {
            if sim.race().is_finished(c as u32) {
                continue;
            }
            let p = sim
                .race()
                .car(c as u32)
                .map_or(0.0, |r| r.best_progress_mm as f32 / 1000.0);
            let at = sim
                .car_state(CarId(c as u32))
                .map_or([0.0; 3], |s| s.position);
            // The race starts at tick 0 in `jj finish`, so "no mark yet" is the mark's place, not its tick.
            if mark.2 == [0.0; 3] {
                *mark = (p, go, at);
            }
            if p >= mark.0 + STALL_GAIN_M {
                let (mp, mt, mat) = *mark;
                stall(c, mt, sim.tick(), go, mp, mat, false, &mut longest_stall);
                *mark = (p, sim.tick(), at);
            }
        }
    }
    let race = sim.race();
    let go = race.started_at.unwrap_or(0);
    let end_tick = race.over.map_or(sim.tick(), |(t, _)| t);
    let mut dnf: Vec<Value> = Vec::new();
    let mut finish_s: Vec<Value> = Vec::new();
    let (mut first_any, mut first_seat): (Option<u64>, Option<u64>) = (None, None);
    for c in 0..cars {
        let Some(r) = race.car(c as u32) else {
            continue;
        };
        match r.finished_at {
            Some(t) => {
                first_any = Some(first_any.map_or(t, |f: u64| f.min(t)));
                if roles[c].seat {
                    first_seat = Some(first_seat.map_or(t, |f: u64| f.min(t)));
                }
                finish_s.push(r1(secs(t.saturating_sub(go))));
            }
            None => {
                finish_s.push(Value::Null);
                let (mp, mt, mat) = marks[c];
                stall(c, mt, end_tick, go, mp, mat, true, &mut longest_stall);
                let p = r.best_progress_mm as f32 / 1000.0;
                let (lap, lap_m) = lap_of(p);
                let at = sim
                    .car_state(CarId(c as u32))
                    .map_or([0.0; 3], |s| s.position);
                dnf.push(json!({
                    "car": c, "role": roles[c].name(), "progressM": r1(p), "lap": lap, "lapM": r1(lap_m),
                    "x": r1(at[0]), "y": r1(at[1]), "z": r1(at[2]),
                    "lastGainS": r1(secs(r.best_progress_tick.saturating_sub(go))),
                    "respawns": r.wrecks + r.recoveries,
                    "missedGate": r.missed,
                    "shortM": r1(laps as f32 * length_m - p),
                }));
            }
        }
    }
    let mut respawns = std::collections::BTreeMap::<String, u32>::new();
    for (_, e) in race.events() {
        if let Event::Respawned { why, .. } = e {
            *respawns.entry(format!("{why:?}")).or_default() += 1;
        }
    }
    let end = match race.over {
        Some((_, RaceEnd::AllFinished)) => "all finished",
        Some((_, RaceEnd::Window)) => "finish window closed",
        Some((_, RaceEnd::Deadline)) => "deadline",
        None => "cut off (not over)",
    };
    let s_from_go = |t: Option<u64>| t.map_or(Value::Null, |t| r1(secs(t.saturating_sub(go))));
    // `--thumbs`: each scripted seat against the bots. Its place among every car, its time, how many bots of each level
    // it beat (finishers by time, the rest by progress: the standings' order), and whether the clock as it was until
    // 16 Dec 2026 (from the first car, the window then being 30 s shorter and 30 s added) would have counted it in.
    let order: Vec<u32> = race.standings().iter().map(|r| r.car).collect();
    let place = |c: usize| {
        order
            .iter()
            .position(|&o| o as usize == c)
            .map_or(0, |p| p + 1)
    };
    let old_close = first_any.map(|f| f + race.finish_window_ticks());
    let roles = &roles;
    let bots_of = |level: usize| {
        (0..cars).filter(move |&c| !roles[c].seat && usize::from(roles[c].skill.min(2)) == level)
    };
    let seat_rows: Vec<Value> = (0..cars)
        .filter(|&c| roles[c].hand.is_some())
        .map(|c| {
            let done = race.car(c as u32).and_then(|r| r.finished_at);
            let p = race.car(c as u32).map_or(0.0, |r| r.best_progress_mm as f32 / 1000.0);
            let mut row = json!({
                "car": c, "hand": roles[c].hand, "place": place(c), "finishS": s_from_go(done),
                "shortM": if done.is_some() { Value::Null } else { r1(laps as f32 * length_m - p) },
                "behindFirstS": done.zip(first_any).map_or(Value::Null, |(t, f)| r1(secs(t.saturating_sub(f)))),
                "insideOldClock": done.zip(old_close).is_some_and(|(t, close)| t <= close),
                "respawns": race.car(c as u32).map_or(0, |r| r.wrecks + r.recoveries),
            });
            for (level, name) in LEVELS.iter().enumerate() {
                let n = bots_of(level).count();
                let beat = bots_of(level).filter(|&b| place(c) < place(b)).count();
                row[format!("beat{}{}", name[..1].to_uppercase(), &name[1..])] = json!(beat);
                row[format!("{name}Bots")] = json!(n);
            }
            row
        })
        .collect();
    let bot_times: Value = LEVELS
        .iter()
        .enumerate()
        .map(|(level, name)| {
            let times: Vec<Value> = bots_of(level)
                .map(|b| s_from_go(race.car(b as u32).and_then(|r| r.finished_at)))
                .collect();
            ((*name).to_string(), Value::Array(times))
        })
        .collect::<serde_json::Map<String, Value>>()
        .into();
    let bot_places: Value = LEVELS
        .iter()
        .enumerate()
        .map(|(level, name)| {
            let places: Vec<Value> = bots_of(level).map(|b| json!(place(b))).collect();
            ((*name).to_string(), Value::Array(places))
        })
        .collect::<serde_json::Map<String, Value>>()
        .into();
    let bot_respawns: Value = LEVELS
        .iter()
        .enumerate()
        .map(|(level, name)| {
            let n: u32 = bots_of(level)
                .filter_map(|b| race.car(b as u32))
                .map(|r| r.wrecks + r.recoveries)
                .sum();
            ((*name).to_string(), json!(n))
        })
        .collect::<serde_json::Map<String, Value>>()
        .into();
    json!({
        "seats": seat_rows, "botFinishS": bot_times, "botPlaces": bot_places, "botRespawns": bot_respawns,
        "seed": seed, "lengthM": r1(length_m), "class": class, "laps": laps, "raceM": r1(laps as f32 * length_m),
        "firstFinishS": s_from_go(first_any), "firstSeatFinishS": s_from_go(first_seat),
        "windowOpensS": s_from_go(race.window_from),
        "endS": r1(secs(end_tick.saturating_sub(go))), "end": end,
        "afterFirstFinishS": first_any.map_or(Value::Null, |t| r1(secs(end_tick.saturating_sub(t)))),
        "deadlineS": race.deadline().map_or(Value::Null, |t| r1(secs(t.saturating_sub(go)))),
        "finished": cars - dnf.len(), "dnf": dnf, "finishS": finish_s,
        "stalls": stalls, "longestStallS": r1(longest_stall), "respawns": respawns,
    })
}

/// `--thumbs`: each scripted hand over every track, against the bots.
fn thumb_summary(tracks: &Value) -> Vec<Value> {
    let median = |mut v: Vec<f64>| {
        v.sort_by(f64::total_cmp);
        if v.is_empty() {
            Value::Null
        } else {
            json!({ "min": v[0], "median": v[v.len() / 2], "max": v[v.len() - 1], "n": v.len() })
        }
    };
    ["first-time", "comfortable"]
        .iter()
        .filter_map(|hand| {
            let rows: Vec<&Value> = tracks
                .as_array()?
                .iter()
                .flat_map(|t| t["seats"].as_array().into_iter().flatten())
                .filter(|r| r["hand"] == *hand)
                .collect();
            if rows.is_empty() {
                return None;
            }
            let count = |f: &dyn Fn(&Value) -> bool| rows.iter().filter(|r| f(r)).count();
            let nums = |key: &str| {
                rows.iter()
                    .filter_map(|r| r[key].as_f64())
                    .collect::<Vec<_>>()
            };
            let mut out = json!({
                "hand": hand, "races": rows.len(),
                "finished": count(&|r| !r["finishS"].is_null()),
                "insideOldClock": count(&|r| r["insideOldClock"] == true),
                "place": median(nums("place")), "finishS": median(nums("finishS")),
                "behindFirstS": median(nums("behindFirstS")), "shortM": median(nums("shortM")),
            });
            for name in LEVELS {
                let cap = format!("{}{}", name[..1].to_uppercase(), &name[1..]);
                let (beat, of): (f64, f64) = rows.iter().fold((0.0, 0.0), |a, r| {
                    (
                        a.0 + r[format!("beat{cap}")].as_f64().unwrap_or(0.0),
                        a.1 + r[format!("{name}Bots")].as_f64().unwrap_or(0.0),
                    )
                });
                out[format!("beat{cap}Share")] =
                    json!((beat / of.max(1.0) * 1000.0).round() / 1000.0);
                // Races it was ahead of every bot of the level, and behind every one.
                out[format!("aheadOfEvery{cap}")] = json!(count(
                    &|r| r[format!("beat{cap}")] == r[format!("{name}Bots")]
                ));
                out[format!("behindEvery{cap}")] = json!(count(&|r| r[format!("beat{cap}")] == 0));
            }
            Some(out)
        })
        .collect()
}

/// Each bot level over every track: its finishes (s, and s a lap), its places, its respawns a car a race, and how often
/// one of its bots was the first car home.
fn level_summary(tracks: &[Value]) -> Value {
    let stat = |mut v: Vec<f64>| {
        v.sort_by(f64::total_cmp);
        if v.is_empty() {
            Value::Null
        } else {
            json!({ "min": v[0], "median": v[v.len() / 2], "max": v[v.len() - 1], "n": v.len() })
        }
    };
    LEVELS
        .iter()
        .map(|name| {
            let (mut times, mut laps, mut places) = (Vec::new(), Vec::new(), Vec::new());
            let (mut cars, mut respawns, mut first) = (0usize, 0.0f64, 0usize);
            for t in tracks {
                let n = t["laps"].as_f64().unwrap_or(1.0).max(1.0);
                let list = t["botFinishS"][*name]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                cars += list.len();
                for s in list.iter().filter_map(Value::as_f64) {
                    times.push(s);
                    laps.push((s / n * 10.0).round() / 10.0);
                }
                let here: Vec<f64> = t["botPlaces"][*name]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_f64)
                    .collect();
                first += usize::from(here.contains(&1.0));
                places.extend(here);
                respawns += t["botRespawns"][*name].as_f64().unwrap_or(0.0);
            }
            let per_car = (respawns / cars.max(1) as f64 * 100.0).round() / 100.0;
            (
                (*name).to_string(),
                json!({
                    "cars": cars, "finishS": stat(times), "lapS": stat(laps), "place": stat(places),
                    "respawnsPerCar": per_car, "racesWon": first,
                }),
            )
        })
        .collect::<serde_json::Map<String, Value>>()
        .into()
}

fn spread(rows: &[Value], key: &str) -> Value {
    let mut v: Vec<f64> = rows.iter().filter_map(|r| r[key].as_f64()).collect();
    if v.is_empty() {
        return Value::Null;
    }
    v.sort_by(f64::total_cmp);
    json!({ "min": v[0], "median": v[v.len() / 2], "max": v[v.len() - 1], "n": v.len() })
}

/// Holds a report to the envelope (`race.json` `envelope`): one row each (`name`, `value`, `min`, `max`, `ok`).
pub fn check(report: &Value, e: &Value) -> Vec<Value> {
    let mut rows = Vec::new();
    let mut row = |name: &str, value: Value, min: &Value, max: &Value| {
        let v = value.as_f64();
        let ok = v.is_some_and(|v| {
            min.as_f64().is_none_or(|m| v >= m) && max.as_f64().is_none_or(|m| v <= m)
        });
        rows.push(json!({ "name": name, "value": value, "min": min, "max": max, "ok": ok }));
    };
    let (s, none) = (&report["summary"], Value::Null);
    // Cars the clock cut off (still moving: a car stopped for good shows as a stall), as a share of all cars.
    let share = s["dnfCars"]
        .as_f64()
        .zip(s["cars"].as_f64())
        .map(|(d, c)| (d / c.max(1.0) * 1000.0).round() / 1000.0);
    row(
        "cars that did not finish, share",
        share.map_or(Value::Null, |v| json!(v)),
        &none,
        &e["dnfShareMax"],
    );
    row(
        "longest stall (s)",
        s["longestStallS"].clone(),
        &none,
        &e["stallMaxS"],
    );
    row(
        "first finish, shortest (s)",
        s["firstFinishS"]["min"].clone(),
        &e["firstFinishMinS"],
        &none,
    );
    row(
        "first finish, longest (s)",
        s["firstFinishS"]["max"].clone(),
        &none,
        &e["firstFinishMaxS"],
    );
    row(
        "round end after the first finish, longest (s)",
        s["afterFirstFinishS"]["max"].clone(),
        &none,
        &e["afterFirstFinishMaxS"],
    );
    rows
}

fn markdown(v: &Value) -> String {
    let cell = |x: &Value| match x {
        Value::Null => "-".to_string(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    let mut md = format!(
        "# jj finish: {} tracks, {} cars each ({} seats, the rest bots)\n\n",
        v["tracks"].as_array().map_or(0, Vec::len),
        v["cars"],
        v["seats"]
    );
    md.push_str("Times are seconds of game time from GO. `after` is the round's end after the first finish.\n\n");
    md.push_str("| seed | class | lap m | laps | race m | first finish | first seat | end | after | why | DNF | longest stall | respawns |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|\n");
    for t in v["tracks"].as_array().into_iter().flatten() {
        let respawns: u64 = t["respawns"]
            .as_object()
            .map_or(0, |o| o.values().filter_map(Value::as_u64).sum());
        md.push_str(&format!(
            "| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |\n",
            t["seed"],
            cell(&t["class"]),
            t["lengthM"],
            t["laps"],
            t["raceM"],
            cell(&t["firstFinishS"]),
            cell(&t["firstSeatFinishS"]),
            t["endS"],
            cell(&t["afterFirstFinishS"]),
            cell(&t["end"]),
            t["dnf"].as_array().map_or(0, Vec::len),
            t["longestStallS"],
            respawns,
        ));
    }
    let s = &v["summary"];
    md.push_str(&format!(
        "\n**Summary.** {} of {} rounds ended with every car finished; {} cars of {} did not finish. First finish {} s; round end {} s; end after the first finish {} s; longest stall {} s.\n",
        s["roundsAllFinished"], s["rounds"], s["dnfCars"], s["cars"], s["firstFinishS"], s["endS"], s["afterFirstFinishS"], s["longestStallS"],
    ));
    md.push_str(&format!(
        "\nCatch-up {}, items {}.\n\n## Bots by level\n\n| level | cars | finish s (min / median / max) | s a lap (median) | place (min / median / max) | races one was first home | respawns a car |\n|---|---|---|---|---|---|---|\n",
        if v["catchUp"] == false { "off" } else { "on" },
        if v["items"] == false { "off" } else { "on" },
    ));
    for name in LEVELS {
        let l = &s["levels"][name];
        if l["cars"].as_u64().unwrap_or(0) == 0 {
            continue;
        }
        let mmm = |x: &Value| {
            if x.is_null() {
                "-".to_string()
            } else {
                format!("{} / {} / {}", x["min"], x["median"], x["max"])
            }
        };
        md.push_str(&format!(
            "| {name} | {} | {} | {} | {} | {} | {} |\n",
            l["cars"],
            mmm(&l["finishS"]),
            cell(&l["lapS"]["median"]),
            mmm(&l["place"]),
            l["racesWon"],
            l["respawnsPerCar"],
        ));
    }
    if let Some(hands) = s["thumbs"].as_array() {
        md.push_str("\n## Scripted thumbs against the bots (`--thumbs`, Driving help Some)\n\nOne row a hand over every track. `in the clock` is the rule as it is (from the first player home): a finish is inside it. `in the old clock` is the rule until 16 Dec 2026 (from the first car, bot or not). `beat` is the share of that level's bots the hand finished ahead of; `ahead of all` and `behind all` count races.\n\n| hand | races | in the clock | in the old clock | place of the grid (min / median / max) | finish s (min / median / max) | s behind the first car (median) | easy: beat, ahead of all, behind all | normal | hard |\n|---|---|---|---|---|---|---|---|---|---|\n");
        let mmm = |x: &Value| {
            if x.is_null() {
                "-".to_string()
            } else {
                format!("{} / {} / {}", x["min"], x["median"], x["max"])
            }
        };
        for h in hands {
            let level = |cap: &str| {
                format!(
                    "{:.0} %, {}, {}",
                    h[format!("beat{cap}Share")].as_f64().unwrap_or(0.0) * 100.0,
                    h[format!("aheadOfEvery{cap}")],
                    h[format!("behindEvery{cap}")]
                )
            };
            md.push_str(&format!(
                "| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} |\n",
                cell(&h["hand"]),
                h["races"],
                h["finished"],
                h["insideOldClock"],
                mmm(&h["place"]),
                mmm(&h["finishS"]),
                cell(&h["behindFirstS"]["median"]),
                level("Easy"),
                level("Normal"),
                level("Hard"),
            ));
        }
        md.push_str("\n| seed | laps | hand | place | finish s | short by m | s behind the first car | in the old clock | bots beaten (easy, normal, hard) | easy bots s | normal bots s | hard bots s |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n");
        let list = |x: &Value| {
            x.as_array().map_or(String::new(), |a| {
                a.iter().map(cell).collect::<Vec<_>>().join(", ")
            })
        };
        for t in v["tracks"].as_array().into_iter().flatten() {
            for r in t["seats"].as_array().into_iter().flatten() {
                md.push_str(&format!(
                    "| {} | {} | {} | {} | {} | {} | {} | {} | {}, {}, {} | {} | {} | {} |\n",
                    t["seed"],
                    t["laps"],
                    cell(&r["hand"]),
                    r["place"],
                    cell(&r["finishS"]),
                    cell(&r["shortM"]),
                    cell(&r["behindFirstS"]),
                    if r["insideOldClock"] == true {
                        "yes"
                    } else {
                        "no"
                    },
                    r["beatEasy"],
                    r["beatNormal"],
                    r["beatHard"],
                    list(&t["botFinishS"]["easy"]),
                    list(&t["botFinishS"]["normal"]),
                    list(&t["botFinishS"]["hard"]),
                ));
            }
        }
    }
    md.push_str("\n## Cars that did not finish\n\n| seed | car | role | stopped at | place (x, y, z) | last gain at | short by m | respawns | missed gate |\n|---|---|---|---|---|---|---|---|---|\n");
    for t in v["tracks"].as_array().into_iter().flatten() {
        for d in t["dnf"].as_array().into_iter().flatten() {
            md.push_str(&format!(
                "| {} | {} | {} | lap {} + {} m | {}, {}, {} | {} s | {} | {} | {} |\n",
                t["seed"],
                d["car"],
                cell(&d["role"]),
                d["lap"],
                d["lapM"],
                d["x"],
                d["y"],
                d["z"],
                d["lastGainS"],
                d["shortM"],
                d["respawns"],
                cell(&d["missedGate"]),
            ));
        }
    }
    md.push_str(&format!(
        "\n## Stalls (under {STALL_GAIN_M} m gained in {STALL_S} s or longer)\n\n| seed | car | role | from | for | at | place (x, y, z) | to the end |\n|---|---|---|---|---|---|---|---|\n"
    ));
    for t in v["tracks"].as_array().into_iter().flatten() {
        for d in t["stalls"].as_array().into_iter().flatten() {
            md.push_str(&format!(
                "| {} | {} | {} | {} s | {} s | lap {} + {} m | {}, {}, {} | {} |\n",
                t["seed"],
                d["car"],
                cell(&d["role"]),
                d["fromS"],
                d["forS"],
                d["lap"],
                d["lapM"],
                d["x"],
                d["y"],
                d["z"],
                if d["open"] == true { "yes" } else { "" },
            ));
        }
    }
    if let Some(rows) = v["envelope"].as_array() {
        md.push_str("\n## Envelope (`assets/profiles/race.json`)\n\n| what | value | min | max | ok |\n|---|---|---|---|---|\n");
        for r in rows {
            md.push_str(&format!(
                "| {} | {} | {} | {} | {} |\n",
                cell(&r["name"]),
                cell(&r["value"]),
                cell(&r["min"]),
                cell(&r["max"]),
                if r["ok"] == true { "yes" } else { "**no**" },
            ));
        }
    }
    md
}

pub fn command(args: &[String]) -> ExitCode {
    let (mut cars, mut seats, mut seeds, mut from, mut print, mut checking) =
        (12usize, 3usize, 30usize, 0u64, false, false);
    let mut out = PathBuf::from("target/jj-runs/finish");
    // `--tracks 4,28`: exactly these track seeds, instead of the first `--seeds` valid ones from `--from`.
    let mut named: Option<Vec<u64>> = None;
    let mut thumbs = false;
    let mut field = Field {
        bots: None,
        catch_up: true,
        items: true,
        seat_pace: None,
        assist: None,
    };
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let mut num = || it.next().and_then(|v| v.parse::<u64>().ok());
        match a.as_str() {
            "--cars" => match num() {
                Some(v) if v >= 1 => cars = v as usize,
                _ => return usage(),
            },
            "--seats" => match num() {
                Some(v) => seats = v as usize,
                None => return usage(),
            },
            "--seeds" => match num() {
                Some(v) if v >= 1 => seeds = v as usize,
                _ => return usage(),
            },
            "--from" => match num() {
                Some(v) => from = v,
                None => return usage(),
            },
            "--out" => match it.next() {
                Some(d) => out = PathBuf::from(d),
                None => return usage(),
            },
            "--tracks" => {
                let list: Option<Vec<u64>> = it
                    .next()
                    .map(|v| v.split(',').map(|x| x.trim().parse().ok()).collect())
                    .unwrap_or(None);
                match list {
                    Some(l) if !l.is_empty() => named = Some(l),
                    _ => return usage(),
                }
            }
            "--seat-pace" => match num() {
                Some(v) if (1..=1500).contains(&v) => field.seat_pace = Some(v as u16),
                _ => return usage(),
            },
            "--thumbs" => thumbs = true,
            "--bots" => {
                let n: Vec<usize> = it
                    .next()
                    .map(|v| v.split(',').filter_map(|x| x.trim().parse().ok()).collect())
                    .unwrap_or_default();
                match n[..] {
                    [e, m, h] => field.bots = Some([e, m, h]),
                    _ => return usage(),
                }
            }
            "--assist" => {
                let read = it.next().map(|p| {
                    std::fs::read_to_string(p)
                        .map_err(|e| e.to_string())
                        .and_then(|s| jj_sim::assist::AssistProfile::from_json(&s))
                });
                match read {
                    Some(Ok(a)) => field.assist = Some(a),
                    Some(Err(e)) => {
                        eprintln!("jj finish --assist: {e}");
                        return ExitCode::from(2);
                    }
                    None => return usage(),
                }
            }
            "--no-catch-up" => field.catch_up = false,
            "--no-items" => field.items = false,
            "--print" => print = true,
            "--check" => checking = true,
            _ => return usage(),
        }
    }
    // The first `seeds` bank seeds from `from` that prepare a valid track, each raced on its own thread.
    let load = |seed: u64| crate::balance::load(seed).map(|(m, l)| (seed, m, l));
    let tracks: Vec<(u64, LoadedMap, f32)> = match &named {
        Some(list) => {
            let tracks: Vec<_> = list.iter().filter_map(|&seed| load(seed)).collect();
            if tracks.len() != list.len() {
                eprintln!("jj finish: a seed of --tracks {list:?} prepares no valid track");
                return ExitCode::from(2);
            }
            tracks
        }
        None => (from..from + 10 * seeds as u64 + 50)
            .filter_map(load)
            .take(seeds)
            .collect(),
    };
    let thumb_data = if thumbs {
        let Some(t) = crate::feel::thumb_data() else {
            eprintln!("jj finish: the scripted thumb's data does not load");
            return ExitCode::from(2);
        };
        Some(t)
    } else {
        None
    };
    let thumb = thumb_data.as_ref();
    let (seat_pace, assist) = (field.seat_pace, field.assist);
    // `--bots` says how many bots race: the grid is the seats and those.
    if let Some(n) = field.bots {
        cars = seats + n.iter().sum::<usize>();
    }
    let shape = format!(
        "{}{}{}",
        field.bots.map_or(String::new(), |n| format!(
            " --bots {},{},{}",
            n[0], n[1], n[2]
        )),
        if field.catch_up { "" } else { " --no-catch-up" },
        if field.items { "" } else { " --no-items" },
    );
    let rows: Vec<Value> = std::thread::scope(|scope| {
        let handles: Vec<_> = tracks
            .iter()
            .map(|(seed, map, len)| {
                scope.spawn(move || race(*seed, map, *len, cars, seats, thumb, field))
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    let dnf: usize = rows
        .iter()
        .map(|r| r["dnf"].as_array().map_or(0, Vec::len))
        .sum();
    let all = rows.iter().filter(|r| r["end"] == "all finished").count();
    let longest = rows
        .iter()
        .filter_map(|r| r["longestStallS"].as_f64())
        .fold(0.0, f64::max);
    let rules = jj_sim::race::RaceRules::standard();
    let skills = assist
        .unwrap_or_else(jj_sim::assist::AssistProfile::standard)
        .autopilot
        .bot_skills;
    let mut v = json!({
        "command": match &named {
            Some(list) => format!(
                "jj finish --cars {cars} --seats {seats} --tracks {}{}{shape}",
                list.iter().map(u64::to_string).collect::<Vec<_>>().join(","),
                if thumbs { " --thumbs" } else { "" }
            ),
            None => format!(
                "jj finish --cars {cars} --seats {seats} --seeds {seeds} --from {from}{}{shape}",
                if thumbs { " --thumbs" } else { "" }
            ),
        },
        "cars": cars, "seats": seats.min(cars), "seatPace": seat_pace, "thumbs": thumbs,
        "catchUp": field.catch_up, "items": field.items,
        "botSkills": {
            "easy": format!("{:?}", skills.easy), "normal": format!("{:?}", skills.normal),
            "hard": format!("{:?}", skills.hard), "shipped": assist.is_none(),
        },
        "rules": {
            "finishWindowBaseS": secs(rules.window_base_ticks), "finishWindowPerLapS": secs(rules.window_per_lap_ticks),
            "stuckAfterS": secs(rules.stuck_ticks), "autoRecoverAfterS": secs(rules.auto_recover_ticks),
        },
        "summary": {
            "rounds": rows.len(), "roundsAllFinished": all, "roundsNotAllFinished": rows.len() - all,
            "cars": rows.len() * cars, "dnfCars": dnf, "longestStallS": longest,
            "firstFinishS": spread(&rows, "firstFinishS"), "endS": spread(&rows, "endS"),
            "afterFirstFinishS": spread(&rows, "afterFirstFinishS"),
            "levels": level_summary(&rows),
        },
        "tracks": rows,
    });
    if thumbs {
        v["summary"]["thumbs"] = Value::Array(thumb_summary(&v["tracks"]));
    }
    let mut broken = false;
    if checking {
        let race_data: Value = serde_json::from_str(jj_sim::race::RACE_JSON).unwrap_or(Value::Null);
        let rows = check(&v, &race_data["envelope"]);
        broken = rows.iter().any(|r| r["ok"] != true);
        v["envelope"] = Value::Array(rows);
    }
    let (md, js) = (
        markdown(&v),
        serde_json::to_string_pretty(&v).unwrap_or_default(),
    );
    if let Err(e) = std::fs::create_dir_all(&out)
        .and_then(|()| std::fs::write(out.join("finish.md"), &md))
        .and_then(|()| std::fs::write(out.join("finish.json"), &js))
    {
        eprintln!("{}: {e}", out.display());
        return ExitCode::from(2);
    }
    if print {
        println!("{md}\n---json---\n{js}");
    } else {
        println!(
            "{}\n{}",
            out.join("finish.md").display(),
            out.join("finish.json").display()
        );
    }
    if broken {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn usage() -> ExitCode {
    eprintln!("{USAGE}");
    ExitCode::from(2)
}
