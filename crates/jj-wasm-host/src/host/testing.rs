//! The host's test surface (P1-F05b, R90): the `jj sim` fixture commands (`jj-fixture`), run inside the real host's
//! worker so Playwright, agents and smoke checks can see, set up and step the live host. Built only with the `testing`
//! feature, which only the test chunk's worker loads (`web/host/src/testing/`); the shipped worker has none of it.
//!
//! One JSON command in, one JSON answer out (`HostSim::test`):
//!
//! | `cmd` | does | answers |
//! |---|---|---|
//! | `autopilot` `{car?, on}` | every car (or one) to or from the autopilot | `{cars, on}` |
//! | `hold` `{on}` | holds the clock (test mode starts held): only `step` moves the sim | `{tick, held}` |
//! | `load` `{fixture, mapJson?}` | a fresh host world set up from a `jj sim` fixture (its map, or `mapJson`) | `{tick, cars}` |
//! | `spawn` `{cars: [CarSpec]}` | more cars, as a fixture's `cars` entries (journaled) | `{cars: [id]}` |
//! | `inputs` `{spans: [InputSpan]}` | more scripted input spans (a seated car follows its seat, not the script) | `{spans}` |
//! | `place` `{car, pose, linvel?}` | teleports a car with a velocity (journaled, so clips replay it) | `{tick, car}` |
//! | `finishRace` | ends the running race now as the finish window closing would (result frozen, `RaceOver`) | `{tick, ended}` |
//! | `pickupItem` `{car, item}` | offers an item box to a real seated car (journalled; a full/protected queue refuses it) | `{accepted, reason, queue}` |
//! | `step` `{ticks}` | exactly that many ticks, held or not | `{tick}` |
//! | `until` `{until, maxTicks}` | steps until a car's metric is in range (`Until`, as in fixtures) | `{tick, ticks, held}` |
//! | `observe` | cars (as `jj sim` observations), debris, the fixture's session, the host's seats and pauses | state |
//! | `hash` | the full-state hash | `{tick, stateHash}` |
//! | `meta` | what a capture records about the run: map hash, seed, the fixture's scenario | `{mapHash, seed, scenario}` |
//! | `journalChunk` `{hash?}` | what the journal gained since the last call (bug clips, P1-F07): the world number (new when the host rebuilt the sim), its start (seed, map hash, canonical bytes), tick, the chunk (postcard, base64) and with `hash` the full-state hash | `{world, tick, start?, chunk?, hash?, setup, phase, round, freeDrive, pending}` |
//! | `outcome` | the fixture's envelope checks (end-of-run ones evaluated now) and outcome signatures | `{checks, signature}` |
//!
//! The fixture shapes are `jj-fixture`'s, so the same fixture gives the same full-state hash here as from `jj sim`.

use serde::Deserialize;
use serde_json::{Value, json};

use jj_fixture::{CarSpec, Fixture, Harness, InputSpan, PoseSpec, Until};
use jj_map::load_json;
use jj_sim::observe::{RouteGeom, observe_cars};

use super::{Host, STALE_MS, tick_ms};

#[derive(Default)]
pub struct TestState {
    /// Held: the worker's clock doesn't step the sim; only `step` and `until` do.
    pub held: bool,
    /// The fixture run around the host's sim: a loaded fixture, or an empty one the first command that needs it makes.
    pub harness: Option<Harness>,
    /// The seed the sim started from (captures record it).
    pub seed: u64,
    /// The cursors of `journalChunk` (bug clips, P1-F07).
    pub tap: jj_fixture::clip::ClipTap,
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase", deny_unknown_fields)]
enum Command {
    Hold {
        on: bool,
    },
    #[serde(rename_all = "camelCase")]
    Load {
        fixture: Box<Fixture>,
        #[serde(default)]
        map_json: Option<String>,
        /// A simulation fixture can supply a profile before its model joins the roster.
        #[serde(default)]
        profile_json: Option<String>,
    },
    Spawn {
        cars: Vec<CarSpec>,
    },
    Inputs {
        spans: Vec<InputSpan>,
    },
    /// Sets a part's health (R90 "settable", P1-S04b): `part` is a contract part name (`front`, `door_FL`…). 0 detaches
    /// it, at or under half makes it loose.
    Damage {
        car: u32,
        part: String,
        health: f32,
    },
    #[serde(rename_all = "camelCase")]
    Rail {
        dressing: u32,
        displacement_m: f32,
        velocity_mps: f32,
    },
    /// Teleports a car with a velocity (the F05b setup, a journaled `place_car`): the staged collisions of P1-G05.
    #[serde(rename_all = "camelCase")]
    Place {
        car: u32,
        pose: PoseSpec,
        #[serde(default)]
        linvel: [f32; 3],
    },
    /// Hands every car (or one) to the autopilot, so a journey can race full rounds hands-off (P1-G01).
    Autopilot {
        #[serde(default)]
        car: Option<u32>,
        on: bool,
    },
    /// Ends the running race now, as the finish window closing would: the race rules freeze the result and emit `RaceOver`,
    /// and the director goes Running → Finalising → Intermission the normal way (R90 "settable", P1-G01).
    FinishRace,
    PickupItem {
        car: u32,
        item: jj_types::items::ItemId,
    },
    /// A right-stick flick, as the host applies a controller's `Action` (P1-W05): uses the held item, or fires the
    /// utility when nothing is held. `forward` false is the rear flick.
    Utility {
        car: u32,
        forward: bool,
    },
    Step {
        ticks: u64,
    },
    #[serde(rename_all = "camelCase")]
    Until {
        until: Until,
        max_ticks: u64,
    },
    /// What the journal gained since the last call, for bug clips and the session recorder (P1-F07, P1-F12).
    JournalChunk {
        #[serde(default)]
        hash: bool,
    },
    Observe,
    Hash,
    Outcome,
    Meta,
}

fn empty_fixture(seed: u64) -> Fixture {
    serde_json::from_value(json!({
        "scenario": "live-host", "what": "the live host, observed through the test surface",
        "map": "", "seed": seed, "ticks": 0
    }))
    .expect("the empty fixture is valid")
}

impl Host {
    fn harness(&mut self) -> Result<&mut Harness, String> {
        if self.test.harness.is_none() {
            let mut h = Harness::new(empty_fixture(0), &self.map, &mut self.sim, false)?;
            h.record(&self.sim, false);
            self.test.harness = Some(h);
        }
        Ok(self.test.harness.as_mut().expect("just made"))
    }

    /// The host's own seats: who holds them, their source handles and cars, and how fresh their input is.
    fn observe_seats(&self) -> Vec<Value> {
        let now_ms = tick_ms(self.sim.tick());
        self.seats
            .seats()
            .map(|s| {
                let input = self.inputs.get(&s.id);
                let age = input.and_then(|i| i.state.age_ms(now_ms));
                // What the host reads this seat's sticks as, with the input profile in force (br-2sdu.2).
                let sem = input.map(|i| i.state.semantics());
                json!({
                    "seat": s.id.0,
                    "number": s.number.0,
                    "colour": s.colour,
                    "name": self.seats.display_name(s.id),
                    "endpoint": s.endpoint.0,
                    "connected": s.conn.is_some(),
                    "source": s.source.0,
                    "presence": format!("{:?}", s.presence),
                    "car": input.and_then(|i| i.car).map(|c| c.0),
                    "inputAgeMs": age,
                    "inputSeq": input.and_then(|i| i.wire_seq),
                    "menuOpen": input.map(|i| i.menu_open),
                    "inputDropped": input.map(|i| i.dropped),
                    "idleCued": input.map(|i| i.idle_cued),
                    "idleForMs": input.map(|i| now_ms.saturating_sub(i.active_ms)),
                    "boosting": sem.map(|s| s.boost),
                    "fresh": age.is_some_and(|a| a <= STALE_MS),
                    // P1-C10: the seat's practice world, while it practises: its slot, its car's snapshot id, where the
                    // car is on the course (the world's own coordinates), how fast it goes and the world's own tick.
                    "practice": self.practice.get(&s.id).and_then(|p| {
                        let c = p.sim.car_state(p.car)?;
                        Some(json!({
                            "slot": p.slot,
                            "car": super::practice::PRACTICE_CAR_BASE + s.id.0,
                            "x": c.position[0],
                            "y": c.position[1],
                            "z": c.position[2],
                            "speed": c.linvel[0].hypot(c.linvel[2]),
                            "tick": p.sim.tick(),
                        }))
                    }),
                })
            })
            .collect()
    }

    fn observe(&self) -> Value {
        let mut state = match &self.test.harness {
            Some(h) => h.observe(&self.sim),
            None => json!({
                "tick": self.sim.tick(),
                "cars": observe_cars(&self.sim, &RouteGeom::new(&self.map.map)),
                "debris": jj_fixture::debris(&self.sim),
                "rails": self.sim.rail_states(),
            }),
        };
        state["host"] = json!({
            "phase": format!("{:?}", self.round.director.phase()),
            "seats": self.observe_seats(),
            "pauseMask": self.pause_mask(),
            "countdownMs": self.countdown_us() / 1000,
            "held": self.test.held,
            "queued": self.queued.len(),
        });
        state["items"] = jj_fixture::items(&self.sim);
        state
    }

    /// One test-surface command (JSON) → its answer (JSON).
    pub fn test_command(&mut self, json: &str) -> Result<Value, String> {
        let cmd: Command =
            serde_json::from_str(json).map_err(|e| format!("bad test command: {e}"))?;
        Ok(match cmd {
            Command::Hold { on } => {
                self.test.held = on;
                json!({ "tick": self.sim.tick(), "held": on })
            }
            Command::Load {
                fixture,
                map_json,
                profile_json,
            } => {
                let map = match map_json {
                    Some(text) => {
                        load_json(text.as_bytes(), &jj_procgen::registry()).map_err(|r| {
                            format!(
                                "the map doesn't validate: {:?}",
                                r.violations
                                    .iter()
                                    .map(|v| v.rule.name())
                                    .collect::<Vec<_>>()
                            )
                        })?
                    }
                    None => self.map.clone(),
                };
                let held = self.test.held;
                let roster = std::mem::take(&mut self.vehicles);
                *self = Host::from_map(map, fixture.seed);
                // A fixture's `vehicle` is a roster pick (R123): keep the roster, so its cars are that roster index and
                // the TV draws that model.
                let vehicle = fixture
                    .vehicle
                    .as_ref()
                    .and_then(|v| roster.iter().position(|(id, _)| id == v));
                if vehicle.is_some() && profile_json.is_none() {
                    self.sim = jj_sim::Sim::with_profiles(
                        &self.map,
                        &jj_procgen::registry(),
                        fixture.seed,
                        roster.iter().map(|(_, p)| p.clone()).collect(),
                    );
                    self.vehicles = roster;
                }
                let vehicle = vehicle.filter(|_| profile_json.is_none()).unwrap_or(0);
                if let Some(json) = profile_json {
                    let profile = jj_sim::VehicleProfile::from_json(&json)?;
                    self.sim = jj_sim::Sim::new(
                        &self.map,
                        &jj_procgen::registry(),
                        fixture.seed,
                        profile.clone(),
                    );
                    self.vehicles = vec![("simulation-fixture".into(), profile)];
                }
                self.test.held = held;
                let mut h = Harness::new_as(*fixture, &self.map, &mut self.sim, false, vehicle)?;
                h.record(&self.sim, false);
                self.test.harness = Some(h);
                json!({ "tick": self.sim.tick(), "cars": self.sim.cars().count() })
            }
            Command::Spawn { cars } => {
                let mut ids = Vec::new();
                for (i, c) in cars.iter().enumerate() {
                    self.harness()?;
                    let h = self.test.harness.as_mut().expect("made above");
                    ids.push(
                        h.spawn(&self.map, &mut self.sim, c)
                            .map_err(|e| format!("cars[{i}] {e}"))?
                            .0,
                    );
                }
                json!({ "cars": ids })
            }
            Command::Inputs { spans } => {
                let n = spans.len();
                self.harness()?.add_inputs(spans);
                json!({ "spans": n })
            }
            Command::Damage { car, part, health } => {
                let i = self
                    .sim
                    .profile_of(jj_sim::CarId(car))
                    .and_then(|p| p.part_index(&part))
                    .filter(|&i| i > 0)
                    .ok_or_else(|| format!("no damageable part {part:?}"))?;
                self.sim
                    .set_part_health(jj_sim::CarId(car), i as u8, health);
                json!({ "tick": self.sim.tick(), "part": part, "health": health })
            }
            Command::Rail {
                dressing,
                displacement_m,
                velocity_mps,
            } => {
                if !self.sim.set_rail(dressing, displacement_m, velocity_mps) {
                    return Err("unknown rail dressing index or nonfinite rail state".into());
                }
                json!({ "tick": self.sim.tick(), "rails": self.sim.rail_states() })
            }
            Command::Place { car, pose, linvel } => {
                self.sim.place_car(
                    jj_sim::CarId(car),
                    pose.spawn(),
                    pose.roll_deg.to_radians(),
                    linvel,
                );
                json!({ "tick": self.sim.tick(), "car": car })
            }
            Command::Autopilot { car, on } => {
                let cars: Vec<jj_sim::CarId> = match car {
                    Some(c) => vec![jj_sim::CarId(c)],
                    None => self.sim.cars().collect(),
                };
                for &c in &cars {
                    self.sim.set_autopilot(c, on);
                }
                json!({ "cars": cars.len(), "on": on })
            }
            Command::Utility { car, forward } => {
                let kind = if forward {
                    jj_sim::UtilityKind::Forward
                } else {
                    jj_sim::UtilityKind::Rear
                };
                json!({ "outcome": format!("{:?}", self.utility_outcome(jj_sim::CarId(car), kind)) })
            }
            Command::FinishRace => {
                let ended = self.sim.end_race_now();
                json!({ "tick": self.sim.tick(), "ended": ended })
            }
            Command::PickupItem { car, item } => {
                let seat = self
                    .seat_of_car(car)
                    .ok_or("a pickup needs a real seated car")?;
                let result = self.sim.pickup_item(jj_sim::CarId(car), seat, item);
                json!({ "accepted": result.is_ok(), "reason": result.err(), "queue": self.sim.items().queue(car) })
            }
            Command::Step { ticks } => {
                for _ in 0..ticks {
                    self.step_one();
                }
                json!({ "tick": self.sim.tick() })
            }
            Command::Until { until, max_ticks } => {
                self.harness()?;
                let mut ticks = 0;
                let mut held = self.test.harness.as_ref().is_some_and(|h| h.holds(&until));
                while !held && ticks < max_ticks {
                    self.step_one();
                    ticks += 1;
                    held = self.test.harness.as_ref().is_some_and(|h| h.holds(&until));
                }
                json!({ "tick": self.sim.tick(), "ticks": ticks, "held": held })
            }
            Command::JournalChunk { hash } => {
                let p = self.test.tap.poll(&self.sim, &self.map, hash);
                let mut v = p.to_json();
                v["phase"] = json!(format!("{:?}", self.round.director.phase()));
                v["round"] = json!(self.round.director.round().map(|r| r.0));
                v["freeDrive"] = json!(self.round.free_drive);
                v["pending"] = json!(
                    self.round
                        .pending
                        .map(|(id, seed)| json!({ "id": id.0, "seed": seed }))
                );
                v
            }
            Command::Observe => self.observe(),
            Command::Meta => json!({
                "mapHash": jj_map::hex(&self.map.hash),
                "seed": self.test.seed,
                "scenario": self.test.harness.as_ref().map(|h| h.fixture().scenario.clone()),
            }),
            Command::Hash => {
                json!({ "tick": self.sim.tick(), "stateHash": jj_map::hex(&self.sim.state_hash()) })
            }
            Command::Outcome => {
                self.harness()?;
                let h = self.test.harness.as_mut().expect("made above");
                h.check_now(&self.sim);
                json!({ "checks": h.checks(), "signature": h.signature() })
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use jj_fixture::{Fixture, Harness};
    use jj_map::{Registry, load_json};
    use jj_protocol::PROTOCOL_VERSION;
    use jj_protocol::abi::{ABI_VERSION, Channel, MainToSim};
    use jj_protocol::cmd::ControllerCmd;
    use jj_sim::{Sim, VehicleProfile};
    use jj_types::{BuildId, EndpointId, RequestId};
    use serde_json::{Value, json};

    use super::Host;

    const GREYBOX: &str = include_str!("../../../../maps/greybox-loop.json");
    const THREE_CARS: &str = include_str!("../../../../scenarios/introspection/three-cars.json");

    fn host() -> Host {
        let map = load_json(GREYBOX.as_bytes(), &Registry::generic()).unwrap();
        let init = MainToSim::Init {
            abi_version: ABI_VERSION,
            rules_hash: [0; 32],
            map_bytes: map.canonical,
            vehicle_sidecars: vec![],
            seed: 1,
        };
        // The test surface drives cars as they're claimed: G04's free drive (the host page's `?test` does the same).
        let mut h = Host::new(&init.encode()).unwrap();
        h.set_free_drive(true);
        h
    }

    fn cmd(h: &mut Host, v: Value) -> Value {
        h.test_command(&v.to_string()).unwrap()
    }

    const MIXED_HOST: &str = include_str!("../../../../scenarios/roster/mixed-host.json");

    /// The roster's `(id, profile JSON)` pairs from the data files (R123: no vehicle is named in code).
    fn roster_files() -> Vec<(String, String)> {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let roster: Value = serde_json::from_str(
            &std::fs::read_to_string(root.join("web/shared/src/roster.json")).unwrap(),
        )
        .unwrap();
        roster["cars"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| {
                let id = c["id"].as_str().unwrap().to_owned();
                let json = std::fs::read_to_string(root.join(format!("assets/profiles/{id}.json")))
                    .unwrap();
                (id, json)
            })
            .collect()
    }

    /// The mixed-roster script (scenarios/roster/mixed-host.json; web/host/tests/roster-wasm.test.mjs runs the same
    /// steps through the WASM build): free drive, the roster's vehicles sent to the host, two phones claim and pick the
    /// roster's first two vehicles, both drive (the second steering) for `ticks`; returns the full-state hash.
    fn mixed_host_hash(ticks: u64) -> String {
        use jj_protocol::abi::UiCommand;
        use jj_protocol::state::{STATE_MINOR, StateBatch, StateFlags, StateRecord};
        use jj_types::{CommandId, SourceHandle};
        let roster = roster_files();
        let mut h = host();
        cmd(&mut h, json!({ "cmd": "hold", "on": true }));
        h.handle(
            &MainToSim::Vehicles {
                vehicles: roster.clone(),
            }
            .encode(),
        )
        .unwrap();
        let net = |ep: &str, ch: Channel, bytes: Vec<u8>| {
            MainToSim::NetBytes {
                endpoint: EndpointId(ep.into()),
                channel: ch,
                bytes,
            }
            .encode()
        };
        h.handle(
            &MainToSim::Ui {
                command: CommandId(1),
                ui: UiCommand::FreeDrive { on: true },
            }
            .encode(),
        )
        .unwrap();
        for k in 0..2 {
            let ep = format!("fake-{k}");
            let hello = ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("harness".into()),
                endpoint: EndpointId(ep.clone()),
                resume: None,
            };
            let claim = ControllerCmd::Claim {
                request: RequestId(1),
                name: format!("P{k}"),
            };
            for c in [hello, claim] {
                h.handle(&net(&ep, Channel::Cmd, c.encode())).unwrap();
            }
        }
        cmd(&mut h, json!({ "cmd": "step", "ticks": 30 }));
        for (k, (id, _)) in roster.iter().take(2).enumerate() {
            let pick = ControllerCmd::Pick {
                vehicle: id.clone(),
                open: false,
            };
            h.handle(&net(&format!("fake-{k}"), Channel::Cmd, pick.encode()))
                .unwrap();
        }
        cmd(&mut h, json!({ "cmd": "step", "ticks": 30 }));
        let seen = cmd(&mut h, json!({ "cmd": "observe" }));
        let source = |k: usize| {
            let seats = seen["host"]["seats"].as_array().unwrap();
            let s = seats
                .iter()
                .find(|s| s["endpoint"] == format!("fake-{k}"))
                .unwrap();
            s["source"].as_u64().unwrap() as u16
        };
        let start = h.tick();
        for t in (0..ticks).step_by(6) {
            for k in 0..2usize {
                let drive = [if k == 1 { -9_000 } else { 0 }, 32_767];
                let batch = StateBatch {
                    minor: STATE_MINOR,
                    batch_seq: (t / 6) as u16 + 1,
                    sent_at_ms: 0,
                    records: vec![StateRecord {
                        source: SourceHandle(source(k)),
                        seq: (t / 6) as u16 + 1,
                        drive,
                        action: [0, 0],
                        flags: StateFlags(StateFlags::AVAILABLE | StateFlags::DRIVE_TOUCH),
                    }],
                };
                let bytes = net(
                    &format!("fake-{k}"),
                    Channel::State,
                    batch.encode().unwrap(),
                );
                h.schedule(start + t, &bytes).unwrap();
            }
        }
        cmd(&mut h, json!({ "cmd": "step", "ticks": ticks }));
        let seen = cmd(&mut h, json!({ "cmd": "observe" }));
        let vehicles: Vec<u64> = seen["cars"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["vehicle"].as_u64().unwrap())
            .collect();
        assert_eq!(vehicles, [0, 1], "each seat's car is the vehicle it picked");
        let hash = h.state_hash();
        jj_map::hex(&hash)
    }

    /// R123 determinism: a mixed-roster round through the host (vehicles table, picks, free-drive cars) replays to the
    /// committed hash; web/host/tests/roster-wasm.test.mjs holds the WASM build to the same hash.
    /// `JJ_BLESS=1` rewrites the committed hash.
    #[test]
    fn a_mixed_roster_through_the_host_hashes_to_the_committed_value() {
        let mut fx: Value = serde_json::from_str(MIXED_HOST).unwrap();
        let ticks = fx["ticks"].as_u64().unwrap();
        let hash = mixed_host_hash(ticks);
        assert_eq!(hash, mixed_host_hash(ticks), "the run repeats");
        if std::env::var_os("JJ_BLESS").is_some() {
            fx["hash"] = json!(hash);
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../scenarios/roster/mixed-host.json");
            std::fs::write(
                path,
                format!("{}\n", serde_json::to_string_pretty(&fx).unwrap()),
            )
            .unwrap();
            return;
        }
        assert_eq!(
            hash,
            fx["hash"].as_str().unwrap(),
            "re-bless with JJ_BLESS=1 only for a deliberate change"
        );
    }

    /// The `jj sim` loop (crates/jj-tools/src/sim) over the whole fixture: the native reference hash.
    fn native_hash(fixture: &str) -> String {
        let fx: Fixture = serde_json::from_str(fixture).unwrap();
        let map = load_json(GREYBOX.as_bytes(), &Registry::generic()).unwrap();
        let ticks = fx.ticks;
        let mut sim = Sim::new(&map, &Registry::generic(), fx.seed, VehicleProfile::cruz());
        let mut h = Harness::new(fx, &map, &mut sim, false).unwrap();
        h.record(&sim, ticks == 0);
        while sim.tick() < ticks {
            h.before_step(&mut sim);
            sim.step();
            h.after_step(&sim, sim.tick() == ticks);
        }
        jj_map::hex(&sim.state_hash())
    }

    #[test]
    fn spawning_through_the_surface_and_stepping_held_matches_the_native_fixture_run() {
        let full: Value = serde_json::from_str(THREE_CARS).unwrap();
        let mut bare = full.clone();
        bare["cars"] = json!([]);
        bare["inputs"] = json!([]);
        let mut h = host();
        cmd(&mut h, json!({ "cmd": "hold", "on": true }));
        cmd(&mut h, json!({ "cmd": "load", "fixture": bare }));
        let spawned = cmd(&mut h, json!({ "cmd": "spawn", "cars": full["cars"] }));
        assert_eq!(spawned["cars"], json!([0, 1, 2]));
        cmd(&mut h, json!({ "cmd": "inputs", "spans": full["inputs"] }));
        // Held: the worker's clock moves nothing.
        for t in 0..100 {
            h.advance(t * 10_000);
        }
        assert_eq!(h.tick(), 0);
        assert_eq!(
            cmd(&mut h, json!({ "cmd": "step", "ticks": 600 }))["tick"],
            600
        );
        let hash = cmd(&mut h, json!({ "cmd": "hash" }));
        assert_eq!(hash["stateHash"], native_hash(THREE_CARS));
        let outcome = cmd(&mut h, json!({ "cmd": "outcome" }));
        assert_eq!(outcome["checks"].as_array().unwrap().len(), 3);
        assert!(
            outcome["checks"]
                .as_array()
                .unwrap()
                .iter()
                .all(|c| c["ok"] == true),
            "{outcome}"
        );
    }

    #[test]
    fn until_steps_to_the_predicate_and_observe_shows_controller_seats() {
        let mut h = host();
        cmd(&mut h, json!({ "cmd": "hold", "on": true }));
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("fake-0".into()),
            resume: None,
        };
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        };
        for c in [hello, claim] {
            let bytes = MainToSim::NetBytes {
                endpoint: EndpointId("fake-0".into()),
                channel: Channel::Cmd,
                bytes: c.encode(),
            };
            h.handle(&bytes.encode()).unwrap();
        }
        cmd(&mut h, json!({ "cmd": "step", "ticks": 1 }));
        let seen = cmd(&mut h, json!({ "cmd": "observe" }));
        let seat = &seen["host"]["seats"][0];
        assert_eq!(
            (
                seat["endpoint"].as_str(),
                seat["source"].as_u64(),
                seat["car"].as_u64()
            ),
            (Some("fake-0"), Some(1), Some(0))
        );
        assert_eq!(seen["cars"].as_array().unwrap().len(), 1);
        // A seated car follows its seat (silent here, so neutral): script a second, unseated car instead and step
        // until it has travelled 10 m.
        let spawned = cmd(
            &mut h,
            json!({ "cmd": "spawn", "cars": [{ "routePoint": 16, "lateral": 4 }] }),
        );
        assert_eq!(spawned["cars"], json!([1]));
        cmd(
            &mut h,
            json!({ "cmd": "inputs", "spans": [{ "car": 0, "fromTick": 0, "throttle": 1.0 },
                                                      { "car": 1, "fromTick": 0, "throttle": 1.0 }] }),
        );
        let until = cmd(
            &mut h,
            json!({ "cmd": "until", "until": { "car": 1, "metric": "travel", "min": 10 }, "maxTicks": 1200 }),
        );
        assert_eq!(until["held"], true, "{until}");
        assert!(until["ticks"].as_u64().unwrap() < 1200);
        let seen = cmd(&mut h, json!({ "cmd": "observe" }));
        assert!(
            seen["cars"][0]["speed"].as_f64().unwrap() < 0.5,
            "the seated car ignored the script"
        );
        assert_eq!(seen["cars"][1]["wheels"].as_array().unwrap().len(), 4);
    }

    #[test]
    fn a_delayed_observation_identifies_which_side_of_go_its_cars_are_on() {
        use jj_protocol::abi::UiCommand;
        use jj_session::director::Phase;
        use jj_types::CommandId;

        let mut h = host();
        h.set_free_drive(false);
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
            h.handle(
                &MainToSim::NetBytes {
                    endpoint: EndpointId("phone".into()),
                    channel: Channel::Cmd,
                    bytes: c.encode(),
                }
                .encode(),
            )
            .unwrap();
        }
        cmd(&mut h, json!({ "cmd": "step", "ticks": 1 }));
        h.handle(
            &MainToSim::Ui {
                command: CommandId(1),
                ui: UiCommand::StartRound,
            }
            .encode(),
        )
        .unwrap();
        for _ in 0..1200 {
            cmd(&mut h, json!({ "cmd": "step", "ticks": 1 }));
            if h.phase() == Phase::Countdown {
                break;
            }
        }
        assert_eq!(h.phase(), Phase::Countdown);
        let cached_room: Value = serde_json::from_str(&h.room_json()).unwrap();
        let before = cmd(&mut h, json!({ "cmd": "observe" }));
        assert_eq!(before["host"]["phase"], "Countdown");
        assert_eq!(before["cars"].as_array().unwrap().len(), 1);

        // A page can read its cached Countdown, then deliver its worker query only after GO.
        // The phase must describe the returned cars, regardless of that earlier page read.
        for _ in 0..1200 {
            cmd(&mut h, json!({ "cmd": "step", "ticks": 1 }));
            if h.phase() == Phase::Running {
                break;
            }
        }
        assert_eq!(h.phase(), Phase::Running);
        let after = cmd(&mut h, json!({ "cmd": "observe" }));
        assert_eq!(cached_room["phase"], "Countdown");
        assert_eq!(after["host"]["phase"], "Running");
        assert_eq!(after["cars"].as_array().unwrap().len(), 1);
        assert!(after["tick"].as_u64().unwrap() > before["tick"].as_u64().unwrap());
    }

    /// A clip kept from `journalChunk` polls replays to the live hash, across the host rebuilding its sim (P1-F07).
    #[test]
    fn journal_chunks_kept_by_main_replay_to_the_live_hash_across_worlds() {
        use jj_fixture::clip::{Bundle, Checkpoint, FORMAT_CLIP, World, replay};
        let mut h = host();
        cmd(&mut h, json!({ "cmd": "hold", "on": true }));
        let mut worlds: Vec<World> = Vec::new();
        let poll = |h: &mut Host, worlds: &mut Vec<World>, hash: bool| {
            let p = cmd(h, json!({ "cmd": "journalChunk", "hash": hash }));
            let index = p["world"].as_u64().unwrap() as u32;
            if !p["start"].is_null() {
                worlds.push(World {
                    index,
                    session_seed: p["start"]["seed"].as_u64().unwrap(),
                    map_hash: p["start"]["mapHash"].as_str().unwrap().into(),
                    map: p["start"]["map"].as_str().unwrap().into(),
                    ..World::default()
                });
            }
            let w = worlds.last_mut().unwrap();
            if let Some(c) = p["chunk"].as_str() {
                w.chunks.push(c.into());
            }
            w.end_tick = p["tick"].as_u64().unwrap();
            if let Some(hs) = p["hash"].as_str() {
                w.checkpoints.push(Checkpoint {
                    tick: w.end_tick,
                    hash: hs.into(),
                    setup: p["setup"].as_u64().unwrap() as usize,
                });
            }
        };
        poll(&mut h, &mut worlds, true);
        let hello = ControllerCmd::Hello {
            protocol: PROTOCOL_VERSION,
            build: BuildId("t".into()),
            endpoint: EndpointId("fake-0".into()),
            resume: None,
        };
        let claim = ControllerCmd::Claim {
            request: RequestId(1),
            name: "Ava".into(),
        };
        for c in [hello, claim] {
            let bytes = MainToSim::NetBytes {
                endpoint: EndpointId("fake-0".into()),
                channel: Channel::Cmd,
                bytes: c.encode(),
            };
            h.handle(&bytes.encode()).unwrap();
        }
        for i in 0..40 {
            cmd(&mut h, json!({ "cmd": "step", "ticks": 15 }));
            poll(&mut h, &mut worlds, i % 10 == 9);
        }
        // The host rebuilds its sim (free drive off and on: the Lobby's reset), as at every Countdown.
        h.set_free_drive(false);
        h.set_free_drive(true);
        for i in 0..8 {
            cmd(&mut h, json!({ "cmd": "step", "ticks": 15 }));
            poll(&mut h, &mut worlds, i == 7);
        }
        assert_eq!(worlds.len(), 2, "the rebuilt sim is a second world");
        let live = cmd(&mut h, json!({ "cmd": "hash" }));
        let bundle = Bundle {
            format: FORMAT_CLIP.into(),
            build: "t".into(),
            worlds,
            ..Bundle::default()
        };
        let r = replay(
            &bundle,
            &Registry::generic(),
            &VehicleProfile::cruz(),
            false,
        )
        .unwrap();
        assert!(r.ok, "{r:?}");
        assert_eq!(r.worlds[1].end_hash, live["stateHash"]);
        assert!(r.worlds[0].checkpoints.len() >= 4);
    }

    const JN4: &str = include_str!("../../../../scenarios/crashes/jn4-crashes.json");

    /// Journey JN4 (`web/tests/journeys/jn4-crashes.test.mjs`) step for step through the host, natively: the page's
    /// live clock runs `live_ticks` before the journey holds it (in a browser that is however long the page took to
    /// open its room), four fake controllers join, the staged crashes play, then everyone drives away. Returns each
    /// car's drive-away row as the journey judges it, the cars it handed to the autopilot, and the tick the crashes
    /// were over at (the journey's `stages[2].tick` in `browser-run.json`, which says what `live_ticks` a run had).
    fn jn4(live_ticks: u64, trace: bool) -> (Vec<Value>, Vec<usize>, u64) {
        use jj_protocol::abi::UiCommand;
        use jj_protocol::state::{STATE_MINOR, StateBatch, StateFlags, StateRecord};
        use jj_types::{CommandId, SourceHandle};
        let sc: Value = serde_json::from_str(JN4).unwrap();
        let mut h = host();
        h.handle(
            &MainToSim::Vehicles {
                vehicles: roster_files(),
            }
            .encode(),
        )
        .unwrap();
        h.handle(
            &MainToSim::Ui {
                command: CommandId(1),
                ui: UiCommand::FreeDrive { on: true },
            }
            .encode(),
        )
        .unwrap();
        cmd(&mut h, json!({ "cmd": "step", "ticks": live_ticks }));
        cmd(&mut h, json!({ "cmd": "hold", "on": true }));
        fn net(ep: &str, ch: Channel, bytes: Vec<u8>) -> Vec<u8> {
            MainToSim::NetBytes {
                endpoint: EndpointId(ep.into()),
                channel: ch,
                bytes,
            }
            .encode()
        }
        struct Fake {
            ep: String,
            source: u16,
            seq: u16,
            drive: Option<[i16; 2]>,
            car: u64,
        }
        let mut fakes: Vec<Fake> = Vec::new();
        for (k, name) in ["Ava", "Bree", "Cal", "Dee"].iter().enumerate() {
            let ep = format!("fake-{k}");
            let hello = ControllerCmd::Hello {
                protocol: PROTOCOL_VERSION,
                build: BuildId("harness".into()),
                endpoint: EndpointId(ep.clone()),
                resume: None,
            };
            let claim = ControllerCmd::Claim {
                request: RequestId(1),
                name: (*name).into(),
            };
            for c in [hello, claim] {
                h.handle(&net(&ep, Channel::Cmd, c.encode())).unwrap();
            }
            cmd(&mut h, json!({ "cmd": "step", "ticks": 1 }));
            let seen = cmd(&mut h, json!({ "cmd": "observe" }));
            let seat = seen["host"]["seats"]
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["endpoint"] == ep)
                .unwrap()
                .clone();
            fakes.push(Fake {
                ep,
                source: seat["source"].as_u64().unwrap() as u16,
                seq: 0,
                drive: None,
                car: seat["car"].as_u64().unwrap(),
            });
        }
        // The test surface's `untilFact(() => false, { maxTicks, every: 6 })`.
        fn run(h: &mut Host, fakes: &mut [Fake], ticks: u64) {
            let start = h.tick();
            while h.tick() - start < ticks {
                for f in fakes.iter_mut() {
                    let Some(drive) = f.drive else { continue };
                    f.seq = f.seq.wrapping_add(1);
                    let batch = StateBatch {
                        minor: STATE_MINOR,
                        batch_seq: f.seq,
                        sent_at_ms: 0,
                        records: vec![StateRecord {
                            source: SourceHandle(f.source),
                            seq: f.seq,
                            drive,
                            action: [0, 0],
                            flags: StateFlags(StateFlags::AVAILABLE | StateFlags::DRIVE_TOUCH),
                        }],
                    };
                    h.handle(&net(&f.ep, Channel::State, batch.encode().unwrap()))
                        .unwrap();
                }
                cmd(h, json!({ "cmd": "step", "ticks": 6 }));
            }
        }
        run(&mut h, &mut fakes, 240);
        let stick = |v: f64| (v * 32767.0).round() as i16;
        for stage in sc["stages"].as_array().unwrap() {
            for (k, f) in fakes.iter_mut().enumerate() {
                let p = stage["place"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|q| q["car"] == k as u64);
                let (x, z, heading, linvel) = match p {
                    Some(p) => (
                        p["x"].clone(),
                        p["z"].clone(),
                        p["headingDeg"].clone(),
                        p["linvel"].clone(),
                    ),
                    None => (
                        sc["park"][k][0].clone(),
                        sc["park"][k][1].clone(),
                        json!(90),
                        json!([0, 0, 0]),
                    ),
                };
                cmd(
                    &mut h,
                    json!({ "cmd": "place", "car": f.car, "pose": { "x": x, "y": 0.05, "z": z, "headingDeg": heading }, "linvel": linvel }),
                );
                f.drive = p.map(|_| [0, stick(stage["throttle"].as_f64().unwrap())]);
            }
            run(&mut h, &mut fakes, stage["ticks"].as_u64().unwrap());
        }
        let settled = cmd(&mut h, json!({ "cmd": "observe" }));
        let settled_tick = settled["tick"].as_u64().unwrap();
        let car_of = |obs: &Value, car: u64| {
            obs["cars"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["car"] == car)
                .unwrap()
                .clone()
        };
        let respawns = |c: &Value| {
            c["race"]["wrecks"].as_u64().unwrap_or(0)
                + c["race"]["recoveries"].as_u64().unwrap_or(0)
        };
        let at0: Vec<(f64, f64, u64)> = fakes
            .iter()
            .map(|f| {
                let c = car_of(&settled, f.car);
                (
                    c["position"][0].as_f64().unwrap(),
                    c["position"][2].as_f64().unwrap(),
                    respawns(&c),
                )
            })
            .collect();
        let da = &sc["driveAway"];
        for f in fakes.iter_mut() {
            f.drive = Some([0, stick(da["throttle"].as_f64().unwrap())]);
        }
        let hand = da["handToAutopilotAfterTicks"].as_u64().unwrap();
        run(&mut h, &mut fakes, hand);
        let o = cmd(&mut h, json!({ "cmd": "observe" }));
        let moved = |obs: &Value, k: usize, car: u64| {
            let c = car_of(obs, car);
            (c["position"][0].as_f64().unwrap() - at0[k].0)
                .hypot(c["position"][2].as_f64().unwrap() - at0[k].1)
        };
        let mut handed = Vec::new();
        for (k, f) in fakes.iter_mut().enumerate() {
            if moved(&o, k, f.car) < 3.0 {
                handed.push(k);
                f.drive = None;
                cmd(
                    &mut h,
                    json!({ "cmd": "autopilot", "car": f.car, "on": true }),
                );
            }
        }
        let rest = da["ticks"].as_u64().unwrap() - hand;
        if trace {
            // The same run, a second at a time, with what each car is doing.
            let mut left = rest;
            while left > 0 {
                let n = left.min(120);
                run(&mut h, &mut fakes, n);
                left -= n;
                let obs = cmd(&mut h, json!({ "cmd": "observe" }));
                for (k, f) in fakes.iter().enumerate() {
                    let c = car_of(&obs, f.car);
                    println!(
                        "t+{:>4} car {k} at ({:.2}, {:.2}) heading {:.0} moved {:.2} fwd {:.2} up {:.2} wheels {} input {} autopilot {} race {}",
                        hand + rest - left,
                        c["position"][0].as_f64().unwrap(),
                        c["position"][2].as_f64().unwrap(),
                        c["headingDeg"].as_f64().unwrap_or(f64::NAN),
                        moved(&obs, k, f.car),
                        c["forwardSpeed"].as_f64().unwrap(),
                        c["upY"].as_f64().unwrap(),
                        c["wheelsInContact"],
                        c["input"],
                        c["autopilot"],
                        c["race"],
                    );
                }
            }
        } else {
            run(&mut h, &mut fakes, rest);
        }
        let after = cmd(&mut h, json!({ "cmd": "observe" }));
        let rows = fakes
            .iter()
            .enumerate()
            .map(|(k, f)| {
                let c = car_of(&after, f.car);
                json!({
                    "car": k,
                    "moved": (moved(&after, k, f.car) * 10.0).round() / 10.0,
                    "wrecked": respawns(&c) > at0[k].2,
                    "speed": (c["speed"].as_f64().unwrap() * 10.0).round() / 10.0,
                    "held": c["race"]["held"],
                })
            })
            .collect();
        (rows, handed, settled_tick)
    }

    /// br-9wre: JN4's "nobody stays stuck" holds whatever tick the journey takes the clock at. The journey's page runs
    /// live until the journey holds it, so every browser run starts on a different tick, and the autopilot's steering
    /// noise picks its next target on each 30th tick of the sim's own count: thirty different runs of one journey. In
    /// 11 of the 30 (3 to 13 ticks past a multiple of 30) the head-on's two cars, handed to the autopilot nose to nose,
    /// shoved each other along the straight at about 1 m/s for the 9.5 s that were left, neither of them ever stuck:
    /// the one going backwards counted as moving (CI 30286 and 30408: "car 2 stayed stuck: moved 4.5").
    /// `JJ_JN4_TRACE=<ticks>` runs that one start and prints it a second at a time.
    #[test]
    fn jn4s_crashes_leave_nobody_stuck_whatever_tick_the_journey_takes_the_clock_at() {
        let sc: Value = serde_json::from_str(JN4).unwrap();
        let min = sc["driveAway"]["minTravelM"].as_f64().unwrap();
        let only: Option<u64> = std::env::var("JJ_JN4_TRACE")
            .ok()
            .and_then(|v| v.parse().ok());
        let mut stuck = Vec::new();
        for live in only.map_or(0..30, |t| t..t + 1) {
            let (rows, handed, tick) = jn4(live, only.is_some());
            println!(
                "live {live}: crashes done at tick {tick}, handed to the autopilot {handed:?}: {}",
                serde_json::to_string(&rows).unwrap()
            );
            for r in &rows {
                if r["wrecked"] != true && r["moved"].as_f64().unwrap() < min {
                    stuck.push(format!("held at tick {live}: {r}"));
                }
            }
        }
        assert!(
            stuck.is_empty(),
            "a car stayed stuck:\n{}",
            stuck.join("\n")
        );
    }

    #[test]
    fn bad_commands_say_why() {
        let mut h = host();
        assert!(
            h.test_command(r#"{"cmd":"warp"}"#)
                .unwrap_err()
                .contains("bad test command")
        );
        assert!(
            h.test_command(r#"{"cmd":"spawn","cars":[{}]}"#)
                .unwrap_err()
                .contains("routePoint or pose")
        );
    }
}
