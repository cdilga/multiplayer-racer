//! P1-S02 native tests of the worker core. The browser tests (`web/host/tests/worker.test.mjs`) run the same core as
//! WASM in a real Web Worker.

use jj_map::{Registry, load_json};
use jj_protocol::PROTOCOL_VERSION;
use jj_protocol::abi::{ABI_VERSION, Channel, MainToSim, SimToMain, UiCommand};
use jj_protocol::cmd::{ControllerCmd, HostCmd, InputThresholds};
use jj_protocol::state::{STATE_MINOR, StateBatch, StateFlags, StateRecord};
use jj_types::{BuildId, CommandId, EndpointId, LocalSourceId, RequestId, SourceHandle};

use super::*;

const GREYBOX: &str = include_str!("../../../../maps/greybox-loop.json");
const MS: u64 = 1000;

#[test]
fn snapshot_transfers_compliant_rails_by_map_dressing_index() {
    let map = load_json(
        include_bytes!("../../../../scenarios/rails/yard.json"),
        &jj_procgen::registry(),
    )
    .unwrap();
    let mut h = Host::new(
        &MainToSim::Init {
            abi_version: ABI_VERSION,
            rules_hash: [0; 32],
            map_bytes: map.canonical,
            vehicle_sidecars: vec![],
            seed: 91,
        }
        .encode(),
    )
    .unwrap();
    assert!(h.sim.set_rail(0, 0.25, 0.0));
    let mut buf = vec![0; h.snapshot_size()];
    assert_eq!(h.write_snapshot(&mut buf), buf.len());
    assert_eq!(
        u16::from_le_bytes(buf[6..8].try_into().unwrap()),
        1,
        "rail trailer flag"
    );
    let at = SNAPSHOT_HEADER;
    assert_eq!(
        u32::from_le_bytes(buf[at..at + 4].try_into().unwrap()),
        1,
        "all rail sections"
    );
    assert_eq!(
        u32::from_le_bytes(buf[at + 4..at + 8].try_into().unwrap()),
        0,
        "dressing index"
    );
    assert_eq!(
        f32::from_le_bytes(buf[at + 8..at + 12].try_into().unwrap()),
        0.25,
        "physical displacement"
    );
    assert_eq!(
        h.write_snapshot(&mut buf[..SNAPSHOT_HEADER]),
        0,
        "never truncate entities to fit a buffer"
    );
}

#[test]
fn race_classification_preserves_crossing_fraction_progress_and_exact_ties() {
    use jj_session::results::{RoundFacts, Ruleset, classify};
    use jj_types::{RoundId, SeatId};
    let mut h = driving_host();
    h.sim.spawn_grid_as(&[0]);
    let base = h.sim.race().car(0).unwrap().clone();
    let mut states = vec![base; 5];
    for (i, state) in states.iter_mut().enumerate() {
        state.best_progress_mm = 123_456;
        state.best_progress_tick = if i == 3 { 80 } else { 90 };
        if i < 3 {
            state.finished_at = Some(100);
            state.finish_fraction = if i < 2 { 10_000 } else { 20_000 };
        }
    }
    let entrants = states
        .iter()
        .enumerate()
        .map(|(i, state)| {
            super::round::entrant_from_race(SeatId(i as u32 + 1), Some(state), false, false)
        })
        .collect::<Vec<_>>();
    assert_eq!(entrants[0].finish.unwrap().fraction, 10_000);
    assert_eq!(entrants[3].progress_mm, 123_456);
    assert_eq!(entrants[3].progress_tick, 80);
    let result = classify(&RoundFacts {
        round: RoundId(1),
        ruleset: Ruleset::default(),
        entrants,
    })
    .unwrap();
    assert_eq!(
        result
            .rows
            .iter()
            .map(|r| r.place.unwrap())
            .collect::<Vec<_>>(),
        vec![1, 1, 3, 4, 5]
    );
    assert_eq!(
        result.rows[0].points, result.rows[1].points,
        "exact finish ties share points"
    );
    let missing = super::round::entrant_from_race(SeatId(6), None, true, false);
    assert!(!missing.entered && missing.withdrawn && missing.late);
}

/// A host in G04's free drive, where a claimed seat drives at once: the driving-mechanics tests run there. The round
/// loop's own tests (G01) start from `Host::new` with the real Lobby, which holds every car.
fn driving_host() -> Host {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    h
}

fn init() -> Vec<u8> {
    let map = load_json(GREYBOX.as_bytes(), &Registry::generic()).unwrap();
    MainToSim::Init {
        abi_version: ABI_VERSION,
        rules_hash: [0; 32],
        map_bytes: map.canonical,
        vehicle_sidecars: vec![],
        seed: 3,
    }
    .encode()
}

fn local(source: u32, drive: [i16; 2]) -> Vec<u8> {
    MainToSim::LocalSource {
        source: LocalSourceId(source),
        axes: [drive[0], drive[1], 0, 0],
        buttons: 0,
        seq: 0,
    }
    .encode()
}

fn net(endpoint: &str, channel: Channel, bytes: Vec<u8>) -> Vec<u8> {
    MainToSim::NetBytes {
        endpoint: EndpointId(endpoint.into()),
        channel,
        bytes,
    }
    .encode()
}

fn record(source: SourceHandle, seq: u16, drive: [i16; 2]) -> Vec<u8> {
    StateBatch {
        minor: STATE_MINOR,
        batch_seq: seq,
        sent_at_ms: 0,
        records: vec![StateRecord {
            source,
            seq,
            drive,
            action: [0, 0],
            flags: StateFlags(StateFlags::AVAILABLE | StateFlags::DRIVE_TOUCH),
        }],
    }
    .encode()
    .unwrap()
}

/// br-nfs9: what a phone nobody touches still sends. A real controller refreshes its state at 20 Hz from its welcome, sticks
/// at rest included, so a test's present-but-idle player sends this every 6 ticks rather than nothing: a phone that sends
/// nothing is a dead link, and its car goes to the autopilot DROPOUT_MS after the welcome.
pub(super) fn neutral_refresh(h: &mut Host, phones: &[&str], seq: u16) {
    for p in phones {
        let batch = StateBatch {
            minor: STATE_MINOR,
            batch_seq: seq,
            sent_at_ms: 0,
            records: vec![StateRecord {
                source: SourceHandle(1),
                seq,
                drive: [0, 0],
                action: [0, 0],
                flags: StateFlags(StateFlags::AVAILABLE),
            }],
        };
        h.handle(&net(p, Channel::State, batch.encode().unwrap()))
            .unwrap();
    }
}

/// Runs a host with the worker calling `advance` every `period_us` until `stop` ticks, with `script` (tick, message)
/// scheduled; returns the final tick and hash.
fn run(period_us: u64, stop: u64, script: &[(u64, Vec<u8>)]) -> (u64, [u8; 32]) {
    let mut h = driving_host();
    for (t, m) in script {
        h.schedule(*t, m).unwrap();
    }
    h.stop_at(stop);
    let mut now = 0;
    while h.tick() < stop {
        h.advance(now);
        now += period_us;
    }
    (h.tick(), h.state_hash())
}

/// A pad player: full throttle for 2 s, then steering for 2 s, then coasting.
fn pad_script() -> Vec<(u64, Vec<u8>)> {
    let mut s = Vec::new();
    for t in (0..720).step_by(6) {
        let drive = if t < 240 {
            [0, 32_767]
        } else if t < 480 {
            [16_000, 20_000]
        } else {
            [0, 0]
        };
        s.push((t, local(1, drive)));
    }
    s
}

/// The owner tuning menu (br-2sdu.1): a tuning change is a journalled UI command applied at a tick boundary, so it
/// changes the run, the same script replays bit for bit, and a bad field is refused without touching the car.
#[test]
fn a_tuning_change_applies_at_a_tick_boundary_and_replays_bit_for_bit() {
    let tune = |field: &str, value: &str| {
        MainToSim::Ui {
            command: CommandId(7),
            ui: UiCommand::SetTuning {
                field: field.into(),
                value: value.into(),
            },
        }
        .encode()
    };
    let plain = pad_script();
    let mut tuned = pad_script();
    tuned.push((60, tune("max_engine_force", "20000")));
    let a = run(16_667, 720, &tuned);
    let b = run(16_667, 720, &tuned);
    assert_eq!(a, b, "the tuned run replays bit for bit");
    assert_ne!(
        a.1,
        run(16_667, 720, &plain).1,
        "and the tuning changed the run"
    );

    let mut h = driving_host();
    h.schedule(5, &tune("max_engine_force", "9000")).unwrap();
    h.schedule(6, &tune("no_such_field", "1")).unwrap();
    h.stop_at(10);
    let mut now = 0;
    while h.tick() < 10 {
        h.advance(now);
        now += 16_667;
    }
    assert_eq!(
        h.sim.profile().tuning.max_engine_force,
        9000.0,
        "the sim drives with the new value"
    );
    let shown: serde_json::Value = serde_json::from_str(&h.tuning_json()).unwrap();
    assert_eq!(
        shown["tuning"]["max_engine_force"], 9000.0,
        "the menu reads it back"
    );
    assert!(
        shown["error"]
            .as_str()
            .unwrap_or("")
            .contains("no_such_field"),
        "a bad field is refused: {shown}"
    );
}

/// P1-S10: while a derby round is on, a seat's phone HUD carries its raw points, rank and the round's game time left, and
/// the room view (the TV's) carries each seat's points and rank and the time left; a race's HUD carries none.
#[test]
fn a_derby_rounds_facts_reach_the_phone_hud_and_the_room_view() {
    let mut h = driving_host();
    let phone = |c: ControllerCmd| net("phone", Channel::Cmd, c.encode());
    h.schedule(
        0,
        &phone(ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        }),
    )
    .unwrap();
    h.schedule(
        0,
        &phone(ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        }),
    )
    .unwrap();
    let mut now = 0;
    let huds = |h: &mut Host, now: &mut u64, n: usize| {
        let mut out = Vec::new();
        for _ in 0..n {
            h.advance(*now);
            *now += 8_334;
            while let Some(m) = h.next_message() {
                if let SimToMain::Outbound {
                    channel: Channel::State,
                    bytes,
                    ..
                } = m
                    && let Ok(u) = HudUpdate::decode(&bytes)
                {
                    out.push(u.hud);
                }
            }
        }
        out
    };
    let before = huds(&mut h, &mut now, 240);
    assert!(!before.is_empty(), "the phone hears its HUD");
    assert!(
        before.iter().all(|u| u.derby.is_none()),
        "no derby facts outside a derby"
    );
    h.sim.start_derby(180 * u64::from(jj_sim::TICK_HZ));
    let during = huds(&mut h, &mut now, 240);
    let last = during
        .last()
        .and_then(|u| u.derby)
        .expect("the HUD carries derby facts");
    assert_eq!(last.rank, 1, "the only car ranks first");
    assert_eq!(last.half_points, 0, "no damage dealt, no points");
    assert!(
        (170..=180).contains(&last.left_s),
        "about three minutes left: {}",
        last.left_s
    );
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let left = room["derbyLeftMs"]
        .as_u64()
        .expect("the room view has the derby time left");
    assert!((170_000..=180_000).contains(&left), "{left}");
    let seat = &room["seats"][0];
    assert_eq!(seat["derby"]["rank"], 1, "{seat}");
    assert_eq!(seat["derby"]["points"], 0.0, "{seat}");
}

/// br-bbki.7.1: an `air.*` tuning change (assets/profiles/air.json) reaches the sim at a tick boundary, the menu reads it
/// back, a value the air validator refuses changes nothing, and the next round's new world flies with the tuned set.
#[test]
fn an_air_profile_change_reaches_the_sim_and_the_next_round() {
    let tune = |field: &str, value: &str| {
        MainToSim::Ui {
            command: CommandId(9),
            ui: UiCommand::SetTuning {
                field: field.into(),
                value: value.into(),
            },
        }
        .encode()
    };
    let mut h = driving_host();
    h.schedule(5, &tune("air.pitchRateDps", "140")).unwrap();
    h.schedule(6, &tune("air.bands.badDeg", "60")).unwrap();
    h.stop_at(10);
    let mut now = 0;
    while h.tick() < 10 {
        h.advance(now);
        now += 16_667;
    }
    assert_eq!(
        h.sim.air_profile().pitch_rate_dps,
        140.0,
        "the sim flies with the new value"
    );
    assert_eq!(
        h.sim.air_profile().bands.bad_deg,
        25.0,
        "the refused band changed nothing"
    );
    let shown: serde_json::Value = serde_json::from_str(&h.tuning_json()).unwrap();
    assert_eq!(
        shown["air"]["pitchRateDps"], 140.0,
        "the menu reads it back"
    );
    assert!(
        shown["error"]
            .as_str()
            .unwrap_or("")
            .starts_with("air.bands.badDeg:"),
        "a bad value is refused: {shown}"
    );
    h.reset_world();
    assert_eq!(
        h.sim.air_profile().pitch_rate_dps,
        140.0,
        "a new round's world keeps the tuned air"
    );
}

/// The owner tuning menu part 2 (br-2sdu.2): an input-profile change is a journalled UI command; the host reads its
/// seats' sticks with it at once, every connected controller is sent the whole profile, one that joins later is sent it
/// after its Welcome, a refused value changes nothing, and the same script replays bit for bit.
#[test]
fn an_input_profile_change_reaches_the_host_and_every_controller() {
    let tune = |field: &str, value: &str| {
        MainToSim::Ui {
            command: CommandId(8),
            ui: UiCommand::SetTuning {
                field: field.into(),
                value: value.into(),
            },
        }
        .encode()
    };
    let join = |ep: &str| {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId(ep.into()),
            resume: Some(format!("secret-{ep}")),
        };
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        };
        [
            net(ep, Channel::Cmd, hello.encode()),
            net(ep, Channel::Cmd, claim.encode()),
        ]
    };
    let mut h = driving_host();
    for m in join("early") {
        h.schedule(0, &m).unwrap();
    }
    h.schedule(30, &tune("input.flick.rim", "0.8")).unwrap();
    h.schedule(31, &tune("input.flick.maxAngleDeg", "25"))
        .unwrap();
    // armBelow must stay under the rim: refused, nothing changes.
    h.schedule(32, &tune("input.flick.armBelow", "0.99"))
        .unwrap();
    for m in join("late") {
        h.schedule(60, &m).unwrap();
    }
    h.stop_at(120);
    let mut now = 0;
    let mut got: std::collections::BTreeMap<String, Vec<InputThresholds>> = Default::default();
    let mut welcomed = std::collections::BTreeSet::new();
    while h.tick() < 120 {
        h.advance(now);
        now += 16_667;
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                endpoint,
                channel: Channel::Cmd,
                bytes,
            } = m
            {
                match HostCmd::decode(&bytes) {
                    Ok(HostCmd::Welcome { .. }) => {
                        welcomed.insert(endpoint.0.clone());
                    }
                    Ok(HostCmd::InputProfile(w)) => {
                        assert!(
                            welcomed.contains(&endpoint.0),
                            "the profile follows the Welcome"
                        );
                        got.entry(endpoint.0).or_default().push(w);
                    }
                    _ => {}
                }
            }
        }
    }
    let early = &got["early"];
    assert_eq!(early.len(), 2, "one message per accepted change: {early:?}");
    assert_eq!(early[0].flick_rim, 8000);
    assert_eq!(early[1].flick_max_angle, 2500);
    assert_eq!(early[1].flick_rim, 8000, "the whole profile");
    assert_eq!(
        got["late"],
        vec![early[1]],
        "a later joiner gets the tuned profile"
    );
    let shown: serde_json::Value = serde_json::from_str(&h.tuning_json()).unwrap();
    assert_eq!(shown["input"]["flick"]["rim"], 0.8);
    assert!(
        shown["error"].as_str().unwrap_or("").contains("armBelow"),
        "a value the validator refuses is shown: {shown}"
    );
    // Replays bit for bit, and the host's own reading of the right stick changes with the threshold: the steering curve's
    // exponent bends a half push of the stick.
    let steered = |extra: &[(u64, Vec<u8>)]| {
        let mut s = Vec::new();
        for t in (0..300u64).step_by(6) {
            let push = MainToSim::LocalSource {
                source: LocalSourceId(7),
                axes: [0, 16_000, 16_000, 0],
                buttons: 0,
                seq: 0,
            }
            .encode();
            s.push((t, push));
        }
        s.extend_from_slice(extra);
        run(16_667, 300, &s)
    };
    let tuned = [(2u64, tune("input.steer.gamma", "2"))];
    assert_eq!(steered(&tuned), steered(&tuned), "replays");
    assert_ne!(
        steered(&tuned).1,
        steered(&[]).1,
        "and the threshold changed the run"
    );
}

#[test]
fn render_and_worker_cadence_never_change_the_simulation() {
    // The worker's timer at 30, 60 and 144 Hz and an irregular one: whole ticks, the same hash at the same tick.
    let script = pad_script();
    let results: Vec<(u64, [u8; 32])> = [33_333, 16_667, 6_944, 3_000]
        .iter()
        .map(|&p| run(p, 720, &script))
        .collect();
    for r in &results[1..] {
        assert_eq!(*r, results[0]);
    }
    assert_eq!(results[0].0, 720);
}

#[test]
fn controller_bytes_and_local_source_drive_identically() {
    // §7.3a source-parity: the same tick inputs through the controller wire (Hello, Claim, state records) and through
    // LocalSource give the same car.
    let pad = pad_script();
    let mut wire = vec![
        (
            0,
            net(
                "phone",
                Channel::Cmd,
                ControllerCmd::Hello {
                    protocol: PROTOCOL_VERSION,
                    build: BuildId("t".into()),
                    endpoint: EndpointId("phone".into()),
                    resume: None,
                }
                .encode(),
            ),
        ),
        (
            0,
            net(
                "phone",
                Channel::Cmd,
                ControllerCmd::Claim {
                    request: RequestId(1),
                    name: "Ava".into(),
                }
                .encode(),
            ),
        ),
    ];
    // The seat's source handle comes back in Welcome; the reducer gives the first seat handle 1.
    let src = SourceHandle(1);
    for (k, t) in (0..720u64).step_by(6).enumerate() {
        let drive = if t < 240 {
            [0, 32_767]
        } else if t < 480 {
            [16_000, 20_000]
        } else {
            [0, 0]
        };
        // Both paths ignore a sample until the seat has a car (claimed at tick 0, its car added at that boundary).
        wire.push((
            t,
            net("phone", Channel::State, record(src, k as u16 + 1, drive)),
        ));
    }
    let (local_tick, local_hash) = run(16_667, 720, &pad);
    let mut h = driving_host();
    for (t, m) in &wire {
        h.schedule(*t, m).unwrap();
    }
    h.stop_at(720);
    let mut now = 0;
    let mut welcome = None;
    while h.tick() < 720 {
        h.advance(now);
        now += 16_667;
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                channel: Channel::Cmd,
                bytes,
                ..
            } = m
                && let Ok(HostCmd::Welcome { source, .. }) = HostCmd::decode(&bytes)
            {
                welcome = Some(source);
            }
        }
    }
    assert_eq!(
        welcome,
        Some(src),
        "Welcome carried the source handle the records used"
    );
    assert_eq!(
        (h.tick(), h.state_hash()),
        (local_tick, local_hash),
        "controller bytes and LocalSource diverged"
    );
    let moved = h.sim().car_state(CarId(0)).unwrap();
    assert!(
        moved.forward_speed.abs() > 1.0 || moved.position[0] > 50.0,
        "the car actually drove: {moved:?}"
    );
}

#[test]
fn hiding_pauses_with_no_catch_up_and_resume_counts_down_with_neutral_input() {
    let mut h = driving_host();
    // A pad holding full throttle.
    for t in (0..2000).step_by(6) {
        h.schedule(t, &local(1, [0, 32_767])).unwrap();
    }
    let mut now = 0;
    for _ in 0..120 {
        h.advance(now);
        now += 8_334;
    }
    let before = h.tick();
    assert!(before > 100);
    h.handle(
        &MainToSim::Lifecycle {
            visible: false,
            render_ok: true,
        }
        .encode(),
    )
    .unwrap();
    // Ten hidden seconds: no ticks now, and none replayed later.
    for _ in 0..1000 {
        h.advance(now);
        now += 10 * MS;
    }
    assert_eq!(h.tick(), before);
    assert_eq!(h.pause_mask(), Pause::HostHidden as u32);
    h.handle(
        &MainToSim::Lifecycle {
            visible: true,
            render_ok: true,
        }
        .encode(),
    )
    .unwrap();
    assert_eq!(h.pause_mask(), 0);
    // The countdown: visible, 3 s, still no ticks.
    h.advance(now);
    assert!(h.countdown_us() > 2_900_000);
    let mut t = 0;
    while h.countdown_us() > 0 {
        now += 100 * MS;
        h.advance(now);
        t += 100;
        assert_eq!(h.tick(), before, "no ticks during the countdown");
        assert!(t <= 3_100);
    }
    // Then exactly real time's worth of ticks: one second → 120, not the hidden ten seconds.
    for _ in 0..120 {
        now += 8_334;
        h.advance(now);
    }
    assert!(
        (h.tick() - before).abs_diff(120) <= 1,
        "no catch-up: {} ticks",
        h.tick() - before
    );
}

#[test]
fn input_is_rearmed_at_neutral_after_a_pause() {
    let mut h = driving_host();
    // A pad refreshing full throttle every 6 ticks (a held stick), up to tick 60.
    for t in (0..60).step_by(6) {
        h.schedule(t, &local(1, [0, 32_767])).unwrap();
    }
    let mut now = 0;
    for _ in 0..60 {
        h.advance(now);
        now += 8_334;
    }
    assert!(h.sim().applied_input(CarId(0)).unwrap().throttle > 0);
    // Paused (manual): a sample arrives during the pause; after the countdown the car is neutral until fresh input.
    h.handle(
        &MainToSim::Ui {
            command: CommandId(1),
            ui: UiCommand::Pause { on: true },
        }
        .encode(),
    )
    .unwrap();
    h.handle(&local(1, [0, 32_767])).unwrap();
    h.handle(
        &MainToSim::Ui {
            command: CommandId(2),
            ui: UiCommand::Pause { on: false },
        }
        .encode(),
    )
    .unwrap();
    now += 3_100 * MS;
    h.advance(now);
    for _ in 0..30 {
        now += 8_334;
        h.advance(now);
    }
    assert_eq!(
        h.sim().applied_input(CarId(0)).unwrap(),
        DriveInput::default(),
        "re-armed at neutral"
    );
    h.handle(&local(1, [0, 32_767])).unwrap();
    now += 8_334;
    h.advance(now);
    now += 8_334;
    h.advance(now);
    assert!(
        h.sim().applied_input(CarId(0)).unwrap().throttle > 0,
        "fresh input drives again"
    );
}

#[test]
fn a_long_stall_pauses_at_the_last_tick_instead_of_catching_up() {
    let mut h = driving_host();
    let mut now = 0;
    for _ in 0..60 {
        h.advance(now);
        now += 8_334;
    }
    let at = h.tick();
    now += 2_000 * MS; // the worker was starved for two seconds
    assert_eq!(h.advance(now), 0);
    assert_eq!(
        (h.tick(), h.pause_mask()),
        (at, Pause::PerformanceStall as u32)
    );
    now += STALL_HOLD_US + 10;
    h.advance(now);
    assert_eq!(h.pause_mask(), 0);
    now += RESUME_COUNTDOWN_US + 10;
    h.advance(now);
    for _ in 0..60 {
        now += 8_334;
        h.advance(now);
    }
    assert!(h.tick() > at, "running again after the stall");
}

/// br-42ht: as a round starts the worker builds the round's world inside one `advance` (a new sim on the map, the grid
/// spawned). On a slow or loaded host that takes over half a second, and the next `advance` read the build's time as
/// the sim falling behind: the room paused itself for a "performance stall" and counted 3 s back in before the round's
/// own countdown. Time spent building a world is not simulation time owed: the worker's clock starts again after it.
/// A worker starved for the same 0.6 s while the round runs still stalls.
#[test]
fn building_the_rounds_world_is_not_a_performance_stall_and_a_starved_round_still_is() {
    use jj_session::director::Phase;
    let mut h = clock_room(1, 0, &["Ava"]);
    let mut now = 0;
    h.advance(now);
    // Frame by frame until the advance that starts the Countdown: it builds the world.
    let mut built = false;
    for _ in 0..600 {
        now += 8_334;
        let before = h.phase();
        h.advance(now);
        if before != Phase::Countdown && h.phase() == Phase::Countdown {
            built = true;
            break;
        }
    }
    assert!(built, "the round's Countdown started: {:?}", h.phase());
    let at = h.tick();
    // The build took 0.6 s of the worker's time: the next advance comes that much later.
    now += 600 * MS;
    assert_eq!(h.advance(now), 0, "nothing is owed for the build");
    assert_eq!(h.pause_mask(), 0, "the build is not a stall");
    assert_eq!(h.countdown_us(), 0, "and no resume countdown follows it");
    for _ in 0..60 {
        now += 8_334;
        h.advance(now);
    }
    assert_eq!(h.pause_mask(), 0);
    assert!(
        h.tick() >= at + 55,
        "the room ran on at once: {} ticks",
        h.tick() - at
    );
    // Into the race; then the worker gets no turn for 0.6 s: that is a stall, as before.
    while h.phase() != Phase::Running {
        now += 8_334;
        h.advance(now);
        assert!(now < 30_000 * MS, "the race starts");
    }
    let racing_at = h.tick();
    now += 600 * MS;
    assert_eq!(h.advance(now), 0);
    assert_eq!(
        (h.tick(), h.pause_mask()),
        (racing_at, Pause::PerformanceStall as u32),
        "a starved round still pauses at its last tick"
    );
}

#[test]
fn a_fault_stops_the_sim() {
    let mut h = driving_host();
    h.fault();
    assert_eq!(h.pause_mask(), Pause::Fault as u32);
    assert_eq!(h.advance(1_000_000), 0);
    assert_eq!(h.advance(2_000_000), 0);
}

#[test]
fn replay_air_flag_uses_suspension_contacts_instead_of_terrain_height() {
    let mut h = driving_host();
    h.sim.spawn_grid_as(&[0]);
    for _ in 0..120 {
        h.sim.step();
    }
    let read = |h: &Host| {
        let mut buf = vec![0; h.snapshot_size()];
        h.write_snapshot(&mut buf);
        u32::from_le_bytes(
            buf[SNAPSHOT_HEADER + 52..SNAPSHOT_HEADER + 56]
                .try_into()
                .unwrap(),
        ) & 256
    };
    assert!(h.sim.car_state(CarId(0)).unwrap().wheels_in_contact > 0);
    assert_eq!(read(&h), 0, "a grounded car is not an air highlight");
    h.sim.place_car(
        CarId(0),
        jj_sim::SpawnPose {
            x: 0.0,
            y: 10.0,
            z: 0.0,
            heading: 0.0,
        },
        0.0,
        [0.0; 3],
    );
    h.sim.step();
    assert_eq!(h.sim.car_state(CarId(0)).unwrap().wheels_in_contact, 0);
    assert_eq!(
        read(&h),
        256,
        "an actual flight is marked for the presentation recorder"
    );
}

#[test]
fn snapshots_carry_cars_and_skip_when_the_buffer_is_short() {
    let mut h = driving_host();
    h.handle(&local(1, [0, 20_000])).unwrap();
    h.handle(&local(2, [0, 20_000])).unwrap();
    let mut now = 0;
    for _ in 0..30 {
        h.advance(now);
        now += 8_334;
    }
    let need = h.snapshot_size();
    assert!(
        h.write_snapshot(&mut vec![0; need - 1]) == 0,
        "a short buffer is skipped, not overrun"
    );
    let mut buf = vec![0; need];
    assert_eq!(h.write_snapshot(&mut buf), need);
    let u32_at = |o: usize| u32::from_le_bytes(buf[o..o + 4].try_into().unwrap());
    assert_eq!(u32_at(0), SNAPSHOT_MAGIC);
    assert_eq!(u64::from_le_bytes(buf[8..16].try_into().unwrap()), h.tick());
    assert_eq!(u32_at(28), 2, "two cars");
    let y = f32::from_le_bytes(
        buf[SNAPSHOT_HEADER + 12..SNAPSHOT_HEADER + 16]
            .try_into()
            .unwrap(),
    );
    assert!(y > 0.0 && y < 2.0, "car 0's height {y}");
    let _ = Origin::Local(LocalSourceId(1));
}

#[test]
fn loose_and_detached_parts_reach_the_snapshot_and_main_as_part_records_and_events() {
    // P1-S04b through the real host path: a loose door and a detached bumper are part records in the snapshot (state,
    // hinge angle, the debris body's pose) and PartLoose / PartDetached events with their cause; the detached bumper keeps
    // its debris slot (kind 2) so debris indices stay stable.
    use jj_protocol::abi::{DamageCause, SimEvent};
    let mut h = driving_host();
    h.handle(&local(1, [0, 20_000])).unwrap();
    let mut now = 0;
    for _ in 0..30 {
        h.advance(now);
        now += 8_334;
    }
    h.sim.set_part_health(CarId(0), 3, 5.0);
    h.sim.set_part_health(CarId(0), 1, 0.0);
    for _ in 0..30 {
        h.advance(now);
        now += 8_334;
    }
    let mut events = Vec::new();
    while let Some(m) = h.next_message() {
        if let SimToMain::Events { batch } = m {
            events.extend(batch);
        }
    }
    // The bumper is gone, its cause the scenery (the setup command isn't a hit, so `Scenery`).
    let _ = DamageCause::Scenery;
    let mut buf = vec![0; h.snapshot_size()];
    let n = h.write_snapshot(&mut buf);
    assert_eq!(n, buf.len());
    let u32_at = |o: usize| u32::from_le_bytes(buf[o..o + 4].try_into().unwrap());
    let u16_at = |o: usize| u16::from_le_bytes(buf[o..o + 2].try_into().unwrap());
    let (cars, debris, parts) = (u32_at(28), u32_at(32) as usize, u32_at(36) as usize);
    assert_eq!((cars, debris >= 1, parts), (1, true, 2), "two part records");
    let at = SNAPSHOT_HEADER + SNAPSHOT_CAR + SNAPSHOT_DEBRIS * debris;
    let rec = |i: usize| at + i * SNAPSHOT_PART;
    assert_eq!(
        (u32_at(rec(0)), u16_at(rec(0) + 4), u16_at(rec(0) + 6)),
        (0, 1, 2),
        "the bumper: detached"
    );
    assert_eq!(
        (u32_at(rec(1)), u16_at(rec(1) + 4), u16_at(rec(1) + 6)),
        (0, 3, 1),
        "the door: loose"
    );
    let kinds: Vec<u32> = (0..debris)
        .map(|i| u32_at(SNAPSHOT_HEADER + SNAPSHOT_CAR + i * SNAPSHOT_DEBRIS + 28))
        .collect();
    assert!(
        kinds.contains(&2),
        "the bumper's debris slot is kind 2: {kinds:?}"
    );
    // Events are only seat events when a seat drives the car; the local source's seat does.
    assert!(
        events
            .iter()
            .any(|e| matches!(e, SimEvent::PartDetached { part: 1, .. }))
            && events
                .iter()
                .any(|e| matches!(e, SimEvent::PartLoose { part: 3, .. })),
        "{events:?}"
    );
}

#[test]
fn a_wreck_leaves_a_husk_and_its_parts_as_pieces_in_the_snapshot_and_a_wrecked_event() {
    // P1-S04c through the real host path: detached wheels wreck the car once R121's grace runs out. Main gets Wrecked (with the wheel's cause);
    // the snapshot has the husk (part 255) and the ten parts as pieces (state 3: they belong to a car that has since been
    // rebuilt), the debris list keeps their slots (kind 2), and the respawned car's parts are all intact.
    use jj_protocol::abi::SimEvent;
    let mut h = driving_host();
    h.handle(&local(1, [0, 20_000])).unwrap();
    let mut now = 0;
    for _ in 0..30 {
        h.advance(now);
        now += 8_334;
    }
    h.sim.set_part_health(CarId(0), 7, 0.0);
    h.sim.set_part_health(CarId(0), 10, 0.0);
    let grace = (h.sim.profile().tuning.damage.wheel_loss_respawn_s * TICK_HZ as f32) as u64;
    for _ in 0..grace + 30 {
        h.advance(now);
        now += 8_334;
    }
    let mut events = Vec::new();
    while let Some(m) = h.next_message() {
        if let SimToMain::Events { batch } = m {
            events.extend(batch);
        }
    }
    assert!(
        events.iter().any(|e| matches!(e, SimEvent::Wrecked { .. })),
        "{events:?}"
    );
    let mut buf = vec![0; h.snapshot_size()];
    assert_eq!(h.write_snapshot(&mut buf), buf.len());
    let u32_at = |o: usize| u32::from_le_bytes(buf[o..o + 4].try_into().unwrap());
    let u16_at = |o: usize| u16::from_le_bytes(buf[o..o + 2].try_into().unwrap());
    let (debris, parts) = (u32_at(32) as usize, u32_at(36) as usize);
    assert_eq!((debris >= 11, parts), (true, 11), "the husk and ten parts");
    let at = SNAPSHOT_HEADER + SNAPSHOT_CAR + SNAPSHOT_DEBRIS * debris;
    let recs: Vec<(u16, u16)> = (0..parts)
        .map(|i| {
            (
                u16_at(at + i * SNAPSHOT_PART + 4),
                u16_at(at + i * SNAPSHOT_PART + 6),
            )
        })
        .collect();
    assert!(
        recs.iter().all(|r| r.1 == 3),
        "every record is a piece: {recs:?}"
    );
    assert!(recs.iter().any(|r| r.0 == 255), "one is the husk");
    let kinds2 = (0..debris)
        .filter(|&i| u32_at(SNAPSHOT_HEADER + SNAPSHOT_CAR + i * SNAPSHOT_DEBRIS + 28) == 2)
        .count();
    assert_eq!(kinds2, 11, "the pieces keep their debris slots, kind 2");
}

fn boost_then_release_classic() {
    let classic = true;
    // P1-S03b: a phone holding DRIVE up with ACTION right boosts (jj-input's held right sector, through the source
    // semantics into the sim's applied input); swinging ACTION left names nothing and lets go (R128).
    let mut h = driving_host();
    let hello = ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("phone".into()),
        resume: None,
    };
    let claim = ControllerCmd::Claim {
        request: RequestId(1),
        name: "Ava".into(),
    };
    h.schedule(0, &net("phone", Channel::Cmd, hello.encode()))
        .unwrap();
    h.schedule(0, &net("phone", Channel::Cmd, claim.encode()))
        .unwrap();
    for (k, t) in (0..240u64).step_by(6).enumerate() {
        // The old layout: the right stick held right boosts, swung left it lets go.
        let (drive, action) = match t < 120 {
            true => ([0, 32_767], [32_767, 0]),
            false => ([0, 32_767], [-32_767, 0]),
        };
        let batch = StateBatch {
            minor: STATE_MINOR,
            batch_seq: k as u16 + 1,
            sent_at_ms: 0,
            records: vec![StateRecord {
                source: SourceHandle(1),
                seq: k as u16 + 1,
                drive,
                action,
                flags: StateFlags(
                    StateFlags::AVAILABLE
                        | StateFlags::DRIVE_TOUCH
                        | StateFlags::ACTION_TOUCH
                        | if classic { StateFlags::CLASSIC } else { 0 },
                ),
            }],
        };
        h.schedule(t, &net("phone", Channel::State, batch.encode().unwrap()))
            .unwrap();
    }
    let mut boosted = false;
    while h.tick() < 120 {
        h.step_one();
        boosted |= h.sim().action_state(CarId(0)).is_some_and(|a| a.boosting);
    }
    assert!(boosted, "boosted");
    while h.tick() < 200 {
        h.step_one();
    }
    let a = h.sim().action_state(CarId(0)).unwrap();
    assert!(!a.boosting, "swung left lets go of the boost: {a:?}");
    assert!(h.sim().applied_input(CarId(0)).is_some_and(|i| !i.boost));
}

/// P1-C13 (R119): a source on a shared connection that says it is unplugged keeps getting its 20 Hz refresh sent with the
/// others, so it is never silent; it still goes to the autopilot after DROPOUT_MS, the seat is held (and says for how long),
/// and plugging back in and pressing takes the car back.
#[test]
fn an_unplugged_source_on_a_live_connection_autopilots_after_the_dropout_time_and_is_held() {
    let mut h = driving_host();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("laptop".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Pad".into(),
        },
    ] {
        h.schedule(0, &net("laptop", Channel::Cmd, c.encode()))
            .unwrap();
    }
    let ms = |t: u64| t * u64::from(TICK_HZ) / 1000;
    // Throttle until 1 s, unplugged (refreshes keep coming, flagged unavailable) from 1 s to 5 s, plugged and pressed after.
    for (k, t) in (0..ms(7_000)).step_by(3).enumerate() {
        let (drive, flags) = if t < ms(1_000) || t >= ms(5_000) {
            ([0, 32_767], StateFlags::AVAILABLE | StateFlags::DRIVE_TOUCH)
        } else {
            ([0, 0], 0)
        };
        let batch = StateBatch {
            minor: STATE_MINOR,
            batch_seq: k as u16 + 1,
            sent_at_ms: 0,
            records: vec![StateRecord {
                source: SourceHandle(1),
                seq: k as u16 + 1,
                drive,
                action: [0, 0],
                flags: StateFlags(flags),
            }],
        };
        h.schedule(t, &net("laptop", Channel::State, batch.encode().unwrap()))
            .unwrap();
    }
    let unplugged = |h: &Host| {
        serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap()["seats"][0]["unpluggedMs"].as_u64()
    };
    while h.tick() < ms(900) {
        h.step_one();
    }
    assert!(!h.sim().has_autopilot(CarId(0)) && unplugged(&h).is_none());
    while h.tick() < ms(2_500) {
        h.step_one();
    }
    assert!(
        !h.sim().has_autopilot(CarId(0)),
        "not yet: the dropout time has not passed"
    );
    assert!(
        unplugged(&h).is_some_and(|u| (1_300..=1_700).contains(&u)),
        "{:?}",
        unplugged(&h)
    );
    while h.tick() < ms(4_500) {
        h.step_one();
    }
    assert!(
        h.sim().has_autopilot(CarId(0)),
        "autopilot after DROPOUT_MS though the stream never went quiet"
    );
    assert!(
        unplugged(&h).is_some_and(|u| u >= 3_300),
        "held and counting: {:?}",
        unplugged(&h)
    );
    assert_eq!(h.seats.seats().count(), 1, "the seat is held");
    while h.tick() < ms(6_500) {
        h.step_one();
    }
    assert!(unplugged(&h).is_none(), "plugged in again");
    assert!(
        !h.sim().has_autopilot(CarId(0))
            || matches!(
                h.sim().autopilot_state(CarId(0)).map(|a| a.mode),
                Some(jj_sim::autopilot::Mode::Handback)
            ),
        "the press took the car back"
    );
}

/// br-f3rz: a phone refreshes a held stick at 20 Hz and Wi-Fi power save can hold its packets 100-300 ms. A held
/// throttle with a 300 ms gap in its samples keeps driving through the gap (HOLD_MS), and a closed peer
/// (`MainToSim::PeerGone`) reads neutral at once.
#[test]
fn a_held_throttle_survives_a_300_ms_sample_gap_and_a_closed_peer_is_neutral_at_once() {
    let mut h = driving_host();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Phone".into(),
        },
    ] {
        h.schedule(0, &net("phone", Channel::Cmd, c.encode()))
            .unwrap();
    }
    let ms = |t: u64| t * u64::from(TICK_HZ) / 1000;
    // Throttle held, refreshed every 50 ms, except for nothing from 1000 ms to 1300 ms; the samples stop at 1500 ms.
    for (i, t) in (0..1_500)
        .step_by(50)
        .filter(|t| !(1_000..1_300).contains(t))
        .enumerate()
    {
        let k = i as u16 + 1;
        let batch = StateBatch {
            minor: STATE_MINOR,
            batch_seq: k,
            sent_at_ms: 0,
            records: vec![StateRecord {
                source: SourceHandle(1),
                seq: k,
                drive: [0, 32_767],
                action: [0, 0],
                flags: StateFlags(StateFlags::AVAILABLE | StateFlags::DRIVE_TOUCH),
            }],
        };
        h.schedule(
            ms(t),
            &net("phone", Channel::State, batch.encode().unwrap()),
        )
        .unwrap();
    }
    let throttle = |h: &Host| h.sim().applied_input(CarId(0)).map_or(0, |i| i.throttle);
    while h.tick() < ms(1_280) {
        h.step_one();
    }
    assert!(
        throttle(&h) > 0,
        "280 ms into the gap the held throttle still drives"
    );
    while h.tick() < ms(1_450) {
        h.step_one();
    }
    assert!(throttle(&h) > 0, "and after it");
    let gone = MainToSim::PeerGone {
        endpoint: EndpointId("phone".into()),
    }
    .encode();
    h.schedule(ms(1_460), &gone).unwrap();
    while h.tick() < ms(1_470) {
        h.step_one();
    }
    assert_eq!(throttle(&h), 0, "a closed peer is neutral at once");
}

/// The car of a phone's seat, or a host pad's (`local:<id>`).
fn car_of(h: &Host, endpoint: &str) -> Option<CarId> {
    let conn = match endpoint.strip_prefix("local:") {
        Some(id) => *h.locals.get(&LocalSourceId(id.parse().ok()?))?,
        None => *h.conns.get(&EndpointId(endpoint.into()))?,
    };
    h.inputs.get(&h.seats.seat_of(conn)?)?.car
}

/// br-nfs9 (found in br-cjko.2): a phone joins and its link dies before its first input reaches the host. A source that
/// has never sent has no sample age, so its silence counts from its welcome: its car goes to the autopilot DROPOUT_MS
/// after the welcome with no word from the page (it used to wait for `PeerGone`, the browser calling the link failed,
/// about 30 s). A neutral refresh doesn't take the car back; the phone's first pushed stick does. A slow phone whose
/// first sample comes in under DROPOUT_MS (a loaded phone, a slow join) keeps its car throughout.
#[test]
fn a_seat_welcomed_and_never_heard_from_goes_to_the_autopilot_dropout_ms_after_its_welcome() {
    let mut h = driving_host();
    for phone in ["phone", "slow"] {
        for c in [
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(phone.into()),
                resume: None,
            },
            ControllerCmd::Claim {
                request: RequestId(1),
                name: phone.into(),
            },
        ] {
            h.schedule(0, &net(phone, Channel::Cmd, c.encode()))
                .unwrap();
        }
    }
    let ms = |t: u64| t * u64::from(TICK_HZ) / 1000;
    // The slow phone's first sample comes 1.5 s after its welcome, then its 20 Hz refresh.
    let slow = |h: &mut Host| {
        let t = h.tick();
        if t >= ms(1_500) && t.is_multiple_of(6) {
            neutral_refresh(h, &["slow"], (t / 6) as u16);
        }
    };
    while h.tick() < ms(DROPOUT_MS - 100) {
        slow(&mut h);
        h.step_one();
    }
    let (dead, alive) = (car_of(&h, "phone").unwrap(), car_of(&h, "slow").unwrap());
    assert!(
        !h.sim().has_autopilot(dead),
        "not before DROPOUT_MS after the welcome"
    );
    while h.tick() < ms(DROPOUT_MS + 200) {
        slow(&mut h);
        h.step_one();
    }
    assert!(
        h.sim().has_autopilot(dead),
        "a seat the host never heard a sample from is on the autopilot DROPOUT_MS after its welcome, no PeerGone"
    );
    // A neutral refresh is the phone back, but not its player driving: the autopilot keeps the car.
    neutral_refresh(&mut h, &["phone"], 1);
    while h.tick() < ms(DROPOUT_MS + 300) {
        slow(&mut h);
        h.step_one();
    }
    assert!(
        h.sim().has_autopilot(dead),
        "a stick at rest takes nothing back"
    );
    // Its first pushed stick takes the car back, as after any dropout.
    h.schedule(
        ms(DROPOUT_MS + 300),
        &net(
            "phone",
            Channel::State,
            record(SourceHandle(1), 2, [0, 32_767]),
        ),
    )
    .unwrap();
    while h.tick() < ms(DROPOUT_MS + 1_500) {
        slow(&mut h);
        h.step_one();
    }
    assert!(
        !h.sim().has_autopilot(dead),
        "a pushed stick takes the car back"
    );
    assert!(
        !h.sim().has_autopilot(alive)
            && !h.inputs.values().any(|i| i.car == Some(alive) && i.dropped),
        "the slow phone's first sample came in time: it never lost its car"
    );
}

/// br-nfs9: the join flow and the countdown. Seats claimed in the Lobby wait there with no car (R110) and get one on the
/// Countdown's grid, in a new world whose clock starts at 0. A phone that sends (its first sample late, then its 20 Hz
/// refresh) and a host pad joined from the input drawer (the page polls it, sticks at rest) keep their cars through the
/// countdown and GO; a phone never heard from is on the autopilot by GO. Bots have no seat, so this rule never sees them:
/// they stay on their own autopilot at their own pace.
#[test]
fn seats_that_send_keep_their_cars_through_the_countdown_and_a_never_heard_phone_is_on_the_autopilot_by_go()
 {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetBots { n: 1 })).unwrap();
    for (k, phone) in ["late", "dead"].iter().enumerate() {
        for c in [
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId((*phone).into()),
                resume: Some(format!("s{k}")),
            },
            ControllerCmd::Claim {
                request: RequestId(1),
                name: (*phone).into(),
            },
        ] {
            h.handle(&net(phone, Channel::Cmd, c.encode())).unwrap();
        }
    }
    h.handle(&ui(UiCommand::LocalJoin {
        source: LocalSourceId(7),
    }))
    .unwrap();
    let ms = |t: u64| t * u64::from(TICK_HZ) / 1000;
    // Each worker frame: the pad's poll every other tick, the late phone's refresh from 1.5 s on.
    let mut frame = 0u64;
    let mut step = |h: &mut Host| {
        if frame.is_multiple_of(2) {
            h.handle(&local(7, [0, 0])).unwrap();
        }
        if frame >= ms(1_500) && frame.is_multiple_of(6) {
            neutral_refresh(h, &["late"], (frame / 6) as u16);
        }
        frame += 1;
        h.step_one();
        while h.next_message().is_some() {}
    };
    for _ in 0..ms(1_000) {
        step(&mut h);
    }
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let mut guard = 0;
    while h.phase() != Phase::Running {
        step(&mut h);
        guard += 1;
        assert!(guard < ms(30_000), "the round starts");
        if h.phase() == Phase::Countdown
            && let (Some(late), Some(pad)) = (car_of(&h, "late"), car_of(&h, "local:7"))
        {
            assert!(
                !h.sim().has_autopilot(late) && !h.sim().has_autopilot(pad),
                "the countdown never hands a seat that sends to the autopilot (tick {})",
                h.tick()
            );
        }
    }
    for _ in 0..ms(1_000) {
        step(&mut h);
    }
    let (late, pad, dead) = (
        car_of(&h, "late").unwrap(),
        car_of(&h, "local:7").unwrap(),
        car_of(&h, "dead").unwrap(),
    );
    assert!(
        !h.sim().has_autopilot(late),
        "the late phone keeps its car after GO"
    );
    assert!(
        !h.sim().has_autopilot(pad),
        "the host pad keeps its car after GO"
    );
    assert!(
        h.sim().has_autopilot(dead),
        "the phone never heard from is on the autopilot"
    );
    assert!(
        h.inputs.values().filter(|i| i.dropped).count() == 1,
        "only the dead phone's seat is away"
    );
    let bot = h.round.bot_cars[0];
    assert!(h.sim().has_autopilot(bot), "the bot drives itself");
}

/// Council review 2026-11-15: a phone that's gone (`PeerGone`) looked like a live player in the Lobby. Its seat reads as
/// unplugged in the room view (away in the Lobby, the waiting line, the tile chip) until a fresh sample from it arrives.
#[test]
fn a_gone_phone_reads_unplugged_in_the_lobby_until_it_sends_again() {
    let mut h = Host::new(&init()).unwrap();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Phone".into(),
        },
    ] {
        h.handle(&net("phone", Channel::Cmd, c.encode())).unwrap();
    }
    h.step_one();
    let unplugged = |h: &Host| {
        serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap()["seats"][0]["unpluggedMs"].as_u64()
    };
    assert_eq!(h.phase(), jj_session::director::Phase::Lobby);
    assert_eq!(unplugged(&h), None, "a connected phone");
    h.handle(
        &MainToSim::PeerGone {
            endpoint: EndpointId("phone".into()),
        }
        .encode(),
    )
    .unwrap();
    h.step_one();
    assert!(unplugged(&h).is_some(), "a gone phone reads unplugged");
    h.handle(&net(
        "phone",
        Channel::State,
        record(SourceHandle(1), 1, [0, 0]),
    ))
    .unwrap();
    h.step_one();
    assert_eq!(unplugged(&h), None, "and back once it sends again");
}

#[test]
fn the_old_layouts_action_stick_still_boosts_then_lets_go() {
    // The old one-stick layout, a personal setting: the flag on every record tells the host to read it that way.
    boost_then_release_classic();
}

#[test]
fn r128_the_rim_is_not_a_boost_and_a_sideways_push_is_nothing() {
    // P1-C11 (R116, amended): the boost is the wheelie launch, so full forward to the rim is only throttle; the left stick
    // pushed sideways is nothing at all (R128: no drift input), so the throttle falls to zero.
    let mut h = driving_host();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.schedule(0, &net("phone", Channel::Cmd, c.encode()))
            .unwrap();
    }
    for (k, t) in (0..240u64).step_by(6).enumerate() {
        let drive = if t < 120 { [0, 32_767] } else { [32_767, 0] };
        let batch = StateBatch {
            minor: STATE_MINOR,
            batch_seq: k as u16 + 1,
            sent_at_ms: 0,
            records: vec![StateRecord {
                source: SourceHandle(1),
                seq: k as u16 + 1,
                drive,
                action: [0, 0],
                flags: StateFlags(StateFlags::AVAILABLE | StateFlags::DRIVE_TOUCH),
            }],
        };
        h.schedule(t, &net("phone", Channel::State, batch.encode().unwrap()))
            .unwrap();
    }
    let mut boosted = false;
    while h.tick() < 120 {
        h.step_one();
        boosted |= h.sim().action_state(CarId(0)).is_some_and(|a| a.boosting);
    }
    assert!(!boosted, "the rim is only throttle");
    while h.tick() < 200 {
        h.step_one();
    }
    let a = h.sim().action_state(CarId(0)).unwrap();
    assert!(!a.boosting, "sideways is not a boost: {a:?}");
    let applied = h.sim().applied_input(CarId(0)).unwrap();
    assert!(
        !applied.boost && applied.throttle == 0 && applied.brake == 0,
        "a sideways push is no input: {applied:?}"
    );
}

#[test]
fn a_controllers_wheelie_applies_once_and_a_host_pads_gesture_is_detected_by_the_host() {
    // P1-S03c: a controller sends its validated release as `Action` (resent on the reliable channel, applied once);
    // a host pad's pull-release is detected by the host's own source machine.
    let mut h = driving_host();
    let hello = ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("phone".into()),
        resume: None,
    };
    let claim = ControllerCmd::Claim {
        request: RequestId(1),
        name: "Ava".into(),
    };
    h.schedule(0, &net("phone", Channel::Cmd, hello.encode()))
        .unwrap();
    h.schedule(0, &net("phone", Channel::Cmd, claim.encode()))
        .unwrap();
    let wheelie = ControllerCmd::Action {
        action: jj_types::ActionId(7),
        source: SourceHandle(1),
        kind: jj_protocol::cmd::ActionKind::Wheelie { preload_ms: 450 },
        round: jj_types::RoundId(0),
        life: jj_types::LifeId(0),
        at_source_seq: 1,
    };
    for t in [30, 31] {
        h.schedule(t, &net("phone", Channel::Cmd, wheelie.encode()))
            .unwrap();
    }
    // A pad (local source 5) rolls, pulls past full brake for 0.45 s, then snaps forward.
    for t in (0..240u64).step_by(2) {
        let y = if t < 60 {
            13_000
        } else if t < 114 {
            -32_767
        } else {
            32_767
        };
        h.schedule(t, &local(5, [0, y])).unwrap();
    }
    while h.tick() < 240 {
        h.step_one();
    }
    let wheelies: Vec<(u64, u32)> = h
        .sim()
        .journal()
        .setup
        .iter()
        .filter_map(|(t, s)| match s {
            jj_sim::journal::Setup::Wheelie { car, .. } => Some((*t, *car)),
            _ => None,
        })
        .collect();
    let phone: Vec<_> = wheelies.iter().filter(|(_, c)| *c == 0).collect();
    let pad: Vec<_> = wheelies.iter().filter(|(_, c)| *c == 1).collect();
    assert_eq!(
        phone.len(),
        1,
        "the resent Action applied once: {wheelies:?}"
    );
    assert_eq!(pad.len(), 1, "the pad's release fired once: {wheelies:?}");
    assert!(pad[0].0 >= 114 && pad[0].0 < 130, "at the release: {pad:?}");
}

fn pad(source: u32, drive: [i16; 2], buttons: u32) -> Vec<u8> {
    MainToSim::LocalSource {
        source: LocalSourceId(source),
        axes: [drive[0], drive[1], 0, 0],
        buttons,
        seq: 0,
    }
    .encode()
}

/// Council review 2026-11-15: a host pad unplugged in the Lobby (no cars yet, R110) shows as unplugged in the room view, as
/// it does in a race; it used to stay READY with its pad on the floor.
#[test]
fn a_host_pad_unplugged_in_the_lobby_shows_unplugged() {
    let mut h = Host::new(&init()).unwrap();
    h.handle(&pad(1, [0, 32_767], 0)).unwrap();
    h.step_one();
    h.handle(&pad(1, [0, 0], 0)).unwrap();
    h.step_one();
    assert_eq!(h.phase(), jj_session::director::Phase::Lobby);
    let unplugged = |h: &Host| {
        serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap()["seats"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["unpluggedMs"].as_u64())
            .collect::<Vec<_>>()
    };
    assert_eq!(unplugged(&h), vec![None], "a plugged pad's seat");
    h.handle(&pad(1, [0, 0], LOCAL_UNAVAILABLE)).unwrap();
    h.step_one();
    let after = unplugged(&h);
    assert_eq!(after.len(), 1);
    assert!(
        after[0].is_some(),
        "the Lobby shows the pad unplugged: {after:?}"
    );
}

/// Council review 2026-11-15: three seats Ready and a fourth's pad on the floor held the all-Ready start for good, though the
/// director's contract counts only source-fresh seats. An unplugged seat no longer holds it (it still rides in the round).
#[test]
fn an_unplugged_host_pad_never_holds_the_all_ready_start() {
    let mut h = Host::new(&init()).unwrap();
    for source in [1, 2] {
        h.handle(&pad(source, [0, 32_767], 0)).unwrap();
    }
    h.step_one();
    for source in [1, 2] {
        h.handle(&pad(source, [0, 0], 0)).unwrap();
    }
    h.step_one();
    h.handle(&pad(1, [0, 0], LOCAL_READY)).unwrap();
    h.step_one();
    h.handle(&pad(1, [0, 0], 0)).unwrap();
    for _ in 0..30 {
        h.step_one();
    }
    assert_eq!(
        h.phase(),
        jj_session::director::Phase::Lobby,
        "pad 2 is plugged in and not Ready"
    );
    h.handle(&pad(2, [0, 0], LOCAL_UNAVAILABLE)).unwrap();
    for _ in 0..3 {
        h.step_one();
    }
    assert_ne!(
        h.phase(),
        jj_session::director::Phase::Lobby,
        "pad 2 on the floor: the Ready room starts"
    );
    let cohort = h.round.director.cohort().unwrap_or_default();
    assert_eq!(
        cohort.len(),
        2,
        "the unplugged seat is in the start: {cohort:?}"
    );
}

/// Council review 2026-11-15: a phone that reloads gets its own seat back at once, but the seats of the pads it carries sat
/// "Active" on the TV with nothing driving them, and the pads' new claims were never answered. Until a pad is pressed on
/// the new page its seat reads unplugged (so it holds nothing); its claim under the same source is that seat again.
#[test]
fn a_reloaded_phones_pads_read_unplugged_until_pressed_then_get_their_own_seats_back() {
    let mut h = Host::new(&init()).unwrap();
    let send = |h: &mut Host, cmd: ControllerCmd| {
        h.handle(&net("hub-reload", Channel::Cmd, cmd.encode()))
            .unwrap();
    };
    let wrapped = |source: u16, cmd| ControllerCmd::ForSource {
        source: SourceHandle(source),
        cmd: Box::new(cmd),
    };
    let hello = || ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("hub-reload".into()),
        resume: Some("secret".into()),
    };
    let claim = |request: u32, name: &str| ControllerCmd::Claim {
        request: RequestId(request),
        name: name.into(),
    };
    send(&mut h, hello());
    send(&mut h, claim(1, "Davo"));
    send(&mut h, wrapped(16, claim(16, "Davo's pad")));
    send(&mut h, wrapped(17, claim(17, "Davo's pad 2")));
    h.step_one();
    h.step_one();
    let seats_by_source = |h: &Host| {
        h.seats
            .seats()
            .map(|s| (s.source.0, s.id))
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    let before = seats_by_source(&h);
    assert_eq!(before.len(), 3);
    let unplugged = |h: &Host| {
        let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
        let by_seat: std::collections::BTreeMap<u64, bool> = room["seats"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| (s["seat"].as_u64().unwrap(), s["unpluggedMs"].is_u64()))
            .collect();
        seats_by_source(h)
            .into_iter()
            .map(|(src, seat)| (src, by_seat[&u64::from(seat.0)]))
            .collect::<Vec<_>>()
    };
    assert_eq!(unplugged(&h), vec![(1, false), (16, false), (17, false)]);
    // The reload: a new connection's Hello. The phone's own seat is back; the pads' read unplugged.
    send(&mut h, hello());
    h.step_one();
    assert_eq!(unplugged(&h), vec![(1, false), (16, true), (17, true)]);
    // Pad 1 pressed on the new page: its claim (a new request id) is the same seat, and its first sample plugs it back in.
    while h.next_message().is_some() {}
    send(&mut h, wrapped(16, claim(99, "Davo's pad")));
    h.step_one();
    let mut welcomed = Vec::new();
    while let Some(m) = h.next_message() {
        if let SimToMain::Outbound {
            channel: Channel::Cmd,
            bytes,
            ..
        } = m
            && let Ok(HostCmd::ForSource { source, cmd }) = HostCmd::decode(&bytes)
            && let HostCmd::Welcome { seat, .. } = *cmd
        {
            welcomed.push((source.0, seat));
        }
    }
    assert_eq!(welcomed, vec![(16, before[&16])], "the same seat");
    h.handle(&net(
        "hub-reload",
        Channel::State,
        record(SourceHandle(16), 1, [0, 0]),
    ))
    .unwrap();
    h.step_one();
    assert_eq!(unplugged(&h), vec![(1, false), (16, false), (17, true)]);
    assert_eq!(seats_by_source(&h), before, "no new seats");
}

#[test]
fn host_pads_claim_on_press_drop_out_to_the_autopilot_and_come_back() {
    // P1-C05: two host pads claim two seats on their first press (a neutral pad claims nothing), unplugging one makes
    // it neutral at once and hands only its car to the autopilot after DROPOUT_MS, and fresh deliberate input takes
    // it back.
    let mut h = driving_host();
    let ms = |t: u64| t * u64::from(TICK_HZ) / 1000;
    // Pad 3 is plugged in but untouched until 1 s: it sends nothing, so it claims nothing.
    for t in (0..ms(6_000)).step_by(6) {
        h.schedule(t, &pad(1, [0, 32_767], 0)).unwrap();
        if t >= ms(1_000) && t < ms(2_000) {
            h.schedule(t, &pad(2, [0, 32_767], 0)).unwrap();
        }
        if t >= ms(5_000) {
            h.schedule(t, &pad(2, [16_000, 32_767], 0)).unwrap();
        }
    }
    // Pad 2 unplugs at 2 s: one unavailable sample, then silence until it comes back at 5 s.
    h.schedule(ms(2_000), &pad(2, [0, 0], LOCAL_UNAVAILABLE))
        .unwrap();
    let seats_at = |h: &Host| h.seats.seats().count();
    while h.tick() < ms(900) {
        h.step_one();
    }
    assert_eq!(seats_at(&h), 1, "only the pressed pad has a seat");
    let mut autopiloted_at = None;
    while h.tick() < ms(4_800) {
        h.step_one();
        if autopiloted_at.is_none() && h.sim().has_autopilot(CarId(1)) {
            autopiloted_at = Some(h.tick());
        }
    }
    assert_eq!(seats_at(&h), 2);
    // R119: the room view says how long the unplugged seat has been unplugged (and nothing else is).
    let unplugged: Vec<Option<u64>> = serde_json::from_str::<serde_json::Value>(&h.room_json())
        .unwrap()["seats"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["unpluggedMs"].as_u64())
        .collect();
    assert_eq!(
        unplugged.iter().filter(|u| u.is_some()).count(),
        1,
        "only the unplugged pad: {unplugged:?}"
    );
    let held_for = unplugged.iter().flatten().next().copied().unwrap();
    assert!(
        (2_700..=2_900).contains(&held_for),
        "unplugged for about 2.8 s: {held_for}"
    );
    let at = autopiloted_at.expect("the unplugged pad's car went to the autopilot");
    assert!(
        at > ms(2_000) + ms(DROPOUT_MS) - 6 && at <= ms(2_000) + ms(DROPOUT_MS) + 2,
        "after DROPOUT_MS: tick {at}"
    );
    assert!(!h.sim().has_autopilot(CarId(0)), "only its seat");
    while h.tick() < ms(5_500) {
        h.step_one();
    }
    let back = h
        .sim()
        .has_autopilot(CarId(1))
        .then(|| h.sim().autopilot_state(CarId(1)).map(|a| a.mode));
    assert!(
        matches!(back, None | Some(Some(jj_sim::autopilot::Mode::Handback))),
        "fresh input took it back: {back:?}"
    );
    assert!(
        serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap()["seats"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["unpluggedMs"].is_null()),
        "plugged again: nothing is unplugged"
    );
}

#[test]
fn a_host_pad_identifies_sits_out_leaves_and_joins_again_as_a_new_seat() {
    // P1-C05: Identify fires for that seat only (an event for the renderer's Cooee flash); the drawer's Sit out
    // toggles at a tick boundary; the hold chord leaves (the seat stays, Left, with its standings), and after letting
    // go the pad's next press is a new player with a new seat.
    let mut h = driving_host();
    let ms = |t: u64| t * u64::from(TICK_HZ) / 1000;
    h.schedule(0, &pad(4, [0, 20_000], 0)).unwrap();
    h.schedule(0, &pad(9, [0, 20_000], 0)).unwrap();
    // Past the seat reducer's Identify limit (joining auto-flashes).
    h.schedule(ms(3_500), &pad(4, [0, 0], LOCAL_IDENTIFY))
        .unwrap();
    h.schedule(ms(3_600), &pad(4, [0, 0], 0)).unwrap();
    h.schedule(ms(4_000), &pad(9, [0, 0], LOCAL_SIT_OUT))
        .unwrap();
    h.schedule(ms(4_100), &pad(9, [0, 0], 0)).unwrap();
    h.schedule(
        ms(5_000),
        &pad(4, [0, 0], LOCAL_IDENTIFY | LOCAL_READY | LOCAL_LEAVE),
    )
    .unwrap();
    // Still holding after leaving: nothing joins until it lets go.
    h.schedule(
        ms(5_100),
        &pad(4, [0, 0], LOCAL_IDENTIFY | LOCAL_READY | LOCAL_LEAVE),
    )
    .unwrap();
    h.schedule(ms(5_500), &pad(4, [0, 0], 0)).unwrap();
    h.schedule(ms(6_000), &pad(4, [0, 25_000], 0)).unwrap();
    let mut identified = Vec::new();
    let presence = |h: &Host, endpoint: &str| {
        h.seats
            .seats()
            .find(|s| s.endpoint.0 == endpoint)
            .map(|s| s.presence)
    };
    while h.tick() < ms(5_400) {
        h.step_one();
        while let Some(m) = h.next_message() {
            if let SimToMain::Events { batch } = m {
                identified.extend(batch.into_iter().filter_map(|e| match e {
                    SimEvent::Identify { seat } => Some(seat),
                    _ => None,
                }));
            }
        }
    }
    let seat_of = |h: &Host, endpoint: &str| {
        h.seats
            .seats()
            .find(|s| s.endpoint.0 == endpoint)
            .map(|s| s.id)
    };
    let (four, nine) = (
        seat_of(&h, "local:4").unwrap(),
        seat_of(&h, "local:9").unwrap(),
    );
    // Each seat auto-flashed on joining; then only pad 4's press flashed, and only its seat.
    assert_eq!(
        identified,
        vec![four, nine, four],
        "Identify for that seat only"
    );
    assert_eq!(
        presence(&h, "local:9"),
        Some(jj_session::seats::Presence::SittingOut),
        "Sit out from the drawer"
    );
    assert_eq!(
        presence(&h, "local:4"),
        Some(jj_session::seats::Presence::Left),
        "Leave at a tick boundary"
    );
    while h.tick() < ms(6_200) {
        h.step_one();
    }
    assert_eq!(
        presence(&h, "local:4"),
        Some(jj_session::seats::Presence::Left),
        "the old seat stays, standings kept"
    );
    assert_eq!(
        presence(&h, "local:4#2"),
        Some(jj_session::seats::Presence::Active),
        "a new seat for the next press"
    );
    assert_eq!(h.seats.seats().count(), 3);
}

#[test]
fn a_controllers_utilities_apply_once_and_reach_main_as_events_and_a_cone_in_the_snapshot() {
    // P1-S08 through the real host path: a phone sends its ACTION up/down entries as `Action` (resent on the reliable
    // channel, applied once per id); a host pad's flick up is detected by the host's own source machine. Accepted
    // utilities reach main as `Oi` / `ConeDropped`, and the cone is a debris record of kind 1 in the snapshot.
    let mut h = driving_host();
    let hello = ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("phone".into()),
        resume: None,
    };
    let claim = ControllerCmd::Claim {
        request: RequestId(1),
        name: "Ava".into(),
    };
    h.schedule(0, &net("phone", Channel::Cmd, hello.encode()))
        .unwrap();
    h.schedule(0, &net("phone", Channel::Cmd, claim.encode()))
        .unwrap();
    let action = |id: u32, kind| ControllerCmd::Action {
        action: jj_types::ActionId(id),
        source: SourceHandle(1),
        kind,
        round: jj_types::RoundId(0),
        life: jj_types::LifeId(0),
        at_source_seq: 1,
    };
    let rear = action(9, jj_protocol::cmd::ActionKind::UtilityRear);
    let up = action(10, jj_protocol::cmd::ActionKind::UtilityForward);
    for t in [30, 31, 33] {
        h.schedule(t, &net("phone", Channel::Cmd, rear.encode()))
            .unwrap();
    }
    h.schedule(40, &net("phone", Channel::Cmd, up.encode()))
        .unwrap();
    // A pad (local source 5): ACTION up for 0.1 s, then neutral.
    let pad = |action_y: i16| {
        MainToSim::LocalSource {
            source: LocalSourceId(5),
            axes: [0, 0, 0, action_y],
            buttons: 0,
            seq: 0,
        }
        .encode()
    };
    for t in (0..120u64).step_by(2) {
        let y = if (50..62).contains(&t) { 32_767 } else { 0 };
        h.schedule(t, &pad(y)).unwrap();
    }
    let mut events = Vec::new();
    while h.tick() < 120 {
        h.step_one();
        while let Some(m) = h.next_message() {
            if let SimToMain::Events { batch } = m {
                events.extend(batch);
            }
        }
    }
    let utilities: Vec<(u32, jj_sim::UtilityKind)> = h
        .sim()
        .journal()
        .setup
        .iter()
        .filter_map(|(_, s)| match s {
            jj_sim::journal::Setup::Utility { car, kind } => Some((*car, *kind)),
            _ => None,
        })
        .collect();
    assert_eq!(
        utilities,
        vec![
            (0, jj_sim::UtilityKind::Rear),
            (0, jj_sim::UtilityKind::Forward),
            (1, jj_sim::UtilityKind::Forward)
        ],
        "each action id applied once, the pad's flick once"
    );
    let cones: Vec<_> = events
        .iter()
        .filter(|e| matches!(e, SimEvent::ConeDropped { .. }))
        .collect();
    let ois = events
        .iter()
        .filter(|e| matches!(e, SimEvent::Oi { .. }))
        .count();
    assert_eq!(cones.len(), 1, "one cone reached main: {events:?}");
    assert_eq!(
        ois, 2,
        "the phone's and the pad's OI! reached main: {events:?}"
    );
    let SimEvent::ConeDropped { debris, .. } = *cones[0] else {
        unreachable!()
    };
    let mut buf = vec![0u8; h.snapshot_size()];
    assert!(h.write_snapshot(&mut buf) > 0);
    let cars = h.sim().cars().count();
    let at = SNAPSHOT_HEADER + SNAPSHOT_CAR * cars + SNAPSHOT_DEBRIS * debris as usize + 28;
    assert_eq!(
        u32::from_le_bytes(buf[at..at + 4].try_into().unwrap()),
        1,
        "the cone's debris record says cone"
    );
}

#[test]
fn item_inventory_events_and_use_refusals_follow_only_their_hub_source() {
    use jj_protocol::cmd::ActionOutcome;
    use jj_protocol::items::{Inventory, ItemEventKind, ItemId};
    let mut h = Host::new(&init()).unwrap();
    let send = |h: &mut Host, cmd: ControllerCmd| {
        h.handle(&net("hub-items", Channel::Cmd, cmd.encode()))
            .unwrap();
    };
    let wrapped = |source, cmd| ControllerCmd::ForSource {
        source: SourceHandle(source),
        cmd: Box::new(cmd),
    };
    send(
        &mut h,
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("hub-items".into()),
            resume: None,
        },
    );
    for source in [7, 9] {
        send(
            &mut h,
            wrapped(
                source,
                ControllerCmd::Claim {
                    request: RequestId(source.into()),
                    name: format!("Pad {source}"),
                },
            ),
        );
    }
    h.step_one();
    for source in [7, 9] {
        send(&mut h, wrapped(source, ControllerCmd::Ready { on: true }));
    }
    for _ in 0..1200 {
        h.step_one();
        if h.phase() == jj_session::director::Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    for _ in 0..240 {
        h.step_one();
    }
    let seat = h
        .seats
        .seats()
        .find(|s| s.source == SourceHandle(7))
        .unwrap()
        .id;
    let car = h.inputs[&seat].car.unwrap();
    assert!(!h.sim.is_protected(car));
    while h.next_message().is_some() {}
    h.sim.pickup_item(car, seat, ItemId::Boomerang).unwrap();
    h.sim.pickup_item(car, seat, ItemId::Sanga).unwrap();
    assert_eq!(
        h.sim.pickup_item(car, seat, ItemId::Boomerang),
        Err(jj_sim::items::PickupRefusal::Full)
    );
    h.step_one();
    let drain = |h: &mut Host| {
        let mut cmds = Vec::new();
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                channel: Channel::Cmd,
                bytes,
                endpoint,
            } = m
                && let Ok(HostCmd::ForSource { source, cmd }) = HostCmd::decode(&bytes)
            {
                assert_eq!(endpoint.0, "hub-items");
                cmds.push((source, *cmd));
            }
        }
        cmds
    };
    let picked = drain(&mut h);
    let held = Inventory {
        front: Some(ItemId::Boomerang),
        back: Some(ItemId::Sanga),
    };
    assert!(
        picked
            .iter()
            .any(|(source, cmd)| *source == SourceHandle(7) && *cmd == HostCmd::Inventory(held))
    );
    let events = picked
        .iter()
        .filter_map(|(source, cmd)| match cmd {
            HostCmd::ItemEvent(e) => {
                assert_eq!(*source, SourceHandle(7));
                assert_eq!(e.owner, seat);
                Some(*e)
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(
        events.len(),
        2,
        "a refused third box creates no pickup event"
    );
    assert_eq!(
        (events[0].item, events[1].item),
        (ItemId::Boomerang, ItemId::Sanga)
    );
    assert!(events.iter().all(|e| e.kind == ItemEventKind::Picked));
    let action = wrapped(
        7,
        ControllerCmd::Action {
            action: ActionId(50),
            source: SourceHandle(7),
            kind: ActionKind::UtilityRear,
            round: jj_types::RoundId(0),
            life: jj_types::LifeId(0),
            at_source_seq: 1,
        },
    );
    send(&mut h, action.clone());
    h.step_one();
    // P1-W02a: the boomerang has its projectile now, so the rear flick throws it (it used to be refused as unavailable).
    let thrown = drain(&mut h);
    assert!(
        thrown.iter().any(|(source, cmd)| *source == SourceHandle(7)
            && matches!(
                cmd,
                HostCmd::ActionResult {
                    action: ActionId(50),
                    outcome: ActionOutcome::Applied { .. },
                }
            )),
        "the throw's result goes to its own hub source: {thrown:?}"
    );
    let after = Inventory {
        front: Some(ItemId::Sanga),
        back: None,
    };
    assert_eq!(h.inventory_for(seat), after);
    assert_eq!(h.sim.boomerangs().len(), 1, "one boomerang in the air");
    assert!(
        h.sim.utility_events().is_empty(),
        "no cone is substituted for the held item"
    );
    send(&mut h, action);
    h.step_one();
    assert_eq!(
        h.sim.boomerangs().len(),
        1,
        "resent action is not applied twice"
    );
    assert_eq!(h.inventory_for(seat), after);
    // The sanga is still queued: the round end has to clear it.
    assert!(h.sim.end_race_now());
    h.step_one();
    assert!(
        drain(&mut h)
            .iter()
            .any(|(source, cmd)| *source == SourceHandle(7)
                && *cmd == HostCmd::Inventory(Inventory::default()))
    );
}

#[test]
fn a_reloaded_controller_says_hello_again_and_gets_its_seat_back() {
    // P1-C03/G04: a reload or a rebuilt link is a new connection, so its Hello must be answered with the same seat.
    let hello = || {
        net(
            "phone",
            Channel::Cmd,
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId("phone".into()),
                resume: Some("secret".into()),
            }
            .encode(),
        )
    };
    let claim = net(
        "phone",
        Channel::Cmd,
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        }
        .encode(),
    );
    let mut h = driving_host();
    h.schedule(0, &hello()).unwrap();
    h.schedule(0, &claim).unwrap();
    h.schedule(60, &hello()).unwrap();
    h.stop_at(120);
    let mut now = 0;
    let mut welcomes = Vec::new();
    while h.tick() < 120 {
        h.advance(now);
        now += 16_667;
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                channel: Channel::Cmd,
                bytes,
                ..
            } = m
                && let Ok(HostCmd::Welcome { seat, number, .. }) = HostCmd::decode(&bytes)
            {
                welcomes.push((seat, number));
            }
        }
    }
    assert_eq!(
        welcomes.len(),
        2,
        "a Welcome for the claim and one for the reload: {welcomes:?}"
    );
    assert_eq!(welcomes[0], welcomes[1], "the same seat and number");
}

/// P1-G01: the party loop runs itself. Four controllers claim in the real Lobby (no cars, R110), all Ready, the
/// Countdown puts them on the grid, a 1-lap race runs (the autopilot drives every car), results commit, Intermission
/// runs out and the next round starts with no host input.
#[test]
fn four_controllers_play_two_rounds_hands_off_and_the_lobby_has_no_cars() {
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetLaps { laps: 1 })).unwrap();
    let phones = ["p1", "p2", "p3", "p4"];
    for (k, p) in phones.iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
    }
    let mut now = 0u64;
    let step = |h: &mut Host, ticks: u64, now: &mut u64| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    step(&mut h, 120, &mut now);
    assert_eq!(h.phase(), jj_session::director::Phase::Lobby);
    assert_eq!(
        h.sim.cars().count(),
        0,
        "the Lobby has no driving cars (R110)"
    );
    assert!(h.room_json().contains("\"seats\""));
    for p in phones {
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    let mut rounds_started = 0;
    let mut results = 0;
    let mut last_phase = h.phase();
    let mut autopiloted = false;
    for _ in 0..(120 * 600) {
        step(&mut h, 1, &mut now);
        let phase = h.phase();
        if phase != last_phase {
            if phase == jj_session::director::Phase::Running {
                rounds_started += 1;
                autopiloted = false;
            }
            if phase == jj_session::director::Phase::Intermission {
                results += 1;
            }
            if phase == jj_session::director::Phase::Countdown {
                assert_eq!(
                    h.sim.cars().count(),
                    4,
                    "the Countdown puts the cohort on the grid"
                );
            }
            last_phase = phase;
        }
        if phase == jj_session::director::Phase::Running && !autopiloted {
            for c in 0..h.sim.cars().count() {
                h.sim.set_autopilot(CarId(c as u32), true);
            }
            autopiloted = true;
        }
        if rounds_started == 2 {
            break;
        }
    }
    assert_eq!(results, 1, "round 1 finished and committed its results");
    assert_eq!(
        rounds_started, 2,
        "round 2 started on its own after Intermission"
    );
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(room["standings"].as_array().unwrap().len(), 4);
    assert_eq!(room["results"].as_array().unwrap().len(), 4);
}

/// P1-G06: the lobby's mode choice runs a derby round end to end. Four controllers claim, the host picks Derby with a
/// 30 s round and a 10 s Intermission; the Countdown puts them in an arena (a bowl, not the course), GO starts the derby
/// on game time, two cars ram (points), the director ends the round at the limit, the results rank by raw points, and
/// after the Intermission the next round (still a derby) starts on its own. Then Race again runs a race.
#[test]
fn a_derby_round_runs_to_results_on_game_time_and_the_next_starts_on_its_own() {
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetMode { derby: true })).unwrap();
    h.handle(&ui(UiCommand::SetDerbyLength { ms: 30_000 }))
        .unwrap();
    h.handle(&ui(UiCommand::SetIntermission { ms: 10_000 }))
        .unwrap();
    let phones = ["p1", "p2", "p3", "p4"];
    for (k, p) in phones.iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    let mut now = 0u64;
    let mut step = |h: &mut Host, ticks: u64| {
        for _ in 0..ticks {
            h.advance(now);
            now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    let mut guard = 0;
    while h.phase() != jj_session::director::Phase::Running {
        step(&mut h, 30);
        guard += 1;
        assert!(guard < 1200, "the derby starts on its own");
    }
    assert!(
        h.map
            .map
            .features
            .iter()
            .any(|f| f.kind == jj_map::model::FeatureKind::Bowl),
        "a derby round is in an arena"
    );
    assert!(h.sim.derby().is_some(), "GO starts the derby, not a race");
    assert!(h.sim.race().started_at.is_none());
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(room["mode"], "derby");
    // Two cars ram: car 1 drives flat out into car 0, parked across its path, once spawn protection is over.
    step(&mut h, 2 * 120);
    let target = h.sim.car_state(CarId(0)).unwrap().position;
    let from = h.sim.car_state(CarId(1)).unwrap().position;
    let (dx, dz) = (target[0] - from[0], target[2] - from[2]);
    let d = dx.hypot(dz);
    let heading = dx.atan2(dz);
    h.sim.place_car(
        CarId(1),
        jj_sim::SpawnPose {
            x: target[0] - dx / d * 12.0,
            y: target[1] + 0.3,
            z: target[2] - dz / d * 12.0,
            heading,
        },
        0.0,
        [dx / d * 20.0, 0.0, dz / d * 20.0],
    );
    step(&mut h, 120);
    let points = h.sim.derby().unwrap().points(1);
    assert!(points > 0.0, "the ram scores: {points}");
    let mut results = 0;
    let mut started = 1;
    let mut last = h.phase();
    for _ in 0..(120 * 120) {
        step(&mut h, 1);
        let phase = h.phase();
        if phase != last {
            if phase == jj_session::director::Phase::Intermission {
                results += 1;
                let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
                let rows = room["results"].as_array().unwrap();
                assert_eq!(rows.len(), 4, "every seat is in the results: {room}");
                assert_eq!(
                    rows[0]["number"], room["seats"][1]["number"],
                    "the rammer ranks first: {rows:?}"
                );
                assert!(
                    rows.iter().all(|r| r["timeMs"].is_null()),
                    "a derby has no times"
                );
            }
            if phase == jj_session::director::Phase::Running {
                started += 1;
            }
            last = phase;
        }
        if started == 2 {
            break;
        }
    }
    assert_eq!(
        results, 1,
        "the derby ended at its 30 s limit and committed"
    );
    assert_eq!(
        started, 2,
        "the next round started on its own after the Intermission"
    );
    assert!(h.sim.derby().is_some(), "the next round is a derby too");
    // Race again from the next round: switched mid-derby, it applies when this derby ends.
    h.handle(&ui(UiCommand::SetMode { derby: false })).unwrap();
    assert!(h.sim.derby().is_some(), "the derby on now carries on");
    let mut guard = 0;
    while !(h.phase() == jj_session::director::Phase::Running && h.sim.race().started_at.is_some())
    {
        step(&mut h, 30);
        guard += 1;
        assert!(guard < 4000, "a race round follows: {:?}", h.phase());
    }
    assert!(h.sim.derby().is_none(), "Race runs a race");
}

/// P1-G01 (R90 "settable"): the race can be finished on demand. A running 99-lap round with four racers plus
/// `end_race_now` (what the test surface's `finishRace` calls) freezes the result as the finish window closing would:
/// the race rules emit RaceOver, the director goes Running -> Finalising -> Intermission the normal way, and the standings
/// hold every racer.
#[test]
fn finishing_the_race_on_demand_gives_intermission_with_standings_for_every_racer() {
    let mut h = Host::new(&init()).unwrap();
    h.handle(
        &MainToSim::Ui {
            command: CommandId(1),
            ui: UiCommand::SetLaps { laps: 99 },
        }
        .encode(),
    )
    .unwrap();
    for (k, p) in ["p1", "p2", "p3", "p4"].iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    let mut now = 0u64;
    // br-nfs9: the four phones send their sticks at rest at 20 Hz, as real ones do; nobody's link is dead.
    let mut frame = 0u16;
    let mut step = |h: &mut Host, ticks: u64| {
        for _ in 0..ticks {
            if frame.is_multiple_of(6) {
                neutral_refresh(h, &["p1", "p2", "p3", "p4"], frame / 6);
            }
            frame = frame.wrapping_add(1);
            h.advance(now);
            now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    let mut guard = 0;
    while h.phase() != jj_session::director::Phase::Running {
        step(&mut h, 60);
        guard += 1;
        assert!(guard < 600, "the round starts on its own");
    }
    for c in 0..h.sim.cars().count() {
        h.sim.set_autopilot(CarId(c as u32), true);
    }
    step(&mut h, 600);
    assert_eq!(
        h.phase(),
        jj_session::director::Phase::Running,
        "99 laps are far off"
    );
    assert!(h.sim.race().over.is_none());
    assert!(h.sim.end_race_now(), "a running race ends on demand");
    assert!(!h.sim.end_race_now(), "and only once");
    for _ in 0..200 {
        if h.phase() == jj_session::director::Phase::Intermission {
            break;
        }
        step(&mut h, 60);
    }
    assert_eq!(
        h.phase(),
        jj_session::director::Phase::Intermission,
        "RaceOver took the director through Finalising to Intermission"
    );
    assert_eq!(
        h.sim.race().over.map(|(_, why)| why),
        Some(jj_sim::race::RaceEnd::Window)
    );
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(
        room["results"].as_array().unwrap().len(),
        4,
        "every racer is placed"
    );
    assert_eq!(room["standings"].as_array().unwrap().len(), 4);
    // br-654o.2.2, br-654o.2.7: every row says its place among the players, the room's running total and an award from
    // the round. Nobody finished here (the race was ended on demand), so each is placed by progress, and the awards are
    // numbers the round recorded: every car drove, so the least a seat has is its top speed.
    let rows = room["results"].as_array().unwrap();
    let mut ranks: Vec<u64> = rows.iter().map(|r| r["rank"].as_u64().unwrap()).collect();
    ranks.sort_unstable();
    assert_eq!(ranks, vec![1, 2, 3, 4], "ranked among the players");
    for r in rows {
        assert_eq!(r["rank"], r["place"], "no bots: the two places agree");
        assert_eq!(
            r["total"], r["points"],
            "the first round's total is its points"
        );
        let award = &r["award"];
        assert!(award["kind"].is_string(), "an award for every seat: {r}");
        assert!(award["value"].as_u64().unwrap() > 0, "with its number: {r}");
    }
    assert!(
        rows.iter().any(|r| r["award"]["best"] == true),
        "someone holds a title"
    );
}

/// Owner playtest 1 (br-gw74.1): Identify answers every press after a round starts. Each round builds a new sim whose
/// tick restarts at 0; the seats keep their own clock, so a long Lobby doesn't freeze the Identify limit in the race.
#[test]
fn identify_answers_every_press_after_a_long_lobby_and_a_round_start() {
    let mut h = Host::new(&init()).unwrap();
    for (k, p) in ["p1", "p2"].iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
    }
    let mut now = 0u64;
    let mut flashes = 0usize;
    let mut step = |h: &mut Host, ticks: u64, flashes: &mut usize| {
        for _ in 0..ticks {
            h.advance(now);
            now += 8_334;
            while let Some(m) = h.next_message() {
                if let SimToMain::Events { batch } = m {
                    *flashes += batch
                        .iter()
                        .filter(|e| matches!(e, SimEvent::Identify { .. }))
                        .count();
                }
            }
        }
    };
    // A long Lobby (60 s): the sim ticks far ahead of where the round's new world will start.
    step(&mut h, 120 * 60, &mut flashes);
    for p in ["p1", "p2"] {
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    let mut guard = 0;
    while h.phase() != jj_session::director::Phase::Running {
        step(&mut h, 60, &mut flashes);
        guard += 1;
        assert!(guard < 600, "the round starts on its own");
    }
    step(&mut h, 240, &mut flashes);
    for press in 1..=3 {
        let before = flashes;
        h.handle(&net("p1", Channel::Cmd, ControllerCmd::Identify.encode()))
            .unwrap();
        step(&mut h, 30, &mut flashes);
        assert!(
            flashes > before,
            "press {press} in the race flashed (sim tick {})",
            h.tick()
        );
        step(&mut h, 2 * 120, &mut flashes); // 2 s between presses
    }
}

/// P1-M08a (host side): with main preparing maps, the director's request becomes a `PrepareRequested` event with the
/// session seed plus the preparation id; a `MapReady` for another preparation is dropped and counted; the right one is
/// validated and the next Countdown builds the round on it.
#[test]
fn a_prepared_map_is_validated_and_raced_and_a_stale_one_is_dropped() {
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::PrepareMaps { on: true })).unwrap();
    let hello = ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("p1".into()),
        resume: Some("s".into()),
    }
    .encode();
    h.handle(&net("p1", Channel::Cmd, hello)).unwrap();
    let claim = ControllerCmd::Claim {
        request: RequestId(1),
        name: "Ava".into(),
    }
    .encode();
    h.handle(&net("p1", Channel::Cmd, claim)).unwrap();
    let mut now = 0;
    let mut request = None;
    let pump = |h: &mut Host,
                ticks: u32,
                now: &mut u64,
                request: &mut Option<(jj_types::PreparationId, u64)>| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            while let Some(m) = h.next_message() {
                if let SimToMain::Events { batch } = m {
                    for e in batch {
                        if let SimEvent::PrepareRequested {
                            preparation, seed, ..
                        } = e
                        {
                            *request = Some((preparation, seed));
                        }
                    }
                }
            }
        }
    };
    pump(&mut h, 30, &mut now, &mut request);
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    pump(&mut h, 30, &mut now, &mut request);
    let (preparation, seed) = request.expect("the start asked main to prepare a map");
    assert_eq!(
        seed,
        3 + u64::from(preparation.0),
        "session seed + preparation id"
    );
    assert_eq!(h.phase(), jj_session::director::Phase::Preparing);

    let generated = jj_procgen::prepare(seed, &[jj_map::Biome::OutbackDirt]);
    let bytes = jj_map::canonical_bytes(&generated.map);
    let stale = jj_types::PreparationId(preparation.0 + 7);
    h.handle(
        &MainToSim::MapReady {
            preparation: stale,
            map_bytes: bytes.clone(),
        }
        .encode(),
    )
    .unwrap();
    pump(&mut h, 5, &mut now, &mut request);
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(room["preparation"]["staleDropped"], 1);
    assert_eq!(
        h.phase(),
        jj_session::director::Phase::Preparing,
        "a stale map never commits"
    );

    h.handle(
        &MainToSim::MapReady {
            preparation,
            map_bytes: bytes,
        }
        .encode(),
    )
    .unwrap();
    pump(&mut h, 60, &mut now, &mut request);
    assert!(
        matches!(
            h.phase(),
            jj_session::director::Phase::Countdown | jj_session::director::Phase::Running
        ),
        "{:?}",
        h.phase()
    );
    assert_eq!(
        h.map.hash,
        jj_map::load_canonical(
            &jj_map::canonical_bytes(&generated.map),
            &jj_procgen::registry()
        )
        .unwrap()
        .hash
    );
    assert_eq!(h.sim.cars().count(), 1);
}

/// P1-G03: idle and menu handoffs, on top of the dropout rule. A racing controller that keeps sending neutral input
/// gets the takeover cue at 15 s and the autopilot at 18 s; its next deliberate input takes the car back. Opening the
/// menu hands the car over at once; the first deliberate input after closing it takes it back.
#[test]
fn an_idle_racer_gets_the_cue_then_the_autopilot_and_a_menu_hands_over() {
    let mut h = Host::new(&init()).unwrap();
    let hello = ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("p1".into()),
        resume: Some("s".into()),
    }
    .encode();
    h.handle(&net("p1", Channel::Cmd, hello)).unwrap();
    let claim = ControllerCmd::Claim {
        request: RequestId(1),
        name: "Ava".into(),
    }
    .encode();
    h.handle(&net("p1", Channel::Cmd, claim)).unwrap();
    h.handle(&net(
        "p1",
        Channel::Cmd,
        ControllerCmd::Ready { on: true }.encode(),
    ))
    .unwrap();
    let src = SourceHandle(1);
    let mut now = 0u64;
    let mut seq = 0u16;
    // (TV events, phone messages) of the idle cue.
    let mut cues = [0u32; 2];
    // Steps `ms` of host time sending `drive` every 50 ms (fresh, so never a dropout).
    let run = |h: &mut Host,
               ms: u64,
               drive: [i16; 2],
               now: &mut u64,
               seq: &mut u16,
               cues: &mut [u32; 2]| {
        let end = *now + ms * 1000;
        while *now < end {
            if (*now / 8_334).is_multiple_of(6) {
                *seq = seq.wrapping_add(1);
                h.handle(&net("p1", Channel::State, record(src, *seq, drive)))
                    .unwrap();
            }
            h.advance(*now);
            *now += 8_334;
            while let Some(m) = h.next_message() {
                match m {
                    SimToMain::Events { batch } => {
                        cues[0] += batch
                            .iter()
                            .filter(|e| matches!(e, SimEvent::IdleCue { .. }))
                            .count() as u32;
                    }
                    SimToMain::Outbound {
                        channel: Channel::Cmd,
                        bytes,
                        ..
                    } => {
                        if let Ok(HostCmd::IdleCue { autopilot_in_ms }) = HostCmd::decode(&bytes) {
                            assert_eq!(autopilot_in_ms, IDLE_CUE_MS as u32);
                            cues[1] += 1;
                        }
                    }
                    _ => {}
                }
            }
        }
    };
    // A menu open on the grid (the newcomer's tutorial) and closed before GO hands nothing over.
    h.handle(&net(
        "p1",
        Channel::Cmd,
        ControllerCmd::Menu { open: true }.encode(),
    ))
    .unwrap();
    run(&mut h, 1_000, [0, 0], &mut now, &mut seq, &mut cues);
    h.handle(&net(
        "p1",
        Channel::Cmd,
        ControllerCmd::Menu { open: false }.encode(),
    ))
    .unwrap();
    run(&mut h, 3_000, [0, 0], &mut now, &mut seq, &mut cues);
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    assert!(
        !h.sim.has_autopilot(CarId(0)),
        "a menu closed before GO hands nothing over"
    );
    let car = CarId(0);
    run(&mut h, 2_000, [0, 32_767], &mut now, &mut seq, &mut cues);
    assert!(!h.sim.has_autopilot(car), "driving: the player has the car");
    run(&mut h, 14_000, [0, 0], &mut now, &mut seq, &mut cues);
    assert_eq!(
        (cues, h.sim.has_autopilot(car)),
        ([0, 0], false),
        "under 15 s idle: nothing yet"
    );
    run(&mut h, 2_000, [0, 0], &mut now, &mut seq, &mut cues);
    assert_eq!(
        (cues, h.sim.has_autopilot(car)),
        ([1, 1], false),
        "15 s idle: the cue on the TV and the phone, not yet the autopilot"
    );
    run(&mut h, 3_000, [0, 0], &mut now, &mut seq, &mut cues);
    assert!(h.sim.has_autopilot(car), "18 s idle: the autopilot drives");
    run(&mut h, 500, [0, 32_767], &mut now, &mut seq, &mut cues);
    assert!(
        !h.sim.has_autopilot(car),
        "a deliberate input takes it back"
    );

    h.handle(&net(
        "p1",
        Channel::Cmd,
        ControllerCmd::Menu { open: true }.encode(),
    ))
    .unwrap();
    run(&mut h, 200, [0, 32_767], &mut now, &mut seq, &mut cues);
    assert!(
        h.sim.has_autopilot(car),
        "an open menu hands the car to the autopilot"
    );
    h.handle(&net(
        "p1",
        Channel::Cmd,
        ControllerCmd::Menu { open: false }.encode(),
    ))
    .unwrap();
    run(&mut h, 200, [0, 0], &mut now, &mut seq, &mut cues);
    assert!(
        h.sim.has_autopilot(car),
        "closing the menu alone doesn't take it back"
    );
    run(&mut h, 300, [0, 32_767], &mut now, &mut seq, &mut cues);
    assert!(
        !h.sim.has_autopilot(car),
        "the first deliberate input after closing does"
    );
}

/// P1-G02: churn at 32 synthetic controllers (a sample, not a limit). They join in the Lobby and race; mid-race 8 leave,
/// 4 sit out and 6 more drop in, each with a car on its next tick; the room never lists a seat that left (no phantoms)
/// and nobody is refused.
#[test]
fn thirty_two_controllers_churn_through_every_phase_with_no_phantom_seats() {
    let mut h = Host::new(&init()).unwrap();
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let names = |h: &Host| -> Vec<String> {
        room(h)["seats"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["name"].as_str().unwrap().to_string())
            .collect()
    };
    let join = |h: &mut Host, p: &str| {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId(p.into()),
            resume: Some(format!("s-{p}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: p.to_uppercase(),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
    };
    let cmd = |h: &mut Host, p: &str, c: ControllerCmd| {
        h.handle(&net(p, Channel::Cmd, c.encode())).unwrap()
    };
    let mut now = 0u64;
    let step = |h: &mut Host, ticks: u64, now: &mut u64| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    let first: Vec<String> = (0..32).map(|k| format!("p{k}")).collect();
    for p in &first {
        join(&mut h, p);
    }
    step(&mut h, 12, &mut now);
    assert_eq!(names(&h).len(), 32, "32 in the Lobby, nobody refused");
    for p in &first {
        cmd(&mut h, p, ControllerCmd::Ready { on: true });
    }
    step(&mut h, 2, &mut now);
    assert_eq!(h.phase(), jj_session::director::Phase::Countdown);
    // A joiner in the Countdown takes the next grid slot.
    join(&mut h, "c0");
    step(&mut h, 2, &mut now);
    assert!(
        !room(&h)["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == "C0")
            .unwrap()["car"]
            .is_null(),
        "a Countdown joiner is on the grid"
    );
    for _ in 0..(120 * 10) {
        step(&mut h, 1, &mut now);
        if h.phase() == jj_session::director::Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    assert_eq!(h.sim.cars().count(), 33, "the grid holds all 33");
    step(&mut h, 240, &mut now);

    // Mid-race churn: 8 leave, 4 sit out, 6 drop in.
    for p in &first[..8] {
        cmd(&mut h, p, ControllerCmd::Leave);
    }
    for p in &first[8..12] {
        cmd(&mut h, p, ControllerCmd::SitOut);
    }
    let late: Vec<String> = (0..6).map(|k| format!("q{k}")).collect();
    for p in &late {
        join(&mut h, p);
    }
    step(&mut h, 2, &mut now);
    let r = room(&h);
    let seats = r["seats"].as_array().unwrap();
    assert_eq!(
        seats.len(),
        33 - 8 + 6,
        "leavers are gone, newcomers are in: {}",
        seats.len()
    );
    for s in seats {
        let name = s["name"].as_str().unwrap();
        assert!(
            !first[..8].iter().any(|p| p.to_uppercase() == name),
            "{name} left: no phantom seat"
        );
        let sat_out = first[8..12].iter().any(|p| p.to_uppercase() == name);
        assert_eq!(
            s["presence"],
            if sat_out { "SittingOut" } else { "Active" },
            "{name}"
        );
        assert_eq!(
            s["car"].is_null(),
            sat_out,
            "{name}: a car unless sitting out (drop-in on the next tick)"
        );
    }
    step(&mut h, 120, &mut now);
    let late: Vec<SeatId> = h.round.late.clone();
    assert_eq!(late.len(), 6, "the six drop-ins race as late entrants");
    assert!(
        late.iter().all(|s| h.round.cohort.contains(s)),
        "and get standings rows"
    );
    // Intermission churn and kept standings are JN5's (12 controllers race to results through the real host page).
}

/// P1-G07: the host removes a player mid-race. That phone is told (HostCmd::Removed), the seat leaves at the next tick
/// boundary (gone from the room view, its standings row kept), the other seat races on, and the same phone joining
/// again is a new claim with a new number.
#[test]
fn the_host_removes_a_player_mid_race_and_a_rejoin_is_a_new_seat() {
    let mut h = Host::new(&init()).unwrap();
    let join = |h: &mut Host, p: &str, k: u32| {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId(p.into()),
            resume: Some(format!("s-{p}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(k),
            name: p.to_uppercase(),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
    };
    let mut now = 0u64;
    let mut removed_to = Vec::new();
    let step = |h: &mut Host, ticks: u64, now: &mut u64, removed_to: &mut Vec<String>| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            while let Some(m) = h.next_message() {
                if let SimToMain::Outbound {
                    endpoint,
                    channel: Channel::Cmd,
                    bytes,
                } = m
                    && let Ok(HostCmd::Removed) = HostCmd::decode(&bytes)
                {
                    removed_to.push(endpoint.0);
                }
            }
        }
    };
    join(&mut h, "pa", 1);
    join(&mut h, "pb", 2);
    for p in ["pa", "pb"] {
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    for _ in 0..(120 * 10) {
        step(&mut h, 1, &mut now, &mut removed_to);
        if h.phase() == jj_session::director::Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let seat_b = room(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "PB")
        .unwrap()["seat"]
        .as_u64()
        .unwrap() as u32;
    // PB's car loses its bumper before the removal: the part is debris, a dynamic body of the world.
    let car_b = room(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "PB")
        .unwrap()["car"]
        .as_u64()
        .unwrap() as u32;
    // PB's seat is a silent one: the autopilot drives its car.
    h.sim.set_autopilot(CarId(car_b), true);
    step(&mut h, 60, &mut now, &mut removed_to);
    assert!(
        h.sim.applied_input(CarId(car_b)).unwrap().throttle > 0,
        "the autopilot is driving PB's car"
    );
    h.sim.set_part_health(CarId(car_b), 1, 0.0);
    step(&mut h, 10, &mut now, &mut removed_to);
    let b_debris = |h: &Host| -> Vec<usize> {
        (0..h.sim.prop_kinds().len())
            .filter(|&i| h.sim.debris_part(i).is_some_and(|(c, _)| c.0 == car_b))
            .collect()
    };
    let before = b_debris(&h);
    assert!(
        !before.is_empty(),
        "PB's bumper is debris before the removal"
    );
    h.handle(
        &MainToSim::Ui {
            command: CommandId(9),
            ui: UiCommand::RemoveSeat {
                seat: jj_types::SeatId(seat_b),
            },
        }
        .encode(),
    )
    .unwrap();
    step(&mut h, 3, &mut now, &mut removed_to);
    assert_eq!(
        removed_to,
        vec!["pb".to_string()],
        "only the removed phone is told"
    );
    let names: Vec<String> = room(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["name"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(names, vec!["PA".to_string()], "PB is gone, PA races on");
    // The withdrawn car stops: the autopilot doesn't keep it racing; its controls hand back to neutral over the autopilot's
    // quarter-second blend (no jolt), so a second later nothing drives it.
    step(&mut h, 40, &mut now, &mut removed_to);
    assert_eq!(
        h.sim.applied_input(CarId(car_b)).unwrap().throttle,
        0,
        "a removed car stops driving"
    );
    // Debris stays: the removed car's parts are still there, still dynamic bodies, nothing deleted, merged or frozen.
    let after = b_debris(&h);
    assert_eq!(after, before, "the removed car's debris stays in the world");
    assert!(
        after.iter().all(|&i| h.sim.debris_dynamic(i) == Some(true)),
        "and stays dynamic"
    );
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    // The same phone claims again: a new seat with a new number.
    let claim = ControllerCmd::Claim {
        request: RequestId(3),
        name: "PB".into(),
    }
    .encode();
    h.handle(&net("pb", Channel::Cmd, claim)).unwrap();
    step(&mut h, 3, &mut now, &mut removed_to);
    let back = room(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"].as_str().unwrap().starts_with("PB"))
        .cloned()
        .expect("PB is back (its name may carry a duplicate suffix)");
    assert_ne!(
        back["seat"].as_u64().unwrap() as u32,
        seat_b,
        "a new seat, not the removed one"
    );
}

/// P1-R07c: pausing is how a host lets someone join mid-race. A phone's Hello and Claim made while the race is paused are
/// welcomed and seated on the host's clock with the sim frozen (no tick, no car, the race still Running and still
/// paused); its car arrives through the late-join placement on the first tick after Resume, with a standings row. A
/// Ready sent in the pause waits for the resumed tick (it moves the round director).
#[test]
fn a_claim_while_paused_is_welcomed_and_seated_and_places_at_resume() {
    let mut h = Host::new(&init()).unwrap();
    let send = |h: &mut Host, p: &str, cmd: ControllerCmd| {
        h.handle(&net(p, Channel::Cmd, cmd.encode())).unwrap()
    };
    let join = |h: &mut Host, p: &str, k: u32| {
        send(
            h,
            p,
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(p.into()),
                resume: Some(format!("s-{p}")),
            },
        );
        send(
            h,
            p,
            ControllerCmd::Claim {
                request: RequestId(k),
                name: p.to_uppercase(),
            },
        );
    };
    let mut now = 0u64;
    let mut welcomed = Vec::new();
    let step = |h: &mut Host, frames: u64, now: &mut u64, welcomed: &mut Vec<String>| {
        for _ in 0..frames {
            h.advance(*now);
            *now += 8_334;
            while let Some(m) = h.next_message() {
                if let SimToMain::Outbound {
                    endpoint,
                    channel: Channel::Cmd,
                    bytes,
                } = m
                    && let Ok(HostCmd::Welcome { .. }) = HostCmd::decode(&bytes)
                {
                    welcomed.push(endpoint.0);
                }
            }
        }
    };
    let pause = |h: &mut Host, on: bool| {
        h.handle(
            &MainToSim::Ui {
                command: CommandId(7),
                ui: UiCommand::Pause { on },
            }
            .encode(),
        )
        .unwrap();
    };
    join(&mut h, "pa", 1);
    join(&mut h, "pb", 2);
    for p in ["pa", "pb"] {
        send(&mut h, p, ControllerCmd::Ready { on: true });
    }
    for _ in 0..(120 * 10) {
        step(&mut h, 1, &mut now, &mut welcomed);
        if h.phase() == jj_session::director::Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    step(&mut h, 60, &mut now, &mut welcomed);
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let seat_of = |h: &Host, name: &str| {
        room(h)["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == name)
            .cloned()
    };

    // The host pauses; a third phone scans the QR and claims.
    pause(&mut h, true);
    step(&mut h, 2, &mut now, &mut welcomed);
    let frozen = h.tick();
    let hash = h.state_hash();
    join(&mut h, "pc", 3);
    send(&mut h, "pc", ControllerCmd::Ready { on: true });
    step(&mut h, 60, &mut now, &mut welcomed);
    assert!(
        welcomed.contains(&"pc".to_string()),
        "the joiner is welcomed during the pause: {welcomed:?}"
    );
    let pc = seat_of(&h, "PC").expect("the joiner has a seat during the pause");
    assert!(pc["car"].is_null(), "no car while the race is frozen: {pc}");
    assert_eq!(h.tick(), frozen, "no tick ran");
    assert_eq!(h.state_hash(), hash, "the race state is untouched");
    assert_eq!(h.pause_mask(), Pause::Manual as u32, "still paused");
    assert_eq!(h.phase(), jj_session::director::Phase::Running);

    // Resume: after the countdown the first tick places the joiner as a late entrant.
    pause(&mut h, false);
    for _ in 0..(120 * 10) {
        step(&mut h, 1, &mut now, &mut welcomed);
        if h.tick() > frozen + 2 {
            break;
        }
    }
    assert!(h.tick() > frozen, "the race resumed");
    let pc = seat_of(&h, "PC").unwrap();
    assert!(
        !pc["car"].is_null(),
        "the joiner has a car after Resume: {pc}"
    );
    assert!(
        h.round
            .late
            .iter()
            .any(|s| s.0 == pc["seat"].as_u64().unwrap() as u32),
        "placed by the late-join rules (a late entrant)"
    );
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
}

#[test]
fn a_hidden_host_still_tells_the_phones_why_the_room_is_paused() {
    use jj_protocol::state::{HudUpdate, PauseReason};
    let mut h = driving_host();
    let phone = |c: ControllerCmd| net("phone", Channel::Cmd, c.encode());
    h.schedule(
        0,
        &phone(ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        }),
    )
    .unwrap();
    h.schedule(
        0,
        &phone(ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        }),
    )
    .unwrap();
    let mut now = 0;
    for _ in 0..240 {
        h.advance(now);
        now += 8_334;
    }
    while h.next_message().is_some() {}
    h.handle(
        &MainToSim::Lifecycle {
            visible: false,
            render_ok: true,
        }
        .encode(),
    )
    .unwrap();
    let frozen = h.tick();
    // One hidden second: no ticks, yet the phone hears HostHidden on its state channel, about ten times.
    let mut heard = 0;
    for _ in 0..100 {
        h.advance(now);
        now += 10 * MS;
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                channel: Channel::State,
                bytes,
                ..
            } = m
                && let Ok(u) = HudUpdate::decode(&bytes)
                && u.hud.pause == Some(PauseReason::HostHidden)
            {
                heard += 1;
            }
        }
    }
    assert_eq!(h.tick(), frozen, "no ticks while hidden");
    assert!(
        (8..=12).contains(&heard),
        "the pause reached the phone {heard} times in a second"
    );
}

#[test]
fn a_hello_for_another_protocol_is_answered_with_claim_rejected_build_and_no_seat() {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    let hello = |protocol: u16| {
        net(
            "old-phone",
            Channel::Cmd,
            ControllerCmd::Hello {
                protocol,
                build: BuildId("t".into()),
                endpoint: EndpointId("old-phone".into()),
                resume: None,
            }
            .encode(),
        )
    };
    h.handle(&hello(PROTOCOL_VERSION + 1)).unwrap();
    h.handle(&net(
        "old-phone",
        Channel::Cmd,
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        }
        .encode(),
    ))
    .unwrap();
    let mut rejected = 0;
    let mut welcomed = 0;
    let mut t = 0;
    for _ in 0..30 {
        h.advance(t);
        t += 16_667;
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                channel: Channel::Cmd,
                bytes,
                ..
            } = m
            {
                match HostCmd::decode(&bytes) {
                    Ok(HostCmd::ClaimRejected {
                        reason: jj_protocol::cmd::ClaimRejection::Build,
                    }) => rejected += 1,
                    Ok(HostCmd::Welcome { .. }) => welcomed += 1,
                    _ => {}
                }
            }
        }
    }
    assert_eq!(
        (rejected, welcomed),
        (1, 0),
        "told to update, never welcomed"
    );
    // The same phone built for this protocol joins as normal.
    h.handle(&hello(PROTOCOL_VERSION)).unwrap();
    h.handle(&net(
        "old-phone",
        Channel::Cmd,
        ControllerCmd::Claim {
            request: RequestId(2),
            name: "Ava".into(),
        }
        .encode(),
    ))
    .unwrap();
    let mut now = t;
    let mut joined = false;
    for _ in 0..60 {
        h.advance(now);
        now += 16_667;
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound { bytes, .. } = m
                && let Ok(HostCmd::Welcome { .. }) = HostCmd::decode(&bytes)
            {
                joined = true;
            }
        }
    }
    assert!(joined, "a controller on the right protocol is welcomed");
}

#[test]
fn a_pick_reaches_the_room_view_and_a_bad_id_does_not() {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    let phone = |c: ControllerCmd| net("phone", Channel::Cmd, c.encode());
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&phone(c)).unwrap();
    }
    let mut now = 0;
    let mut step = |h: &mut Host, n: usize| {
        for _ in 0..n {
            h.advance(now);
            now += 16_667;
        }
    };
    step(&mut h, 60);
    let seat = |h: &Host| -> serde_json::Value {
        let v: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
        v["seats"][0].clone()
    };
    assert_eq!(
        seat(&h)["vehicle"],
        serde_json::Value::Null,
        "nothing picked yet"
    );
    // The picker opens on a car: the TV says "choosing", with the car being looked at.
    h.handle(&phone(ControllerCmd::Pick {
        vehicle: "test-car-41".into(),
        open: true,
    }))
    .unwrap();
    step(&mut h, 10);
    assert_eq!(
        (seat(&h)["vehicle"].clone(), seat(&h)["choosing"].clone()),
        ("test-car-41".into(), true.into())
    );
    // Done: the pick stands and the picker is closed.
    h.handle(&phone(ControllerCmd::Pick {
        vehicle: "cruz-missile".into(),
        open: false,
    }))
    .unwrap();
    step(&mut h, 10);
    assert_eq!(
        (seat(&h)["vehicle"].clone(), seat(&h)["choosing"].clone()),
        ("cruz-missile".into(), false.into())
    );
    // Ids that aren't plain slugs, empty or too long change nothing.
    for bad in ["", "Cruz Missile", "<b>", &"a".repeat(33)] {
        h.handle(&phone(ControllerCmd::Pick {
            vehicle: bad.to_owned(),
            open: true,
        }))
        .unwrap();
    }
    step(&mut h, 10);
    assert_eq!(
        (seat(&h)["vehicle"].clone(), seat(&h)["choosing"].clone()),
        ("cruz-missile".into(), false.into())
    );
}

/// P1-C08: a hub is ONE endpoint with a seat per source. Thirty sources claim over the one connection (no cap), each is
/// welcomed under its own source wrapper, and Identify, Ready and Leave act on that source's seat only.
#[test]
fn a_hub_endpoint_claims_and_holds_a_seat_per_source_over_one_connection() {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    let hub = |c: ControllerCmd| net("hub", Channel::Cmd, c.encode());
    let for_source = |source: u16, c: ControllerCmd| {
        hub(ControllerCmd::ForSource {
            source: SourceHandle(source),
            cmd: Box::new(c),
        })
    };
    h.handle(&hub(ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("hub".into()),
        resume: None,
    }))
    .unwrap();
    for src in 2..=31u16 {
        h.handle(&for_source(
            src,
            ControllerCmd::Claim {
                request: RequestId(1),
                name: format!("Pad {src}"),
            },
        ))
        .unwrap();
    }
    let mut now = 0;
    let mut welcomes: Vec<(u16, SeatId)> = Vec::new();
    let mut identified = Vec::new();
    let mut pump = |h: &mut Host,
                    n: usize,
                    welcomes: &mut Vec<(u16, SeatId)>,
                    identified: &mut Vec<SeatId>| {
        for _ in 0..n {
            h.advance(now);
            now += 16_667;
            while let Some(m) = h.next_message() {
                match m {
                    SimToMain::Outbound {
                        channel: Channel::Cmd,
                        bytes,
                        ..
                    } => {
                        if let Ok(HostCmd::ForSource { source, cmd }) = HostCmd::decode(&bytes)
                            && let HostCmd::Welcome {
                                seat, source: s, ..
                            } = *cmd
                        {
                            assert_eq!(
                                source, s,
                                "a source's welcome comes back under that source"
                            );
                            welcomes.push((source.0, seat));
                        }
                    }
                    SimToMain::Events { batch } => {
                        identified.extend(batch.into_iter().filter_map(|e| match e {
                            SimEvent::Identify { seat } => Some(seat),
                            _ => None,
                        }))
                    }
                    _ => {}
                }
            }
        }
    };
    pump(&mut h, 60, &mut welcomes, &mut identified);
    let seats: BTreeSet<SeatId> = welcomes.iter().map(|w| w.1).collect();
    assert_eq!(
        (welcomes.len(), seats.len()),
        (30, 30),
        "a seat per source, each welcomed once"
    );
    let view = |h: &Host| -> serde_json::Value { serde_json::from_str(&h.room_json()).unwrap() };
    assert_eq!(view(&h)["seats"].as_array().unwrap().len(), 30);
    let seat_of = |src: u16| welcomes.iter().find(|w| w.0 == src).unwrap().1;
    // Ready from one source readies that seat only.
    h.handle(&for_source(7, ControllerCmd::Ready { on: true }))
        .unwrap();
    pump(&mut h, 5, &mut Vec::new(), &mut identified);
    let ready: Vec<u64> = view(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["ready"] == true)
        .map(|s| s["seat"].as_u64().unwrap())
        .collect();
    assert_eq!(ready, vec![u64::from(seat_of(7).0)]);
    // Identify (past the join flash's 3 s limit) flashes that source's seat only.
    pump(&mut h, 240, &mut Vec::new(), &mut Vec::new());
    h.handle(&for_source(12, ControllerCmd::Identify)).unwrap();
    let mut flashed = Vec::new();
    pump(&mut h, 5, &mut Vec::new(), &mut flashed);
    assert_eq!(
        flashed,
        vec![seat_of(12)],
        "Identify for that source's seat only"
    );
    // Leave from one source withdraws that seat; the other twenty-nine play on.
    h.handle(&for_source(20, ControllerCmd::Leave)).unwrap();
    pump(&mut h, 5, &mut Vec::new(), &mut Vec::new());
    let ids: Vec<u64> = view(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["seat"].as_u64().unwrap())
        .collect();
    assert_eq!(ids.len(), 29);
    assert!(!ids.contains(&u64::from(seat_of(20).0)));
    // The phone's own source (the unwrapped primary) is one more seat on the same endpoint.
    h.handle(&hub(ControllerCmd::Claim {
        request: RequestId(2),
        name: "Phone".into(),
    }))
    .unwrap();
    pump(&mut h, 5, &mut Vec::new(), &mut Vec::new());
    assert_eq!(view(&h)["seats"].as_array().unwrap().len(), 30);
    // A wrapper inside a wrapper is ignored.
    h.handle(&for_source(
        99,
        ControllerCmd::ForSource {
            source: SourceHandle(98),
            cmd: Box::new(ControllerCmd::Claim {
                request: RequestId(3),
                name: "Nested".into(),
            }),
        },
    ))
    .unwrap();
    pump(&mut h, 5, &mut Vec::new(), &mut Vec::new());
    assert_eq!(view(&h)["seats"].as_array().unwrap().len(), 30);
}

/// P1-C07: a player's own camera distance reaches the host as an event for that seat (and only that seat).
#[test]
fn a_camera_distance_choice_is_an_event_for_that_seat() {
    use jj_protocol::cmd::CameraDistance;
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    for who in ["a", "b"] {
        for c in [
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(who.into()),
                resume: None,
            },
            ControllerCmd::Claim {
                request: RequestId(1),
                name: who.into(),
            },
        ] {
            h.handle(&net(who, Channel::Cmd, c.encode())).unwrap();
        }
    }
    let mut now = 0;
    let mut events = Vec::new();
    let mut pump = |h: &mut Host, n: usize, events: &mut Vec<SimEvent>| {
        for _ in 0..n {
            h.advance(now);
            now += 16_667;
            while let Some(m) = h.next_message() {
                if let SimToMain::Events { batch } = m {
                    events.extend(batch);
                }
            }
        }
    };
    pump(&mut h, 30, &mut Vec::new());
    h.handle(&net(
        "b",
        Channel::Cmd,
        ControllerCmd::SetCameraDistance {
            distance: CameraDistance::Near,
        }
        .encode(),
    ))
    .unwrap();
    pump(&mut h, 3, &mut events);
    let seat_b = h.seats.seats().find(|s| s.endpoint.0 == "b").unwrap().id;
    let got: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            SimEvent::CameraDistanceSet { seat, distance } => Some((*seat, *distance)),
            _ => None,
        })
        .collect();
    assert_eq!(got, vec![(seat_b, CameraDistance::Near)]);
    // Back to the host's own.
    h.handle(&net(
        "b",
        Channel::Cmd,
        ControllerCmd::SetCameraDistance {
            distance: CameraDistance::Host,
        }
        .encode(),
    ))
    .unwrap();
    events.clear();
    pump(&mut h, 3, &mut events);
    assert!(events.iter().any(|e| matches!(
        e,
        SimEvent::CameraDistanceSet {
            distance: CameraDistance::Host,
            ..
        }
    )));
}

/// R125 (br-2mxa): the phone's assist level reaches the seat's car in the sim and the room view (the L-plate), and
/// catch-up is on for everyone by default.
#[test]
fn the_seats_assist_level_reaches_its_car_and_the_room_view() {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    let phone = |c: ControllerCmd| net("phone", Channel::Cmd, c.encode());
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&phone(c)).unwrap();
    }
    let mut now = 0;
    let mut pump = |h: &mut Host, n: usize| {
        for _ in 0..n {
            h.advance(now);
            now += 16_667;
        }
    };
    let assist_in_view = |h: &Host| -> serde_json::Value {
        let v: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
        v["seats"][0]["assist"].clone()
    };
    pump(&mut h, 20);
    assert_eq!(assist_in_view(&h), 0, "a new seat has no help");
    assert_eq!(
        h.round.catch_up,
        jj_sim::assist::CatchUp::Light,
        "the lobby defaults to Light"
    );
    assert_eq!(
        h.sim.catch_up(),
        jj_sim::assist::CatchUp::Off,
        "free drive keeps its own rules"
    );
    for (level, want, sim_level) in [
        (
            jj_protocol::cmd::AssistLevel::Some,
            1,
            jj_sim::assist::AssistLevel::Some,
        ),
        (
            jj_protocol::cmd::AssistLevel::Lots,
            2,
            jj_sim::assist::AssistLevel::Lots,
        ),
        (
            jj_protocol::cmd::AssistLevel::Off,
            0,
            jj_sim::assist::AssistLevel::Off,
        ),
    ] {
        h.handle(&phone(ControllerCmd::SetAssist { level }))
            .unwrap();
        pump(&mut h, 5);
        assert_eq!(assist_in_view(&h), want);
        let car = h
            .inputs
            .values()
            .next()
            .and_then(|i| i.car)
            .expect("the seat has a car");
        assert_eq!(h.sim.assist_level(car), sim_level);
    }
}

/// Catch-up is a lobby choice applied at GO and retained for subsequent rounds, never a fixture override.
#[test]
fn catch_up_is_a_round_rule_and_the_host_can_switch_it_off() {
    for on in [false, true] {
        let mut h = Host::new(&init()).unwrap();
        let ui = |ui| {
            MainToSim::Ui {
                command: CommandId(1),
                ui,
            }
            .encode()
        };
        h.handle(&ui(UiCommand::SetCatchUp { on })).unwrap();
        h.handle(&local(1, [0, 32767])).unwrap();
        h.step_one();
        let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
        assert_eq!(room["catchUp"], on);
        assert_eq!(h.sim.catch_up(), jj_sim::assist::CatchUp::Off);
        h.handle(&ui(UiCommand::StartRound)).unwrap();
        h.step_one();
        h.handle(&ui(UiCommand::StartRound)).unwrap(); // the host's second press skips the force-start warning
        for _ in 0..120 * 10 {
            h.step_one();
            if h.phase() == jj_session::director::Phase::Running {
                break;
            }
        }
        assert_eq!(h.phase(), jj_session::director::Phase::Running);
        let expected = if on {
            jj_sim::assist::CatchUp::Light
        } else {
            jj_sim::assist::CatchUp::Off
        };
        assert_eq!(h.sim.catch_up(), expected);
        for _ in 0..120 {
            h.step_one();
        }
        assert_eq!(
            h.sim.catch_up(),
            expected,
            "ticks never overwrite the chosen rule"
        );
    }
}

/// P1-C06: the host tracks the seat's first-drive prompts from what it sees; skip hides them and never pauses anything.
#[test]
fn the_seats_prompts_follow_what_the_host_sees_and_skip_hides_them() {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    let phone = |c: ControllerCmd| net("phone", Channel::Cmd, c.encode());
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("phone".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&phone(c)).unwrap();
    }
    let mut now = 0;
    let mut seq = 0u16;
    let mut drive = |h: &mut Host, x: i16, n: usize| {
        for _ in 0..n {
            seq += 1;
            let b = StateBatch {
                minor: STATE_MINOR,
                batch_seq: seq,
                sent_at_ms: 0,
                records: vec![StateRecord {
                    source: SourceHandle(1),
                    seq,
                    drive: [0, 0],
                    action: [x, 0], // R116: the right stick steers
                    flags: StateFlags(StateFlags::AVAILABLE | StateFlags::ACTION_TOUCH),
                }],
            };
            h.handle(&net("phone", Channel::State, b.encode().unwrap()))
                .unwrap();
            h.advance(now);
            now += 16_667;
        }
    };
    let prompt = |h: &Host| -> serde_json::Value {
        let v: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
        v["seats"][0]["prompt"].clone()
    };
    drive(&mut h, 0, 20);
    assert_eq!(
        prompt(&h),
        serde_json::Value::Null,
        "nothing until the phone asks"
    );
    h.handle(&phone(ControllerCmd::Tutorial { on: true }))
        .unwrap();
    drive(&mut h, 32_767, 10);
    let p = prompt(&h);
    assert_eq!(
        (p["step"].clone(), p["of"].clone(), p["done"].clone()),
        (0.into(), 5.into(), serde_json::json!(["right"]))
    );
    drive(&mut h, -32_767, 10);
    assert_eq!(prompt(&h)["step"], 1, "both sides seen: the next control");
    // Skip hides it, and the room runs on.
    h.handle(&phone(ControllerCmd::Tutorial { on: false }))
        .unwrap();
    drive(&mut h, 0, 5);
    assert_eq!(prompt(&h), serde_json::Value::Null);
    let v: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_ne!(v["paused"], true, "prompts never pause the room");
    // Repeat from Help starts again at step 0.
    h.handle(&phone(ControllerCmd::Tutorial { on: true }))
        .unwrap();
    drive(&mut h, 0, 2);
    assert_eq!(prompt(&h)["step"], 0);
}

/// br-63l3: the host removes a player from the pause menu (pause, Remove player, Resume), as the G07 journey does. The
/// withdrawn car must stop, whatever drove it before: the journey saw it racing on the autopilot after a fast host's resume.
#[test]
fn a_player_removed_from_the_pause_menu_stops_driving_after_the_resume() {
    let mut h = Host::new(&init()).unwrap();
    let mut now = 0u64;
    let step = |h: &mut Host, ticks: u64, now: &mut u64| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    for (k, p) in ["pa", "pb", "pc", "pd"].iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s-{p}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(k as u32 + 1),
            name: p.to_uppercase(),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    for _ in 0..(120 * 10) {
        step(&mut h, 1, &mut now);
        if h.phase() == jj_session::director::Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    let room = serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let pb = room["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "PB")
        .unwrap()
        .clone();
    let (seat_b, car_b) = (
        pb["seat"].as_u64().unwrap() as u32,
        CarId(pb["car"].as_u64().unwrap() as u32),
    );
    // The journey turns the autopilot on for every car first (its seats send no sticks).
    for c in h.sim.cars().collect::<Vec<_>>() {
        h.sim.set_autopilot(c, true);
    }
    step(&mut h, 60, &mut now);
    // The journey knocks the car's front off first (debris that must stay).
    h.sim.set_part_health(car_b, 1, 0.0);
    step(&mut h, 10, &mut now);
    let ui = |h: &mut Host, id: u32, ui: UiCommand| {
        h.handle(
            &MainToSim::Ui {
                command: CommandId(id),
                ui,
            }
            .encode(),
        )
        .unwrap();
    };
    ui(&mut h, 20, UiCommand::Pause { on: true });
    step(&mut h, 10, &mut now);
    ui(
        &mut h,
        21,
        UiCommand::RemoveSeat {
            seat: jj_types::SeatId(seat_b),
        },
    );
    // A fast host: Resume lands right after Remove player, with no tick between them (the G07 journey on a GPU host).
    ui(&mut h, 22, UiCommand::Pause { on: false });
    // The resume countdown (3 s), then the journey's 45 ticks: the withdrawn car is on no autopilot and drives nothing.
    step(&mut h, 120 * 3 + 45, &mut now);
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    assert!(
        !h.sim.has_autopilot(car_b),
        "a removed car is on no autopilot"
    );
    assert_eq!(
        h.sim.applied_input(car_b).unwrap().throttle,
        0,
        "a removed car stops driving"
    );
}

/// P1-G07: a controller can't remove anyone. The controller protocol has no `RemoveSeat`; the host's own command
/// (`UiCommand::RemoveSeat`) sent as controller bytes, on either channel, is refused and counted, and every message a
/// controller does have only ever touches its own seat.
#[test]
fn a_controller_cannot_remove_a_seat() {
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    for who in ["a", "b"] {
        for c in [
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(who.into()),
                resume: None,
            },
            ControllerCmd::Claim {
                request: RequestId(1),
                name: who.into(),
            },
        ] {
            h.handle(&net(who, Channel::Cmd, c.encode())).unwrap();
        }
    }
    let mut now = 0;
    let mut step = |h: &mut Host, n: usize| {
        for _ in 0..n {
            h.advance(now);
            now += 16_667;
            while h.next_message().is_some() {}
        }
    };
    step(&mut h, 30);
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let seats = |h: &Host| room(h)["seats"].as_array().unwrap().len();
    let seat_a = h.seats.seats().find(|s| s.endpoint.0 == "a").unwrap().id;
    assert_eq!(seats(&h), 2);
    assert_eq!(room(&h)["rejectedFrames"], 0);
    // Controller "b" sends the host's RemoveSeat for seat "a", as bytes, on both channels.
    let remove = MainToSim::Ui {
        command: CommandId(1),
        ui: UiCommand::RemoveSeat { seat: seat_a },
    }
    .encode();
    h.handle(&net("b", Channel::Cmd, remove.clone())).unwrap();
    h.handle(&net("b", Channel::State, remove)).unwrap();
    // And every controller message there is, from b, including a source wrapper aimed at a source b doesn't have.
    for sample in [
        ControllerCmd::Identify,
        ControllerCmd::Ready { on: true },
        ControllerCmd::Recover,
        ControllerCmd::Menu { open: true },
        ControllerCmd::ForSource {
            source: SourceHandle(1),
            cmd: Box::new(ControllerCmd::Ready { on: false }),
        },
        ControllerCmd::ForSource {
            source: SourceHandle(2),
            cmd: Box::new(ControllerCmd::Leave),
        },
    ] {
        h.handle(&net("b", Channel::Cmd, sample.encode())).unwrap();
    }
    step(&mut h, 10);
    assert_eq!(seats(&h), 2, "nobody was removed");
    assert!(
        h.seats
            .seat(seat_a)
            .is_some_and(|s| s.presence == seats::Presence::Active),
        "seat a is untouched"
    );
    assert_eq!(
        room(&h)["rejectedFrames"],
        2,
        "both refused frames are counted"
    );
}

/// P1-C11: the phone's cooldown ring (input profile) and the sim's refusal (vehicle profile) are the same wait.
#[test]
fn the_input_and_vehicle_profiles_agree_on_the_launch() {
    let input = jj_input::InputProfile::standard();
    let vehicle = jj_sim::VehicleProfile::cruz();
    let t = &vehicle.tuning;
    assert_eq!(
        f64::from(input.launch.cooldown_ms),
        f64::from(t.wheelie_cooldown_s) * 1000.0,
        "one cooldown, two files"
    );
    assert!(input.launch.snap_window_ms <= 500, "a snap, not a roll-on");
}

/// P1-C11 (R116): a host pad's right stick steers (its x), its left stick drives (its y).
#[test]
fn a_host_pads_right_stick_steers_and_its_left_stick_drives() {
    let mut h = driving_host();
    for t in (0..600u64).step_by(6) {
        h.schedule(
            t,
            &MainToSim::LocalSource {
                source: LocalSourceId(7),
                axes: [0, 21_000, 26_000, 0],
                buttons: 0,
                seq: 0,
            }
            .encode(),
        )
        .unwrap();
    }
    while h.tick() < 300 {
        h.step_one();
    }
    let i = h.sim().applied_input(CarId(0)).expect("the pad has a car");
    assert!(i.throttle > 15_000, "the left stick drives: {i:?}");
    assert!(i.steer.abs() > 15_000, "the right stick steers: {i:?}");
}

/// The roster's `(id, profile JSON)` pairs, in roster order, read from the data files (R123: no vehicle is named in code).
fn roster_files() -> Vec<(String, String)> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let roster: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(root.join("web/shared/src/roster.json")).unwrap(),
    )
    .unwrap();
    roster["cars"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            let id = c["id"].as_str().unwrap().to_owned();
            let json =
                std::fs::read_to_string(root.join(format!("assets/profiles/{id}.json"))).unwrap();
            (id, json)
        })
        .collect()
}

/// br-bwju.7 (R123): two phones pick different roster vehicles; each car is built from its own profile, the snapshot
/// names each car's vehicle, and the tuning menu edits one vehicle's profile only.
#[test]
fn each_seat_drives_the_vehicle_it_picked_and_tuning_follows_the_selected_vehicle() {
    let roster = roster_files();
    assert!(roster.len() >= 2, "the roster has at least two vehicles");
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    h.handle(
        &MainToSim::Vehicles {
            vehicles: roster.clone(),
        }
        .encode(),
    )
    .unwrap();
    let mut now = 0;
    let mut step = |h: &mut Host, n: usize| {
        for _ in 0..n {
            h.advance(now);
            now += 16_667;
        }
    };
    for (k, who) in ["phone-a", "phone-b"].into_iter().enumerate() {
        let phone = |c: ControllerCmd| net(who, Channel::Cmd, c.encode());
        h.handle(&phone(ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId(who.into()),
            resume: None,
        }))
        .unwrap();
        h.handle(&phone(ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("P{k}"),
        }))
        .unwrap();
        step(&mut h, 30);
        h.handle(&phone(ControllerCmd::Pick {
            vehicle: roster[k].0.clone(),
            open: false,
        }))
        .unwrap();
        step(&mut h, 30);
    }
    let sim = h.sim();
    let cars: Vec<CarId> = sim.cars().collect();
    assert_eq!(cars.len(), 2);
    for (k, &c) in cars.iter().enumerate() {
        let want = jj_sim::VehicleProfile::from_json(&roster[k].1).unwrap();
        assert_eq!(sim.vehicle_of(c), Some(k));
        assert_eq!(sim.profile_of(c).unwrap().tuning.mass, want.tuning.mass);
        assert_eq!(
            sim.profile_of(c).unwrap().tuning.max_engine_force,
            want.tuning.max_engine_force
        );
    }
    // The snapshot carries each car's vehicle in the top half of its flags (record 64 B after the 40 B header).
    let mut buf = vec![0; h.snapshot_size()];
    assert_eq!(h.write_snapshot(&mut buf), buf.len());
    let flags = |k: usize| {
        let at = SNAPSHOT_HEADER + k * SNAPSHOT_CAR + 52;
        u32::from_le_bytes(buf[at..at + 4].try_into().unwrap())
    };
    assert_eq!((flags(0) >> 16, flags(1) >> 16), (0, 1));
    // The room names the table, so a renderer maps the index to a roster id.
    let tuning: serde_json::Value = serde_json::from_str(&h.tuning_json()).unwrap();
    assert_eq!(
        tuning["vehicles"],
        serde_json::json!(roster.iter().map(|r| &r.0).collect::<Vec<_>>())
    );
    // Tuning follows the selected vehicle: the second one's rows change only its cars.
    let before = h.sim().profile_at(0).unwrap().tuning.max_engine_force;
    h.handle(
        &MainToSim::Ui {
            command: CommandId(1),
            ui: UiCommand::TuneVehicle {
                vehicle: roster[1].0.clone(),
            },
        }
        .encode(),
    )
    .unwrap();
    h.handle(
        &MainToSim::Ui {
            command: CommandId(2),
            ui: UiCommand::SetTuning {
                field: "max_engine_force".into(),
                value: "12345".into(),
            },
        }
        .encode(),
    )
    .unwrap();
    step(&mut h, 5);
    assert_eq!(
        h.sim().profile_of(cars[1]).unwrap().tuning.max_engine_force,
        12345.0
    );
    assert_eq!(
        h.sim().profile_of(cars[0]).unwrap().tuning.max_engine_force,
        before
    );
    let shown: serde_json::Value = serde_json::from_str(&h.tuning_json()).unwrap();
    assert_eq!(
        (
            shown["vehicle"].as_str(),
            shown["tuning"]["max_engine_force"].as_f64()
        ),
        (Some(roster[1].0.as_str()), Some(12345.0))
    );
}

/// P1-C14: a host pad's seat names its source, and its first-drive prompts run from its own samples with no phone to ask.
#[test]
fn a_host_pads_seat_names_its_source_and_runs_its_prompts() {
    let mut h = driving_host();
    for t in (0..300u64).step_by(6) {
        h.schedule(
            t,
            &MainToSim::LocalSource {
                source: LocalSourceId(7),
                axes: [0, 0, 26_000, 0],
                buttons: 0,
                seq: 0,
            }
            .encode(),
        )
        .unwrap();
    }
    while h.tick() < 200 {
        h.step_one();
    }
    let v: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let seat = &v["seats"][0];
    assert_eq!(seat["localSource"], 7);
    assert_eq!(seat["prompt"]["step"], 0, "the prompts start on their own");
    assert_eq!(seat["prompt"]["done"], serde_json::json!(["right"]));
}

#[test]
fn host_local_vehicle_choice_uses_each_sources_existing_seat() {
    let roster = roster_files();
    let mut h = Host::new(&init()).unwrap();
    h.set_free_drive(true);
    h.handle(
        &MainToSim::Vehicles {
            vehicles: roster.clone(),
        }
        .encode(),
    )
    .unwrap();
    let pick = |source, vehicle: String, open| {
        MainToSim::Ui {
            command: jj_types::CommandId(1),
            ui: UiCommand::LocalPick {
                source: LocalSourceId(source),
                vehicle,
                open,
            },
        }
        .encode()
    };
    h.handle(&pick(99, roster[1].0.clone(), true)).unwrap();
    for now in (0..10).map(|i| i * 16_667) {
        h.advance(now);
    }
    assert_eq!(
        h.seats.seats().count(),
        0,
        "choosing never claims an absent source"
    );
    h.handle(&local(1, [0, 1])).unwrap();
    h.handle(&local(2, [0, 1])).unwrap();
    for now in (10..30).map(|i| i * 16_667) {
        h.advance(now);
    }
    h.handle(&pick(1, roster[1].0.clone(), true)).unwrap();
    for now in (30..40).map(|i| i * 16_667) {
        h.advance(now);
    }
    let seat = h
        .seats
        .seat_at(h.locals[&LocalSourceId(1)], seats::PRIMARY_SOURCE)
        .unwrap();
    assert_eq!(h.picks.get(&seat), Some(&(roster[1].0.clone(), true)));
    h.handle(&pick(1, roster[1].0.clone(), false)).unwrap();
    for now in (40..50).map(|i| i * 16_667) {
        h.advance(now);
    }
    assert_eq!(h.picks.get(&seat), Some(&(roster[1].0.clone(), false)));
    let other = h
        .seats
        .seat_at(h.locals[&LocalSourceId(2)], seats::PRIMARY_SOURCE)
        .unwrap();
    assert_eq!(h.vehicle_of_seat(other), 0);
    assert_eq!(h.vehicle_of_seat(seat), 1);
    assert_eq!(h.sim().cars().count(), 2);
}

#[test]
fn lobby_ready_button_is_reliable_and_requires_a_confirmed_existing_source() {
    let mut h = Host::new(&init()).unwrap();
    h.handle(&local(1, [0, 1])).unwrap();
    h.handle(&local(2, [0, 1])).unwrap();
    for i in 0..20 {
        h.advance(i * 16_667);
    }
    let seat = h
        .seats
        .seat_at(h.locals[&LocalSourceId(1)], seats::PRIMARY_SOURCE)
        .unwrap();
    let command = |ui| {
        MainToSim::Ui {
            command: jj_types::CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&command(UiCommand::LocalPick {
        source: LocalSourceId(1),
        vehicle: "cruz-missile".into(),
        open: true,
    }))
    .unwrap();
    h.handle(&command(UiCommand::LocalReady {
        source: LocalSourceId(1),
    }))
    .unwrap();
    h.handle(&command(UiCommand::LocalReady {
        source: LocalSourceId(99),
    }))
    .unwrap();
    for i in 20..30 {
        h.advance(i * 16_667);
    }
    assert!(!h.round.director.is_ready(seat));
    assert_eq!(h.seats.seats().count(), 2);
    h.handle(&command(UiCommand::LocalPick {
        source: LocalSourceId(1),
        vehicle: "cruz-missile".into(),
        open: false,
    }))
    .unwrap();
    h.handle(&command(UiCommand::LocalReady {
        source: LocalSourceId(1),
    }))
    .unwrap();
    for i in 30..40 {
        h.advance(i * 16_667);
    }
    assert!(h.round.director.is_ready(seat));
    h.handle(&command(UiCommand::LocalReady {
        source: LocalSourceId(1),
    }))
    .unwrap();
    for i in 40..50 {
        h.advance(i * 16_667);
    }
    assert!(!h.round.director.is_ready(seat));
}

#[test]
fn identify_cooldown_elapses_during_a_pause_and_resume_countdown_without_stepping_physics() {
    for reason in [Pause::Manual, Pause::HostHidden, Pause::RendererUnavailable] {
        let mut h = driving_host();
        let join = |h: &mut Host, endpoint: &str| {
            for cmd in [
                ControllerCmd::Hello {
                    protocol: PROTOCOL_VERSION,
                    build: BuildId("t".into()),
                    endpoint: EndpointId(endpoint.into()),
                    resume: Some(format!("s-{endpoint}")),
                },
                ControllerCmd::Claim {
                    request: RequestId(1),
                    name: endpoint.into(),
                },
            ] {
                h.handle(&net(endpoint, Channel::Cmd, cmd.encode()))
                    .unwrap();
            }
        };
        join(&mut h, "pa");
        h.advance(0);
        h.advance(20_000);
        let seat = h.seats.seats().next().unwrap().id;
        let flashes = |h: &Host| {
            h.events
                .iter()
                .filter(|e| matches!(e, SimEvent::Identify { seat: s } if *s == seat))
                .count()
        };
        let before = flashes(&h);
        assert_eq!(before, 1, "the join flash starts the cooldown");
        h.set_pause(reason, true);
        let frozen_tick = h.tick();
        let frozen_hash = h.state_hash();
        join(&mut h, "pb");
        // Sub-tick wakeups must accumulate: rounding each wakeup down would freeze this clock too.
        let mut now = 20_000;
        for _ in 0..3300 {
            now += 1000;
            h.advance(now);
        }
        let identify = net("pa", Channel::Cmd, ControllerCmd::Identify.encode());
        h.handle(&identify).unwrap();
        now += 1000;
        h.advance(now);
        assert_eq!(flashes(&h), before + 1, "Identify while {reason:?}");
        h.handle(&identify).unwrap();
        now += 1000;
        h.advance(now);
        assert_eq!(flashes(&h), before + 1, "the anti-spam limit still applies");
        h.set_pause(reason, false);
        for _ in 0..1100 {
            now += 1000;
            h.advance(now);
        }
        assert!(h.countdown_us() > 0);
        h.handle(&identify).unwrap();
        now += 1000;
        h.advance(now);
        assert_eq!(flashes(&h), before + 2, "Identify during resume countdown");
        assert_eq!(h.tick(), frozen_tick);
        assert_eq!(
            h.state_hash(),
            frozen_hash,
            "no physics ran during the pause"
        );
        assert_eq!(h.seats.seats().count(), 2);
        let pending = h.seats.seats().find(|s| s.id != seat).unwrap();
        assert!(
            !pending.has_car,
            "a paused claim still waits for a sim tick"
        );
        assert!(h.inputs[&pending.id].car.is_none());
    }
}

#[test]
fn controllers_menu_actions_apply_while_paused_and_survive_resume_sample_discard() {
    let mut h = driving_host();
    h.handle(&pad(4, [0, 20_000], 0)).unwrap();
    for i in 0..20 {
        h.advance(i * 16_667);
    }
    let old = h.seats.seat_of(h.locals[&LocalSourceId(4)]).unwrap();
    let command = |ui| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&command(UiCommand::Pause { on: true })).unwrap();
    let held_tick = h.tick();
    let presence = |h: &Host, seat| h.seats.seats().find(|s| s.id == seat).unwrap().presence;
    // A later neutral sample must never erase a menu action. No physics tick runs here.
    h.handle(&command(UiCommand::LocalSitOut {
        source: LocalSourceId(4),
        on: true,
    }))
    .unwrap();
    h.handle(&pad(4, [0, 0], 0)).unwrap();
    h.advance(400_000);
    assert_eq!(h.tick(), held_tick);
    h.handle(&command(UiCommand::Pause { on: false })).unwrap();
    for i in 24..260 {
        h.advance(i * 16_667);
    }
    assert_eq!(presence(&h, old), seats::Presence::SittingOut);
    h.handle(&command(UiCommand::Pause { on: true })).unwrap();
    h.handle(&command(UiCommand::LocalSitOut {
        source: LocalSourceId(4),
        on: false,
    }))
    .unwrap();
    h.advance(4_400_000);
    h.handle(&command(UiCommand::Pause { on: false })).unwrap();
    for i in 264..500 {
        h.advance(i * 16_667);
    }
    assert_eq!(presence(&h, old), seats::Presence::Active);
    h.handle(&command(UiCommand::Pause { on: true })).unwrap();
    let held_tick = h.tick();
    h.handle(&command(UiCommand::LocalLeave {
        source: LocalSourceId(4),
    }))
    .unwrap();
    h.handle(&pad(4, [0, 0], 0)).unwrap();
    h.advance(8_400_000);
    h.handle(&command(UiCommand::LocalJoin {
        source: LocalSourceId(4),
    }))
    .unwrap();
    h.handle(&command(UiCommand::LocalJoin {
        source: LocalSourceId(9),
    }))
    .unwrap();
    h.advance(8_500_000);
    let new = h.seats.seat_of(h.locals[&LocalSourceId(4)]).unwrap();
    assert_ne!(old, new, "Add after Leave is a new player");
    assert_eq!(h.seats.seats().count(), 3);
    assert_eq!(h.tick(), held_tick);
    h.handle(&command(UiCommand::Pause { on: false })).unwrap();
    for i in 510..750 {
        h.advance(i * 16_667);
    }
    assert_eq!(presence(&h, old), seats::Presence::Left);
    assert_eq!(presence(&h, new), seats::Presence::Active);
    assert!(h.inputs[&new].car.is_some());
    assert_eq!(
        h.inputs.values().filter(|i| i.car.is_some()).count(),
        2,
        "only the two new seats own active cars; withdrawn dynamic husks may remain"
    );
}

#[test]
fn a_thrown_boomerang_is_a_debris_record_of_its_own_kind_in_the_snapshot() {
    // P1-W02a: the renderer draws a boomerang in the air from the snapshot: kind 4, after the props.
    let mut h = Host::new(&init()).unwrap();
    let car = h.sim.spawn_car(jj_sim::route_spawn(
        &load_json(GREYBOX.as_bytes(), &Registry::generic()).unwrap(),
        16,
        0.0,
        0.6,
    ));
    h.sim.start_race(3);
    for _ in 0..240 {
        h.sim.step();
    }
    h.sim
        .pickup_item(car, jj_types::SeatId(1), jj_types::items::ItemId::Boomerang)
        .unwrap();
    assert!(matches!(
        h.utility_outcome(car, jj_sim::UtilityKind::Forward),
        jj_protocol::cmd::ActionOutcome::Applied { .. }
    ));
    h.sim.step();
    let mut buf = vec![0u8; h.snapshot_size()];
    assert!(h.write_snapshot(&mut buf) > 0);
    let cars = h.sim().cars().count();
    let debris = u32::from_le_bytes(buf[32..36].try_into().unwrap()) as usize;
    let kinds: Vec<u32> = (0..debris)
        .map(|i| {
            let at = SNAPSHOT_HEADER + SNAPSHOT_CAR * cars + SNAPSHOT_DEBRIS * i + 28;
            u32::from_le_bytes(buf[at..at + 4].try_into().unwrap())
        })
        .collect();
    assert!(
        kinds.contains(&jj_sim::items::boomerang::SNAPSHOT_KIND),
        "{kinds:?}"
    );
}

/// br-qw28 (R125): between rounds. Three phones race, the results hold, then they vote: two for Surprise me and one for
/// New track, so Surprise wins and the next preparation asks main to draw the style; the phones are told the vote and
/// the result. After it, the TV flies over the new track before the countdown (the director's clock waits) and a press
/// skips it. The next Intermission: nobody votes (a tie at zero), so it's a New track: a different seed (owner
/// 2026-10-31, br-8h3u.7: the same map came back). The one after, the host chooses New track over the phones' Rematch
/// votes: the next seed.
#[test]
fn phones_vote_the_next_track_ties_are_a_new_track_the_host_overrides_and_a_flyover_precedes_the_countdown()
 {
    use jj_protocol::cmd::{HostCmd, NextTrack};
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::PrepareMaps { on: true })).unwrap();
    let phones = ["p1", "p2", "p3"];
    for (k, p) in phones.iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
    }
    // Steps ticks, answering every PrepareRequested with a generated map for its seed; records the requests and what
    // phone p1 was told between rounds.
    #[derive(Default)]
    struct Log {
        requests: Vec<(jj_types::PreparationId, u64, bool)>,
        between: Vec<jj_protocol::cmd::Between>,
    }
    let mut now = 0u64;
    let mut log = Log::default();
    let step = |h: &mut Host, ticks: u32, now: &mut u64, log: &mut Log| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            let mut answer = Vec::new();
            while let Some(m) = h.next_message() {
                match m {
                    SimToMain::Events { batch } => {
                        for e in batch {
                            if let SimEvent::PrepareRequested {
                                preparation,
                                seed,
                                surprise,
                                ..
                            } = e
                            {
                                log.requests.push((preparation, seed, surprise));
                                answer.push((preparation, seed));
                            }
                        }
                    }
                    SimToMain::Outbound {
                        endpoint, bytes, ..
                    } if endpoint.0 == "p1" => {
                        if let Ok(HostCmd::Between(b)) = HostCmd::decode(&bytes) {
                            log.between.push(b);
                        }
                    }
                    _ => {}
                }
            }
            for (preparation, seed) in answer {
                let map = jj_procgen::prepare(seed, &[jj_map::Biome::OutbackDirt]).map;
                h.handle(
                    &MainToSim::MapReady {
                        preparation,
                        map_bytes: jj_map::canonical_bytes(&map),
                    }
                    .encode(),
                )
                .unwrap();
            }
        }
    };
    let room = |h: &Host| -> serde_json::Value { serde_json::from_str(&h.room_json()).unwrap() };
    let until = |h: &mut Host, now: &mut u64, log: &mut Log, phase: Phase, what: &str| {
        let mut guard = 0;
        while h.phase() != phase {
            step(h, 1, now, log);
            guard += 1;
            assert!(guard < 120 * 120, "{what}: stuck in {:?}", h.phase());
        }
    };
    let vote = |h: &mut Host, p: &str, choice: NextTrack| {
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Vote { choice }.encode(),
        ))
        .unwrap();
    };
    h.handle(&ui(UiCommand::SetLaps { laps: 99 })).unwrap();
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    until(&mut h, &mut now, &mut log, Phase::Running, "round 1 starts");
    let seed1 = log.requests.last().unwrap().1;

    // Round 1 ends: the results hold 10 s, a vote before then counts for nothing.
    assert!(h.sim.end_race_now());
    until(
        &mut h,
        &mut now,
        &mut log,
        Phase::Intermission,
        "round 1's results",
    );
    vote(&mut h, "p1", NextTrack::Rematch);
    step(&mut h, 1, &mut now, &mut log);
    assert_eq!(
        room(&h)["between"]["votes"]["rematch"],
        0,
        "the vote isn't open during the results"
    );
    step(&mut h, 10 * 120 + 12, &mut now, &mut log);
    let r = room(&h);
    assert_eq!(r["between"]["voteOpen"], true, "{}", r["between"]);
    assert!(
        log.between.iter().any(|b| b.vote_left_ms.is_some()),
        "the phones are told the vote is open"
    );
    vote(&mut h, "p1", NextTrack::Surprise);
    vote(&mut h, "p2", NextTrack::Surprise);
    vote(&mut h, "p3", NextTrack::NewTrack);
    step(&mut h, 1, &mut now, &mut log);
    let r = room(&h);
    assert_eq!(
        r["between"]["votes"],
        serde_json::json!({ "rematch": 0, "new": 1, "surprise": 2 })
    );
    assert_eq!(r["between"]["leading"], "surprise");
    let told = log.between.last().unwrap();
    assert_eq!(
        (told.votes, told.mine),
        ([0, 1, 2], Some(NextTrack::Surprise)),
        "p1 sees the tally and its own vote"
    );

    // The vote closes: Surprise me asks main to draw the style, then the flyover holds the countdown, and a press skips it.
    let mut guard = 0;
    while room(&h)["between"]["flyoverLeftMs"].is_null() {
        step(&mut h, 1, &mut now, &mut log);
        guard += 1;
        assert!(
            guard < 30 * 120,
            "the flyover starts: {}",
            room(&h)["between"]
        );
    }
    assert_eq!(room(&h)["between"]["decided"], "surprise");
    let (_, seed2, surprise) = *log.requests.last().unwrap();
    assert!(surprise, "Surprise me asks main for a drawn style");
    assert_ne!(seed2, seed1);
    assert!(
        log.between.last().unwrap().flyover_left_ms.is_some(),
        "the phones know the flyover is on"
    );
    step(&mut h, 3 * 120, &mut now, &mut log);
    assert!(
        matches!(h.phase(), Phase::Intermission | Phase::Preparing),
        "the countdown waits for the flyover: {:?}",
        h.phase()
    );
    h.handle(&net(
        "p2",
        Channel::Cmd,
        ControllerCmd::Ready { on: true }.encode(),
    ))
    .unwrap();
    step(&mut h, 1, &mut now, &mut log);
    assert!(
        room(&h)["between"]["flyoverLeftMs"].is_null(),
        "a press skips the flyover"
    );
    until(
        &mut h,
        &mut now,
        &mut log,
        Phase::Running,
        "round 2 starts after the flyover",
    );

    // Round 2 ends; nobody votes: a tie at none is a New track, never round 2's own seed again.
    assert!(h.sim.end_race_now());
    until(
        &mut h,
        &mut now,
        &mut log,
        Phase::Intermission,
        "round 2's results",
    );
    let before = log.requests.len();
    until(
        &mut h,
        &mut now,
        &mut log,
        Phase::Running,
        "round 3 starts (the flyover runs out on its own)",
    );
    assert_eq!(room(&h)["round"], 3);
    // A New track races the next preparation's own seed (already prepared while the results were up).
    let racing = room(&h)["preparation"]["current"].as_u64();
    assert!(
        racing.is_some_and(|s| s != seed2),
        "no votes: a new seed, not round 2's {seed2} again: racing {racing:?}, asked {:?}",
        &log.requests[before..]
    );

    // Round 3: the phones vote Rematch, the host chooses New track: the session seed plus the preparation id.
    assert!(h.sim.end_race_now());
    until(
        &mut h,
        &mut now,
        &mut log,
        Phase::Intermission,
        "round 3's results",
    );
    let first_prep = log.requests.last().unwrap().0;
    h.handle(&ui(UiCommand::SetNextTrack {
        choice: Some(NextTrack::NewTrack),
    }))
    .unwrap();
    step(&mut h, 10 * 120 + 12, &mut now, &mut log);
    vote(&mut h, "p1", NextTrack::Rematch);
    vote(&mut h, "p2", NextTrack::Rematch);
    until(&mut h, &mut now, &mut log, Phase::Running, "round 4 starts");
    let (prep, seed4, surprise) = *log.requests.last().unwrap();
    assert_eq!(
        prep, first_prep,
        "New track keeps the track prepared at the Intermission"
    );
    assert_eq!(seed4, 3 + u64::from(prep.0), "a new seed");
    assert!(!surprise);
}

/// br-m1xe: the host picks a kept track in the Lobby: the next preparation asks main for exactly its seed and recipe
/// (superseding one already made), and a Rematch of it later asks for the same seed and recipe again.
#[test]
fn a_kept_track_is_prepared_by_its_seed_and_recipe_and_a_rematch_keeps_its_recipe() {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::PrepareMaps { on: true })).unwrap();
    for (k, p) in ["p1", "p2"].iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
    }
    let mut now = 0u64;
    let mut asked: Vec<(u64, Option<String>)> = Vec::new();
    let step = |h: &mut Host, ticks: u32, now: &mut u64, asked: &mut Vec<(u64, Option<String>)>| {
        for _ in 0..ticks {
            h.advance(*now);
            *now += 8_334;
            let mut answer = Vec::new();
            while let Some(m) = h.next_message() {
                if let SimToMain::Events { batch } = m {
                    for e in batch {
                        if let SimEvent::PrepareRequested {
                            preparation,
                            seed,
                            recipe,
                            ..
                        } = e
                        {
                            asked.push((seed, recipe));
                            answer.push((preparation, seed));
                        }
                    }
                }
            }
            for (preparation, seed) in answer {
                let map = jj_procgen::prepare(seed, &[jj_map::Biome::OutbackDirt]).map;
                h.handle(
                    &MainToSim::MapReady {
                        preparation,
                        map_bytes: jj_map::canonical_bytes(&map),
                    }
                    .encode(),
                )
                .unwrap();
            }
        }
    };
    h.handle(&ui(UiCommand::SetLaps { laps: 99 })).unwrap();
    h.handle(&ui(UiCommand::SetFavourite {
        seed: Some(777_000),
        recipe: "rocks,town".into(),
    }))
    .unwrap();
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let mut guard = 0;
    while h.phase() != Phase::Running {
        step(&mut h, 1, &mut now, &mut asked);
        guard += 1;
        assert!(guard < 120 * 60, "the round starts");
    }
    assert_eq!(
        asked.last(),
        Some(&(777_000, Some("rocks,town".to_string()))),
        "the kept track: {asked:?}"
    );
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(room["preparation"]["current"], 777_000);
    assert_eq!(room["preparation"]["currentRecipe"], "rocks,town");
    // The race ends; the host chooses Rematch (no votes would be a New track), which asks for the kept track's seed and
    // recipe again.
    assert!(h.sim.end_race_now());
    let mut guard = 0;
    while h.phase() != Phase::Intermission {
        step(&mut h, 1, &mut now, &mut asked);
        guard += 1;
        assert!(guard < 60 * 120, "round 1's results: {:?}", h.phase());
    }
    h.handle(&ui(UiCommand::SetNextTrack {
        choice: Some(jj_protocol::cmd::NextTrack::Rematch),
    }))
    .unwrap();
    let before = asked.len();
    guard = 0;
    while !(h.phase() == Phase::Running && asked.len() > before) {
        step(&mut h, 1, &mut now, &mut asked);
        guard += 1;
        assert!(guard < 120 * 120, "round 2 starts: {:?}", h.phase());
    }
    assert_eq!(
        asked.last(),
        Some(&(777_000, Some("rocks,town".to_string()))),
        "the Rematch keeps the recipe: {asked:?}"
    );
}

/// br-bbki.11: the Feel Lab's bots. With Bots 6, a derby round puts six autopiloted cars on the grid after the one seat,
/// in an arena sized for all seven, and they hunt: the bots score in the derby ledger.
#[test]
fn bots_join_a_derby_round_on_the_autopilot_and_score() {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetMode { derby: true })).unwrap();
    h.handle(&ui(UiCommand::SetBots { n: 6 })).unwrap();
    let hello = ControllerCmd::Hello {
        protocol: PROTOCOL_VERSION,
        build: BuildId("t".into()),
        endpoint: EndpointId("p1".into()),
        resume: Some("s".into()),
    }
    .encode();
    h.handle(&net("p1", Channel::Cmd, hello)).unwrap();
    let claim = ControllerCmd::Claim {
        request: RequestId(1),
        name: "Ava".into(),
    }
    .encode();
    h.handle(&net("p1", Channel::Cmd, claim)).unwrap();
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let mut now = 0u64;
    let mut guard = 0;
    // P1-FL08: the bots wait for GO with the grid (the countdown's hold wins over the autopilot).
    let mut countdown_roll = 0.0f32;
    while h.phase() != Phase::Running {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
        if h.phase() == Phase::Countdown {
            for car in h.sim.cars().collect::<Vec<_>>() {
                let v = h.sim.car_state(car).unwrap().linvel;
                countdown_roll = countdown_roll.max(v[0].hypot(v[2]));
            }
        }
        guard += 1;
        assert!(guard < 120 * 60, "the derby starts");
    }
    assert!(
        countdown_roll < 0.5,
        "nobody rolls before GO: {countdown_roll} m/s"
    );
    assert_eq!(h.sim.cars().count(), 7, "one seat's car and six bots");
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(room["bots"], 6);
    for _ in 0..(30 * 120) {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
    }
    let rows = h.sim.derby().expect("a derby").rows();
    let scoring_bots = rows.iter().filter(|r| r.car >= 1 && r.units > 0).count();
    assert!(scoring_bots >= 3, "the bots hunt and score: {rows:?}");
}

/// br-bhkz.3 / br-bhkz.2 (owner 2026-11-17: "we didn't have anywhere near enough weapons for the derby"): in a derby
/// every fresh car is handed an item when its spawn protection ends (the start and each respawn), the bots use the new
/// weapons (roo bar, bunger, magpie) and their hits score, and the room view and the phone HUD carry each car's health
/// zones and its latest scoring hit.
#[test]
fn a_derby_arms_every_car_and_the_bots_use_the_new_weapons() {
    use jj_protocol::items::ItemId;
    use jj_session::director::Phase;
    use jj_sim::items::EventKind;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetMode { derby: true })).unwrap();
    h.handle(&ui(UiCommand::SetBots { n: 6 })).unwrap();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("p1".into()),
            resume: Some("s".into()),
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&net("p1", Channel::Cmd, c.encode())).unwrap();
    }
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let mut now = 0u64;
    let mut huds = Vec::new();
    let mut step = |h: &mut Host, n: usize, huds: &mut Vec<jj_protocol::state::Hud>| {
        for _ in 0..n {
            h.advance(now);
            now += 8_334;
            while let Some(m) = h.next_message() {
                if let SimToMain::Outbound {
                    channel: Channel::State,
                    bytes,
                    ..
                } = m
                    && let Ok(u) = HudUpdate::decode(&bytes)
                {
                    huds.push(u.hud);
                }
            }
        }
    };
    let mut guard = 0;
    while h.phase() != Phase::Running {
        step(&mut h, 1, &mut huds);
        guard += 1;
        assert!(guard < 120 * 60, "the derby starts");
    }
    // Two seconds in, everyone's protection has ended and every car has been handed its item.
    step(&mut h, 2 * 120, &mut huds);
    assert_eq!(h.sim.cars().count(), 7);
    let picked = h
        .sim
        .items()
        .events()
        .iter()
        .filter(|e| e.kind == EventKind::Picked)
        .count();
    assert!(
        picked >= 7,
        "every fresh car was handed an item: {picked} pickups"
    );
    // A minute of derby: the bots use what they hold, the new weapons among it, and weapon hits land.
    step(&mut h, 60 * 120, &mut huds);
    let used = |item: ItemId| {
        h.sim
            .items()
            .events()
            .iter()
            .filter(|e| e.item == item && matches!(e.kind, EventKind::Used { .. }))
            .count()
    };
    let (bars, bungers, magpies) = (
        used(ItemId::RooBar),
        used(ItemId::Bunger),
        used(ItemId::Magpie),
    );
    assert!(
        bars > 0 && bungers > 0 && magpies > 0,
        "the bots use the new weapons: {bars} roo bars, {bungers} bungers, {magpies} magpies"
    );
    let blasted: usize = h.sim.bungers().iter().map(|b| b.hits.len()).sum();
    let pecked = h.sim.magpies().iter().filter(|m| m.hit.is_some()).count();
    assert!(
        blasted + pecked > 0,
        "weapon hits land: {blasted} blast hits, {pecked} pecks"
    );
    // The room view and the phone HUD carry the seat's health zones and its latest scoring hit.
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let derby = &room["seats"][0]["derby"];
    let zones = derby["health"].as_array().expect("health zones");
    assert_eq!(zones.len(), 5, "{derby}");
    assert!(
        zones.iter().all(|z| z.as_u64().is_some_and(|z| z <= 100)),
        "a Cruz has every zone, in percent: {derby}"
    );
    assert!(
        derby["hit"]["seq"].is_u64() && derby["hit"]["what"].is_u64(),
        "{derby}"
    );
    let hud = huds
        .iter()
        .rev()
        .find_map(|u| u.derby)
        .expect("the phone HUD carries derby facts");
    assert!(hud.health.iter().all(|&z| z <= 100), "{hud:?}");
    // The cars' scoring hits are in the host's books with their points.
    let scorers = h.derby_hits.values().filter(|d| d.seq > 0).count();
    assert!(scorers >= 3, "scoring hits are tracked: {scorers} cars");
    assert!(
        h.derby_hits.values().any(|d| d.half_points() > 0),
        "and carry their points"
    );
    let wrecks = h
        .sim
        .damage_events()
        .iter()
        .filter(|(_, e)| matches!(e, jj_sim::damage::DamageEvent::Wrecked { .. }))
        .count();
    // A wreck names the car whose hit it was (the tile's banner says who): the host keeps it per wrecked car.
    assert!(
        wrecks == 0 || h.wrecks_seen.values().any(|w| w.2.is_some()),
        "a derby's wrecks name who caused them: {:?}",
        h.wrecks_seen
    );
    eprintln!(
        "a minute of derby, 7 cars: {bars} roo bars, {bungers} bungers, {magpies} magpies used; {blasted} blast hits, {pecked} pecks; {wrecks} wrecks; {picked} pickups in the first 2 s"
    );
}

/// br-ennm: a wrecked car's tile banner gets the respawn hold's time left and the wreck's cause from the room view, and
/// the fields clear when the hold ends.
#[test]
fn the_room_view_carries_a_wrecked_seats_hold_and_its_cause() {
    let mut h = driving_host();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("p1".into()),
            resume: None,
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&net("p1", Channel::Cmd, c.encode())).unwrap();
    }
    let mut now = 0u64;
    let mut step = |h: &mut Host, n: usize| {
        for _ in 0..n {
            h.advance(now);
            now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    step(&mut h, 240);
    let seat = |h: &Host| {
        let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
        room["seats"][0].clone()
    };
    let car = seat(&h)["car"].as_u64().expect("the seat drives a car") as u32;
    assert!(seat(&h)["wreckMs"].is_null(), "no hold before the wreck");
    assert!(h.sim.wreck(CarId(car)), "the wreck is accepted");
    step(&mut h, 1);
    let s = seat(&h);
    assert_eq!(s["wreckWhy"], "flipped", "{s}");
    let ms = s["wreckMs"].as_u64().unwrap();
    assert!(ms > 0 && ms <= 1_000, "the hold's time left: {ms} ms");
    step(&mut h, 150);
    assert!(seat(&h)["wreckMs"].is_null(), "the hold is over");
}

/// br-8h3u.14: bots from the host's lobby in a race. One seat and six bots (Easy, Normal and Hard, one an L-plater) race
/// a lap: every car takes its place among all of them, the bots spread across the field (each skill finishes where its
/// pace puts it), score nothing and never hold up the start; the host sets a seat's learner level as its phone can.
#[test]
fn host_bots_race_at_their_skill_and_take_places_among_the_seats() {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetLaps { laps: 1 })).unwrap();
    h.handle(&ui(UiCommand::SetBots { n: 6 })).unwrap();
    // A fresh host's bots are ids 0..n.
    for (i, skill) in [0u8, 0, 1, 1, 2, 2].into_iter().enumerate() {
        h.handle(&ui(UiCommand::SetBotSkill {
            id: i as u32,
            skill,
        }))
        .unwrap();
    }
    h.handle(&ui(UiCommand::SetBotAssist { id: 1, level: 2 }))
        .unwrap();
    // Removing a bot and adding one back leaves six, the rest in order; the new one has a new id.
    h.handle(&ui(UiCommand::RemoveBot { id: 5 })).unwrap();
    h.handle(&ui(UiCommand::SetBots { n: 6 })).unwrap();
    h.handle(&ui(UiCommand::SetBotSkill { id: 6, skill: 2 }))
        .unwrap();
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("p1".into()),
            resume: Some("s".into()),
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&net("p1", Channel::Cmd, c.encode())).unwrap();
    }
    // UI commands apply at a tick boundary.
    let mut now = 0u64;
    let tick = |h: &mut Host, now: &mut u64| {
        for _ in 0..4 {
            *now += 8_334;
            h.advance(*now);
            while h.next_message().is_some() {}
        }
    };
    tick(&mut h, &mut now);
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let seat = room["seats"][0]["seat"]
        .as_u64()
        .unwrap_or_else(|| panic!("a seat: {room}")) as u32;
    h.handle(&ui(UiCommand::SetSeatAssist { seat, level: 2 }))
        .unwrap();
    tick(&mut h, &mut now);
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(
        room["seats"][0]["assist"], 2,
        "the host set the seat's L-plate"
    );
    assert_eq!(room["bots"], 6);
    let list: Vec<(u64, u64)> = room["botList"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| (b["skill"].as_u64().unwrap(), b["assist"].as_u64().unwrap()))
        .collect();
    assert_eq!(list, [(0, 0), (0, 2), (1, 0), (1, 0), (2, 0), (2, 0)]);
    // Nobody readies: the start isn't held for the bots (they have no Ready).
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let mut guard = 0;
    let mut checked = false;
    while h.phase() != Phase::Intermission {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
        if h.phase() == Phase::Running && !checked {
            checked = true;
            assert_eq!(h.sim.cars().count(), 7, "one seat's car and six bots");
            let paces: Vec<u16> = h
                .round
                .bot_cars
                .iter()
                .map(|&c| h.sim.bot_pace(c).unwrap())
                .collect();
            assert_eq!(paces, [800, 800, 900, 900, 1000, 1000]);
            assert_eq!(
                h.sim.assist_level(h.round.bot_cars[1]),
                jj_sim::assist::AssistLevel::Lots,
                "the L-plater bot"
            );
        }
        guard += 1;
        assert!(guard < 600 * 120, "the race ends");
    }
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let bots = room["botResults"].as_array().unwrap();
    let place = |i: usize| bots[i]["place"].as_u64().unwrap();
    eprintln!("results {} bots {bots:?}", room["results"]);
    assert_eq!(bots.len(), 6);
    let mut places: Vec<u64> = bots.iter().map(|b| b["place"].as_u64().unwrap()).collect();
    places.push(room["results"][0]["place"].as_u64().unwrap());
    let finished: Vec<u64> = places.iter().copied().filter(|&p| p > 0).collect();
    let mut distinct = finished.clone();
    distinct.sort_unstable();
    distinct.dedup();
    assert_eq!(
        distinct.len(),
        finished.len(),
        "one car to a place: {places:?}"
    );
    assert!(finished.len() >= 5, "the field finishes: {places:?}");
    // Spread by skill: the Hard bots beat the Easy ones.
    let mean = |a: usize, b: usize| {
        let (pa, pb) = (place(a), place(b));
        let p = |v: u64| if v == 0 { 8 } else { v };
        (p(pa) + p(pb)) as f64 / 2.0
    };
    assert!(
        mean(4, 5) < mean(0, 2) || mean(4, 5) < mean(0, 1),
        "Hard ahead of Easy: {bots:?}"
    );
    assert!(
        bots.iter().all(|b| b.get("points").is_none()),
        "bots score nothing"
    );
}

/// br-8h3u.18: the phone's way back to a missed gate is a bearing from the car's heading, clockwise as its driver sees it.
#[test]
fn the_way_back_to_a_missed_gate_is_a_bearing_from_the_cars_heading() {
    // Heading 0 faces +z; the driver's right is -x.
    let at = [0.0, 3.0, 0.0];
    assert_eq!(bearing_256(at, 0.0, 0.0, 10.0), 0, "ahead");
    assert_eq!(bearing_256(at, 0.0, -10.0, 0.0), 64, "right");
    assert_eq!(bearing_256(at, 0.0, 0.0, -10.0), 128, "behind");
    assert_eq!(bearing_256(at, 0.0, 10.0, 0.0), 192, "left");
    // Facing +x (heading a quarter turn): a gate at +z is to the driver's right.
    let h = core::f32::consts::FRAC_PI_2;
    assert_eq!(bearing_256(at, h, 0.0, 10.0), 64);
    assert_eq!(bearing_256(at, h, 10.0, 0.0), 0);
}

/// Council review 2026-11-15 (#3): the grid runs slowest first, Easy bots at the front, the seats alternating with the
/// Normal bots, the Hard bots at the back; every car gets its own slot.
#[test]
fn the_grid_puts_easy_bots_in_front_and_hard_bots_at_the_back() {
    // One seat, bots Easy, Hard, Normal, Normal, Easy: E0 E4 N2 seat N3 H1.
    let slots = round::grid_slots(1, &[0, 2, 1, 1, 0]);
    assert_eq!(slots, [3, 0, 5, 2, 4, 1]);
    // Two seats, no bots: seat order.
    assert_eq!(round::grid_slots(2, &[]), [0, 1]);
    let mut all = round::grid_slots(3, &[2, 2, 1, 0, 1, 0, 2]);
    all.sort_unstable();
    assert_eq!(all, (0..10).collect::<Vec<_>>(), "one car to a slot");
}

/// What one bot race did: each bot's skill and place (0 = didn't finish), the race's place changes after its first
/// 30 s, and the items bots and the seat's car picked and used.
#[derive(Debug, Default)]
struct BotRace {
    places: Vec<(u8, u64)>,
    changes_after_30s: u32,
    /// Place changes over the whole race, and its length (s from GO to the end).
    changes: u32,
    race_s: u64,
    bot_picked: u32,
    bot_used: u32,
    seat_picked: u32,
    seat_used: u32,
    /// Wrecks and recoveries over every car (a recovery reshuffles places without a pass).
    wrecks: u32,
    recoveries: u32,
}

/// A race on generated track `seed`: one seat that never touches its phone (its car goes to the idle autopilot) and six
/// bots, two at each skill, added Easy first.
fn bot_race(seed: u64, laps: u32) -> BotRace {
    use jj_session::director::Phase;
    let p = jj_procgen::playtest::prepare(seed);
    assert!(p.valid, "seed {seed} prepares");
    let mut h = Host::new(
        &MainToSim::Init {
            abi_version: ABI_VERSION,
            rules_hash: [0; 32],
            map_bytes: jj_map::canonical_bytes(&p.map),
            vehicle_sidecars: vec![],
            seed,
        }
        .encode(),
    )
    .unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetLaps { laps })).unwrap();
    let skills = [0u8, 0, 1, 1, 2, 2];
    h.handle(&ui(UiCommand::SetBots {
        n: skills.len() as u32,
    }))
    .unwrap();
    for (i, &skill) in skills.iter().enumerate() {
        h.handle(&ui(UiCommand::SetBotSkill {
            id: i as u32,
            skill,
        }))
        .unwrap();
    }
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("p1".into()),
            resume: Some("s".into()),
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&net("p1", Channel::Cmd, c.encode())).unwrap();
    }
    let mut now = 0u64;
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let (mut started, mut last): (Option<u64>, Vec<u32>) = (None, Vec::new());
    let mut out = BotRace::default();
    let mut guard = 0u64;
    while h.phase() != Phase::Intermission {
        now += 8_334;
        h.advance(now);
        while h.next_message().is_some() {}
        guard += 1;
        assert!(guard < 900 * 120, "seed {seed}: the race ends");
        if h.phase() != Phase::Running {
            continue;
        }
        let t = h.sim.tick();
        let go = *started.get_or_insert(t);
        if (t - go).is_multiple_of(60) {
            let order: Vec<u32> = h.sim.race().standings().iter().map(|r| r.car).collect();
            if !last.is_empty() {
                // Each pair of cars that swapped since the last sample is a place change.
                let pos = |o: &[u32], c: u32| o.iter().position(|&x| x == c);
                for (i, &a) in order.iter().enumerate() {
                    for &b in &order[i + 1..] {
                        if let (Some(pa), Some(pb)) = (pos(&last, a), pos(&last, b))
                            && pa > pb
                        {
                            out.changes += 1;
                            out.changes_after_30s += u32::from(t - go > 30 * 120);
                        }
                    }
                }
            }
            last = order;
            out.race_s = (t - go) / 120;
        }
    }
    for c in 0..=skills.len() as u32 {
        if let Some(rc) = h.sim.race().car(c) {
            out.wrecks += rc.wrecks;
            out.recoveries += rc.recoveries;
        }
    }
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    out.places = room["botResults"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| {
            let i = b["index"].as_u64().unwrap() as usize;
            (skills[i], b["place"].as_u64().unwrap_or(0))
        })
        .collect();
    for e in h.sim.items().events() {
        let bot = e.owner.seat.0 > u32::MAX - 1000;
        let (picked, used) = match e.kind {
            jj_sim::items::EventKind::Picked => (1, 0),
            jj_sim::items::EventKind::Used { .. } => (0, 1),
            jj_sim::items::EventKind::Expired => (0, 0),
        };
        if bot {
            out.bot_picked += picked;
            out.bot_used += used;
        } else {
            out.seat_picked += picked;
            out.seat_used += used;
        }
    }
    out
}

/// Council review 2026-11-15 (#2, #3): on generated tracks, bots take boxes and use what they get (so does an idle
/// player's car), the order still changes after the first 30 s, and skill shows: on average over the seeds the Hard
/// bots finish ahead of the Normal ones and the Normal ones ahead of the Easy ones, though the Easy bots start in front.
/// Prints each race (`--nocapture`).
#[test]
fn bots_pick_up_and_use_items_and_pass_so_skill_decides_the_order() {
    let seeds: Vec<u64> = (0..40u64)
        .filter(|&s| {
            let p = jj_procgen::playtest::prepare(s);
            p.valid && p.course.class.name() == "standard"
        })
        .take(4)
        .collect();
    assert_eq!(seeds.len(), 4, "standard tracks in the first 40 seeds");
    let mut mean = [0.0f64; 3];
    let mut n = [0u32; 3];
    let (mut picked, mut used, mut changes) = (0, 0, 0);
    for &seed in &seeds {
        let r = bot_race(seed, 2);
        eprintln!(
            "seed {seed}: race {} s, places {:?}, changes {} (after 30 s {}), bots picked {} used {}, idle seat picked {} used {}, wrecks {} recoveries {}",
            r.race_s,
            r.places,
            r.changes,
            r.changes_after_30s,
            r.bot_picked,
            r.bot_used,
            r.seat_picked,
            r.seat_used,
            r.wrecks,
            r.recoveries
        );
        for &(skill, place) in &r.places {
            // A bot that didn't finish counts as last of the seven.
            mean[skill as usize] += if place == 0 { 8.0 } else { place as f64 };
            n[skill as usize] += 1;
        }
        picked += r.bot_picked;
        used += r.bot_used;
        changes += r.changes_after_30s;
    }
    for k in 0..3 {
        mean[k] /= f64::from(n[k].max(1));
    }
    eprintln!(
        "mean place easy {:.2} normal {:.2} hard {:.2}; bots picked {picked} used {used}; changes after 30 s {changes}",
        mean[0], mean[1], mean[2]
    );
    assert!(
        picked >= 4 && used >= 4,
        "bots take and use items: {picked} / {used}"
    );
    assert!(
        changes >= 4,
        "the order still changes after 30 s: {changes}"
    );
    assert!(
        mean[2] < mean[1] && mean[1] < mean[0],
        "Hard ahead of Normal ahead of Easy on average: {mean:?}"
    );
}

/// Council review round 3 (#3, #7): the host menu addresses a bot by its id, so a second press on a row that's already
/// gone does nothing (by index it took the next bot down); a new bot gets a new id. Laps start on Auto (the track's
/// length class decides), the room view saying which number that is.
#[test]
fn bots_are_addressed_by_id_and_laps_start_on_auto() {
    let mut h = Host::new(&init()).unwrap();
    let ui = |h: &mut Host, ui: UiCommand| {
        h.handle(
            &MainToSim::Ui {
                command: CommandId(1),
                ui,
            }
            .encode(),
        )
        .unwrap();
        let mut now = h.last_us.map_or(0, |t| t + 8_334);
        for _ in 0..2 {
            h.advance(now);
            now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let ids = |h: &Host| -> Vec<u64> {
        room(h)["botList"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["id"].as_u64().unwrap())
            .collect()
    };
    let r = room(&h);
    assert_eq!(r["lapsAuto"], true, "{r}");
    let auto_laps = h.effective_laps();
    assert_eq!(r["nextLaps"], auto_laps, "the greybox's own length class");
    assert_eq!(r["laps"], auto_laps);
    ui(&mut h, UiCommand::SetLaps { laps: 5 });
    let r = room(&h);
    assert_eq!(
        (r["lapsAuto"].clone(), r["nextLaps"].clone()),
        (false.into(), 5.into())
    );
    ui(&mut h, UiCommand::SetLaps { laps: 0 });
    let r = room(&h);
    assert_eq!(
        (r["lapsAuto"].clone(), r["nextLaps"].clone()),
        (true.into(), auto_laps.into())
    );

    ui(&mut h, UiCommand::SetBots { n: 4 });
    assert_eq!(ids(&h), [0, 1, 2, 3]);
    // br-654o.2.14.1: a bot added from the Host menu starts on Easy, the level a first evening can race.
    assert!(
        room(&h)["botList"]
            .as_array()
            .unwrap()
            .iter()
            .all(|b| b["skill"] == 0),
        "new bots start on Easy: {}",
        room(&h)["botList"]
    );
    ui(&mut h, UiCommand::SetBotSkill { id: 2, skill: 2 });
    // The host presses Remove on bot 1 twice (the second on a row still drawn from the last room view).
    ui(&mut h, UiCommand::RemoveBot { id: 1 });
    ui(&mut h, UiCommand::RemoveBot { id: 1 });
    assert_eq!(ids(&h), [0, 2, 3], "only bot 1 went");
    assert_eq!(room(&h)["botList"][1]["skill"], 2, "bot 2 kept its skill");
    ui(&mut h, UiCommand::SetBots { n: 4 });
    assert_eq!(ids(&h), [0, 2, 3, 4], "a new bot, a new id");
    assert_eq!(
        room(&h)["botList"][3]["skill"],
        0,
        "and it starts on Easy whatever the others are on"
    );
    ui(&mut h, UiCommand::SetBotAssist { id: 4, level: 1 });
    assert_eq!(room(&h)["botList"][3]["assist"], 1);
}

/// Council review round 3 (#3, #6): in a paused race the Host menu's settings apply at once and show in the room view,
/// as a joiner's claim already does (they used to wait for Resume, so every press looked like a miss), with the sim
/// frozen: no tick runs and the race state is untouched. A bot removed mid-race keeps its car, slot and place to the end
/// of the round; the journal still replays bit for bit to the live hash.
#[test]
fn host_menu_settings_apply_while_paused_and_the_journal_still_replays() {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |h: &mut Host, ui: UiCommand| {
        h.handle(
            &MainToSim::Ui {
                command: CommandId(1),
                ui,
            }
            .encode(),
        )
        .unwrap();
    };
    let send = |h: &mut Host, p: &str, cmd: ControllerCmd| {
        h.handle(&net(p, Channel::Cmd, cmd.encode())).unwrap()
    };
    let mut now = 0u64;
    let step = |h: &mut Host, frames: u64, now: &mut u64| {
        for _ in 0..frames {
            h.advance(*now);
            *now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    ui(&mut h, UiCommand::SetLaps { laps: 1 });
    ui(&mut h, UiCommand::SetBots { n: 3 });
    for (k, p) in ["pa", "pb"].into_iter().enumerate() {
        send(
            &mut h,
            p,
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(p.into()),
                resume: Some(format!("s-{p}")),
            },
        );
        send(
            &mut h,
            p,
            ControllerCmd::Claim {
                request: RequestId(k as u32 + 1),
                name: p.to_uppercase(),
            },
        );
        send(&mut h, p, ControllerCmd::Ready { on: true });
    }
    for _ in 0..(120 * 10) {
        step(&mut h, 1, &mut now);
        if h.phase() == Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), Phase::Running);
    step(&mut h, 120, &mut now);
    let pb = room(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "PB")
        .unwrap()["seat"]
        .as_u64()
        .unwrap() as u32;

    // The host pauses and works the menu: Race rules, bots and a seat's learner help.
    ui(&mut h, UiCommand::Pause { on: true });
    step(&mut h, 2, &mut now);
    let (frozen, hash) = (h.tick(), h.state_hash());
    ui(&mut h, UiCommand::SetMode { derby: true });
    ui(&mut h, UiCommand::SetDerbyLength { ms: 60_000 });
    ui(&mut h, UiCommand::SetLaps { laps: 0 });
    ui(&mut h, UiCommand::RemoveBot { id: 1 });
    ui(&mut h, UiCommand::RemoveBot { id: 1 });
    ui(&mut h, UiCommand::SetBots { n: 3 });
    ui(&mut h, UiCommand::SetSeatAssist { seat: pb, level: 2 });
    step(&mut h, 3, &mut now);
    let r = room(&h);
    assert_eq!(r["nextMode"], "derby", "{r}");
    assert_eq!(r["derbyMs"], 60_000);
    assert_eq!(r["lapsAuto"], true);
    assert_eq!(r["laps"], 1, "the race on now keeps its laps");
    let ids: Vec<u64> = r["botList"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["id"].as_u64().unwrap())
        .collect();
    assert_eq!(ids, [0, 2, 3], "bot 1 out once, a new bot 3 in");
    assert!(
        r["botList"][2]["slot"].is_null(),
        "the new bot races from the next round"
    );
    let cars: Vec<u64> = r["botCars"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["id"].as_u64().unwrap())
        .collect();
    assert_eq!(
        cars,
        [0, 1, 2],
        "bot 1's car races on to the end of the round"
    );
    assert!(r["botCars"][1]["position"].is_u64(), "with its place: {r}");
    let seat_b = |r: &serde_json::Value| {
        r["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["seat"] == pb)
            .cloned()
    };
    assert_eq!(seat_b(&r).unwrap()["assist"], 2);
    assert_eq!(h.tick(), frozen, "no tick ran");
    assert_eq!(h.state_hash(), hash, "the race state is untouched");
    assert_eq!(h.pause_mask(), Pause::Manual as u32, "still paused");

    // Remove player applies in the pause too (its car stops as a Leave's does).
    ui(
        &mut h,
        UiCommand::RemoveSeat {
            seat: jj_types::SeatId(pb),
        },
    );
    step(&mut h, 3, &mut now);
    assert!(
        seat_b(&room(&h)).is_none(),
        "PB is out during the pause: {}",
        room(&h)
    );
    assert_eq!(h.tick(), frozen, "still no tick");

    // Resume: the race runs on, and its journal replays to the live hash.
    ui(&mut h, UiCommand::Pause { on: false });
    for _ in 0..(120 * 6) {
        step(&mut h, 1, &mut now);
        if h.tick() > frozen + 240 {
            break;
        }
    }
    assert!(h.tick() > frozen + 240, "the race resumed");
    let replayed = Sim::replay_with(
        &h.map,
        &jj_procgen::registry(),
        h.vehicles.iter().map(|(_, p)| p.clone()).collect(),
        h.sim.journal(),
        h.tick(),
    );
    assert_eq!(replayed.state_hash(), h.sim.state_hash(), "bit for bit");

    // The removed bot finishes under its own slot (its number on the TV), not "#0".
    let mut guard = 0;
    while h.phase() != Phase::Intermission {
        step(&mut h, 1, &mut now);
        guard += 1;
        assert!(guard < 600 * 120, "the race ends");
    }
    let r = room(&h);
    let slots: Vec<u64> = r["botResults"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["index"].as_u64().unwrap())
        .collect();
    assert_eq!(slots, [0, 1, 2], "every bot car that raced has a row: {r}");
}

/// br-654o.4.2: a car keeps its number for the whole round. A newcomer who claims a seat while a round with bots runs
/// renumbers nobody and takes a number above every car on the field (it used to take the next seat number, which pushed
/// every bot's number up by one mid-race: a callout named the wrong car and two cars wore one number). Seat numbers
/// stay for good, the results show the bots under the numbers they raced with, and the next round's bots take the
/// lowest numbers no seat holds. Three bots and two seats are a sample, not a limit.
#[test]
fn a_newcomer_mid_round_renumbers_no_car_and_collides_with_none() {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |h: &mut Host, ui: UiCommand| {
        h.handle(
            &MainToSim::Ui {
                command: CommandId(1),
                ui,
            }
            .encode(),
        )
        .unwrap();
    };
    let send = |h: &mut Host, p: &str, cmd: ControllerCmd| {
        h.handle(&net(p, Channel::Cmd, cmd.encode())).unwrap()
    };
    let mut now = 0u64;
    let step = |h: &mut Host, frames: u64, now: &mut u64| {
        for _ in 0..frames {
            h.advance(*now);
            *now += 8_334;
            while h.next_message().is_some() {}
        }
    };
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let claim = |h: &mut Host, p: &str, k: u32| {
        send(
            h,
            p,
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(p.into()),
                resume: Some(format!("s-{p}")),
            },
        );
        send(
            h,
            p,
            ControllerCmd::Claim {
                request: RequestId(k),
                name: p.to_uppercase(),
            },
        );
    };
    let numbers = |r: &serde_json::Value, key: &str| -> Vec<u64> {
        r[key]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["number"].as_u64().unwrap())
            .collect()
    };
    let run_to = |h: &mut Host, now: &mut u64, want: Phase| {
        for _ in 0..(120 * 40) {
            step(h, 1, now);
            if h.phase() == want {
                break;
            }
        }
        assert_eq!(h.phase(), want);
    };
    ui(&mut h, UiCommand::SetLaps { laps: 1 });
    ui(&mut h, UiCommand::SetBots { n: 3 });
    claim(&mut h, "pa", 1);
    step(&mut h, 2, &mut now);
    assert_eq!(
        numbers(&room(&h), "botList"),
        [2, 3, 4],
        "in the lobby the bots show the numbers the grid will give them"
    );
    send(&mut h, "pa", ControllerCmd::Ready { on: true });
    run_to(&mut h, &mut now, Phase::Running);
    step(&mut h, 60, &mut now);
    let before = room(&h);
    assert_eq!(
        numbers(&before, "botCars"),
        [2, 3, 4],
        "seat #1, then the bots: {before}"
    );
    let cars: Vec<u64> = before["botCars"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["car"].as_u64().unwrap())
        .collect();

    // A newcomer drops in mid-race.
    claim(&mut h, "pb", 2);
    step(&mut h, 240, &mut now);
    let after = room(&h);
    assert_eq!(
        numbers(&after, "botCars"),
        [2, 3, 4],
        "every bot car wears the number it started with: {after}"
    );
    assert_eq!(numbers(&after, "botList"), [2, 3, 4]);
    assert_eq!(
        after["botCars"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["car"].as_u64().unwrap())
            .collect::<Vec<_>>(),
        cars
    );
    let seat = |r: &serde_json::Value, name: &str| {
        r["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == name)
            .cloned()
            .unwrap()
    };
    assert_eq!(seat(&after, "PA")["number"], 1);
    assert_eq!(
        seat(&after, "PB")["number"],
        5,
        "the newcomer is numbered above every car of the round"
    );
    assert!(seat(&after, "PB")["car"].is_u64(), "and is racing: {after}");

    // The results name the bots by the numbers they raced with; the next round's bots take the lowest free numbers, and
    // the seats keep theirs.
    for p in ["pa", "pb"] {
        send(&mut h, p, ControllerCmd::Ready { on: true });
    }
    for _ in 0..(120 * 400) {
        step(&mut h, 1, &mut now);
        if !room(&h)["botResults"].as_array().unwrap().is_empty()
            && h.phase() != Phase::Running
            && h.phase() != Phase::Finalising
        {
            break;
        }
    }
    let done = room(&h);
    let mut raced = numbers(&done, "botResults");
    raced.sort_unstable();
    assert_eq!(raced, [2, 3, 4], "{done}");
    assert_eq!(
        seat(&done, "PB")["number"],
        5,
        "a seat's number is for good"
    );
    // A third player joins once the round is over and its cars are gone: the next seat number, as ever.
    for _ in 0..(120 * 120) {
        step(&mut h, 1, &mut now);
        if h.phase() == Phase::Lobby {
            break;
        }
    }
    if h.phase() == Phase::Lobby {
        claim(&mut h, "pc", 3);
        step(&mut h, 2, &mut now);
        let lobby = room(&h);
        assert_eq!(seat(&lobby, "PC")["number"], 6, "{lobby}");
        assert_eq!(
            numbers(&lobby, "botList"),
            [2, 3, 4],
            "the next grid's bots take the lowest numbers no seat holds"
        );
    }
}

/// Council review rounds 2-3: host pads were "Player 1, 2, 3, 8, 9, 10" all night. A host pad's seat is named from the join
/// card's name list (`names.json`), never a name a seat already has (a phone's "Davo" stays the only Davo), the same room
/// replays the same names (R90), and the seats keep them into the next round.
#[test]
fn host_pads_get_names_from_the_name_list_and_keep_them_across_rounds() {
    let names_of = |h: &Host| -> Vec<String> {
        serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap()["seats"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["name"].as_str().unwrap().to_string())
            .collect()
    };
    let seat_up = |phone_name: &str| {
        let mut h = Host::new(&init()).unwrap();
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("ph".into()),
            resume: Some("s-ph".into()),
        }
        .encode();
        h.handle(&net("ph", Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: phone_name.into(),
        }
        .encode();
        h.handle(&net("ph", Channel::Cmd, claim)).unwrap();
        h.step_one();
        for source in [1, 2, 3] {
            h.handle(&pad(source, [0, 32_767], 0)).unwrap();
            h.step_one();
            h.handle(&pad(source, [0, 0], 0)).unwrap();
            h.step_one();
        }
        h
    };
    let list = local_names();
    assert!(list.len() > 12, "the name list loads: {list:?}");
    let mut h = seat_up("Davo");
    let names = names_of(&h);
    assert_eq!(names.len(), 4, "a phone and three pads: {names:?}");
    for n in &names[1..] {
        assert!(!n.starts_with("Player"), "a host pad has a name: {names:?}");
        assert!(list.contains(n), "from the name list: {n}");
    }
    let mut folded: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    folded.sort();
    folded.dedup();
    assert_eq!(folded.len(), 4, "every name differs: {names:?}");
    // The same room and the same pads replay the same names, whatever the phone is called.
    let again = names_of(&seat_up("Davo"));
    assert_eq!(again, names, "replayed bit for bit");
    // Into the next round: the seats keep their names.
    h.handle(
        &MainToSim::Ui {
            command: CommandId(1),
            ui: UiCommand::StartRound,
        }
        .encode(),
    )
    .unwrap();
    let mut now = 0u64;
    let mut guard = 0;
    while h.phase() != jj_session::director::Phase::Running {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
        guard += 1;
        assert!(guard < 120 * 30, "the round starts: {:?}", h.phase());
    }
    assert!(h.sim.end_race_now());
    while h.phase() != jj_session::director::Phase::Intermission {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
        guard += 1;
        assert!(guard < 120 * 60, "the results: {:?}", h.phase());
    }
    assert_eq!(names_of(&h), names, "the names hold into the next round");
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let result_names: Vec<&str> = room["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["name"].as_str().unwrap())
        .collect();
    for n in &names {
        assert!(
            result_names.contains(&n.as_str()),
            "{n} in the results: {result_names:?}"
        );
    }
}

/// Council review round 3 (#5): a player the host removes mid-race isn't in that round's results as if they raced to the
/// end ("– #2 Shazza +0"): the one still racing is. Their standings row (earlier points) stays.
#[test]
fn a_player_removed_mid_race_is_not_in_that_rounds_results() {
    let mut h = Host::new(&init()).unwrap();
    for (k, p) in ["pa", "pb"].iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s-{p}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(k as u32 + 1),
            name: p.to_uppercase(),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    let mut now = 0u64;
    let mut step = |h: &mut Host| {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
    };
    let mut guard = 0;
    while h.phase() != jj_session::director::Phase::Running {
        step(&mut h);
        guard += 1;
        assert!(guard < 120 * 30, "the race starts");
    }
    let room = |h: &Host| serde_json::from_str::<serde_json::Value>(&h.room_json()).unwrap();
    let seat_b = room(&h)["seats"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["name"] == "PB")
        .unwrap()["seat"]
        .as_u64()
        .unwrap() as u32;
    for _ in 0..120 {
        step(&mut h);
    }
    h.handle(
        &MainToSim::Ui {
            command: CommandId(9),
            ui: UiCommand::RemoveSeat {
                seat: jj_types::SeatId(seat_b),
            },
        }
        .encode(),
    )
    .unwrap();
    for _ in 0..3 {
        step(&mut h);
    }
    assert!(h.sim.end_race_now());
    while h.phase() != jj_session::director::Phase::Intermission {
        step(&mut h);
        guard += 1;
        assert!(guard < 120 * 60, "the results: {:?}", h.phase());
    }
    let r = room(&h);
    let names: Vec<&str> = r["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["PA"], "only the player still racing: {r}");
}

/// Council review round 3 (#8): after a derby, Round complete's Race switch makes the next round a race. The arena already
/// preparing in the background is prepared again as a course, so the next round is on a course, not in the bowl.
#[test]
fn switching_to_race_on_round_complete_after_a_derby_races_next() {
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetMode { derby: true })).unwrap();
    h.handle(&ui(UiCommand::SetDerbyLength { ms: 30_000 }))
        .unwrap();
    h.handle(&ui(UiCommand::SetIntermission { ms: 5_000 }))
        .unwrap();
    for (k, p) in ["p1", "p2"].iter().enumerate() {
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId((*p).into()),
            resume: Some(format!("s{k}")),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, hello)).unwrap();
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: format!("Ava{k}"),
        }
        .encode();
        h.handle(&net(p, Channel::Cmd, claim)).unwrap();
        h.handle(&net(
            p,
            Channel::Cmd,
            ControllerCmd::Ready { on: true }.encode(),
        ))
        .unwrap();
    }
    let mut now = 0u64;
    let mut step = |h: &mut Host| {
        h.advance(now);
        now += 8_334;
        while h.next_message().is_some() {}
    };
    let bowl = |h: &Host| {
        h.map
            .map
            .features
            .iter()
            .any(|f| f.kind == jj_map::model::FeatureKind::Bowl)
    };
    let mut guard = 0;
    while h.phase() != jj_session::director::Phase::Intermission {
        step(&mut h);
        guard += 1;
        assert!(
            guard < 120 * 90,
            "the derby runs to its results: {:?}",
            h.phase()
        );
    }
    assert!(bowl(&h), "the derby was in the bowl");
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(
        room["nextMode"], "derby",
        "the next round would be a derby again"
    );
    // The next round's arena prepared in the background while the results play.
    let arena_prep = h.round.director.preparation().map(|(id, _)| id);
    assert!(
        arena_prep.is_some() && h.round.prepared.is_some(),
        "an arena is ready for a derby next"
    );
    // The host presses Race on Round complete.
    h.handle(&ui(UiCommand::SetMode { derby: false })).unwrap();
    step(&mut h);
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    assert_eq!(room["nextMode"], "race");
    // The arena is dropped and the next map prepared again as a course (in the browser, main builds it: `arenaCars` none;
    // without main, this test host keeps its own map, so the course itself isn't checked here).
    let course_prep = h.round.director.preparation().map(|(id, _)| id);
    assert!(
        course_prep > arena_prep,
        "prepared again: {arena_prep:?} -> {course_prep:?}"
    );
    assert!(h.round.prepared.is_none(), "no arena waits for the race");
    while !(h.phase() == jj_session::director::Phase::Running && h.sim.race().started_at.is_some())
    {
        step(&mut h);
        guard += 1;
        assert!(guard < 120 * 200, "a race follows: {:?}", h.phase());
    }
    assert!(h.sim.derby().is_none(), "the next round is a race");
}

/// br-pz5a.3: a weapon's use and its hit reach the TV (`ItemUsed`, `ItemHit`: who hit whom with what) and both phones (the
/// thrower's says it landed, the victim's what got it), through the real host path.
#[test]
fn a_weapon_use_and_its_hit_reach_the_tv_and_both_phones() {
    use jj_protocol::abi::SimEvent;
    use jj_protocol::items::{ItemEventKind, ItemId};
    let mut h = Host::new(&init()).unwrap();
    let send = |h: &mut Host, cmd: ControllerCmd| {
        h.handle(&net("hub-weapons", Channel::Cmd, cmd.encode()))
            .unwrap();
    };
    let wrapped = |source, cmd| ControllerCmd::ForSource {
        source: SourceHandle(source),
        cmd: Box::new(cmd),
    };
    send(
        &mut h,
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("hub-weapons".into()),
            resume: None,
        },
    );
    for source in [7, 9] {
        send(
            &mut h,
            wrapped(
                source,
                ControllerCmd::Claim {
                    request: RequestId(source.into()),
                    name: format!("Pad {source}"),
                },
            ),
        );
    }
    h.step_one();
    for source in [7, 9] {
        send(&mut h, wrapped(source, ControllerCmd::Ready { on: true }));
    }
    for _ in 0..1200 {
        h.step_one();
        if h.phase() == jj_session::director::Phase::Running {
            break;
        }
    }
    assert_eq!(h.phase(), jj_session::director::Phase::Running);
    for _ in 0..240 {
        h.step_one();
    }
    let seat_of = |h: &Host, source| {
        h.seats
            .seats()
            .find(|s| s.source == SourceHandle(source))
            .unwrap()
            .id
    };
    let (thrower, victim) = (seat_of(&h, 7), seat_of(&h, 9));
    let (a, b) = (
        h.inputs[&thrower].car.unwrap(),
        h.inputs[&victim].car.unwrap(),
    );
    assert!(!h.sim.is_protected(a) && !h.sim.is_protected(b));
    // The victim parked 18 m ahead of the thrower, on its line.
    let s = h.sim.car_state(a).unwrap();
    let (hx, hz) = (s.heading.sin(), s.heading.cos());
    let at = |d: f32| jj_sim::SpawnPose {
        x: s.position[0] + hx * d,
        y: s.position[1] + 0.3,
        z: s.position[2] + hz * d,
        heading: s.heading,
    };
    h.sim.place_car(a, at(0.0), 0.0, [0.0; 3]);
    h.sim.place_car(b, at(18.0), 0.0, [0.0; 3]);
    for _ in 0..60 {
        h.step_one();
    }
    while h.next_message().is_some() {}
    h.sim.pickup_item(a, thrower, ItemId::Thong).unwrap();
    assert!(h.sim.utility(a, jj_sim::UtilityKind::Forward));
    let (mut events, mut phones) = (Vec::new(), Vec::new());
    for _ in 0..240 {
        h.step_one();
        while let Some(m) = h.next_message() {
            match m {
                SimToMain::Events { batch } => events.extend(batch),
                SimToMain::Outbound {
                    channel: Channel::Cmd,
                    bytes,
                    ..
                } => {
                    if let Ok(HostCmd::ForSource { source, cmd }) = HostCmd::decode(&bytes)
                        && let HostCmd::ItemEvent(e) = *cmd
                    {
                        phones.push((source, e));
                    }
                }
                _ => {}
            }
        }
    }
    assert!(
        events.contains(&SimEvent::ItemUsed {
            car: a.0,
            seat: Some(thrower),
            item: ItemId::Thong,
            forward: true,
        }),
        "the TV hears the use: {events:?}"
    );
    assert!(
        events.contains(&SimEvent::ItemHit {
            by: a.0,
            victim: b.0,
            item: ItemId::Thong,
        }),
        "the TV hears who hit whom with what: {events:?}"
    );
    let hit_on = |source| {
        phones.iter().any(|(s, e)| {
            *s == SourceHandle(source)
                && e.owner == thrower
                && e.item == ItemId::Thong
                && e.kind
                    == ItemEventKind::Hit {
                        target: Some(victim),
                    }
        })
    };
    assert!(hit_on(7), "the thrower's phone hears it landed: {phones:?}");
    assert!(
        hit_on(9),
        "the victim's phone hears what got it: {phones:?}"
    );
    // br-654o.1.2: the three seconds no weapon can hit the victim are in the snapshot (flags bit 12), so the TV can draw
    // the shield; the thrower has none, and it ends with the sim's own shield.
    let shielded = |h: &Host, car: jj_sim::CarId| {
        let mut buf = vec![0; h.snapshot_size()];
        h.write_snapshot(&mut buf);
        (0..)
            .map(|k| SNAPSHOT_HEADER + k * SNAPSHOT_CAR)
            .take_while(|at| at + SNAPSHOT_CAR <= buf.len())
            .find(|&at| u32::from_le_bytes(buf[at..at + 4].try_into().unwrap()) == car.0)
            .map(|at| {
                u32::from_le_bytes(buf[at + 52..at + 56].try_into().unwrap()) & (1 << 12) != 0
            })
            .unwrap()
    };
    assert!(h.sim.hit_shielded(b), "the hit is under three seconds old");
    assert!(shielded(&h, b), "the snapshot marks the car just hit");
    assert!(!shielded(&h, a), "and not the thrower");
    for _ in 0..jj_sim::items::HIT_SHIELD_TICKS {
        h.step_one();
    }
    assert!(
        !h.sim.hit_shielded(b) && !shielded(&h, b),
        "the mark ends with the shield"
    );
    // br-654o.1.2.1: a second thong flung at the car while its shield is up flies through it, and the TV hears that
    // refusal once (who threw what at whom), so a weapon that does nothing is explained.
    let tv_events = |h: &mut Host, ticks: u32, stop_at_hit: bool| {
        let mut events = Vec::new();
        for _ in 0..ticks {
            h.step_one();
            while let Some(m) = h.next_message() {
                if let SimToMain::Events { batch } = m {
                    events.extend(batch);
                }
            }
            if stop_at_hit && events.iter().any(|e| matches!(e, SimEvent::ItemHit { .. })) {
                break;
            }
        }
        events
    };
    let fling = |h: &mut Host| {
        h.sim.place_car(a, at(0.0), 0.0, [0.0; 3]);
        h.sim.place_car(b, at(18.0), 0.0, [0.0; 3]);
        h.sim.pickup_item(a, thrower, ItemId::Thong).unwrap();
        assert!(h.sim.utility(a, jj_sim::UtilityKind::Forward));
    };
    fling(&mut h);
    let first = tv_events(&mut h, 240, true);
    assert!(
        first.iter().any(|e| matches!(e, SimEvent::ItemHit { .. })),
        "the first thong lands: {first:?}"
    );
    fling(&mut h);
    let second = tv_events(&mut h, 120, false);
    let refused: Vec<_> = second
        .iter()
        .filter(|e| matches!(e, SimEvent::ItemShielded { .. } | SimEvent::ItemHit { .. }))
        .collect();
    assert_eq!(
        refused,
        [&SimEvent::ItemShielded {
            by: a.0,
            victim: b.0,
            item: ItemId::Thong,
        }],
        "the shield refuses the second thong, once, and nothing lands: {second:?}"
    );
}

/// br-654o.2.1, .2.4, .2.5 (owner 2026-12-14: "a clear way to have fun in races"): a race tells a seat's TV tile and its
/// phone what is going on. Before the lights the phone's HUD carries the race's laps; the last lap starting is one event
/// and one phone call; every place call is a place the car really holds, follows on from the last one called, obeys the
/// hold-off, and reaches the phone with the number the other car wears; and the gap to the next car is in the HUD and the
/// room view.
#[test]
fn a_race_tells_the_tile_and_the_phone_its_laps_the_final_lap_each_place_held_and_the_gap() {
    use jj_protocol::abi::SimEvent;
    use jj_protocol::cmd::RaceCall;
    use jj_protocol::state::HudUpdate;
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetLaps { laps: 2 })).unwrap();
    h.handle(&ui(UiCommand::SetBots { n: 6 })).unwrap();
    for (i, skill) in [0u8, 0, 1, 1, 2, 2].into_iter().enumerate() {
        h.handle(&ui(UiCommand::SetBotSkill {
            id: i as u32,
            skill,
        }))
        .unwrap();
    }
    for c in [
        ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("p1".into()),
            resume: Some("s".into()),
        },
        ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        },
    ] {
        h.handle(&net("p1", Channel::Cmd, c.encode())).unwrap();
    }
    for _ in 0..4 {
        h.step_one();
    }
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    let place_of = |h: &Host, car: u32| {
        h.sim
            .race()
            .standings()
            .iter()
            .position(|r| r.car == car)
            .map(|p| p as u32 + 1)
    };
    let mut countdown_laps = Vec::new();
    let mut finals = Vec::new();
    // Each place call: the tick, (place, was, other car), and the place the car held when it was popped.
    type Called = (u32, u32, Option<u32>);
    let mut places: Vec<(u64, Called, Option<u32>)> = Vec::new();
    let mut phone = Vec::new();
    let mut hud_gaps = Vec::new();
    let mut room_gaps = 0;
    let mut guard = 0u64;
    let mut sunk = false;
    while h.phase() != Phase::Intermission {
        // br-nfs9: Ava's phone sends its sticks at rest at 20 Hz, as a real one does.
        if guard.is_multiple_of(6) {
            neutral_refresh(&mut h, &["p1"], (guard / 6) as u16);
        }
        h.step_one();
        guard += 1;
        assert!(guard < 600 * 120, "the race ends");
        let (phase, tick) = (h.phase(), h.sim.tick());
        // The race is set up to change the seat's place both ways. The seat's car runs on the autopilot at full pace
        // (the idle autopilot would crawl). The bots crawl for 20 s, so it passes them; then they run at full pace
        // while the seat's car is wrecked every second and a quarter until it is last.
        if let Some(go) = h.sim.race().started_at.filter(|_| phase == Phase::Running) {
            let t = tick - go;
            let mine = h.inputs.values().find_map(|i| i.car).unwrap();
            if t == 1 {
                h.sim.set_autopilot(mine, true);
            }
            if h.sim.bot_pace(mine) != Some(1000) {
                h.sim.set_bot_pace(mine, 1000);
            }
            let bots = h.round.bot_cars.clone();
            if t == 1 || t == 20 * 120 {
                for &bot in &bots {
                    h.sim.set_bot_pace(bot, if t == 1 { 300 } else { 1000 });
                }
            }
            let last = place_of(&h, mine.0) == Some(bots.len() as u32 + 1);
            if (20 * 120..120 * 120).contains(&t) && t.is_multiple_of(150) && !last && !sunk {
                h.sim.wreck(mine);
            } else if t > 20 * 120 && last {
                sunk = true;
            }
        }
        while let Some(m) = h.next_message() {
            match m {
                SimToMain::Events { batch } => {
                    for e in batch {
                        match e {
                            SimEvent::FinalLap { car, seat } => {
                                finals.push((car, seat, h.sim.race().laps_completed(car)));
                            }
                            SimEvent::PlaceChanged {
                                car,
                                place,
                                was,
                                other,
                                ..
                            } => places.push((tick, (place, was, other), place_of(&h, car))),
                            _ => {}
                        }
                    }
                }
                SimToMain::Outbound {
                    channel: Channel::Cmd,
                    bytes,
                    ..
                } => {
                    if let Ok(HostCmd::RaceCall(call)) = HostCmd::decode(&bytes) {
                        phone.push(call);
                    }
                }
                SimToMain::Outbound {
                    channel: Channel::State,
                    bytes,
                    ..
                } => {
                    let hud = HudUpdate::decode(&bytes).unwrap().hud;
                    if phase == Phase::Countdown {
                        countdown_laps.push((hud.position, hud.lap));
                    }
                    hud_gaps.extend(hud.gap);
                }
                _ => {}
            }
        }
        // Once a second while racing: the room view's gap is the next car in the standings and how far it is.
        if phase == Phase::Running && tick.is_multiple_of(120) {
            let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
            let seat = &room["seats"][0];
            let car = seat["car"].as_u64().unwrap() as u32;
            let order = h.sim.race().standings();
            let at = order.iter().position(|r| r.car == car).unwrap();
            if seat["gap"].is_null() {
                continue;
            }
            room_gaps += 1;
            let other = if at > 0 { order[at - 1] } else { order[1] };
            assert_eq!(seat["gap"]["car"], other.car, "the next car: {seat}");
            assert_eq!(seat["gap"]["ahead"], at > 0);
            assert_eq!(
                seat["gap"]["m"].as_u64().unwrap(),
                (other.progress_m - order[at].progress_m).abs().round() as u64
            );
        }
    }
    let seat = h.seats.seats().next().unwrap().id;
    let car = h.inputs[&seat].car.unwrap().0;
    // The start: every HUD of the countdown carries the laps and no place.
    assert!(!countdown_laps.is_empty(), "the countdown sends HUDs");
    assert!(
        countdown_laps.iter().all(|&l| l == (None, Some((0, 2)))),
        "lap 0 of 2 before the lights: {countdown_laps:?}"
    );
    // The final lap: once, as the first lap of two ends, on the TV and the phone.
    assert_eq!(finals, [(car, seat, 1)], "one FINAL LAP for the seat's car");
    assert_eq!(
        phone.iter().filter(|c| **c == RaceCall::FinalLap).count(),
        1,
        "the phone hears it once: {phone:?}"
    );
    // Places: each call is the place held then, follows the last one called, and obeys the hold-off.
    assert!(!places.is_empty(), "a seat among six bots changes place");
    let go = h.sim.race().started_at.unwrap();
    for (k, &(tick, (place, was, other), held)) in places.iter().enumerate() {
        assert_eq!(
            held,
            Some(place),
            "call {k}: the car holds the place called"
        );
        assert_ne!(place, was, "call {k}: a change");
        assert_ne!(other, Some(car));
        assert!(
            tick >= go + calls::OPENING_TICKS + calls::SETTLE_TICKS,
            "call {k} at {tick}: nothing in the opening seconds (GO at {go})"
        );
        if k > 0 {
            let (before, (last, ..), _) = places[k - 1];
            assert_eq!(was, last, "call {k} follows the place last called");
            let wait = if place < was {
                calls::QUIET_TICKS
            } else {
                calls::QUIET_LOST_TICKS
            };
            assert!(
                place == 1 || tick - before >= wait,
                "call {k}: {} ticks after the last",
                tick - before
            );
        }
    }
    assert!(
        places
            .iter()
            .any(|&(_, (place, was, other), _)| place < was && other.is_some()),
        "a place won names the car passed: {places:?}"
    );
    assert!(
        places
            .iter()
            .any(|&(_, (place, was, other), _)| place > was && other.is_some()),
        "a place lost names the car that got past: {places:?}"
    );
    assert!(
        places
            .iter()
            .any(|&(_, (place, was, _), _)| place == 1 && was > 1),
        "the lead taken is called: {places:?}"
    );
    // The phone gets each place call, with the number the other car wears (the seat is #1, the bots #2 to #7).
    let on_phone: Vec<RaceCall> = phone
        .iter()
        .copied()
        .filter(|c| *c != RaceCall::FinalLap)
        .collect();
    let expected: Vec<RaceCall> = places
        .iter()
        .map(|&(_, (place, was, other), _)| RaceCall::Place {
            place: place as u16,
            was: was as u16,
            other: other.and_then(|c| h.worn_number(c)),
        })
        .collect();
    assert_eq!(on_phone, expected);
    assert!(
        expected.iter().all(|c| match c {
            RaceCall::Place { other, .. } => other.is_none_or(|n| (2..=7).contains(&n)),
            RaceCall::FinalLap => false,
        }),
        "bots wear the numbers after the seat's: {expected:?}"
    );
    // The gap: on the phone's HUD and in the room view while racing.
    assert!(room_gaps > 5, "the room view carries the gap: {room_gaps}");
    assert!(
        hud_gaps.len() > 50 && hud_gaps.iter().all(|g| (2..=7).contains(&g.number)),
        "the HUD carries the gap to a numbered car: {} of them",
        hud_gaps.len()
    );
}

/// A room for the clock tests: `laps`, `bots` Hard bots and a phone for each of `names`, claimed, and the round started.
fn clock_room(laps: u32, bots: u32, names: &[&str]) -> Host {
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetLaps { laps })).unwrap();
    h.handle(&ui(UiCommand::SetBots { n: bots })).unwrap();
    for id in 0..bots {
        h.handle(&ui(UiCommand::SetBotSkill { id, skill: 2 }))
            .unwrap();
    }
    for (i, name) in names.iter().enumerate() {
        let endpoint = format!("p{}", i + 1);
        for c in [
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId(endpoint.clone()),
                resume: Some(format!("s{i}")),
            },
            ControllerCmd::Claim {
                request: RequestId(1),
                name: (*name).into(),
            },
        ] {
            h.handle(&net(&endpoint, Channel::Cmd, c.encode())).unwrap();
        }
    }
    for _ in 0..4 {
        h.step_one();
    }
    h.handle(&ui(UiCommand::StartRound)).unwrap();
    h
}

/// br-654o.2.14 (owner 2026-12-14: "a clear way to have fun in races"; the evening of 16 Dec: most players read OUT OF
/// TIME behind Normal bots): a bot's finish starts no clock. With every bot home and the seat not, the room view and the
/// seat's phone say the clock waits for a player; the race runs to its hard limit, which both count down for its last
/// minute. br-654o.2.13: the seat's phone was never touched, so the host's autopilot had its car for most of the race
/// (taken off again here so the car never finishes): it is placed behind the bots and marked autopilot, with no points,
/// no place among the players and no award.
#[test]
fn bots_home_start_no_clock_the_screens_say_so_and_an_untouched_seat_scores_nothing() {
    use jj_protocol::state::HudUpdate;
    use jj_session::director::Phase;
    use jj_sim::race::{DEADLINE_SHOWN_TICKS, RaceEnd};
    let mut h = clock_room(1, 3, &["Ava"]);
    // (tick, waits, seconds left) from the phone's HUD and (tick, waits, ms left) from the room view, bots home.
    let (mut phone, mut room_clock) = (Vec::new(), Vec::new());
    let mut early = 0;
    let mut guard = 0u64;
    while h.phase() != Phase::Intermission {
        h.step_one();
        guard += 1;
        assert!(guard < 900 * 120, "the round ends");
        let (phase, tick) = (h.phase(), h.sim.tick());
        let first = h.sim.race().first_finish;
        // The seat's car never leaves the grid: nobody drives it, and the autopilot the host hands an idle seat's car to
        // is taken off again (the seat stays marked as the autopilot's: its player is away).
        if phase == Phase::Running
            && let Some(mine) = h.inputs.values().find_map(|i| i.car)
            && h.sim.has_autopilot(mine)
        {
            h.sim.set_autopilot(mine, false);
        }
        while let Some(m) = h.next_message() {
            if let SimToMain::Outbound {
                channel: Channel::State,
                bytes,
                ..
            } = m
                && phase == Phase::Running
            {
                let hud = HudUpdate::decode(&bytes).unwrap().hud;
                assert!(
                    !(hud.waits_for_player && hud.ends_in_s.is_some()),
                    "waiting or counting, never both: {hud:?}"
                );
                match first {
                    None if hud.ends_in_s.is_none() => {
                        assert!(!hud.waits_for_player, "nobody is home yet");
                        early += 1;
                    }
                    Some(f) if hud.tick.0 > f => {
                        phone.push((hud.tick.0, hud.waits_for_player, hud.ends_in_s))
                    }
                    _ => {}
                }
            }
        }
        if phase == Phase::Running && first.is_some() && tick.is_multiple_of(60) {
            let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
            room_clock.push((
                tick,
                room["raceWaitsForPlayer"].as_bool().unwrap(),
                room["raceEndsInMs"].as_u64(),
            ));
        }
    }
    let race = h.sim.race();
    let first = race.first_finish.expect("a bot finished");
    let deadline = race.deadline().unwrap();
    assert_eq!(race.window_from, None, "no player finished: no window");
    assert_eq!(
        race.over,
        Some((deadline, RaceEnd::Deadline)),
        "the hard limit ended it, {} s after the first bot",
        (deadline - first) / 120
    );
    // The old clock (the window and 30 s after the first car) would have ended it long before.
    assert!(deadline > first + race.finish_window_ticks() + 30 * 120);
    assert!(early > 50, "the race ran before the finish: {early} HUDs");
    let shown = deadline - DEADLINE_SHOWN_TICKS;
    type Shown = (u64, bool, Option<u16>);
    let (waiting, counting): (Vec<Shown>, Vec<Shown>) =
        phone.iter().copied().partition(|p| p.0 < shown);
    assert!(
        waiting.len() > 500 && waiting.iter().all(|p| p.1 && p.2.is_none()),
        "bots home, no player: every HUD says the clock waits ({} of them)",
        waiting.len()
    );
    assert!(counting.len() > 50, "the last minute counts down");
    for &(tick, waits, s) in &counting {
        assert!(!waits);
        assert_eq!(
            s.map(u64::from),
            Some((deadline - tick).div_ceil(120)),
            "seconds left at tick {tick}"
        );
    }
    assert_eq!(counting.first().and_then(|p| p.2), Some(60));
    for &(tick, waits, ms) in &room_clock {
        if tick < shown {
            assert!(waits && ms.is_none(), "the room view waits at tick {tick}");
        } else if tick < deadline {
            assert!(!waits, "the room view counts at tick {tick}");
            assert_eq!(ms, Some(super::tick_ms(deadline - tick)));
        }
    }
    assert!(room_clock.iter().filter(|c| c.1).count() > 100);
    // Placed by progress behind the bots that finished; nobody drove it, so it scores as a bot does.
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let bots = room["botResults"].as_array().unwrap();
    let finished = bots.iter().filter(|b| !b["timeMs"].is_null()).count() as u64;
    assert_eq!(finished, 3, "every bot finished: {bots:?}");
    let me = &room["results"][0];
    assert!(me["time_ms"].is_null(), "the seat did not finish: {me}");
    assert!(
        me["place"].as_u64().unwrap() > finished,
        "placed behind every finisher: {me} {bots:?}"
    );
    assert_eq!(
        (&me["autopilot"], &me["points"], &me["rank"], &me["award"]),
        (
            &serde_json::json!(true),
            &serde_json::json!(0),
            &serde_json::json!(0),
            &serde_json::Value::Null
        ),
        "an untouched phone's seat: {me}"
    );
    assert_eq!(room["standings"][0]["points"], 0);
}

/// br-654o.2.14, br-654o.2.13: two phones and three Hard bots. One phone is driven (the hands-off autopilot these tests
/// race with stands for its player), the other is never touched and the host's own autopilot takes its car at 18 s. The
/// bots come home first and the untouched phone's car second: neither starts the clock. The driven seat's finish does
/// (here it is the last car, so the round ends with it), and it is the round's first player with the points and an
/// award; the untouched seat is placed ahead of it over the line, marked autopilot, with nothing. Each phone is told
/// which it was as it crosses the line.
#[test]
fn the_first_driven_seat_starts_the_clock_and_scores_though_an_untouched_phone_finished_ahead() {
    use jj_protocol::state::HudUpdate;
    use jj_session::director::Phase;
    use jj_sim::race::RaceEnd;
    let mut h = clock_room(1, 3, &["Ava", "Bo"]);
    let mut driven: Option<CarId> = None;
    let mut idle: Option<CarId> = None;
    let mut slowed = false;
    // Each phone's `Finished` (autopilot or not), and whether a HUD ever counted the round down.
    let mut told: std::collections::BTreeMap<String, bool> = Default::default();
    let (mut waited, mut counted) = (0u32, 0u32);
    let mut guard = 0u64;
    while h.phase() != Phase::Intermission {
        // br-nfs9: both phones send their sticks at rest at 20 Hz, Bo's untouched one too: Bo is there, not driving.
        if guard.is_multiple_of(6) {
            neutral_refresh(&mut h, &["p1", "p2"], (guard / 6) as u16);
        }
        h.step_one();
        guard += 1;
        assert!(guard < 900 * 120, "the round ends");
        if h.phase() == Phase::Running && driven.is_none() {
            let cars: Vec<CarId> = h.inputs.values().filter_map(|i| i.car).collect();
            assert_eq!(cars.len(), 2);
            (driven, idle) = (Some(cars[0]), Some(cars[1]));
            // Ava drives from GO.
            h.sim.set_autopilot(cars[0], true);
        }
        // Once the host has taken both idle seats (Bo's for real, Ava's on top of her own driving), Ava is slowed so
        // Bo's untouched car comes home ahead of her. br-kbxc: 350 (was 450). Bo's car used to be put back on its grid
        // slot and rolled off at speed the moment the host's autopilot first pressed (it had sat 18 s, which the
        // stuck rule counted), and came home 6 ticks ahead of Ava at 450; from a standing start it is 2.8 s behind.
        if !slowed && h.inputs.values().filter(|i| i.dropped).count() == 2 {
            h.sim.set_bot_pace(driven.unwrap(), 350);
            slowed = true;
        }
        let phase = h.phase();
        while let Some(m) = h.next_message() {
            match m {
                SimToMain::Outbound {
                    endpoint,
                    channel: Channel::Cmd,
                    bytes,
                } => {
                    if let Ok(HostCmd::Finished { autopilot, .. }) = HostCmd::decode(&bytes) {
                        told.insert(endpoint.0, autopilot);
                    }
                }
                SimToMain::Outbound {
                    channel: Channel::State,
                    bytes,
                    ..
                } if phase == Phase::Running => {
                    let hud = HudUpdate::decode(&bytes).unwrap().hud;
                    waited += u32::from(hud.waits_for_player);
                    counted += u32::from(hud.ends_in_s.is_some());
                }
                _ => {}
            }
        }
    }
    let (driven, idle) = (driven.unwrap(), idle.unwrap());
    let race = h.sim.race();
    let done = |c: CarId| race.car(c.0).unwrap().finished_at.expect("finished");
    assert!(slowed, "the host took both idle seats");
    assert!(
        done(idle) < done(driven),
        "the untouched phone's car was home first"
    );
    assert!(race.first_finish.unwrap() < done(idle), "behind a bot");
    assert!(race.is_driven(driven.0) && !race.is_driven(idle.0));
    assert_eq!(
        race.window_from,
        Some(done(driven)),
        "the clock starts with the first car a player drove"
    );
    assert_eq!(race.over, Some((done(driven), RaceEnd::AllFinished)));
    assert!(
        waited > 100,
        "the phones were told the clock waits: {waited} HUDs"
    );
    assert_eq!(
        counted, 0,
        "no clock ran: the last car home was the first player"
    );
    assert_eq!(
        (told.get("p1"), told.get("p2")),
        (Some(&false), Some(&true)),
        "each phone is told whether the autopilot drove it"
    );
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let rows = room["results"].as_array().unwrap();
    let row = |name: &str| rows.iter().find(|r| r["name"] == name).unwrap();
    let (ava, bo) = (row("Ava"), row("Bo"));
    assert_eq!(
        (&ava["place"], &bo["place"]),
        (&serde_json::json!(5), &serde_json::json!(4))
    );
    assert_eq!(
        (&ava["rank"], &ava["points"], &ava["autopilot"]),
        (
            &serde_json::json!(1),
            &serde_json::json!(30),
            &serde_json::json!(false)
        ),
        "first among the players who drove: 25 and the finish bonus"
    );
    assert!(
        !ava["award"].is_null(),
        "the driven seat has its award: {ava}"
    );
    assert_eq!(
        (&bo["rank"], &bo["points"], &bo["autopilot"], &bo["award"]),
        (
            &serde_json::json!(0),
            &serde_json::json!(0),
            &serde_json::json!(true),
            &serde_json::Value::Null
        ),
        "the untouched phone: placed, nothing scored: {bo}"
    );
    assert!(!bo["time_ms"].is_null(), "it did finish: {bo}");
    let points = |name: &str| {
        let seat = room["seats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == name)
            .unwrap()["seat"]
            .clone();
        room["standings"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["seat"] == seat)
            .unwrap()["points"]
            .clone()
    };
    assert_eq!(
        (points("Ava"), points("Bo")),
        (serde_json::json!(30), serde_json::json!(0))
    );
}

/// br-654o.2.13 in a derby: a minute's round with two phones. One is driven from GO (the hands-off autopilot these
/// tests race with stands for its player); the other is never touched, so the host's own autopilot hunts with its car
/// from 18 s to the end, most of the round. The untouched seat is in the results by its raw points, marked autopilot,
/// with no round points, no place among the players and no award; the driven seat is the round's first player.
#[test]
fn a_derby_seat_nobody_touched_is_placed_by_its_points_and_scores_nothing() {
    use jj_session::director::Phase;
    let mut h = Host::new(&init()).unwrap();
    let ui = |ui: UiCommand| {
        MainToSim::Ui {
            command: CommandId(1),
            ui,
        }
        .encode()
    };
    h.handle(&ui(UiCommand::SetMode { derby: true })).unwrap();
    h.handle(&ui(UiCommand::SetDerbyLength { ms: 60_000 }))
        .unwrap();
    for (k, (p, name)) in [("p1", "Ava"), ("p2", "Bo")].iter().enumerate() {
        for c in [
            ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("t".into()),
                endpoint: EndpointId((*p).into()),
                resume: Some(format!("s{k}")),
            },
            ControllerCmd::Claim {
                request: RequestId(1),
                name: (*name).into(),
            },
            ControllerCmd::Ready { on: true },
        ] {
            h.handle(&net(p, Channel::Cmd, c.encode())).unwrap();
        }
    }
    let mut driven = None;
    let mut guard = 0u64;
    while h.phase() != Phase::Intermission {
        // br-nfs9: both phones send their sticks at rest at 20 Hz, Bo's untouched one too: Bo is there, not driving.
        if guard.is_multiple_of(6) {
            neutral_refresh(&mut h, &["p1", "p2"], (guard / 6) as u16);
        }
        h.step_one();
        while h.next_message().is_some() {}
        guard += 1;
        assert!(guard < 400 * 120, "the derby ends");
        if h.phase() == Phase::Running && driven.is_none() {
            let car = h.inputs.values().find_map(|i| i.car).unwrap();
            h.sim.set_autopilot(car, true);
            driven = Some(car);
        }
    }
    let driven = driven.unwrap();
    let idle = h
        .inputs
        .values()
        .filter_map(|i| i.car)
        .find(|&c| c != driven)
        .unwrap();
    let race = h.sim.race();
    let share = |c: CarId| {
        let r = race.car(c.0).unwrap();
        (r.absent_ticks, r.live_ticks)
    };
    assert_eq!(share(driven).0, 0, "the driven seat was never away");
    let (away, live) = share(idle);
    assert!(
        live >= 59 * 120 && away * 2 > live,
        "the untouched seat was away for most of the minute: {away} of {live} ticks"
    );
    assert!(race.is_driven(driven.0) && !race.is_driven(idle.0));
    let room: serde_json::Value = serde_json::from_str(&h.room_json()).unwrap();
    let rows = room["results"].as_array().unwrap();
    let row = |name: &str| rows.iter().find(|r| r["name"] == name).unwrap();
    let (ava, bo) = (row("Ava"), row("Bo"));
    assert_eq!(
        (&ava["rank"], &ava["points"], &ava["autopilot"]),
        (
            &serde_json::json!(1),
            &serde_json::json!(25),
            &serde_json::json!(false)
        ),
        "the driven seat is the first player: {ava}"
    );
    assert_eq!(
        (&bo["rank"], &bo["points"], &bo["autopilot"], &bo["award"]),
        (
            &serde_json::json!(0),
            &serde_json::json!(0),
            &serde_json::json!(true),
            &serde_json::Value::Null
        ),
        "the untouched seat scores nothing: {bo}"
    );
    // Both are placed by raw points among the seats, whoever scored more.
    let ledger = h.sim.derby().unwrap();
    let ahead = |a: CarId, b: CarId| 1 + u64::from(ledger.units(b.0) > ledger.units(a.0));
    assert_eq!(ava["place"], ahead(driven, idle));
    assert_eq!(bo["place"], ahead(idle, driven));
}
