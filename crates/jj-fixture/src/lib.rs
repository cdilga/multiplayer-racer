//! The sim fixture format and its runner (R90): set a state up directly, step it, read it as JSON, assert envelopes.
//! P1-F05a built it for `jj sim`; it lives here so the browser host's test surface (P1-F05b, `jj-wasm-host` with the
//! `testing` feature) runs the very same setup and stepping, and so gets the same full-state hash for the same fixture.
//!
//! A [`Fixture`] is the scenario-bank JSON (`scenarios/*.json`; its shape is documented in `jj sim --help`). A
//! [`Harness`] owns everything about a run except the [`Sim`]: the fixture's scripted events and inputs, its seats and
//! round phase, and the recorder (outcome signatures, envelope checks, observations, the trace). The caller owns the
//! loop, so `jj sim` and the browser host can each step it their own way:
//!
//! ```text
//! let mut h = Harness::new(fixture, &map, &mut sim, trace)?;   // cars, grid, seats, phase
//! h.record(&sim, false);
//! loop { h.before_step(&mut sim); sim.step(); if h.after_step(&sim, last) { … } }
//! let recorded = h.finish();
//! ```

pub mod clip;
pub mod run;
pub mod session;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use jj_map::LoadedMap;
use jj_sim::observe::{Metric, RouteGeom, SignatureTracker, observe_cars};
use jj_sim::{CarId, DriveInput, Sim, SpawnPose, VehicleProfile, route_spawn};
use jj_types::axis::{dequantise_axis, quantise_axis};

pub use run::{BaselineResult, DifferResult, RunOutput, run};
pub use session::{PhaseTarget, Session};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fixture {
    pub scenario: String,
    pub what: String,
    pub map: String,
    pub seed: u64,
    pub ticks: u64,
    /// The roster vehicle the fixture's cars are built from (`assets/profiles/<vehicle>.json`); the Cruz without one.
    /// `jj sim --profile` overrides it.
    #[serde(default)]
    pub vehicle: Option<String>,
    #[serde(default)]
    pub cars: Vec<CarSpec>,
    #[serde(default)]
    pub seats: Vec<SeatSpec>,
    #[serde(default)]
    pub phase: Option<PhaseTarget>,
    #[serde(default)]
    pub place: Vec<PlaceSpec>,
    /// Starts the race (countdown completion) at a tick with a lap count.
    #[serde(default)]
    pub race: Option<RaceSpec>,
    /// Recover-button presses.
    #[serde(default)]
    pub recover: Vec<RecoverSpec>,
    /// Ends the race at a tick the way the finish window would (`Sim::end_race_now`): flights drop, debris keeps moving (R90 settable).
    #[serde(default)]
    pub end_race: Vec<TickSpec>,
    /// Spawn this many more cars through the start grid (P1-S06), after `cars`.
    #[serde(default)]
    pub grid: Option<usize>,
    /// Seats joining mid-round through the placement service.
    #[serde(default)]
    pub drop_in: Vec<TickSpec>,
    /// Dynamic debris bodies (cuboids, half extents in m) injected at a tick.
    #[serde(default)]
    pub debris: Vec<DebrisSpec>,
    /// Scheduled item-box offers (P1-W01/W04); refused offers are journalled without consuming a box.
    #[serde(default)]
    pub pickups: Vec<PickupSpec>,
    /// Part health set at a tick (R90 "settable", P1-S04b): the damage state without a crash.
    #[serde(default)]
    pub damage: Vec<PartHealthSpec>,
    /// Guard-rail motion set at a tick (R90); dressing index in the map, metres and metres/second.
    #[serde(default)]
    pub rails: Vec<RailSpec>,
    /// Cars wrecked at a tick, as the stuck-flip rule would (P1-S04c).
    #[serde(default)]
    pub wreck: Vec<RecoverSpec>,
    /// The autopilot takes a car (`on`) or hands it back (P1-S07).
    #[serde(default)]
    pub autopilot: Vec<AutopilotSpec>,
    /// A car's learner assist (R125: `Off`, `Some`, `Lots`) from a tick, journaled like the host's `SetAssist`.
    #[serde(default)]
    pub assist: Vec<AssistSpec>,
    /// A derby round (P1-S10): the sim's ledger starts at `atTick` and the fixture's director runs the round on the same
    /// game-time clock (`limitMs`, 3 minutes by default), so `expect` can read `derbyPoints`, `derbyRank`, `derbyTimeLeftS`
    /// and `roundOver`.
    #[serde(default)]
    pub derby: Option<DerbySpec>,
    #[serde(default)]
    pub inputs: Vec<InputSpan>,
    /// How the raw `stick` / `action` spans are read: `"dual"` (R116, the default: the right stick steers on x and
    /// flicks on y, the left stick's x does nothing) or `"classic"` (the old one-stick layout, a
    /// personal setting: the left stick steers, the right stick's sectors boost, fire).
    #[serde(default)]
    pub layout: Option<String>,
    #[serde(default)]
    pub until: Option<Until>,
    /// Ticks at which to record the full state (the end of the run is always recorded).
    #[serde(default)]
    pub observe: Vec<u64>,
    #[serde(default)]
    pub expect: Vec<Expect>,
    /// The same setup re-run with every car's scripted inputs replaced (no input, mashing, holding the first input),
    /// and the metrics that must come out different from the deliberate run's (§7.3a, P1-S03).
    #[serde(default)]
    pub baselines: Option<Baselines>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PickupSpec {
    pub tick: u64,
    pub car: u32,
    pub seat: jj_types::SeatId,
    pub item: jj_types::items::ItemId,
}

/// Every held queue and causal effect/event/refusal, shared by native fixtures and the host probe.
pub fn items(sim: &Sim) -> Value {
    let mut out = json!({
        "queues": sim.cars().map(|car| json!({ "car": car.0, "queue": sim.items().queue(car.0) })).collect::<Vec<_>>(),
        "effects": sim.items().effects().collect::<Vec<_>>(),
        "events": sim.items().events(),
        "refusals": sim.item_refusals(),
        "stations": sim.stations(),
        "offers": sim.station_offers(),
        "boomerangs": sim.boomerangs(),
    });
    // br-bhkz.3: the bungers and magpies of the round, once there are any (so older outcomes keep their shape).
    if !sim.bungers().is_empty() {
        out["bungers"] = json!(sim.bungers());
    }
    if !sim.magpies().is_empty() {
        out["magpies"] = json!(sim.magpies());
    }
    // br-pz5a.3: thongs, pies and every weapon hit (who hit whom with what), likewise only once there are any.
    if !sim.thongs().is_empty() {
        out["thongs"] = json!(sim.thongs());
    }
    if !sim.pies().is_empty() {
        out["pies"] = json!(sim.pies());
    }
    if !sim.items().hits().is_empty() {
        out["hits"] = json!(sim.items().hits());
    }
    // br-654o.1.2.1: weapons the 3 s hit shield refused (who threw what at whom), likewise.
    if !sim.items().shielded().is_empty() {
        out["shielded"] = json!(sim.items().shielded());
    }
    out
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DerbySpec {
    /// The tick the derby starts (and its game clock with it); 0 unless a fixture starts it mid-run.
    #[serde(default)]
    pub at_tick: u64,
    /// The round's game-time limit, ms.
    #[serde(default)]
    pub limit_ms: Option<u32>,
}

impl DerbySpec {
    /// The limit in ms (3 minutes unless the fixture says shorter, to keep a bank fixture quick).
    pub fn limit_ms(&self) -> u32 {
        self.limit_ms.unwrap_or(180_000)
    }

    /// The same limit in sim ticks (rounded up: the final tick's events count).
    pub fn limit_ticks(&self) -> u64 {
        (u64::from(self.limit_ms()) * u64::from(jj_sim::TICK_HZ)).div_ceil(1000)
    }
}

/// Baseline runs, and what must come out different in each of them.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Baselines {
    #[serde(default = "all_baselines")]
    pub kinds: Vec<BaselineKind>,
    pub differ: Vec<Differ>,
    /// Every listed row must hold against a baseline, not just one of them (br-654o.1.1: a cost with a floor and a cap).
    #[serde(default)]
    pub every: bool,
}

fn all_baselines() -> Vec<BaselineKind> {
    vec![
        BaselineKind::NoInput,
        BaselineKind::Mash,
        BaselineKind::Hold,
    ]
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BaselineKind {
    /// No scripted input at all.
    NoInput,
    /// Every car's sticks thrown somewhere new every 50 ms (seeded): DRIVE anywhere, ACTION boosting at
    /// random.
    Mash,
    /// Every car holds its first scripted input for the whole run.
    Hold,
    /// The same inputs without the ACTION stick: no boost (§7.3a "faster with boost than without").
    NoAction,
    /// The same inputs with boost held throughout (§7.3a "boost-forever isn't the best line").
    BoostForever,
}

/// A car's metric (at `atTick`, else the end) and the margin it differs from a baseline's by. A baseline differs when
/// at least one listed metric does; a metric only one of the runs has (a stop, a landing) differs by definition.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Differ {
    pub car: u32,
    pub metric: Metric,
    #[serde(default)]
    pub at_tick: Option<u64>,
    /// The baseline's metric is read at this tick instead (br-654o.1.1): a cost in time. With `progressM` and `more`,
    /// "by the end the hit car is past where the un-hit one was 3 s earlier" is "the hit cost under 3 s", whatever the
    /// speed there.
    #[serde(default)]
    pub baseline_at_tick: Option<u64>,
    pub by: f64,
    /// The deliberate run must come out *higher* by `by`, not just different (a claim like "faster with boost").
    #[serde(default)]
    pub more: bool,
    /// The deliberate run must come out *lower* by `by` (a cost, like "a follower hitting a cone loses a little time").
    #[serde(default)]
    pub less: bool,
    /// And differ by no more than this (a cost that stays "a little").
    #[serde(default)]
    pub at_most: Option<f64>,
    /// The baselines this entry judges (empty: all of them).
    #[serde(default)]
    pub against: Vec<BaselineKind>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PoseSpec {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    #[serde(default)]
    pub heading_deg: f32,
    /// About the car's own forward axis (180 = on its roof, ±90 = on a side).
    #[serde(default)]
    pub roll_deg: f32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RaceSpec {
    #[serde(default = "default_laps")]
    pub laps: u32,
    #[serde(default)]
    pub at_tick: u64,
    /// R127: before `at_tick` the grid is held for the countdown, as the host holds it: stick-driven cars get no drive
    /// input and a launch snap is a false start.
    #[serde(default)]
    pub countdown: bool,
}

fn default_laps() -> u32 {
    jj_sim::race::DEFAULT_LAPS
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecoverSpec {
    pub tick: u64,
    pub car: u32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TickSpec {
    pub tick: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutopilotSpec {
    pub tick: u64,
    pub car: u32,
    pub on: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssistSpec {
    #[serde(default)]
    pub tick: u64,
    pub car: u32,
    pub level: jj_sim::assist::AssistLevel,
}

/// A part's health set at a tick: `part` is a contract part name (`front`, `door_FL`, `wheel_RR`…).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PartHealthSpec {
    pub tick: u64,
    pub car: u32,
    pub part: String,
    pub health: f32,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RailSpec {
    pub tick: u64,
    pub dressing: u32,
    pub displacement_m: f32,
    pub velocity_mps: f32,
    #[serde(default)]
    pub fixed: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DebrisSpec {
    pub tick: u64,
    pub pose: PoseSpec,
    pub half: [f32; 3],
}

impl PoseSpec {
    pub fn spawn(self) -> SpawnPose {
        SpawnPose {
            x: self.x,
            y: self.y,
            z: self.z,
            heading: self.heading_deg.to_radians(),
        }
    }
}

/// A car on route point `routePoint` (`lateral` m to the side, `lift` m up) or at an explicit `pose`, with an optional
/// starting velocity.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CarSpec {
    #[serde(default)]
    pub route_point: Option<usize>,
    #[serde(default)]
    pub lateral: f32,
    #[serde(default = "default_lift")]
    pub lift: f32,
    #[serde(default)]
    pub pose: Option<PoseSpec>,
    #[serde(default)]
    pub linvel: Option<[f32; 3]>,
}

fn default_lift() -> f32 {
    jj_sim::placement::SPAWN_LIFT_M
}

/// A seat claimed through the seat reducer (Hello + Claim + a tick boundary), optionally driving car `car`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeatSpec {
    pub name: String,
    #[serde(default)]
    pub car: Option<u32>,
}

/// Teleports a car at a tick (a journaled setup command).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlaceSpec {
    pub tick: u64,
    pub car: u32,
    pub pose: PoseSpec,
    #[serde(default)]
    pub linvel: [f32; 3],
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InputSpan {
    pub car: u32,
    pub from_tick: u64,
    #[serde(default)]
    pub to_tick: Option<u64>,
    #[serde(default)]
    pub throttle: f32,
    #[serde(default)]
    pub steer: f32,
    #[serde(default)]
    pub brake: f32,
    /// Hold the brakes at rest without selecting reverse (parking/landing fixtures).
    #[serde(default)]
    pub no_reverse: bool,
    /// ACTION right held: boost (P1-S03b).
    #[serde(default)]
    pub boost: bool,
    /// The raw DRIVE stick (x right, y up; −1..1) instead of the fields above (P1-S03c). A car with any `stick` span
    /// is driven through jj-input's source machine every tick, as a host pad is, so its gestures (the wheelie) are
    /// detected the real way; between its stick spans it reads neutral.
    #[serde(default)]
    pub stick: Option<[f32; 2]>,
    /// The raw ACTION stick alongside `stick` (x right boosts).
    #[serde(default)]
    pub action: Option<[f32; 2]>,
    /// The touch is cancelled for this span (a `pointercancel`: the source reads unavailable, so its sticks are
    /// neutral and every pending detection drops without firing; P1-S08's `utility-intent`).
    #[serde(default)]
    pub cancel: bool,
}

/// Stop early once a car's metric is inside `[min, max]`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Until {
    pub car: u32,
    pub metric: Metric,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Expect {
    pub car: u32,
    /// Checked after this tick; omitted, at the end of the run.
    #[serde(default)]
    pub at_tick: Option<u64>,
    pub metric: Metric,
    pub min: f64,
    pub max: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub car: u32,
    pub at_tick: Option<u64>,
    pub metric: Metric,
    pub min: f64,
    pub max: f64,
    pub actual: Option<f64>,
    pub ok: bool,
}

/// The Cruz Missile profile with `--set` overrides applied by tuning field name (`max_engine_force=4000`).
pub fn profile_with(set: &[(String, String)]) -> Result<VehicleProfile, String> {
    profile_from(VehicleProfile::cruz(), set)
}

/// `base` with its tuning fields overridden by name (`max_engine_force=4000`, `surfaces.gravel=0.6`): the TUNED run and
/// `jj sim --sweep`. Geometry comes from the sidecar and isn't settable.
pub fn profile_from(
    base: VehicleProfile,
    set: &[(String, String)],
) -> Result<VehicleProfile, String> {
    let mut v = serde_json::to_value(base).map_err(|e| e.to_string())?;
    let mut added = Vec::new();
    for (k, raw) in set {
        let mut at = v.get_mut("tuning").ok_or("the profile has no tuning")?;
        let path: Vec<&str> = k.split('.').collect();
        for (i, part) in path.iter().enumerate() {
            let obj = at
                .as_object_mut()
                .ok_or_else(|| format!("--set {k}: not an object above {part:?}"))?;
            // A missing last key may be an optional section left out of the profile (`arcade` on a bike, `bike_balance` on a car): insert it and
            // let the typed parse below refuse anything that isn't a real field (the tuning denies unknown fields).
            if !obj.contains_key(*part) && i + 1 < path.len() {
                let keys: Vec<&String> = obj.keys().collect();
                return Err(format!("--set: no tuning field {k:?}; fields: {keys:?}"));
            }
            if i + 1 == path.len() {
                if !obj.contains_key(*part) {
                    added.push((k.clone(), obj.keys().cloned().collect::<Vec<_>>()));
                }
                let val: Value = serde_json::from_str(raw).unwrap_or(Value::String(raw.clone()));
                obj.insert((*part).to_owned(), val);
                break;
            }
            at = obj.get_mut(*part).expect("checked above");
        }
    }
    serde_json::from_value(v).map_err(|e| match added.first() {
        Some((k, keys)) if e.to_string().contains("unknown field") => {
            format!("--set: no tuning field {k:?}; fields: {keys:?}")
        }
        _ => format!("--set: {e}"),
    })
}

pub fn signature_json(car: u32, t: &SignatureTracker) -> Value {
    let mut m = serde_json::Map::new();
    m.insert("car".into(), json!(car));
    for (name, v) in t.signature() {
        m.insert(name.into(), json!(v));
    }
    Value::Object(m)
}

/// Debris footprints on the ground (centre and half extents, m) for snapshots.
pub fn debris(sim: &Sim) -> Vec<Value> {
    sim.debris_footprints()
        .iter()
        .zip(sim.prop_kinds())
        .enumerate()
        .map(
            |(i, (d, k))| json!({ "x": d.x, "z": d.z, "halfW": d.half_w, "halfL": d.half_l, "kind": k, "dynamic": sim.debris_dynamic(i) }),
        )
        .collect()
}

/// Observations of a finished run.
#[derive(Debug)]
pub struct Recorded {
    pub checks: Vec<Check>,
    /// One object per car: every outcome-signature metric at the end of the run.
    pub signature: Vec<Value>,
    /// The full state (cars, debris, session) at each `observe` tick and at the end.
    pub observations: Vec<Value>,
    /// One row per tick when tracing.
    pub trace: Vec<Value>,
}

/// A car's metric from its tracker, except the round's own (`roundOver`: 1 once the fixture's director has ended the round),
/// which is the session's.
fn metric_of(
    trackers: &[SignatureTracker],
    session: &Session,
    car: u32,
    metric: Metric,
) -> Option<f64> {
    if metric == Metric::RoundOver {
        trackers.get(car as usize)?;
        return Some(f64::from(u8::from(session.round_over())));
    }
    trackers.get(car as usize)?.metric(metric)
}

/// A fixture's run around a [`Sim`] the caller owns and steps.
pub struct Harness {
    fx: Fixture,
    route: RouteGeom,
    session: Session,
    trace_on: bool,
    trackers: Vec<SignatureTracker>,
    checks: Vec<Check>,
    observations: Vec<Value>,
    trace: Vec<Value>,
    /// How much of the journal earlier trace rows have reported.
    seen_setup: usize,
    seen_inputs: usize,
    seen_race: usize,
    seen_damage: usize,
    /// The jj-input source machine of each car driven by raw `stick` spans.
    sources: std::collections::BTreeMap<u32, jj_input::SourceState>,
    /// R127, as the host: cars whose pull has been held since the countdown (reverse stays locked until released).
    start_lock: std::collections::BTreeSet<u32>,
}

/// Spawns a car the way a fixture's `cars` entry does (journaled), as the sim's profile `vehicle`; returns it and its
/// spawn pose.
fn spawn(
    sim: &mut Sim,
    map: &LoadedMap,
    c: &CarSpec,
    vehicle: usize,
) -> Result<(CarId, SpawnPose), String> {
    let pose = match (c.pose, c.route_point) {
        (Some(p), _) => p.spawn(),
        (None, Some(rp)) => route_spawn(map, rp, c.lateral, c.lift),
        (None, None) => return Err("needs routePoint or pose".into()),
    };
    let id = sim.spawn_car_as(pose, vehicle);
    let roll = c.pose.map_or(0.0, |p| p.roll_deg.to_radians());
    if c.linvel.is_some() || roll != 0.0 {
        sim.place_car(id, pose, roll, c.linvel.unwrap_or([0.0; 3]));
    }
    Ok((id, pose))
}

impl Harness {
    /// Sets the fixture up on a fresh `sim`: its cars and grid (journaled), then its seats (through the seat reducer)
    /// and round phase (through the director's own inputs).
    pub fn new(fx: Fixture, map: &LoadedMap, sim: &mut Sim, trace: bool) -> Result<Self, String> {
        Self::new_as(fx, map, sim, trace, 0)
    }

    /// As `new`, with the fixture's `cars` built from the sim's profile `vehicle` (a host's roster index for the
    /// fixture's `vehicle`, so the TV draws that model).
    pub fn new_as(
        fx: Fixture,
        map: &LoadedMap,
        sim: &mut Sim,
        trace: bool,
        vehicle: usize,
    ) -> Result<Self, String> {
        let mut spawns = Vec::new();
        for (i, c) in fx.cars.iter().enumerate() {
            spawns.push(
                spawn(sim, map, c, vehicle)
                    .map_err(|e| format!("cars[{i}] {e}"))?
                    .1,
            );
        }
        if let Some(n) = fx.grid {
            for id in sim.spawn_grid(n) {
                spawns.push(sim.grid_pose(id.0 as usize));
            }
        }
        let mut session = Session::new(&fx.seats)?;
        if let Some(d) = &fx.derby {
            session.set_game_limit(Some(d.limit_ms()));
        }
        if let Some(phase) = fx.phase {
            session.jump(phase)?;
        }
        let route = RouteGeom::new(&map.map);
        let trackers = spawns
            .iter()
            .map(|&s| SignatureTracker::new(s, &route))
            .collect();
        let checks = fx
            .expect
            .iter()
            .map(|e| Check {
                car: e.car,
                at_tick: e.at_tick,
                metric: e.metric,
                min: e.min,
                max: e.max,
                actual: None,
                ok: false,
            })
            .collect();
        Ok(Self {
            fx,
            route,
            session,
            trace_on: trace,
            trackers,
            checks,
            observations: Vec::new(),
            trace: Vec::new(),
            seen_setup: 0,
            seen_inputs: 0,
            seen_race: 0,
            seen_damage: 0,
            sources: std::collections::BTreeMap::new(),
            start_lock: std::collections::BTreeSet::new(),
        })
    }

    pub fn fixture(&self) -> &Fixture {
        &self.fx
    }

    /// Spawns one more car as a `cars` entry would (journaled), tracked from its spawn pose.
    pub fn spawn(&mut self, map: &LoadedMap, sim: &mut Sim, c: &CarSpec) -> Result<CarId, String> {
        let (id, pose) = spawn(sim, map, c, 0)?;
        self.trackers.push(SignatureTracker::new(pose, &self.route));
        Ok(id)
    }

    /// More scripted input spans (a later span for the same car and tick wins, as in the fixture).
    pub fn add_inputs(&mut self, spans: impl IntoIterator<Item = InputSpan>) {
        self.fx.inputs.extend(spans);
    }

    /// Before the sim steps tick `sim.tick()`: the fixture's events at that tick, then every car's scripted input.
    pub fn before_step(&mut self, sim: &mut Sim) {
        let fx = &self.fx;
        let t = sim.tick();
        if let Some(r) = fx.race.as_ref().filter(|r| r.at_tick == t) {
            sim.start_race(r.laps);
        }
        if let Some(d) = fx.derby.as_ref().filter(|d| d.at_tick == t) {
            sim.start_derby(d.limit_ticks());
        }
        for p in fx.place.iter().filter(|p| p.tick == t) {
            sim.place_car(
                CarId(p.car),
                p.pose.spawn(),
                p.pose.roll_deg.to_radians(),
                p.linvel,
            );
        }
        for d in fx.damage.iter().filter(|d| d.tick == t) {
            if let Some(part) = sim
                .profile_of(CarId(d.car))
                .and_then(|p| p.part_index(&d.part))
            {
                sim.set_part_health(CarId(d.car), part as u8, d.health);
            }
        }
        for r in fx.rails.iter().filter(|r| r.tick == t) {
            sim.set_rail_fixed(r.dressing, r.fixed);
            sim.set_rail(r.dressing, r.displacement_m, r.velocity_mps);
        }
        for r in fx.wreck.iter().filter(|r| r.tick == t) {
            sim.wreck(CarId(r.car));
        }
        for r in fx.recover.iter().filter(|r| r.tick == t) {
            sim.recover(CarId(r.car));
        }
        for _ in fx.end_race.iter().filter(|r| r.tick == t) {
            sim.end_race_now();
        }
        for d in fx.debris.iter().filter(|d| d.tick == t) {
            sim.spawn_debris(d.pose.spawn(), d.half);
        }
        for p in fx.pickups.iter().filter(|p| p.tick == t) {
            let _ = sim.pickup_item(CarId(p.car), p.seat, p.item);
        }
        for _ in fx.drop_in.iter().filter(|d| d.tick == t) {
            sim.drop_in();
        }
        for a in fx.autopilot.iter().filter(|a| a.tick == t) {
            sim.set_autopilot(CarId(a.car), a.on);
        }
        for a in fx.assist.iter().filter(|a| a.tick == t) {
            sim.set_assist(CarId(a.car), a.level);
        }
        for car in 0..sim.cars().count() as u32 {
            let span =
                fx.inputs.iter().rev().find(|i| {
                    i.car == car && i.from_tick <= t && i.to_tick.is_none_or(|end| t < end)
                });
            let stick_driven = fx.inputs.iter().any(|i| i.car == car && i.stick.is_some());
            if stick_driven {
                // Through jj-input, as the host does for a pad: the sticks' meaning, and any gesture they complete.
                let q = |v: [f32; 2]| [quantise_axis(v[0]), quantise_axis(v[1])];
                let (drive, action) = span.map_or(([0, 0], [0, 0]), |i| {
                    (
                        q(i.stick.unwrap_or_default()),
                        q(i.action.unwrap_or_default()),
                    )
                });
                let flags = jj_input::SampleFlags {
                    available: !span.is_some_and(|i| i.cancel),
                    drive_touch: drive != [0, 0],
                    action_touch: action != [0, 0],
                    menu_open: false,
                    classic: self.fx.layout.as_deref() == Some("classic"),
                };
                let source = self.sources.entry(car).or_insert_with(|| {
                    jj_input::SourceState::new(jj_types::SourceHandle(car as u16 + 1))
                });
                let fired =
                    source.sample(drive, action, flags, t * 1000 / u64::from(jj_sim::TICK_HZ));
                let s = source.semantics();
                let grid_held = fx
                    .race
                    .as_ref()
                    .is_some_and(|r| r.countdown && t < r.at_tick);
                if grid_held {
                    self.start_lock.insert(car);
                } else if !s.drive.reverse {
                    self.start_lock.remove(&car);
                }
                sim.set_input(
                    CarId(car),
                    if grid_held {
                        DriveInput::grid_held()
                    } else {
                        DriveInput {
                            no_reverse: self.start_lock.contains(&car),
                            ..DriveInput::from_semantics(
                                s.drive.throttle,
                                s.drive.steer,
                                s.drive.brake,
                                s.boost,
                            )
                        }
                    },
                );
                for a in fired {
                    match a.kind {
                        jj_protocol::cmd::ActionKind::Wheelie { .. } if grid_held => {
                            sim.false_start(CarId(car));
                        }
                        jj_protocol::cmd::ActionKind::Wheelie { preload_ms } => {
                            sim.wheelie(CarId(car), preload_ms);
                        }
                        // The ACTION stick's up and down sectors (P1-S08), as the host applies them.
                        jj_protocol::cmd::ActionKind::UtilityForward => {
                            sim.utility(CarId(car), jj_sim::UtilityKind::Forward);
                        }
                        jj_protocol::cmd::ActionKind::UtilityRear => {
                            sim.utility(CarId(car), jj_sim::UtilityKind::Rear);
                        }
                    }
                }
                continue;
            }
            // P1-FL08: the countdown holds every car, as the host holds its seats and bots (the hold wins over the
            // autopilot too).
            if fx
                .race
                .as_ref()
                .is_some_and(|r| r.countdown && t < r.at_tick)
            {
                sim.set_input(CarId(car), DriveInput::grid_held());
                continue;
            }
            let input = span.map_or(DriveInput::default(), |i| DriveInput {
                throttle: quantise_axis(i.throttle),
                steer: quantise_axis(i.steer),
                brake: quantise_axis(i.brake.max(0.0)),
                boost: i.boost,
                no_reverse: i.no_reverse,
            });
            sim.set_input(CarId(car), input);
        }
    }

    /// After a step: the session's tick boundary, then the recorder (`end`: the run's last tick). Returns whether the
    /// fixture's `until` predicate holds.
    pub fn after_step(&mut self, sim: &Sim, end: bool) -> bool {
        self.session.step(sim.tick());
        self.record(sim, end)
    }

    /// What changed the sim since the previous row: the journal's setup commands and input changes, and the race's events
    /// (gates, laps, assist, respawns, the race end; P1-S05) and the damage episodes and part-state changes (P1-S04a), each
    /// with its tick.
    fn events(&mut self, sim: &Sim) -> Vec<Value> {
        let j = sim.journal();
        let mut events: Vec<Value> = j.setup[self.seen_setup..]
            .iter()
            .map(|(at, setup)| json!({ "at": at, "setup": setup }))
            .collect();
        events.extend(j.entries[self.seen_inputs..].iter().map(|e| {
            json!({ "at": e.tick, "input": { "car": e.car, "throttle": dequantise_axis(e.input.throttle),
                                             "steer": dequantise_axis(e.input.steer),
                                             "brake": dequantise_axis(e.input.brake) } })
        }));
        (self.seen_setup, self.seen_inputs) = (j.setup.len(), j.entries.len());
        let race = sim.race().events();
        events.extend(
            race[self.seen_race..]
                .iter()
                .map(|(at, e)| json!({ "at": at, "race": e })),
        );
        self.seen_race = race.len();
        // Damage episodes and part-state changes (P1-S04a), each with its tick.
        let damage = sim.damage_events();
        events.extend(
            damage[self.seen_damage..]
                .iter()
                .map(|(at, e)| json!({ "at": at, "damage": e })),
        );
        self.seen_damage = damage.len();
        events
    }

    /// The full state now: cars (`jj_sim::observe`), debris footprints and the fixture's session.
    pub fn observe(&self, sim: &Sim) -> Value {
        let mut state = json!({ "tick": sim.tick(), "cars": observe_cars(sim, &self.route), "debris": debris(sim), "rails": sim.rail_states(),
                "session": self.session.observe() });
        if !sim.items().events().is_empty() || !sim.item_refusals().is_empty() {
            state["items"] = items(sim);
        }
        state
    }

    /// Records the state after a tick (`end`: the last one); returns whether the `until` predicate holds.
    pub fn record(&mut self, sim: &Sim, end: bool) -> bool {
        let cars = observe_cars(sim, &self.route);
        // Cars that joined mid-run (grid, drop-in, a controller's seat) get a tracker from where they first appear.
        for o in cars.iter().skip(self.trackers.len()) {
            let p = o.position;
            let spawn = SpawnPose {
                x: p[0],
                y: p[1],
                z: p[2],
                heading: o.heading_deg.to_radians(),
            };
            self.trackers
                .push(SignatureTracker::new(spawn, &self.route));
        }
        for (t, o) in self.trackers.iter_mut().zip(&cars) {
            t.update(o);
        }
        let tick = sim.tick();
        self.check(tick, end);
        if end || self.fx.observe.contains(&tick) {
            let mut state = json!({ "tick": tick, "cars": cars, "debris": debris(sim), "rails": sim.rail_states(), "session": self.session.observe() });
            if !sim.items().events().is_empty() || !sim.item_refusals().is_empty() {
                state["items"] = items(sim);
            }
            self.observations.push(state);
        }
        if self.trace_on {
            let events = self.events(sim);
            let mut row = json!({ "tick": tick, "cars": cars, "events": events });
            if !sim.items().events().is_empty() || !sim.item_refusals().is_empty() {
                row["items"] = items(sim);
            }
            self.trace.push(row);
        }
        self.fx.until.as_ref().is_some_and(|u| self.holds(u))
    }

    /// Whether a car's metric is inside `[min, max]` now (a missing car or metric never holds).
    pub fn holds(&self, u: &Until) -> bool {
        self.metric(u.car, u.metric)
            .is_some_and(|v| u.min.is_none_or(|m| v >= m) && u.max.is_none_or(|m| v <= m))
    }

    /// A car's metric now (state now, or a signature accumulator); `roundOver` is the fixture's director's.
    pub fn metric(&self, car: u32, metric: Metric) -> Option<f64> {
        metric_of(&self.trackers, &self.session, car, metric)
    }

    /// `until` stopped the run at this tick: it's the end, so check the end-of-run envelopes and snapshot it.
    pub fn end_here(&mut self, sim: &Sim) {
        let tick = sim.tick();
        self.check(tick, true);
        if !self.fx.observe.contains(&tick) {
            self.observations.push(json!({ "tick": tick, "cars": observe_cars(sim, &self.route),
                                            "debris": debris(sim), "rails": sim.rail_states(), "session": self.session.observe() }));
        }
    }

    /// Evaluates every check due by now, the end-of-run ones included: an open-ended run (the browser host's test
    /// surface) has no last tick, so asking for the outcome is its end.
    pub fn check_now(&mut self, sim: &Sim) {
        self.check(sim.tick(), true);
    }

    fn check(&mut self, tick: u64, end: bool) {
        for c in self
            .checks
            .iter_mut()
            .filter(|c| c.at_tick == Some(tick) || (end && c.at_tick.is_none()))
        {
            if self.trackers.get(c.car as usize).is_some() {
                c.actual = metric_of(&self.trackers, &self.session, c.car, c.metric);
                c.ok = c.actual.is_some_and(|v| v >= c.min && v <= c.max);
            }
        }
    }

    /// The signatures so far, one object per car.
    pub fn signature(&self) -> Vec<Value> {
        self.trackers
            .iter()
            .enumerate()
            .map(|(i, t)| signature_json(i as u32, t))
            .collect()
    }

    pub fn checks(&self) -> &[Check] {
        &self.checks
    }

    pub fn finish(self) -> Recorded {
        Recorded {
            signature: self.signature(),
            checks: self.checks,
            observations: self.observations,
            trace: self.trace,
        }
    }
}
