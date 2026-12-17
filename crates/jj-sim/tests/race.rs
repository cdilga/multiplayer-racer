//! P1-S05 scenario bank: race rules and recovery on the greybox (plan §7.4–§7.5).
//! - Out of bounds always recovers (0.1's oob-recovery spec, re-expressed).
//! - A flip from 12 inverted poses rights itself or is wrecked within 4 s of coming to rest.
//! - A shortcut across the infield doesn't count progress.
//! - The first seated finisher opens the finish window (30 s + 10 s a lap); a bot's finish doesn't while a seat races, but
//!   the round still ends that window plus 30 s after the first car's finish; an all-stuck race ends at
//!   `max(180 s, 2 × laps × refLap)`.
//! - A car moving with no legal progress for 10 s, its driver pressing to go, is put back on its anchor.
//! - A car wedged against a barrier is flagged stuck at 3 s and recovered by the race at 6 s, bit for bit on replay.
//! - Finished cars are ghosts to racers; Recover's rules and 2 s hold; races replay from the journal.

use jj_map::{LoadedMap, Registry, load_json};
use jj_sim::race::{
    DEADLINE_SHOWN_TICKS, Event, FLIP_REST_TICKS, RESPAWN_HOLD_TICKS, RaceClock, RaceEnd, Respawned,
};
use jj_sim::{CarId, DriveInput, Journal, Sim, SpawnPose, TICK_HZ, VehicleProfile, route_spawn};

const GREYBOX: &str = include_str!("../../../maps/greybox-loop.json");
const S: u64 = TICK_HZ as u64;

fn greybox() -> LoadedMap {
    load_json(GREYBOX.as_bytes(), &Registry::generic()).expect("the greybox validates")
}

fn sim(map: &LoadedMap, seed: u64) -> Sim {
    Sim::new(map, &Registry::generic(), seed, VehicleProfile::cruz())
}

fn steps(sim: &mut Sim, n: u64) {
    for _ in 0..n {
        sim.step();
    }
}

fn upright_on_wheels(sim: &Sim, car: CarId) -> bool {
    let s = sim.car_state(car).unwrap();
    s.up_y > 0.95 && s.wheels_in_contact == 4
}

fn respawns(sim: &Sim, car: u32, why: Respawned) -> usize {
    sim.race()
        .events()
        .iter()
        .filter(|(_, e)| matches!(e, Event::Respawned { car: c, why: w } if *c == car && *w == why))
        .count()
}

/// Gate `i` (race order, 0 = finish) as (x, z, unit tangent x, z).
fn gate(map: &LoadedMap, sim: &Sim, i: usize) -> (f32, f32, f32, f32) {
    let pts = &map.map.route.points;
    let at = sim.race().course.gate_route_point(i);
    let n = pts.len();
    let (a, b) = (&pts[(at + n - 1) % n], &pts[(at + 1) % n]);
    let (dx, dz) = ((b.x - a.x) as f32, (b.z - a.z) as f32);
    let len = dx.hypot(dz);
    (
        pts[at].x as f32 / 1000.0,
        pts[at].z as f32 / 1000.0,
        dx / len,
        dz / len,
    )
}

/// Drives `car` through gate `i`: placed 4 m before it, rolling forward at 12 m/s, for half a second.
fn drive_through(map: &LoadedMap, sim: &mut Sim, car: CarId, i: usize) {
    let (x, z, tx, tz) = gate(map, sim, i);
    let pose = SpawnPose {
        x: x - 4.0 * tx,
        y: 0.85,
        z: z - 4.0 * tz,
        heading: tx.atan2(tz),
    };
    sim.place_car(car, pose, 0.0, [12.0 * tx, 0.0, 12.0 * tz]);
    steps(sim, S / 2);
}

#[test]
fn out_of_bounds_always_recovers() {
    let map = greybox();
    let mut s = sim(&map, 1);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    // Past the start line first, so the anchor is a gate: the finish line at route point 40.
    drive_through(&map, &mut s, car, 0);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 1);
    let b = &map.map.header.bounds;
    let (x0, z0, x1, z1) = (
        b.min_x as f32 / 1000.0,
        b.min_z as f32 / 1000.0,
        b.max_x as f32 / 1000.0,
        b.max_z as f32 / 1000.0,
    );
    // Far past each edge, high in the air, below the kill plane inside the bounds, and flung off at speed: every one
    // respawns at the anchor, upright and on its wheels, never frozen off the map.
    let throws = [
        (
            SpawnPose {
                x: x1 + 50.0,
                y: 3.0,
                z: 0.0,
                heading: 0.0,
            },
            [0.0; 3],
        ),
        (
            SpawnPose {
                x: x0 - 50.0,
                y: 3.0,
                z: 10.0,
                heading: 0.0,
            },
            [0.0; 3],
        ),
        (
            SpawnPose {
                x: 100.0,
                y: 3.0,
                z: z1 + 20.0,
                heading: 0.0,
            },
            [0.0; 3],
        ),
        (
            SpawnPose {
                x: 100.0,
                y: 3.0,
                z: z0 - 20.0,
                heading: 0.0,
            },
            [0.0; 3],
        ),
        (
            SpawnPose {
                x: 60.0,
                y: -30.0,
                z: 20.0,
                heading: 0.0,
            },
            [0.0; 3],
        ),
        (
            SpawnPose {
                x: x1 - 5.0,
                y: 1.0,
                z: 20.0,
                heading: 1.57,
            },
            [40.0, 0.0, 0.0],
        ),
    ];
    for (k, (pose, v)) in throws.into_iter().enumerate() {
        s.place_car(car, pose, 0.0, v);
        // Respawned within 5 s; then (R125) it sits at its anchor for the hold, which is where it's checked.
        let mut waited = 0;
        while respawns(&s, 0, Respawned::OutOfBounds) < k + 1 && waited < 5 * S {
            s.step();
            waited += 1;
        }
        assert_eq!(
            respawns(&s, 0, Respawned::OutOfBounds),
            k + 1,
            "throw {k} wasn't recovered"
        );
        steps(&mut s, S / 2);
        let st = s.car_state(car).unwrap();
        assert!(
            !s.race().course.out_of_bounds(st.position),
            "throw {k}: still out of bounds at {:?}",
            st.position
        );
        assert!(
            upright_on_wheels(&s, car),
            "throw {k}: not upright on its wheels: {st:?}"
        );
        let anchor = s.race().car(0).unwrap().anchor;
        assert!(
            (st.position[0] - anchor.x).hypot(st.position[2] - anchor.z) < 1.0,
            "throw {k}: not at the anchor"
        );
        // After the hold it rolls off (R125) and stays in bounds.
        steps(&mut s, 2 * S);
        let st = s.car_state(car).unwrap();
        assert!(
            !s.race().course.out_of_bounds(st.position),
            "throw {k}: rolled out of bounds"
        );
    }
    // A respawn on the anchor adds no progress; only every third in a row on the same anchor carries the car one gate
    // on (br-654o.2.9, `recover.carryAfterRespawns`).
    assert_eq!(
        s.race().car(0).unwrap().gates_passed,
        1 + throws.len() as u32 / 3,
        "one gate for every third respawn in a row, nothing else"
    );
}

#[test]
fn a_flip_from_12_inverted_poses_rights_itself_or_is_wrecked_within_4_s_of_rest() {
    let map = greybox();
    let base = route_spawn(&map, 20, 0.0, 1.4);
    let poses: [(f32, f32); 12] = [
        (180.0, 0.0),
        (170.0, 0.0),
        (-170.0, 0.0),
        (150.0, 0.0),
        (-150.0, 0.0),
        (135.0, 0.0),
        (-135.0, 0.0),
        (90.0, 0.0),
        (-90.0, 0.0),
        (180.0, 90.0),
        (180.0, 45.0),
        (120.0, -30.0),
    ];
    let mut righted_by_assist = 0;
    for (roll, yaw) in poses {
        let mut s = sim(&map, 2);
        let car = s.spawn_car(base);
        s.place_car(
            car,
            SpawnPose {
                heading: base.heading + yaw.to_radians(),
                ..base
            },
            roll.to_radians(),
            [0.0; 3],
        );
        steps(&mut s, 10 * S);
        let ev = s.race().events();
        let assist = ev
            .iter()
            .find_map(|(t, e)| matches!(e, Event::AssistStarted { .. }).then_some(*t));
        match assist {
            None => {
                // It fell back onto its wheels by itself.
                assert!(
                    upright_on_wheels(&s, car),
                    "roll {roll} yaw {yaw}: no assist and not upright"
                );
            }
            Some(started) => {
                let rest = started + 1 - FLIP_REST_TICKS;
                let resolved = ev
                    .iter()
                    .find_map(|(t, e)| {
                        matches!(
                            e,
                            Event::Righted { .. }
                                | Event::Respawned {
                                    why: Respawned::FlipWreck,
                                    ..
                                }
                        )
                        .then_some((*t, *e))
                    })
                    .unwrap_or_else(|| panic!("roll {roll} yaw {yaw}: the assist never resolved"));
                assert!(
                    resolved.0 - rest <= 4 * S,
                    "roll {roll} yaw {yaw}: resolved {} ticks after rest",
                    resolved.0 - rest
                );
                if matches!(resolved.1, Event::Righted { .. }) {
                    righted_by_assist += 1;
                }
                assert!(
                    upright_on_wheels(&s, car),
                    "roll {roll} yaw {yaw}: not upright at the end"
                );
            }
        }
    }
    assert!(
        righted_by_assist >= 6,
        "the assist should right most inverted cars, righted {righted_by_assist}"
    );
}

#[test]
fn a_shortcut_across_the_infield_doesnt_count_progress() {
    let map = greybox();
    let mut s = sim(&map, 3);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    drive_through(&map, &mut s, car, 0);
    let before = s.race().progress_m(0);
    // From x = 110 on the main straight, straight up the infield (+z), across the back straight at z = 30 between later
    // gates, and on towards the top of the map.
    s.place_car(
        car,
        SpawnPose {
            x: 110.0,
            y: 0.85,
            z: 3.0,
            heading: 0.0,
        },
        0.0,
        [0.0, 0.0, 14.0],
    );
    for _ in 0..(5 * S) {
        s.set_input(
            car,
            DriveInput {
                throttle: 26_000,
                steer: 0,
                brake: 0,
                ..Default::default()
            },
        );
        s.step();
        // Stop once across: the fun-pass car (br-gw74.13) would otherwise reach the map's edge inside 5 s.
        if s.car_state(car).unwrap().position[2] > 45.0 {
            break;
        }
    }
    let st = s.car_state(car).unwrap();
    assert!(
        st.position[2] > 40.0,
        "the car really crossed the infield and the back straight: {:?}",
        st.position
    );
    let c = s.race().car(0).unwrap();
    assert_eq!(c.gates_passed, 1, "no gate after the start line counts");
    let legal = s.race().progress_m(0);
    let (gx, ..) = gate(&map, &s, 1);
    assert!(
        legal <= before.max(0.0) + (gx - 100.0) + 0.01,
        "legal progress {legal} stays inside the first stretch"
    );
    // A nearest-point projection would have credited the back straight, about 100 m further round.
    assert!(legal < 45.0, "legal progress {legal}");
}

/// br-8h3u.18: a car that turns up on another part of the lap (a cut across the infield, or a gate missed by more than the
/// catch-up) is told which gate it missed, and the flag clears when it goes back and takes it: never a silently
/// stranded lap.
#[test]
fn a_car_on_another_part_of_the_lap_is_told_it_missed_a_gate_until_it_goes_back() {
    let map = greybox();
    let mut s = sim(&map, 3);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    drive_through(&map, &mut s, car, 0);
    assert_eq!(s.race().missed_gate(0), None);
    // Half a lap round: well past the catch-up from gate 1, and nowhere near behind the start line.
    let far = s.race().course.gate_count() / 2;
    drive_through(&map, &mut s, car, far);
    let told = |s: &Sim| {
        s.race()
            .events()
            .iter()
            .filter(|(_, e)| matches!(e, Event::MissedGate { car: 0, gate: 1 }))
            .count()
    };
    assert_eq!(told(&s), 1, "told once it missed gate 1");
    assert_eq!(s.race().missed_gate(0), Some(1));
    assert_eq!(
        s.race().car(0).unwrap().gates_passed,
        1,
        "and the far gate counted nothing"
    );
    // Crossing more far gates doesn't tell it again.
    drive_through(&map, &mut s, car, far + 1);
    assert_eq!(told(&s), 1);
    drive_through(&map, &mut s, car, 1);
    assert_eq!(
        s.race().missed_gate(0),
        None,
        "back on course once it takes the gate"
    );
    assert!(
        s.race()
            .events()
            .iter()
            .any(|(_, e)| matches!(e, Event::BackOnCourse { car: 0 }))
    );
    assert_eq!(s.race().car(0).unwrap().gates_passed, 2);
}

/// br-654o.2.6: the TV tells a car that missed a gate "back on the road in N s". That is the no-progress rule: past the
/// gate it missed the car gains nothing however far it drives, so `noProgressAfterS` after its last gain it is put back
/// on its anchor (the gate before the one it missed), still owing the gate, and taking it puts it back on course.
#[test]
fn a_car_that_missed_a_gate_and_drives_on_is_put_back_before_it_in_the_stated_time() {
    let map = greybox();
    let mut s = sim(&map, 3);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    drive_through(&map, &mut s, car, 0);
    let anchor = s.race().car(0).unwrap().anchor;
    let far = s.race().course.gate_count() / 2;
    drive_through(&map, &mut s, car, far);
    assert_eq!(s.race().missed_gate(0), Some(1));
    let rules = s.race().rules;
    let missed_at = s.tick();
    let mut back_at = None;
    while back_at.is_none() && s.tick() < missed_at + 2 * rules.no_progress_ticks {
        s.set_input(
            car,
            DriveInput {
                throttle: 9_000,
                ..Default::default()
            },
        );
        s.step();
        if respawns(&s, car.0, Respawned::Recover) > 0 {
            back_at = Some(s.tick());
        }
    }
    let at = back_at.expect("put back on the road");
    assert!(
        at - missed_at <= rules.no_progress_ticks,
        "within noProgressAfterS of missing the gate: {} ticks",
        at - missed_at
    );
    let st = s.car_state(car).unwrap();
    assert!(
        (st.position[0] - anchor.x).hypot(st.position[2] - anchor.z) < 1.0,
        "on the anchor before the gate it missed: {:?} vs {anchor:?}",
        st.position
    );
    assert_eq!(s.race().missed_gate(0), Some(1), "it still owes the gate");
    // The respawn holds the car on its anchor first; then it is free to take the gate.
    steps(&mut s, 2 * S);
    drive_through(&map, &mut s, car, 1);
    assert_eq!(s.race().missed_gate(0), None);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 2);
}

fn finish(map: &LoadedMap, s: &mut Sim, car: CarId) -> u64 {
    let n = s.race().course.gate_count();
    let from = s.race().car(car.0).unwrap().gates_passed as usize;
    for i in from..=n {
        drive_through(map, s, car, i % n);
    }
    s.race()
        .car(car.0)
        .unwrap()
        .finished_at
        .expect("finished its lap")
}

/// Council review round 3: with bots in the room the Hard bot's finish opened the window and every human read DNF. A bot
/// finishing first opens nothing while a seat races; the seat's own finish does.
#[test]
fn a_bot_finishing_first_doesnt_start_the_window_while_a_seat_races() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let human = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let bot = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.set_bot(bot);
    s.start_race(1);
    steps(&mut s, S);
    let bot_done = finish(&map, &mut s, bot);
    assert_eq!(s.race().first_finish, Some(bot_done));
    assert_eq!(s.race().window_from, None, "a bot's finish opens no window");
    // Far longer than any window: the seat is still racing.
    let window = s.race().finish_window_ticks();
    steps(&mut s, window + 5 * S);
    assert_eq!(s.race().over, None, "the seat still gets to finish");
    let human_done = finish(&map, &mut s, human);
    assert_eq!(s.race().window_from, Some(human_done));
    // Both finished: the race is over at once.
    assert_eq!(s.race().over, Some((human_done, RaceEnd::AllFinished)));
    // A replay with the journaled bot mark decides the same.
    let journal = Journal::from_bytes(&s.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        &map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        s.tick(),
    );
    assert_eq!(replay.state_hash(), s.state_hash());
    assert_eq!(replay.race().events(), s.race().events());
}

/// br-654o.2.14: the round's clock runs from the first car a player drove over the line, never from a bot (with the
/// clock running from the first bot, most first-evening players read OUT OF TIME behind Normal bots). With a bot home and
/// no player, no clock runs and the screens are told the race waits for a player; a seat that never finishes leaves the
/// race to its hard limit, which shows on the clock for its last minute.
#[test]
fn a_bots_finish_starts_no_clock_and_the_race_runs_to_its_hard_limit_when_no_player_finishes() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let human = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let bot = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.set_bot(bot);
    s.start_race(1);
    steps(&mut s, S);
    assert_eq!(s.race().clock(s.tick()), RaceClock::None, "nobody is home");
    let bot_done = finish(&map, &mut s, bot);
    assert_eq!(s.race().first_finish, Some(bot_done));
    assert_eq!(s.race().window_from, None);
    assert_eq!(
        s.race().window_closes_at(),
        None,
        "a bot's finish starts no clock"
    );
    assert_eq!(s.race().clock(s.tick()), RaceClock::WaitsForPlayer);
    // The seat never moves. Long after the old clock (the window and 30 s more after the bot) the race is still on.
    let deadline = s.race().deadline().unwrap();
    let old_clock = bot_done + s.race().finish_window_ticks() + 30 * S;
    assert!(old_clock + 10 * S < deadline - DEADLINE_SHOWN_TICKS);
    while s.tick() < old_clock + 10 * S {
        s.step();
    }
    assert_eq!(s.race().over, None, "nobody is counted out behind a bot");
    assert_eq!(s.race().clock(s.tick()), RaceClock::WaitsForPlayer);
    // The hard limit is on the clock for its last minute, and ends the race.
    while s.tick() + DEADLINE_SHOWN_TICKS < deadline {
        s.step();
    }
    assert_eq!(s.race().clock(s.tick()), RaceClock::EndsAt(deadline));
    while s.race().over.is_none() && s.tick() < deadline + 5 * S {
        s.step();
    }
    assert_eq!(s.race().over, Some((deadline, RaceEnd::Deadline)));
    assert_eq!(s.race().clock(s.tick()), RaceClock::None, "over");
    let order: Vec<(u32, bool)> = s
        .race()
        .standings()
        .iter()
        .map(|r| (r.car, r.finished_at.is_some()))
        .collect();
    assert_eq!(order, vec![(bot.0, true), (human.0, false)]);
}

/// The first player home starts the clock, however long the bot has been home: the others get the whole finish window
/// from that finish (`race.json` `finishWindow`: 60 s and 10 s a lap, so 80 s for two laps and 90 s for three).
#[test]
fn the_first_players_finish_starts_the_clock_however_long_a_bot_has_been_home() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let first = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let second = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    let bot = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.set_bot(bot);
    s.start_race(1);
    steps(&mut s, S);
    let bot_done = finish(&map, &mut s, bot);
    // A minute and a half behind the bot: the old clock (70 s after it for one lap) would have closed already.
    steps(&mut s, 90 * S);
    assert_eq!(s.race().over, None);
    let seat_done = finish(&map, &mut s, first);
    assert!(seat_done > bot_done + 90 * S);
    let window = s.race().finish_window_ticks();
    assert_eq!(window, 70 * S, "one lap: 60 s and 10 s a lap");
    assert_eq!(s.race().window_from, Some(seat_done));
    assert_eq!(s.race().window_closes_at(), Some(seat_done + window));
    assert_eq!(
        s.race().clock(s.tick()),
        RaceClock::EndsAt(seat_done + window)
    );
    assert!(s.race().is_driven(first.0) && s.race().is_driven(second.0));
    assert!(!s.race().is_driven(bot.0), "a bot is nobody's driving");
    while s.race().over.is_none() {
        s.step();
    }
    assert_eq!(s.race().over, Some((seat_done + window, RaceEnd::Window)));
}

/// br-654o.2.13, br-654o.2.14: a seat whose player is away (the host's autopilot holds its car: `set_absent`) is not a
/// player's driving. Its finish starts no clock, like a bot's; the first driven seat's does. A replay with the
/// journaled marks decides the same.
#[test]
fn an_untouched_seats_finish_starts_no_clock_and_the_first_driven_seats_does() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let idle = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let driven = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    let bot = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.set_bot(bot);
    s.set_absent(idle, true);
    s.start_race(1);
    steps(&mut s, S);
    let idle_done = finish(&map, &mut s, idle);
    let c = s.race().car(idle.0).unwrap().clone();
    assert!(
        c.live_ticks > 0 && c.absent_ticks == c.live_ticks,
        "away all race"
    );
    assert!(!s.race().is_driven(idle.0));
    assert_eq!(s.race().first_finish, Some(idle_done));
    assert_eq!(s.race().window_from, None, "nobody drove it over the line");
    assert_eq!(s.race().clock(s.tick()), RaceClock::WaitsForPlayer);
    finish(&map, &mut s, bot);
    assert_eq!(s.race().window_from, None);
    steps(&mut s, 100 * S);
    assert_eq!(s.race().over, None, "the driven seat is not counted out");
    let driven_done = finish(&map, &mut s, driven);
    assert_eq!(s.race().window_from, Some(driven_done));
    assert_eq!(s.race().over, Some((driven_done, RaceEnd::AllFinished)));
    // A finished car stops counting: the idle car's share is what it was at its line.
    assert_eq!(s.race().car(idle.0).unwrap().live_ticks, c.live_ticks);
    let journal = Journal::from_bytes(&s.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        &map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        s.tick(),
    );
    assert_eq!(replay.state_hash(), s.state_hash());
    assert_eq!(replay.race().events(), s.race().events());
    assert_eq!(replay.race().window_from, Some(driven_done));
}

/// "Most of the round" is more than half the ticks a car was live for, from GO to its finish or the round's end. Away
/// for 40 % of them the seat is its player's (it opens the clock, and the session scores it); away for 60 % it is the
/// autopilot's. A player who drives most of the race and puts the phone down for the last stretch keeps the race.
#[test]
fn a_seat_away_for_two_fifths_of_its_race_is_driven_and_for_three_fifths_is_not() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let two_fifths = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let three_fifths = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    let put_down_late = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.start_race(1);
    // 100 s of racing: the first is away for the first 40 s, the second for the first 60 s.
    s.set_absent(two_fifths, true);
    s.set_absent(three_fifths, true);
    steps(&mut s, 40 * S);
    s.set_absent(two_fifths, false);
    steps(&mut s, 20 * S);
    s.set_absent(three_fifths, false);
    steps(&mut s, 40 * S);
    let share = |s: &Sim, car: CarId| {
        let c = s.race().car(car.0).unwrap();
        (c.absent_ticks, c.live_ticks)
    };
    assert_eq!(share(&s, two_fifths), (40 * S, 100 * S));
    assert_eq!(share(&s, three_fifths), (60 * S, 100 * S));
    assert!(s.race().is_driven(two_fifths.0));
    assert!(!s.race().is_driven(three_fifths.0));
    // The third drove all 100 s and is put down now: the autopilot's few seconds to the line change nothing.
    s.set_absent(put_down_late, true);
    // The 60 % car comes home first and starts no clock; the 40 % car's finish does.
    s.set_absent(three_fifths, true);
    finish(&map, &mut s, three_fifths);
    assert_eq!(s.race().window_from, None);
    let late_done = finish(&map, &mut s, put_down_late);
    assert!(
        s.race().is_driven(put_down_late.0),
        "it keeps the race it drove"
    );
    assert_eq!(s.race().window_from, Some(late_done));
    finish(&map, &mut s, two_fifths);
    assert!(s.race().is_driven(two_fifths.0));
    assert!(!s.race().is_driven(three_fifths.0));
}

/// br-654o.2.9: moving is not progress. A car driving the wrong way, throttle held, is never slow enough to count as
/// stuck; after `recover.noProgressAfterS` (10 s) with no legal progress the race puts it back on its anchor, facing along
/// the route. A parked car (no input) is left alone, and a replay decides the same.
#[test]
fn a_car_moving_with_no_progress_is_put_back_on_its_anchor() {
    let map = greybox();
    let mut s = sim(&map, 21);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    drive_through(&map, &mut s, car, 0);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 1);
    let rules = s.race().rules;
    assert_eq!(rules.no_progress_ticks, 10 * S);
    let anchor = s.race().car(0).unwrap().anchor;
    // Turned round on the spot, it drives back down the road the wrong way: moving, and gaining nothing.
    let st = s.car_state(car).unwrap();
    s.place_car(
        car,
        SpawnPose {
            x: st.position[0],
            y: st.position[1],
            z: st.position[2],
            heading: st.heading + std::f32::consts::PI,
        },
        0.0,
        [0.0; 3],
    );
    let from = s.tick();
    let mut respawned_at = None;
    let mut mark = 0;
    while respawned_at.is_none() && s.tick() < from + 30 * S {
        mark = s.race().car(0).unwrap().best_progress_tick;
        s.set_input(
            car,
            DriveInput {
                throttle: 9_000,
                ..Default::default()
            },
        );
        s.step();
        if respawns(&s, car.0, Respawned::Recover) > 0 {
            respawned_at = Some(s.tick());
        }
    }
    let at = respawned_at.unwrap_or_else(|| {
        panic!(
            "not put back: {:?} progress {} no-progress ticks {} mark {mark} now {} events {:?}",
            s.car_state(car).map(|c| (c.position, c.forward_speed)),
            s.race().progress_m(0),
            s.race().no_progress_ticks(0, s.tick()),
            s.tick(),
            s.race().events().iter().rev().take(4).collect::<Vec<_>>()
        )
    });
    assert_eq!(
        at - mark,
        rules.no_progress_ticks,
        "noProgressAfterS after its last gain (not the slow-car rule, which needs 6 s under 3 m/s)"
    );
    let st = s.car_state(car).unwrap();
    assert!(
        (st.position[0] - anchor.x).hypot(st.position[2] - anchor.z) < 1.0,
        "on its anchor: {:?} vs {anchor:?}",
        st.position
    );
    let turn = (st.heading - anchor.heading).rem_euclid(std::f32::consts::TAU);
    assert!(
        turn.min(std::f32::consts::TAU - turn) < 0.1,
        "facing along the route: {} vs {}",
        st.heading,
        anchor.heading
    );
    assert!(s.race().is_held(car.0, s.tick()));
    assert_eq!(
        s.race().no_progress_ticks(car.0, s.tick()),
        0,
        "the count restarts"
    );
    let journal = Journal::from_bytes(&s.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        &map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        s.tick(),
    );
    assert_eq!(replay.state_hash(), s.state_hash());
    assert_eq!(replay.race().events(), s.race().events());
    // No input: the car sits past its hold with no progress for longer than the rule and is not moved again.
    s.set_input(car, DriveInput::default());
    steps(&mut s, RESPAWN_HOLD_TICKS + rules.no_progress_ticks + 2 * S);
    assert_eq!(
        respawns(&s, car.0, Respawned::Recover),
        1,
        "a parked car stays put"
    );
}

/// br-654o.2.9: cars fell into the same gap for the rest of the race (seeds 4, 19 and 20 of the bank). The third
/// respawn in a row on the same anchor puts the car on the next gate's anchor with that gate counted; a gate passed in
/// between starts the count again; the last crossing of the finish line is never given.
#[test]
fn the_third_respawn_in_a_row_on_one_anchor_carries_the_car_to_the_next_gate() {
    let map = greybox();
    let mut s = sim(&map, 31);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(1);
    steps(&mut s, S);
    assert_eq!(s.race().rules.carry_after_respawns, 3);
    drive_through(&map, &mut s, car, 0);
    let gates = s.race().course.gate_count();
    let wreck = |s: &mut Sim| {
        assert!(s.wreck(car));
        steps(s, RESPAWN_HOLD_TICKS + 2);
    };
    // Two respawns: still on the finish line's anchor, one gate passed.
    wreck(&mut s);
    wreck(&mut s);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 1);
    assert_eq!(s.race().car(0).unwrap().anchor, s.race().course.anchor(0));
    // The third: on gate 1's anchor, with gate 1 counted.
    assert!(s.wreck(car));
    let c = s.race().car(0).unwrap().clone();
    assert_eq!((c.gates_passed, c.last_gate), (2, Some(1)));
    assert_eq!(c.anchor, s.race().course.anchor(1));
    let st = s.car_state(car).unwrap();
    assert!(
        (st.position[0] - c.anchor.x).hypot(st.position[2] - c.anchor.z) < 1.0,
        "placed on the next gate's anchor: {:?} vs {:?}",
        st.position,
        c.anchor
    );
    steps(&mut s, RESPAWN_HOLD_TICKS + 2);
    // The count starts again at the new anchor.
    wreck(&mut s);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 2);
    // Never across the last finish line: carried gate by gate to the last gate's anchor, the car is respawned there
    // however often.
    for _ in 0..3 * gates + 5 {
        wreck(&mut s);
    }
    let c = s.race().car(0).unwrap();
    assert_eq!(c.gates_passed, gates as u32);
    assert!(c.finished_at.is_none(), "a carry never finishes the race");
    let journal = Journal::from_bytes(&s.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        &map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        s.tick(),
    );
    assert_eq!(replay.state_hash(), s.state_hash());
    assert_eq!(replay.race().events(), s.race().events());
}

/// In a room of only bots the first finish still opens the window, so the race ends.
#[test]
fn a_room_of_only_bots_opens_the_window_on_the_first_finish() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let a = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let b = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.set_bot(a);
    s.set_bot(b);
    s.start_race(1);
    steps(&mut s, S);
    let done = finish(&map, &mut s, a);
    assert_eq!(s.race().window_from, Some(done));
    while s.race().over.is_none() {
        s.step();
    }
    assert_eq!(
        s.race().over,
        Some((done + s.race().finish_window_ticks(), RaceEnd::Window))
    );
}

/// The window grows with the race: `race.json` `finishWindow` is 60 s plus 10 s a lap (80 s for two laps, 90 s for
/// three: br-654o.2.14).
#[test]
fn the_finish_window_grows_with_laps() {
    let map = greybox();
    let mut s = sim(&map, 4);
    s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    let lengths: Vec<u64> = [1, 3, 5]
        .iter()
        .map(|&laps| {
            s.start_race(laps);
            s.race().finish_window_ticks()
        })
        .collect();
    assert_eq!(lengths, vec![70 * S, 90 * S, 110 * S]);
}

/// Council review round 3: a car wedged against the scenery sat at 0 m/s until the race ended. Throttle held into the
/// hairpin's first barrier, it is flagged stuck after `recover.stuckAfterS` (3 s) and the race recovers it at
/// `recover.autoAfterS` (6 s); a replay decides the same, bit for bit.
#[test]
fn a_car_pinned_against_a_barrier_is_flagged_stuck_then_recovered() {
    let map = greybox();
    let mut s = sim(&map, 11);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    steps(&mut s, S);
    // The barrier stands along x at z = -8.7 (0.4 m thick): the car's nose is about half a metre off it, facing it.
    s.place_car(
        car,
        SpawnPose {
            x: 170.0,
            y: 0.3,
            z: -5.9,
            heading: std::f32::consts::PI,
        },
        0.0,
        [0.0; 3],
    );
    s.start_race(3);
    let start = s.tick();
    let rules = s.race().rules;
    let (mut stuck_at, mut recovered_at) = (None, None);
    let mut max_speed = 0.0f32;
    while recovered_at.is_none() && s.tick() < start + 10 * S {
        s.set_input(
            car,
            DriveInput {
                throttle: 32_767,
                ..Default::default()
            },
        );
        s.step();
        if recovered_at.is_none() {
            let v = s.car_state(car).unwrap().linvel;
            max_speed = max_speed.max((v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt());
        }
        if stuck_at.is_none() && s.race().is_stuck(car.0, s.tick()) {
            stuck_at = Some(s.tick());
        }
        if respawns(&s, car.0, Respawned::Recover) > 0 {
            recovered_at = Some(s.tick());
        }
    }
    assert!(max_speed < 3.0, "pinned: never above 3 m/s ({max_speed})");
    let stuck_at = stuck_at.expect("flagged stuck");
    let recovered_at = recovered_at.expect("recovered by the race");
    assert!(
        stuck_at >= start + rules.stuck_ticks && stuck_at <= start + rules.stuck_ticks + 2,
        "stuck from {} ticks after the start, at {}",
        rules.stuck_ticks,
        stuck_at - start
    );
    assert_eq!(
        recovered_at - stuck_at,
        rules.auto_recover_ticks - rules.stuck_ticks,
        "recovered at autoAfterS"
    );
    assert!(
        !s.race().is_stuck(car.0, s.tick()),
        "not stuck once respawned"
    );
    assert!(s.race().is_held(car.0, s.tick()));
    assert_eq!(s.race().car(car.0).unwrap().recoveries, 1);
    let journal = Journal::from_bytes(&s.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        &map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        s.tick(),
    );
    assert_eq!(replay.state_hash(), s.state_hash());
    assert_eq!(replay.race().events(), s.race().events());
}

/// race.json is validated at load: the hint comes before the automatic recovery.
#[test]
fn the_race_profile_loads_and_rejects_a_recovery_before_the_hint() {
    let rules = jj_sim::race::RaceRules::standard();
    assert_eq!(rules.stuck_ticks, 3 * S);
    assert_eq!(rules.auto_recover_ticks, 6 * S);
    let bad = jj_sim::race::RACE_JSON.replace("\"autoAfterS\": 6.0", "\"autoAfterS\": 2.0");
    assert_ne!(bad, jj_sim::race::RACE_JSON);
    assert!(jj_sim::race::RaceRules::from_json(&bad).is_err());
    // br-654o.2.9: a wedged car is recovered before the no-progress rule would move it.
    let bad =
        jj_sim::race::RACE_JSON.replace("\"noProgressAfterS\": 10.0", "\"noProgressAfterS\": 5.0");
    assert_ne!(bad, jj_sim::race::RACE_JSON);
    assert!(jj_sim::race::RaceRules::from_json(&bad).is_err());
}

/// A car parked with no input is flagged stuck but left where it is: only a driver pressing to go is recovered for them.
#[test]
fn a_parked_car_with_no_input_is_flagged_but_not_moved() {
    let map = greybox();
    let mut s = sim(&map, 12);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    steps(&mut s, S);
    s.start_race(3);
    let auto = s.race().rules.auto_recover_ticks;
    steps(&mut s, auto + 2 * S);
    assert!(s.race().is_stuck(car.0, s.tick()));
    assert_eq!(s.race().car(car.0).unwrap().recoveries, 0);
}

#[test]
fn the_first_finisher_opens_the_finish_window() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let a = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let b = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.start_race(1);
    steps(&mut s, S);
    let n = s.race().course.gate_count();
    for i in 0..=n {
        drive_through(&map, &mut s, a, i % n);
    }
    let finished = s
        .race()
        .car(0)
        .unwrap()
        .finished_at
        .expect("car A finished its lap");
    assert_eq!(s.race().first_finish, Some(finished));
    assert!(s.is_ghost(a) && !s.is_ghost(b));
    assert_eq!(s.race().over, None, "B is still racing");
    while s.race().over.is_none() {
        s.step();
    }
    // One lap: 60 s + 10 s.
    assert_eq!(s.race().over, Some((finished + 70 * S, RaceEnd::Window)));
    let standings = s.race().standings();
    assert_eq!(
        standings.iter().map(|r| r.car).collect::<Vec<_>>(),
        vec![0, 1]
    );
    assert_eq!(standings[0].laps, 1);
}

/// Owner playtest 2026-10-17: "I finished a race with 3 laps … but the race didn't actually finish". A car that runs wide
/// past a gate (or flies past it) never got that gate, so every later gate and the line were ignored and the lap never
/// counted. Now crossing a later gate within `GATE_CATCH_UP_M` of route counts the missed ones, so a lap whose last gate
/// before the line was missed still finishes the race.
#[test]
fn a_missed_gate_doesnt_strand_the_lap() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let a = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(1);
    steps(&mut s, S);
    let n = s.race().course.gate_count();
    drive_through(&map, &mut s, a, 0);
    // Gate 2 is missed entirely (the car is past it, never through it), then gate 3 is crossed: 2 and 3 both count.
    drive_through(&map, &mut s, a, 1);
    drive_through(&map, &mut s, a, 3);
    assert_eq!(
        s.race().car(0).unwrap().gates_passed,
        4,
        "the missed gate 2 counts when gate 3 is crossed"
    );
    for i in 4..n - 1 {
        drive_through(&map, &mut s, a, i);
    }
    // The last gate before the line is missed too: crossing the line still completes the lap and finishes.
    drive_through(&map, &mut s, a, 0);
    let c = s.race().car(0).unwrap();
    assert!(
        c.finished_at.is_some(),
        "the lap counted and the car finished: {c:?}"
    );
    assert!(
        s.race()
            .events()
            .iter()
            .any(|(_, e)| matches!(e, Event::Finished { car: 0 }))
    );
}

#[test]
fn a_gate_far_round_the_route_doesnt_count_the_ones_before_it() {
    let map = greybox();
    let mut s = sim(&map, 4);
    let a = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(1);
    steps(&mut s, S);
    drive_through(&map, &mut s, a, 0);
    // Gate 1 is next; gate 6 is far beyond the catch-up distance (greybox gates are 39-55 m apart).
    drive_through(&map, &mut s, a, 6);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 1);
}

#[test]
fn an_all_stuck_race_ends_at_the_deadline() {
    let map = greybox();
    let ref_lap_s = u64::from(map.map.header.ref_lap_ms) / 1000;
    for laps in [3, 1] {
        let mut s = sim(&map, 5);
        let cars = [
            s.spawn_car(route_spawn(&map, 30, -3.0, 0.6)),
            s.spawn_car(route_spawn(&map, 30, 3.0, 0.6)),
        ];
        steps(&mut s, 2 * S);
        let start = s.tick();
        s.start_race(laps);
        let expect = start + 180.max(2 * u64::from(laps) * ref_lap_s) * S;
        assert_eq!(s.race().deadline(), Some(expect));
        while s.race().over.is_none() {
            s.step();
        }
        assert_eq!(
            s.race().over,
            Some((expect, RaceEnd::Deadline)),
            "laps {laps}"
        );
        assert!(cars.iter().all(|&c| !s.race().is_finished(c.0)));
    }
}

#[test]
fn finished_cars_are_ghosts_to_racers() {
    let map = greybox();
    let mut s = sim(&map, 6);
    let a = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    let b = s.spawn_car(route_spawn(&map, 10, 0.0, 0.6));
    s.start_race(1);
    steps(&mut s, S);
    let n = s.race().course.gate_count();
    for i in 0..=n {
        drive_through(&map, &mut s, a, i % n);
    }
    assert!(s.is_ghost(a));
    // Park the ghost, then drop the racer straight onto it: B falls through A to the road.
    let park = route_spawn(&map, 20, 0.0, 0.6);
    s.place_car(a, park, 0.0, [0.0; 3]);
    steps(&mut s, S);
    s.place_car(
        b,
        SpawnPose {
            y: park.y + 2.5,
            ..park
        },
        0.0,
        [0.0; 3],
    );
    steps(&mut s, 2 * S);
    let (ya, yb) = (
        s.car_state(a).unwrap().position[1],
        s.car_state(b).unwrap().position[1],
    );
    assert!(
        (ya - yb).abs() < 0.1,
        "B sits on the road through the ghost (A y {ya}, B y {yb})"
    );
}

#[test]
fn recover_needs_a_slow_or_inverted_car_and_holds_it_then_rolls_it_off() {
    let map = greybox();
    let mut s = sim(&map, 7);
    let car = s.spawn_car(route_spawn(&map, 20, 0.0, 0.6));
    steps(&mut s, 2 * S);
    // Moving fast: refused.
    s.place_car(car, route_spawn(&map, 20, 0.0, 0.4), 0.0, [15.0, 0.0, 0.0]);
    s.step();
    assert!(!s.recover(car));
    // Braked to a stop (released once stopped, since a held brake reverses) and stopped for over a second: accepted,
    // respawned at the anchor and held.
    for _ in 0..(3 * S) {
        let rolling = s.car_state(car).unwrap().forward_speed > 0.3;
        s.set_input(
            car,
            DriveInput {
                throttle: 0,
                steer: 0,
                brake: if rolling { 32_767 } else { 0 },
                ..Default::default()
            },
        );
        s.step();
    }
    s.set_input(car, DriveInput::default());
    steps(&mut s, 3 * S / 2);
    assert!(s.car_state(car).unwrap().linvel[0].abs() < 0.5, "stopped");
    assert!(s.recover(car));
    let at = s.tick();
    for _ in 0..RESPAWN_HOLD_TICKS {
        s.set_input(
            car,
            DriveInput {
                throttle: 32_767,
                steer: 0,
                brake: 0,
                ..Default::default()
            },
        );
        assert!(s.race().is_held(0, s.tick()));
        assert!(
            s.car_state(car).unwrap().linvel[0].abs() < 0.5,
            "no controls during the hold"
        );
        s.step();
    }
    assert!(!s.race().is_held(0, at + RESPAWN_HOLD_TICKS));
    // R125: the hold ends with a rolling start along the route.
    let st = s.car_state(car).unwrap();
    assert!(st.forward_speed > 2.0, "rolls off its anchor: {st:?}");
    assert!(
        !s.recover(car),
        "not again straight away (it's moving under throttle)"
    );
    // Inverted (on its roof): accepted at once. (On its side the Cruz's round flanks roll it back onto its wheels.)
    s.place_car(
        car,
        route_spawn(&map, 60, 0.0, 1.7),
        std::f32::consts::PI,
        [0.0; 3],
    );
    steps(&mut s, S / 2);
    assert!(s.recover(car));
    assert_eq!(s.race().car(0).unwrap().recoveries, 2);
}

#[test]
fn a_race_with_commands_replays_to_the_same_hash() {
    let map = greybox();
    let mut live = sim(&map, 8);
    let a = live.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    live.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    live.start_race(2);
    for t in 0..(12 * S) {
        live.set_input(
            a,
            DriveInput {
                throttle: if t < 600 { 30_000 } else { 0 },
                steer: 0,
                brake: 0,
                ..Default::default()
            },
        );
        if t == 700 {
            live.place_car(a, route_spawn(&map, 60, 0.0, 1.3), 3.1, [0.0; 3]);
        }
        if t == 1100 {
            live.recover(a);
        }
        live.step();
    }
    let journal = Journal::from_bytes(&live.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        &map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        live.tick(),
    );
    assert_eq!(replay.state_hash(), live.state_hash());
    assert_eq!(replay.race().events(), live.race().events());
}

#[test]
fn finishes_carry_a_crossing_fraction_and_progress_keeps_its_high_water_mark() {
    let map = greybox();
    let mut s = sim(&map, 9);
    let a = s.spawn_car(route_spawn(&map, 30, -3.0, 0.6));
    let b = s.spawn_car(route_spawn(&map, 30, 3.0, 0.6));
    s.start_race(1);
    steps(&mut s, S);
    let n = s.race().course.gate_count();
    for i in 0..=n {
        drive_through(&map, &mut s, a, i % n);
    }
    let ca = s.race().car(a.0).unwrap();
    assert!(ca.finished_at.is_some());
    // 12 m/s is 0.1 m per tick: the line falls somewhere inside the finishing step.
    assert!(ca.finish_fraction > 0, "fraction {}", ca.finish_fraction);
    // B crosses the start line, drives on, then reverses: its high-water mark is the furthest it got, and when.
    drive_through(&map, &mut s, b, 0);
    let (mut max_mm, mut max_tick) = (0u64, 0u64);
    for t in 0..(4 * S) {
        let throttle = if t < S { 30_000 } else { -30_000 };
        s.set_input(
            b,
            DriveInput {
                throttle,
                steer: 0,
                brake: 0,
                ..Default::default()
            },
        );
        s.step();
        let mm = (s.race().progress_m(b.0) * 1000.0) as u64;
        if mm > max_mm {
            (max_mm, max_tick) = (mm, s.tick());
        }
    }
    let cb = s.race().car(b.0).unwrap();
    assert_eq!(
        (cb.best_progress_mm, cb.best_progress_tick),
        (max_mm, max_tick),
        "the high-water mark and its tick"
    );
    assert!(
        (s.race().progress_m(b.0) * 1000.0) < max_mm as f32 - 1000.0,
        "current progress fell back well behind it"
    );
    assert_eq!(
        s.race()
            .standings()
            .iter()
            .map(|r| r.car)
            .collect::<Vec<_>>(),
        vec![0, 1]
    );
}

/// Owner 2026-10-31 (br-8h3u.18): "many issues with not counting laps". A car running a wide line, off the road beside
/// it, still takes the gate: each gate counts out to half way to the nearest other part of the course (well past the
/// road's edge on the greybox's straights), and nothing past its window.
#[test]
fn a_wide_line_beside_the_road_still_takes_the_gate() {
    let map = greybox();
    for i in [1, 2] {
        let mut s = sim(&map, 5);
        let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
        s.start_race(3);
        steps(&mut s, S);
        drive_through(&map, &mut s, car, 0);
        let (x, z, tx, tz) = gate(&map, &s, i);
        let reach = s.race().course.gate_reach_m(i);
        let at = s.race().course.gate_route_point(i);
        let half = map.map.route.points[at].width as f32 / 2000.0;
        assert!(
            reach > half + 3.0,
            "gate {i}: the window reaches past the road's edge ({reach} m, half width {half} m)"
        );
        for (off, counts) in [(reach - 1.0, true), (reach + 3.0, false)] {
            let mut s2 = sim(&map, 5);
            let car2 = s2.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
            s2.start_race(3);
            steps(&mut s2, S);
            drive_through(&map, &mut s2, car2, 0);
            for k in 1..i {
                drive_through(&map, &mut s2, car2, k);
            }
            let before = s2.race().car(0).unwrap().gates_passed;
            // Beside the road on the left (-tz, tx is the route's left), heading along it through the gate's line.
            let pose = SpawnPose {
                x: x - 6.0 * tx - off * tz,
                y: 0.85,
                z: z - 6.0 * tz + off * tx,
                heading: tx.atan2(tz),
            };
            s2.place_car(car2, pose, 0.0, [14.0 * tx, 0.0, 14.0 * tz]);
            steps(&mut s2, S);
            let after = s2.race().car(0).unwrap().gates_passed;
            assert_eq!(
                after > before,
                counts,
                "gate {i} at {off:.1} m off the line (window {reach:.1} m): before {before} after {after}"
            );
        }
        let _ = car;
    }
}

/// Places `car` where it is now, facing the same way, at rest: a car stopped mid-race.
fn stop_where_it_is(s: &mut Sim, car: CarId) -> [f32; 3] {
    let st = s.car_state(car).unwrap();
    s.place_car(
        car,
        SpawnPose {
            x: st.position[0],
            y: st.position[1],
            z: st.position[2],
            heading: st.heading,
        },
        0.0,
        [0.0; 3],
    );
    st.position
}

/// Holds `car`'s throttle for `ticks`, recording the first tick a Recover respawn shows up.
fn press(s: &mut Sim, car: CarId, ticks: u64, throttle: i16, at: &mut Option<u64>) {
    for _ in 0..ticks {
        s.set_input(
            car,
            DriveInput {
                throttle,
                ..Default::default()
            },
        );
        s.step();
        if at.is_none() && respawns(s, car.0, Respawned::Recover) > 0 {
            *at = Some(s.tick());
        }
    }
}

fn assert_replays(map: &LoadedMap, s: &Sim) {
    let journal = Journal::from_bytes(&s.journal().to_bytes()).unwrap();
    let replay = Sim::replay(
        map,
        &Registry::generic(),
        VehicleProfile::cruz(),
        &journal,
        s.tick(),
    );
    assert_eq!(replay.state_hash(), s.state_hash());
    assert_eq!(replay.race().events(), s.race().events());
}

/// br-kbxc: a car left on the grid for 8 s after GO with no input, then given full throttle, drives off from where it
/// stood. The stuck rule counts only the ticks its driver presses, so the first press isn't a respawn and a 1 s hold.
#[test]
fn a_car_parked_8_s_after_go_drives_off_from_where_it_stood() {
    let map = greybox();
    let mut s = sim(&map, 13);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    steps(&mut s, S);
    s.start_race(3);
    steps(&mut s, 8 * S);
    assert!(s.race().is_stuck(car.0, s.tick()), "the hint still shows");
    let stood = s.car_state(car).unwrap().position;
    let mut recovered = None;
    press(&mut s, car, 1, 32_767, &mut recovered);
    assert!(
        !s.race().is_held(car.0, s.tick()),
        "no hold at the first press"
    );
    press(&mut s, car, 2 * S, 32_767, &mut recovered);
    assert_eq!(recovered, None, "not put back on its anchor");
    assert_eq!(s.race().car(car.0).unwrap().recoveries, 0);
    let st = s.car_state(car).unwrap();
    let moved = (st.position[0] - stood[0]).hypot(st.position[2] - stood[2]);
    assert!(
        moved > 5.0 && st.forward_speed > 3.0,
        "drove off: {moved} m, {} m/s",
        st.forward_speed
    );
    assert_replays(&map, &s);
}

/// br-kbxc: the same mid-race, past the first gate, where the no-progress rule also applies: stopped for 12 s (past
/// both `autoAfterS` and `noProgressAfterS`) with no input, the car drives on when its driver presses again.
#[test]
fn a_car_stopped_12_s_mid_race_drives_on_when_pressed() {
    let map = greybox();
    let mut s = sim(&map, 14);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    drive_through(&map, &mut s, car, 0);
    assert_eq!(s.race().car(0).unwrap().gates_passed, 1);
    let rules = s.race().rules;
    stop_where_it_is(&mut s, car);
    s.set_input(car, DriveInput::default());
    steps(&mut s, 12 * S);
    assert!(12 * S > rules.no_progress_ticks && 12 * S > rules.auto_recover_ticks);
    assert_eq!(
        s.race().no_progress_ticks(car.0, s.tick()),
        0,
        "nobody pressed"
    );
    let stood = s.car_state(car).unwrap().position;
    let mut recovered = None;
    press(&mut s, car, 1, 32_767, &mut recovered);
    assert!(
        !s.race().is_held(car.0, s.tick()),
        "no hold at the first press"
    );
    press(&mut s, car, 2 * S, 32_767, &mut recovered);
    assert_eq!(recovered, None, "not put back on its anchor");
    let st = s.car_state(car).unwrap();
    let moved = (st.position[0] - stood[0]).hypot(st.position[2] - stood[2]);
    assert!(moved > 5.0, "drove on: {moved} m");
    assert_replays(&map, &s);
}

/// br-kbxc: a wedged car whose driver lets go part-way is still recovered after `recover.autoAfterS` of pressing in all:
/// letting go pauses the count, it doesn't restart it.
#[test]
fn a_wedged_car_is_recovered_after_6_s_of_pressing_with_a_pause_between() {
    let map = greybox();
    let mut s = sim(&map, 11);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    steps(&mut s, S);
    // Nose to the hairpin's first barrier, as in the pinned test above.
    s.place_car(
        car,
        SpawnPose {
            x: 170.0,
            y: 0.3,
            z: -5.9,
            heading: std::f32::consts::PI,
        },
        0.0,
        [0.0; 3],
    );
    s.start_race(3);
    let auto = s.race().rules.auto_recover_ticks;
    let mut recovered = None;
    press(&mut s, car, 3 * S, 32_767, &mut recovered);
    s.set_input(car, DriveInput::default());
    steps(&mut s, 4 * S);
    assert_eq!(recovered, None);
    let again = s.tick();
    press(&mut s, car, 5 * S, 32_767, &mut recovered);
    let at = recovered.expect("recovered by the race");
    assert!(
        (at - again).abs_diff(auto - 3 * S) <= 2,
        "recovered {} ticks after pressing again, expected {}",
        at - again,
        auto - 3 * S
    );
    assert_replays(&map, &s);
}

/// br-kbxc: the no-progress clock likewise counts pressed ticks only. A car driving the wrong way, released for 3 s
/// part-way, is put back once its driver has pressed for `noProgressAfterS` since its last gain, not 10 s of clock.
#[test]
fn the_no_progress_rule_counts_only_pressed_ticks() {
    let map = greybox();
    let mut s = sim(&map, 21);
    let car = s.spawn_car(route_spawn(&map, 30, 0.0, 0.6));
    s.start_race(3);
    steps(&mut s, S);
    drive_through(&map, &mut s, car, 0);
    let rules = s.race().rules;
    let st = s.car_state(car).unwrap();
    s.place_car(
        car,
        SpawnPose {
            x: st.position[0],
            y: st.position[1],
            z: st.position[2],
            heading: st.heading + std::f32::consts::PI,
        },
        0.0,
        [0.0; 3],
    );
    let (mut mark, mut pressed) = (s.race().car(0).unwrap().best_progress_tick, 0u64);
    let mut at = None;
    // 5 s pressed, 3 s released, then pressed until it is put back.
    for i in 0..18 * S {
        if at.is_some() {
            break;
        }
        let throttle = if (5 * S..8 * S).contains(&i) {
            0
        } else {
            9_000
        };
        s.set_input(
            car,
            DriveInput {
                throttle,
                ..Default::default()
            },
        );
        s.step();
        let m = s.race().car(0).unwrap().best_progress_tick;
        if m != mark {
            (mark, pressed) = (m, 0);
        } else if throttle > 0 {
            pressed += 1;
        }
        if respawns(&s, car.0, Respawned::Recover) > 0 {
            at = Some((s.tick(), mark, pressed));
        }
    }
    let (at, mark, pressed) = at.expect("put back on its anchor");
    assert!(
        pressed.abs_diff(rules.no_progress_ticks) <= 2,
        "after {pressed} pressed ticks, expected {}",
        rules.no_progress_ticks
    );
    assert!(
        at - mark > rules.no_progress_ticks + 2 * S,
        "the 3 s nobody pressed didn't count ({} ticks since the mark)",
        at - mark
    );
    assert_eq!(respawns(&s, car.0, Respawned::Recover), 1);
    assert_replays(&map, &s);
}
