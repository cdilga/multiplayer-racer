//! The host's sim core (P1-S02), run inside the host Web Worker through [`crate::HostSim`]. Native-testable: everything
//! here is plain Rust over `jj-sim`, `jj-session` and `jj-input`.
//!
//! **Clock.** The worker passes its monotonic time in. The host steps **whole** 120 Hz ticks from an exact integer
//! accumulator (µs × 120 against 10⁶). `dt` never grows and ticks are never skipped. Rendering has no say: the renderer
//! only reads snapshots.
//!
//! **Pauses compose:** `manual`, `host-hidden`, `renderer-unavailable`, `performance-stall`, `fault`. While any is on,
//! time doesn't accumulate (hidden time is never replayed). Every source is neutralised and re-armed at neutral. When the
//! last clears, a short resume countdown runs before ticks start again. A backlog past [`STALL_US`] enters
//! `performance-stall` at the last completed tick, dropping the backlog rather than skipping ticks. Controller loss never
//! pauses (R45): a source that goes quiet for [`STALE_MS`] just reads neutral.
//!
//! **Tick order:** due scheduled messages, then queued messages (each at this tick boundary), then the seats' tick
//! boundary (cars join or leave), then controls from each seat's source, then [`Sim::step`] (contacts, respawns and race
//! progress happen inside), then ordered events.
//!
//! **Inputs.** Controller bytes are decoded here (`jj-protocol`) and interpreted by `jj-input`'s [`SourceState`]. Host
//! pads and keys (`LocalSource`) go through the same machine, so the same tick inputs give the same car whichever way
//! they came (§7.3a source parity).

use std::collections::{BTreeMap, BTreeSet};

use jj_input::{Neutralise, SampleFlags, SourceSemantics, SourceState};
use jj_map::{LoadedMap, load_canonical};
use jj_protocol::abi::{
    ABI_VERSION, Channel, DamageCause, EpisodeRecord, HitBody, MainToSim, SimEvent, SimToMain,
    UiCommand,
};
use jj_protocol::cmd::{ActionKind, ControllerCmd, HostCmd, LaunchOutcome};
use jj_protocol::state::{Hud, HudUpdate, PauseReason, StateFlags, StateMessage};
use jj_session::seats::{self, ConnId, SeatConfig, Seats};
use jj_sim::damage::{DamageEvent, OtherBody as DamageOther};
use jj_sim::race::Event;
use jj_sim::{CarId, DriveInput, Sim, TICK_HZ, UtilityEvent, UtilityKind, VehicleProfile};

use jj_types::{ActionId, EndpointId, LocalSourceId, SeatId, SourceHandle, Tick};
use sha2::{Digest, Sha256};

/// Microseconds the accumulator may fall behind before the host enters `performance-stall`.
pub const STALL_US: u64 = 500_000;
/// How long a performance stall holds before trying again.
pub const STALL_HOLD_US: u64 = 1_000_000;
/// The visible resume countdown after the last pause reason clears.
pub const RESUME_COUNTDOWN_US: u64 = 3_000_000;
/// A sample is fresh this long: what counts as deliberate input (taking a car back, prompts, idle) (G03).
pub const STALE_MS: u64 = 250;
/// A source's last sample keeps driving its car this long without a new one (br-f3rz): the phone refreshes a held
/// stick at 20 Hz and Wi-Fi power save delays packets 100-300 ms, so at 250 ms a held throttle coasted for a few ticks.
/// A closed peer (`MainToSim::PeerGone`), a hidden page and a pause neutralise at once; the autopilot after DROPOUT_MS.
pub const HOLD_MS: u64 = 1_000;
/// A source silent (or gone) this long hands its car to the autopilot; fresh deliberate input takes it back (R45, §9).
pub const DROPOUT_MS: u64 = 2_000;
/// A connected seat that gives no deliberate input this long while racing gets the takeover cue (G03, §9)...
pub const IDLE_MS: u64 = 15_000;
/// The longest vehicle id a controller may pick (bytes): a text-field bound, never a limit on how many cars exist.
const MAX_VEHICLE_ID: usize = 32;
/// While the sim is paused the controllers' HUD (with the pause reason) still goes out this often (µs).
const PAUSED_HUD_US: u64 = 100_000;
/// ...and the autopilot this long after the cue, unless it steers first.
pub const IDLE_CUE_MS: u64 = 3_000;
/// `LocalSource.buttons` bits (P1-C05): a pad's View/Select or a key cluster's Identify key, its Start or READY key,
/// the two held together for 2 s (Leave; the main thread times the hold), and the source being gone (an unplugged
/// pad: neutral now, the autopilot after [`DROPOUT_MS`]).
pub const LOCAL_IDENTIFY: u32 = 1;
pub const LOCAL_READY: u32 = 1 << 1;
pub const LOCAL_LEAVE: u32 = 1 << 2;
/// The input drawer's Sit out / Return for this source's seat (a toggle).
pub const LOCAL_SIT_OUT: u32 = 1 << 3;
pub const LOCAL_UNAVAILABLE: u32 = 1 << 31;
/// Snapshot layout: a header, then one record per car and per debris body (little-endian).
pub const SNAPSHOT_MAGIC: u32 = 0x4a4a_5331; // "JJS1"
pub const SNAPSHOT_HEADER: usize = 40;
pub const SNAPSHOT_CAR: usize = 64;
pub const SNAPSHOT_DEBRIS: usize = 32;
pub const SNAPSHOT_PART: usize = 40;

/// Why the sim isn't stepping. Bits in [`Host::pause_mask`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Pause {
    Manual = 1,
    HostHidden = 2,
    RendererUnavailable = 4,
    PerformanceStall = 8,
    Fault = 16,
}

#[derive(Debug)]
pub enum HostError {
    Decode(String),
    Abi(u16),
    Map(String),
    NotInit,
}

impl core::fmt::Display for HostError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            HostError::Decode(e) => write!(f, "decode: {e}"),
            HostError::Abi(v) => write!(f, "worker ABI {ABI_VERSION}, Init asked for {v}"),
            HostError::Map(e) => write!(f, "map: {e}"),
            HostError::NotInit => write!(f, "the first message must be Init"),
        }
    }
}

/// Where a seat's input comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Origin {
    Net(ConnId),
    Local(LocalSourceId),
}

impl SeatInput {
    /// Records the first unavailable sample's time and clears it when the source is available again (R119).
    fn note_plug(&mut self, available: bool, now_ms: u64) {
        if available {
            self.unplugged_since_ms = None;
        } else if self.unplugged_since_ms.is_none() {
            self.unplugged_since_ms = Some(now_ms);
        }
    }
}

struct SeatInput {
    state: SourceState,
    /// Latest source sequence received from the wire/local sampler, for send-to-apply probes (P1-C12).
    wire_seq: Option<u16>,
    car: Option<CarId>,
    /// The controller's recent discrete action ids: a resent `Action` applies once (§5.4).
    seen_actions: Vec<ActionId>,
    /// The autopilot took the car because the source went quiet (dropout), idle, or its menu opened; fresh deliberate
    /// input takes it back.
    dropped: bool,
    /// The car was already on an autopilot the host had not put there (a fixture's, or the test surface's hands-off
    /// racing) when the idle rule took it: that autopilot stands for its player's driving, so the seat is not counted
    /// absent (br-654o.2.13). Never set for a seat in a real room.
    hands_off: bool,
    /// The last time (ms) this seat gave deliberate input, and whether the idle cue has gone out since (G03).
    active_ms: u64,
    idle_cued: bool,
    /// The controller's menu (Settings, Help) is open: the autopilot drives until it closes and the player steers.
    menu_open: bool,
    /// R119: when (sim ms) this seat's source reported itself unplugged (unavailable); `None` while it is plugged. The seat is
    /// held with its car on the autopilot; nothing expires it, the TV and the page show how long.
    unplugged_since_ms: Option<u64>,
    /// br-nfs9: from the welcome until the controller's first sample arrives, when (sim ms) the seat started waiting for
    /// it. A source that has never sent has no sample age, so its silence counts from here: a phone whose link dies
    /// before its first sample goes to the autopilot DROPOUT_MS after its welcome, not when the browser calls the link
    /// failed (about 30 s). Any sample clears it, with a car or not; a new world (its clock starts at 0) restarts it.
    unheard_since_ms: Option<u64>,
    /// The first-drive prompts (C06): which of the seven controls the host has seen this seat do.
    prompt: prompts::PromptTrack,
    /// The player's learner-assist level (R125, `SetAssist`): carried to this seat's car every tick, so it holds across
    /// rounds and new cars; the tile shows an L-plate while it isn't Off.
    assist: jj_sim::assist::AssistLevel,
    /// R127: reverse is locked on the grid; a pull held through the countdown stays a brake after GO (no creeping back
    /// that would cost a late launch) until the stick leaves the pull.
    start_lock: bool,
}

/// A host pad or key cluster's button edges and its way back after leaving.
#[derive(Default)]
struct LocalButtons {
    last: u32,
    /// It left: once it has gone fully neutral, its next press joins as a new player with a new seat (the old seat
    /// keeps its number and standings).
    left: bool,
    left_released: bool,
    /// How many seats this source has had (its endpoint is `local:<id>`, then `local:<id>#2`…).
    generation: u32,
}

/// The join card's curated names (P1-C03 data, validated by web/tests/journeys/c03-names.test.mjs): a host pad's seat is
/// named from its family-friendly rows.
const NAMES_JSON: &str = include_str!("../../../web/controller/src/app/names.json");

fn local_names() -> &'static [String] {
    static NAMES: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    NAMES.get_or_init(|| {
        let v: serde_json::Value = serde_json::from_str(NAMES_JSON).unwrap_or_default();
        v["names"]
            .as_array()
            .map(|rows| {
                rows.iter()
                    .filter(|r| r["familyFriendly"] == true)
                    .filter_map(|r| r["name"].as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    })
}

/// The controller HUD's cadence: 12 ticks at 120 Hz is 10 Hz.
const HUD_EVERY_TICKS: u64 = 12;
/// br-bhkz.2: a derby's score events this soon after a hit's first (half a second) are the same hit.
const DERBY_HIT_TICKS: u64 = 60;

/// A car's latest scoring hit in a derby (br-bhkz.2): which one (1 up; 0 none yet), when it began, what it has earned
/// in the ledger's score units, and what names it ([`jj_protocol::state::derby_hit`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct DerbyHit {
    pub seq: u16,
    start: u64,
    units: u64,
    weight: u64,
    pub what: u8,
}

impl DerbyHit {
    /// Points x 2 (an autopilot's half point is exact).
    pub fn half_points(&self) -> u16 {
        (self.units * 2 / jj_sim::derby::UNITS_PER_POINT).min(u64::from(u16::MAX)) as u16
    }
}

/// How many recent action ids a seat remembers for deduplication.
const SEEN_ACTIONS: usize = 32;

pub struct Host {
    sim: Sim,
    /// The map the sim runs on (the test surface's `load` and route-relative observations read it).
    map: LoadedMap,
    seats: Seats,
    inputs: BTreeMap<SeatId, SeatInput>,
    conns: BTreeMap<EndpointId, ConnId>,
    /// Connections that have said Hello.
    helloed: BTreeSet<ConnId>,
    /// The car each seat picked in the lobby and whether its picker is still open (the TV shows "Choosing car…"). An id from
    /// the controller's roster; the host keeps it as given (any roster size) and only checks it is a plain slug.
    picks: BTreeMap<SeatId, (String, bool)>,
    /// Seats claimed through a `ForSource` wrapper (a hub's sources): everything the host says to them is wrapped the same
    /// way, so the hub routes it to the right source over its one connection.
    wrapped: BTreeSet<SeatId>,
    /// Controller frames the host refused to decode (a controller can't send host commands such as `RemoveSeat`: it
    /// has no message for it, and anything else is dropped here and counted, R90).
    rejected_frames: u32,
    /// While a wrapped command's replies are produced: the source it came for (so a rejection is wrapped too).
    reply_source: Option<SourceHandle>,
    locals: BTreeMap<LocalSourceId, ConnId>,
    local_buttons: BTreeMap<LocalSourceId, LocalButtons>,
    next_conn: ConnId,
    /// Accumulated time × 120 (µs units), and the last time the worker passed in.
    acc: u128,
    last_us: Option<u64>,
    /// When a controller last heard the pause reason while the sim was paused (no tick runs then, so no tick sends it).
    paused_hud_us: u64,
    pauses: BTreeSet<Pause>,
    stall_since_us: Option<u64>,
    /// When the resume countdown ends (worker µs), if one is running.
    resume_at_us: Option<u64>,
    now_us: u64,
    queued: Vec<MainToSim>,
    scheduled: BTreeMap<u64, Vec<MainToSim>>,
    stop_at: Option<u64>,
    out: Vec<SimToMain>,
    events: Vec<SimEvent>,
    seen_race_events: usize,
    /// How many of the sim's utility events have become seat events (P1-S08).
    seen_utility_events: usize,
    /// How many of the sim's damage events have become seat events (P1-S04a).
    seen_damage_events: usize,
    /// br-ennm: each car's latest wreck (the tick it was collected and why), so the tile's banner names the cause of the
    /// respawn hold it's in.
    wrecks_seen: BTreeMap<u32, (u64, &'static str, Option<u32>)>,
    seen_item_events: usize,
    /// br-pz5a.3: how much of the item ledger's weapon hits has been read.
    seen_item_hits: usize,
    /// How many of the sim's shield refusals have gone to the TV (br-654o.1.2.1).
    seen_item_shielded: usize,
    /// br-654o.2.5: each seat's place as last called out, and the hold-off's clocks.
    place_calls: calls::PlaceCalls,
    /// br-654o.2.7: each car's worst place, time in the lead and top speed this round, for the results' awards.
    tally: awards::RoundTally,
    /// br-bhkz.3: the life each car was last handed its derby spawn item for (one try per life).
    spawn_items: BTreeMap<u32, u32>,
    /// br-bhkz.2: how much of the derby ledger's score events has been read, and each car's latest scoring hit.
    seen_derby_events: usize,
    derby_hits: BTreeMap<u32, DerbyHit>,
    sent_inventory: BTreeMap<SeatId, jj_protocol::items::Inventory>,
    /// The seats' clock: every step, never reset. The sim's tick restarts at 0 with each round's new world, and the
    /// seat reducer keeps the highest tick it has seen, so feeding it the sim tick froze its timers (Identify's limit)
    /// after every round start (owner playtest 1, br-gw74.1).
    session_tick: u64,
    /// Fractional session ticks accumulated while physics is paused or counting down to resume.
    paused_session_acc: u128,
    /// The roster's vehicles in roster order, `(id, profile)` (R123): every round's world is built with all of them, as the
    /// owner tuning menu left them, and each car takes the one its seat picked. `Vehicles` from main replaces this table;
    /// until then it is the Cruz Missile alone.
    vehicles: Vec<(String, VehicleProfile)>,
    /// Which vehicle the tuning menu edits (an index into `vehicles`).
    tuning_vehicle: usize,
    /// Why the last tuning change was refused (an unknown field, a bad value), for the menu.
    tuning_error: Option<String>,
    /// The input profile every seat's sticks are read with: the shipped one until the owner tuning menu changes it
    /// (br-2sdu.2). Held in its wire (fixed-point) form so the host and every controller resolve the same thresholds.
    input_profile: jj_input::InputProfile,
    /// The air-control and landing data every round's world flies with (R129): the shipped one until the owner tuning
    /// menu changes it (`air.*`, br-bbki.7.1).
    air_profile: jj_sim::air::AirProfile,
    session_rev: u32,
    /// The party loop (G01): director, standings, laps, free drive.
    round: round::RoundState,
    /// P1-C10: each practising seat's own practice world, on `practice_map` (the room's start map), and the sources that
    /// asked for Practice before their claim (it applies to the seat the claim gets).
    practice: BTreeMap<SeatId, practice::PracticeWorld>,
    practice_map: LoadedMap,
    practice_pending: BTreeSet<(ConnId, SourceHandle)>,
    /// The test surface's state (P1-F05b): only in the `testing` build, never in the shipped worker.
    #[cfg(feature = "testing")]
    test: testing::TestState,
}

fn tick_ms(tick: u64) -> u64 {
    tick * 1000 / u64::from(TICK_HZ)
}

fn sha(bytes: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    out.copy_from_slice(&Sha256::digest(bytes));
    out
}

/// A seat's controls from its source's semantics. `jj-input` steers −1 left to +1 right; the sim's positive steer
/// turns left, so steering flips here. The ACTION stick's held boost sector passes through.
/// A controller command that only joins or dresses a seat (never a car, the sim or the round's state), so it may apply
/// while the race is held (P1-R07c). Leave, Sit out and Ready move the round director (eligibility, the all-ready
/// start) and Recover and Action move a car: those wait for the resumed tick. `ForSource` is judged by what it wraps.
fn session_only(cmd: &ControllerCmd) -> bool {
    match cmd {
        ControllerCmd::ForSource { cmd, .. } => session_only(cmd),
        ControllerCmd::Hello { .. }
        | ControllerCmd::Claim { .. }
        | ControllerCmd::Identify
        | ControllerCmd::SetName { .. }
        | ControllerCmd::Ping { .. }
        | ControllerCmd::Pick { .. }
        | ControllerCmd::Menu { .. }
        | ControllerCmd::SetCamera { .. }
        | ControllerCmd::SetCameraDistance { .. }
        | ControllerCmd::SetAssist { .. }
        | ControllerCmd::Vote { .. }
        | ControllerCmd::Tutorial { .. } => true,
        _ => false,
    }
}

/// A host UI command that may apply while the race is held (P1-R07c; council review round 3): the host pads' join, leave
/// and sit-out, and the Host menu's settings, which change the next round's rules and bots, a seat's learner help, or
/// take a seat out (as its own Leave would). Start, End, Disband, free drive, a reroll, tuning and the lobby's
/// pick/ready wait for the resumed tick.
fn host_setting(ui: &UiCommand) -> bool {
    matches!(
        ui,
        UiCommand::LocalJoin { .. }
            | UiCommand::LocalLeave { .. }
            | UiCommand::LocalSitOut { .. }
            | UiCommand::SetLaps { .. }
            | UiCommand::SetMode { .. }
            | UiCommand::SetDerbyLength { .. }
            | UiCommand::SetIntermission { .. }
            | UiCommand::SetCatchUp { .. }
            | UiCommand::SetNextTrack { .. }
            | UiCommand::SetBots { .. }
            | UiCommand::SetBotSkill { .. }
            | UiCommand::SetBotAssist { .. }
            | UiCommand::RemoveBot { .. }
            | UiCommand::SetSeatAssist { .. }
            | UiCommand::RemoveSeat { .. }
    )
}

/// A launch snap (R127): while the grid is held for the countdown it is a false start that forfeits this start's
/// launch, unless it arrives in the last `START_GRACE_MS` before GO, when it waits for GO; otherwise the sim's launch
/// (which decides perfect, normal or refused).
fn launch(
    sim: &mut Sim,
    at_go: &mut Vec<(CarId, u16)>,
    grid_held: bool,
    go_in_ms: u64,
    car: CarId,
    preload_ms: u16,
) {
    if !grid_held {
        sim.wheelie(car, preload_ms);
    } else if go_in_ms <= round::START_GRACE_MS {
        at_go.push((car, preload_ms));
    } else {
        sim.false_start(car);
    }
}

fn controls(s: SourceSemantics) -> DriveInput {
    DriveInput::from_semantics(s.drive.throttle, s.drive.steer, s.drive.brake, s.boost)
}

impl Host {
    /// Starts from an `Init` message (canonical map bytes, seed, ABI version).
    pub fn new(init: &[u8]) -> Result<Self, HostError> {
        let MainToSim::Init {
            abi_version,
            map_bytes,
            seed,
            ..
        } = MainToSim::decode(init).map_err(|e| HostError::Decode(format!("{e:?}")))?
        else {
            return Err(HostError::NotInit);
        };
        if abi_version != ABI_VERSION {
            return Err(HostError::Abi(abi_version));
        }
        let map: LoadedMap = load_canonical(&map_bytes, &jj_procgen::registry()).map_err(|r| {
            HostError::Map(format!(
                "{:?}",
                r.violations
                    .iter()
                    .map(|v| v.rule.name())
                    .collect::<Vec<_>>()
            ))
        })?;
        Ok(Self::from_map(map, seed))
    }

    /// A host on a validated map with a seed (the complete kit registry and the Cruz Missile profile).
    pub fn from_map(map: LoadedMap, seed: u64) -> Self {
        Self {
            sim: Sim::with_profiles(
                &map,
                &jj_procgen::registry(),
                seed,
                vec![VehicleProfile::cruz()],
            ),
            practice: BTreeMap::new(),
            practice_map: map.clone(),
            practice_pending: BTreeSet::new(),
            map,
            seats: Seats::new(SeatConfig {
                tick_hz: TICK_HZ,
                ..SeatConfig::default()
            }),
            inputs: BTreeMap::new(),
            conns: BTreeMap::new(),
            helloed: BTreeSet::new(),
            picks: BTreeMap::new(),
            wrapped: BTreeSet::new(),
            rejected_frames: 0,
            reply_source: None,
            locals: BTreeMap::new(),
            local_buttons: BTreeMap::new(),
            next_conn: 1,
            acc: 0,
            last_us: None,
            paused_hud_us: 0,
            pauses: BTreeSet::new(),
            stall_since_us: None,
            resume_at_us: None,
            now_us: 0,
            queued: Vec::new(),
            scheduled: BTreeMap::new(),
            stop_at: None,
            out: Vec::new(),
            events: Vec::new(),
            seen_race_events: 0,
            seen_utility_events: 0,
            seen_damage_events: 0,
            wrecks_seen: BTreeMap::new(),
            seen_item_events: 0,
            seen_item_hits: 0,
            seen_item_shielded: 0,
            place_calls: calls::PlaceCalls::default(),
            tally: awards::RoundTally::default(),
            spawn_items: BTreeMap::new(),
            seen_derby_events: 0,
            derby_hits: BTreeMap::new(),
            sent_inventory: BTreeMap::new(),
            session_tick: 0,
            paused_session_acc: 0,
            vehicles: vec![("cruz-missile".into(), VehicleProfile::cruz())],
            tuning_vehicle: 0,
            tuning_error: None,
            input_profile: jj_input::InputProfile::standard(),
            air_profile: jj_sim::air::AirProfile::standard(),
            session_rev: 0,
            round: round::RoundState::new(seed),
            #[cfg(feature = "testing")]
            test: testing::TestState {
                seed,
                ..Default::default()
            },
        }
    }

    pub fn tick(&self) -> u64 {
        self.sim.tick()
    }

    /// The map the current world runs on (bug clips keep its canonical bytes).
    pub fn map(&self) -> &LoadedMap {
        &self.map
    }

    pub fn sim(&self) -> &Sim {
        &self.sim
    }

    pub fn state_hash(&self) -> [u8; 32] {
        self.sim.state_hash()
    }

    pub fn pause_mask(&self) -> u32 {
        self.pauses.iter().map(|&p| p as u32).fold(0, |a, b| a | b)
    }

    /// Microseconds left on the resume countdown (0 when none is running).
    pub fn countdown_us(&self) -> u64 {
        self.resume_at_us
            .map_or(0, |t| t.saturating_sub(self.now_us))
    }

    /// Queues a main-thread message for the next tick boundary (Lifecycle and Ui pauses act at once).
    pub fn handle(&mut self, bytes: &[u8]) -> Result<(), HostError> {
        let msg = MainToSim::decode(bytes).map_err(|e| HostError::Decode(format!("{e:?}")))?;
        match msg {
            MainToSim::Lifecycle { visible, render_ok } => {
                self.set_pause(Pause::HostHidden, !visible);
                self.set_pause(Pause::RendererUnavailable, !render_ok);
            }
            MainToSim::Ui {
                ui: UiCommand::Pause { on },
                ..
            } => self.set_pause(Pause::Manual, on),
            MainToSim::Init { .. } | MainToSim::ReturnBuffer { .. } => {}
            MainToSim::Vehicles { vehicles } => self.set_vehicles(vehicles)?,
            other => self.queued.push(other),
        }
        Ok(())
    }

    /// Replaces the vehicle table with the roster's (R123): parsed profiles in roster order. The world is rebuilt (a
    /// roster arrives before any round, so no car is lost; free-drive cars respawn as their picks say).
    fn set_vehicles(&mut self, vehicles: Vec<(String, String)>) -> Result<(), HostError> {
        let mut table = Vec::with_capacity(vehicles.len());
        for (id, json) in vehicles {
            let p = VehicleProfile::from_json(&json)
                .map_err(|e| HostError::Decode(format!("vehicle {id}: {e}")))?;
            table.push((id, p));
        }
        if table.is_empty() {
            return Ok(());
        }
        self.vehicles = table;
        self.tuning_vehicle = 0;
        self.rebuild_for_vehicles();
        Ok(())
    }

    /// The vehicle (an index into the table) a seat picked: the first one for no pick or an unknown id.
    pub(crate) fn vehicle_of_seat(&self, seat: SeatId) -> usize {
        self.picks
            .get(&seat)
            .and_then(|(id, _)| self.vehicles.iter().position(|(v, _)| v == id))
            .unwrap_or(0)
    }

    /// A test/bot hook (R90 "settable"): applies `bytes` exactly at the boundary before `tick` is stepped.
    pub fn schedule(&mut self, tick: u64, bytes: &[u8]) -> Result<(), HostError> {
        let msg = MainToSim::decode(bytes).map_err(|e| HostError::Decode(format!("{e:?}")))?;
        self.scheduled.entry(tick).or_default().push(msg);
        Ok(())
    }

    /// Stops stepping once the sim reaches `tick` (tests read a hash at an exact tick).
    pub fn stop_at(&mut self, tick: u64) {
        self.stop_at = Some(tick);
    }

    /// A fault (a panic caught by the worker, or a broken invariant): the room can't continue (R84).
    pub fn fault(&mut self) {
        self.set_pause(Pause::Fault, true);
    }

    fn set_pause(&mut self, why: Pause, on: bool) {
        let was = !self.pauses.is_empty();
        if on {
            if self.pauses.insert(why) && !was {
                // Entering a pause: every source reads neutral and nothing pending fires.
                for s in self.inputs.values_mut() {
                    s.state.neutralise(Neutralise::Paused);
                }
                self.resume_at_us = None;
            }
        } else if self.pauses.remove(&why) && self.pauses.is_empty() {
            self.resume_at_us = Some(self.now_us + RESUME_COUNTDOWN_US);
        }
    }

    /// The worker's clock: steps every whole tick due by `now_us` (monotonic µs). Returns the ticks stepped.
    pub fn advance(&mut self, now_us: u64) -> u32 {
        self.now_us = now_us;
        let last = self.last_us.replace(now_us);
        #[cfg(feature = "testing")]
        if self.test.held {
            // Held by the test surface: only its `step` moves the sim, and no backlog builds up meanwhile.
            self.acc = 0;
            return 0;
        }
        if self.pauses.contains(&Pause::PerformanceStall)
            && self
                .stall_since_us
                .is_some_and(|t| now_us >= t + STALL_HOLD_US)
        {
            self.stall_since_us = None;
            self.set_pause(Pause::PerformanceStall, false);
        }
        if !self.pauses.is_empty() || self.resume_at_us.is_some_and(|at| now_us < at) {
            if !self.pauses.contains(&Pause::Fault) {
                self.paused_session_acc +=
                    u128::from(now_us.saturating_sub(last.unwrap_or(now_us))) * u128::from(TICK_HZ);
                self.session_tick += (self.paused_session_acc / 1_000_000) as u64;
                self.paused_session_acc %= 1_000_000;
                self.seats.advance_clock(Tick(self.session_tick));
            }
            // The room stays open while the race is held (P1-R07c): pausing is how a host lets someone join mid-race.
            self.session_while_paused();
        }
        if !self.pauses.is_empty() {
            // Paused (the host page hidden, a manual pause): no tick runs, and the HUD that says why rides the ticks, so
            // the phones would never hear it. A quiet ten times a second keeps "Host paused" on their screens (§11).
            if now_us >= self.paused_hud_us + PAUSED_HUD_US {
                self.paused_hud_us = now_us;
                self.send_huds(self.sim.tick());
            }
            return 0;
        }
        if let Some(at) = self.resume_at_us {
            if now_us < at {
                return 0;
            }
            // The countdown's over: time starts again from here (nothing from the pause is replayed), and input is
            // re-armed at neutral: samples that arrived during the pause are dropped, so only fresh input drives.
            self.resume_at_us = None;
            self.acc = 0;
            self.queued.retain(|m| {
                !matches!(
                    m,
                    MainToSim::LocalSource { .. }
                        | MainToSim::NetBytes {
                            channel: Channel::State,
                            ..
                        }
                )
            });
            for s in self.inputs.values_mut() {
                s.state.neutralise(Neutralise::Paused);
            }
            return 0;
        }
        let Some(last) = last else { return 0 };
        self.acc += u128::from(now_us.saturating_sub(last)) * u128::from(TICK_HZ);
        let backlog_us = (self.acc / u128::from(TICK_HZ)) as u64;
        if backlog_us > STALL_US {
            // Persistently behind: stall at the last completed tick rather than skipping ticks or growing dt.
            self.acc = 0;
            self.stall_since_us = Some(now_us);
            self.set_pause(Pause::PerformanceStall, true);
            return 0;
        }
        let mut stepped = 0;
        while self.acc >= 1_000_000 {
            if self.stop_at.is_some_and(|t| self.sim.tick() >= t) {
                self.acc = 0;
                break;
            }
            self.acc -= 1_000_000;
            self.step_one();
            stepped += 1;
        }
        stepped
    }

    /// While the sim is held (a pause, or the resume countdown) the session and seat layer keeps running on the host's
    /// own clock (P1-R07c): a Hello and Claim are welcomed and seated, and Leave, Ready, Pick, Identify, menus, cameras
    /// and tutorials apply as they arrive. So do the Host menu's settings (`host_setting`: race rules, bots, a seat's
    /// learner help, Remove player): council review round 3 found every press in a paused race looked like a miss until
    /// Resume. They apply at the same frozen tick they would at the resumed tick's boundary, so the journal is the same.
    /// Nothing here steps the sim or drives a car: the new seat's car comes from
    /// the seat reducer's next tick boundary (`CarAdded`, the late-join placement) once the race resumes, and commands
    /// that act on a car (Recover, Action) wait in the queue for the resumed tick like every sample. A fault holds
    /// everything: that room can't continue (R84).
    fn session_while_paused(&mut self) {
        if self.pauses.contains(&Pause::Fault) || self.queued.is_empty() {
            return;
        }
        let tick = self.sim.tick();
        let (now, later): (Vec<_>, Vec<_>) = std::mem::take(&mut self.queued)
            .into_iter()
            .partition(|m| match m {
                MainToSim::NetBytes {
                    channel: Channel::Cmd,
                    bytes,
                    ..
                } => ControllerCmd::decode(bytes).is_ok_and(|c| session_only(&c)),
                MainToSim::Ui { ui, .. } => host_setting(ui),
                _ => false,
            });
        self.queued = later;
        for msg in now {
            self.apply(msg, tick);
        }
    }

    /// One tick, in the contract's order.
    /// The controllers' light HUD (P1-C02): every `HUD_EVERY_TICKS` ticks each seated controller gets its car's boost
    /// meter and the pause state on its `state` channel (unreliable: a lost one is replaced by the next).
    fn send_huds(&mut self, tick: u64) {
        let pause = if self.pauses.contains(&Pause::Manual) {
            Some(PauseReason::Host)
        } else if self.pauses.contains(&Pause::HostHidden) {
            Some(PauseReason::HostHidden)
        } else if self.pauses.contains(&Pause::RendererUnavailable) {
            Some(PauseReason::RenderLost)
        } else if self.pauses.contains(&Pause::Fault) {
            Some(PauseReason::Fault)
        } else {
            None
        };
        let mut out = Vec::new();
        for seat in self.seats.seats() {
            // A hub's sources share one connection and the HUD carries no source: they get the state from RoomState.
            if self.wrapped.contains(&seat.id) {
                continue;
            }
            let Some(endpoint) = seat.conn.and_then(|c| self.endpoint_of(c)) else {
                continue;
            };
            if endpoint.0.starts_with("local:") {
                continue;
            }
            let boost = self
                .inputs
                .get(&seat.id)
                .and_then(|i| i.car)
                .and_then(|car| self.sim.action_state(car))
                .map_or(0, |a| (a.boost.clamp(0.0, 1.0) * 255.0).round() as u8);
            // The car's place and lap (owner playtest 2026-10-17: a finished phone showed nothing). A lap past the
            // total means the car has finished.
            let car = self.inputs.get(&seat.id).and_then(|i| i.car);
            let race = self.sim.race();
            let clock = race.clock(tick);
            let (position, lap) = match car.filter(|_| race.started_at.is_some()) {
                Some(car) => {
                    let order = race.standings();
                    let position = order
                        .iter()
                        .position(|r| r.car == car.0)
                        .map(|p| p as u32 + 1);
                    let done = race.laps_completed(car.0);
                    let lap = if race.is_finished(car.0) {
                        race.laps + 1
                    } else {
                        (done + 1).min(race.laps)
                    };
                    (position, Some((lap as u16, race.laps as u16)))
                }
                // br-654o.2.1: before the lights of a race the phone says how many laps it is (lap 0 of them).
                None if !self.round.derby_now
                    && self.phase() == jj_session::director::Phase::Countdown =>
                {
                    (
                        None,
                        Some((0, self.laps_now().min(u32::from(u16::MAX)) as u16)),
                    )
                }
                None => (None, None),
            };
            // P1-S10: in a derby round the seat's raw points, rank and the round's game time left.
            let derby = car.and_then(|c| {
                self.sim.derby().map(|l| {
                    let (health, hit) = self.derby_reads(c);
                    jj_protocol::state::DerbyHud {
                        half_points: (l.points(c.0) * 2.0).round() as u32,
                        rank: l.rank_of(c.0).min(u32::from(u16::MAX)) as u16,
                        left_s: (l.time_left_ticks(tick) / u64::from(jj_sim::TICK_HZ))
                            .min(u64::from(u16::MAX)) as u16,
                        health,
                        hit_seq: hit.seq,
                        hit_half_points: hit.half_points(),
                        hit_what: hit.what,
                    }
                })
            });
            // br-8h3u.18: the way back to a missed gate, from the car's heading (see `Hud::missed`).
            let missed = car.filter(|_| race.over.is_none()).and_then(|c| {
                let gate = race.missed_gate(c.0)?;
                let st = self.sim.car_state(c)?;
                let [gx, _, gz] = race.course.gate_point(gate);
                Some(bearing_256(st.position, st.heading, gx, gz))
            });
            let hud = Hud {
                position,
                lap,
                boost,
                connection: None,
                pause,
                tick: Tick(tick),
                derby,
                missed,
                // br-654o.2.5: how far the next car is.
                gap: car.and_then(|c| self.hud_gap(c.0)),
                // br-654o.2.9, br-654o.2.14: the round's seconds left on every phone once it is on a clock (a player's
                // finish opened the finish window, or the hard limit is a minute off); before that, with only bots or
                // an untouched phone's car home, that the clock waits for the first player.
                ends_in_s: match clock {
                    jj_sim::race::RaceClock::EndsAt(t) => Some(
                        t.saturating_sub(tick)
                            .div_ceil(u64::from(jj_sim::TICK_HZ))
                            .min(u64::from(u16::MAX)) as u16,
                    ),
                    _ => None,
                },
                waits_for_player: clock == jj_sim::race::RaceClock::WaitsForPlayer,
            };
            out.push(SimToMain::Outbound {
                endpoint,
                channel: Channel::State,
                bytes: HudUpdate {
                    minor: jj_protocol::state::STATE_MINOR,
                    hud,
                }
                .encode(),
            });
        }
        self.out.extend(out);
    }

    pub fn step_one(&mut self) {
        // The round director's clock first: a Countdown starting here builds the round's world before this tick.
        let tick = self.sim.tick();
        self.round_tick(tick);
        let tick = self.sim.tick();
        if tick.is_multiple_of(HUD_EVERY_TICKS) {
            self.send_huds(tick);
        }
        for msg in self.scheduled.remove(&tick).unwrap_or_default() {
            self.apply(msg, tick);
        }
        for msg in std::mem::take(&mut self.queued) {
            self.apply(msg, tick);
        }
        self.session_tick += 1;
        for o in self
            .seats
            .apply(seats::Input::Tick(Tick(self.session_tick)))
        {
            self.seat_output(o);
        }
        self.sync_away();
        // A loaded fixture's events and scripted inputs come before the seats' controls, as in `jj sim`.
        #[cfg(feature = "testing")]
        if let Some(h) = &mut self.test.harness {
            h.before_step(&mut self.sim);
        }
        let now_ms = tick_ms(tick);
        // Dropout (R45, §9): a source silent or gone for DROPOUT_MS hands its car to the autopilot, and the room never
        // pauses; fresh deliberate input takes it back through the autopilot's handback blend. Source-blind: phones,
        // pads and keys alike. G03: a connected seat with no deliberate input for IDLE_MS gets a cue, then the autopilot
        // IDLE_CUE_MS later (racing only: nobody's idle on the grid); an open menu hands over at once.
        let racing = self.driving() == jj_session::director::Driving::Racing;
        // First-drive prompts (C06): what the host sees each seat do, in the lobby too (the phone's samples arrive there).
        for input in self.inputs.values_mut() {
            if input.prompt.on && input.state.age_ms(now_ms).is_some_and(|a| a <= STALE_MS) {
                input.prompt.sample(&input.state.semantics());
            }
        }
        let mut cues = Vec::new();
        // A player's car the autopilot holds (idle, menu, dropout) runs at the idle pace, under the easy bots'; its own
        // pace (1000) comes back with the handback.
        let idle_pace = self.sim.assist_profile().autopilot.bot_skills.idle_milli();
        for (&seat, input) in self.inputs.iter_mut() {
            let Some(car) = input.car else { continue };
            let age = input.state.age_ms(now_ms);
            let deliberate = age.is_some_and(|a| a <= STALE_MS)
                && jj_sim::autopilot::is_deliberate(
                    DriveInput::default(),
                    controls(input.state.semantics()),
                );
            if deliberate || !racing || input.active_ms == 0 {
                input.active_ms = now_ms.max(1);
                input.idle_cued = false;
            }
            let idle_for = now_ms.saturating_sub(input.active_ms);
            if racing && !input.dropped && !input.idle_cued && idle_for >= IDLE_MS {
                input.idle_cued = true;
                cues.push(seat);
            }
            if racing && !input.dropped && idle_for >= IDLE_MS + IDLE_CUE_MS {
                input.hands_off = self.sim.has_autopilot(car);
                self.sim.set_autopilot(car, true);
                self.sim.set_bot_pace(car, idle_pace);
                input.dropped = true;
            }
            // P1-C10: a seat practising drives its practice car; its round car stays with the autopilot until it joins.
            if self.practice.contains_key(&seat) {
                continue;
            }
            // Only a race hands over for a menu: on the grid nothing moves, and a menu closed before GO costs nothing.
            if input.menu_open && racing {
                if !input.dropped {
                    self.sim.set_autopilot(car, true);
                    self.sim.set_bot_pace(car, idle_pace);
                    input.dropped = true;
                }
                continue;
            }
            // R119: a source that says it is unplugged keeps its refresh stream going on a shared endpoint (a controller carries
            // many sources), so it reads as gone after DROPOUT_MS just as a silent one does.
            let unplugged_for = input
                .unplugged_since_ms
                .map_or(0, |t| now_ms.saturating_sub(t));
            // br-nfs9: a source never heard from is silent since its welcome.
            let silent_for =
                age.or_else(|| input.unheard_since_ms.map(|t| now_ms.saturating_sub(t)));
            if silent_for.is_some_and(|a| a > DROPOUT_MS) || unplugged_for > DROPOUT_MS {
                if !input.dropped && !self.sim.has_autopilot(car) {
                    self.sim.set_autopilot(car, true);
                    self.sim.set_bot_pace(car, idle_pace);
                    input.dropped = true;
                }
            } else if input.dropped
                && age.is_some_and(|a| a <= STALE_MS)
                && jj_sim::autopilot::is_deliberate(
                    DriveInput::default(),
                    controls(input.state.semantics()),
                )
            {
                self.sim.set_autopilot(car, false);
                self.sim.set_bot_pace(car, 1000);
                input.dropped = false;
                input.idle_cued = false;
                input.active_ms = now_ms.max(1);
            }
        }
        // br-654o.2.13: the sim hears whose player is away (the host's autopilot has the seat's car: idle, dropped out,
        // a menu open, practising), so a car nobody drove for most of a round opens no finish window and scores like a
        // bot. The test surface's autopilot is not this: a journey's hands-off car is its player's driving.
        for input in self.inputs.values_mut() {
            input.hands_off &= input.dropped;
            let Some(car) = input.car else { continue };
            let absent = input.dropped && !input.hands_off;
            if self
                .sim
                .race()
                .car(car.0)
                .is_some_and(|c| c.absent != absent)
            {
                self.sim.set_absent(car, absent);
            }
        }
        for seat in cues {
            self.events.push(SimEvent::IdleCue { seat });
            // The phone shows the cue too (a host pad's player sees the TV's).
            self.send_seat_phone(
                seat,
                HostCmd::IdleCue {
                    autopilot_in_ms: IDLE_CUE_MS as u32,
                },
            );
        }
        let held = self.driving() == jj_session::director::Driving::Held;
        // R125: each seat's assist level rides to its car. Catch-up is a round rule applied at GO, so a
        // free-drive or fixture world retains its own rules and journals rather than being rewritten here.
        for (seat, input) in self.inputs.iter_mut() {
            // P1-C10: a practising seat's controls go to its practice car (never held: practice isn't on the grid), and
            // its round car, if it has one, gets none (the autopilot drives it).
            if let Some(p) = self.practice.get_mut(seat) {
                let fresh = input.state.age_ms(now_ms).is_some_and(|age| age <= HOLD_MS);
                if p.sim.assist_level(p.car) != input.assist {
                    p.sim.set_assist(p.car, input.assist);
                }
                let c = if fresh {
                    controls(input.state.semantics())
                } else {
                    DriveInput::default()
                };
                p.sim.set_input(p.car, c);
                if let Some(car) = input.car {
                    self.sim.set_input(car, DriveInput::default());
                }
                continue;
            }
            let Some(car) = input.car else { continue };
            if self.sim.assist_level(car) != input.assist {
                self.sim.set_assist(car, input.assist);
            }
            let fresh = !held && input.state.age_ms(now_ms).is_some_and(|age| age <= HOLD_MS);
            let controls = if held {
                input.start_lock = true;
                DriveInput::grid_held()
            } else if fresh {
                let s = input.state.semantics();
                input.start_lock &= s.drive.reverse;
                DriveInput {
                    no_reverse: input.start_lock,
                    ..controls(s)
                }
            } else {
                DriveInput::default()
            };
            self.sim.set_input(car, controls);
        }
        // P1-FL08: the bots wait for GO with the grid; after it the autopilot drives them.
        for &bot in &self.round.bot_cars {
            let controls = if held {
                DriveInput::grid_held()
            } else {
                DriveInput::default()
            };
            self.sim.set_input(bot, controls);
        }
        self.sim.step();
        // P1-G06: a derby round runs on game time; the director ends it at its limit (it stops with every pause).
        if self.round.derby_now && self.phase() == jj_session::director::Phase::Running {
            let t = self.sim.tick();
            let ms = (tick_ms(t) - tick_ms(t.saturating_sub(1))) as u32;
            self.director_apply(jj_session::director::Input::GameElapsed { ms });
        }
        #[cfg(feature = "testing")]
        if let Some(h) = &mut self.test.harness {
            h.after_step(&self.sim, false);
        }
        self.collect_race_events();
        // br-654o.2.5: places won and lost, at the HUD's beat.
        let now = self.sim.tick();
        if now.is_multiple_of(HUD_EVERY_TICKS) {
            self.collect_place_calls(now);
            self.note_round_tally(now);
        }
        self.collect_utility_events();
        self.collect_damage_events();
        self.collect_derby_hits();
        self.hand_spawn_items();
        self.claim_station_offers();
        self.collect_items();
        // P1-C10: the practice worlds step after the round's, on their own (nothing they do reaches the round's sim).
        self.step_practice();
    }

    /// P1-W04: each box a car is driving through goes to that car's seat; only a successful pickup takes the box. A bot's
    /// box goes to its item owner (council review 2026-11-15: bots have no seat, so they drove through every box).
    fn claim_station_offers(&mut self) {
        let offers: Vec<_> = self.sim.station_offers().to_vec();
        for o in offers {
            let bot = self.round.bot_cars.iter().position(|c| c.0 == o.car);
            let Some(seat) = self
                .seat_of_car(o.car)
                .or_else(|| bot.map(|i| round::bot_item_owner(i as u32)))
            else {
                continue;
            };
            if self.sim.pickup_item(CarId(o.car), seat, o.item).is_ok() {
                self.sim.take_station(o.station);
            }
        }
    }

    /// br-bhkz.2: folds the derby ledger's new score events into each scorer's latest hit: one ram, blast or peck and
    /// everything it did within [`DERBY_HIT_TICKS`] (several parts, a part off, the wreck) is one hit with one total.
    fn collect_derby_hits(&mut self) {
        use jj_protocol::state::derby_hit;
        use jj_sim::derby::ScoreKind;
        let Some(ledger) = self.sim.derby() else {
            return;
        };
        let fresh = ledger.events()[self.seen_derby_events.min(ledger.events().len())..].to_vec();
        self.seen_derby_events += fresh.len();
        for e in fresh {
            // An event that earned nothing (a hit on a part with no health left) is no news.
            if e.units == 0 {
                continue;
            }
            let what = match e.kind {
                ScoreKind::Wreck => derby_hit::WRECK,
                ScoreKind::Detach => derby_hit::PART_OFF,
                ScoreKind::Damage { .. } => {
                    let name = e.part.and_then(|p| {
                        self.sim
                            .profile_of(CarId(e.victim))
                            .map(|v| v.part_name(usize::from(p)).to_owned())
                    });
                    match name.as_deref() {
                        Some("front") => derby_hit::FRONT,
                        Some("back") => derby_hit::BACK,
                        Some(n) if n.starts_with("door_") => derby_hit::DOOR,
                        Some(n) if n.starts_with("wheel_") => derby_hit::WHEEL,
                        _ => derby_hit::HIT,
                    }
                }
            };
            let hit = self.derby_hits.entry(e.scorer).or_default();
            if hit.seq == 0 || e.tick > hit.start + DERBY_HIT_TICKS {
                *hit = DerbyHit {
                    seq: hit.seq.wrapping_add(1).max(1),
                    start: e.tick,
                    ..DerbyHit::default()
                };
            }
            hit.units += e.units;
            // The bigger news names the hit; among plain damage, the part that took the most.
            let weight = match e.kind {
                ScoreKind::Wreck => u64::MAX,
                ScoreKind::Detach => u64::MAX - 1,
                ScoreKind::Damage { .. } => e.units,
            };
            if weight >= hit.weight {
                hit.weight = weight;
                hit.what = what;
            }
        }
    }

    /// The derby HUD facts of `car` (br-bhkz.2): its health zones and its latest scoring hit.
    pub(super) fn derby_reads(&self, car: CarId) -> ([u8; 5], DerbyHit) {
        (
            self.sim.health_zones(car).unwrap_or([255; 5]),
            self.derby_hits.get(&car.0).copied().unwrap_or_default(),
        )
    }

    /// br-bhkz.3: in a derby every fresh car (the start and each respawn) is handed one item once its spawn protection
    /// ends, so nobody is unarmed (assets/profiles/derby.json `spawnItem`). One try per life; bots too.
    fn hand_spawn_items(&mut self) {
        if self.sim.derby().is_none() {
            return;
        }
        let cars: Vec<CarId> = self.sim.cars().collect();
        for car in cars {
            let life = self.sim.car_life(car).unwrap_or(0);
            if self.spawn_items.get(&car.0) == Some(&life) || self.sim.is_protected(car) {
                continue;
            }
            let Some(item) = self.sim.spawn_item(car) else {
                continue;
            };
            let bot = self.round.bot_cars.iter().position(|c| c.0 == car.0);
            let Some(seat) = self
                .seat_of_car(car.0)
                .or_else(|| bot.map(|i| round::bot_item_owner(i as u32)))
            else {
                continue;
            };
            self.spawn_items.insert(car.0, life);
            let _ = self.sim.pickup_item(car, seat, item);
        }
    }

    fn apply(&mut self, msg: MainToSim, tick: u64) {
        let grid_held = self.driving() == jj_session::director::Driving::Held;
        let go_in_ms = self.round.director.remaining_ms().unwrap_or(u64::MAX);
        let now_ms = tick_ms(tick);
        match msg {
            MainToSim::NetBytes {
                endpoint,
                channel: Channel::Cmd,
                bytes,
            } => {
                let Ok(cmd) = ControllerCmd::decode(&bytes) else {
                    self.rejected_frames += 1;
                    return;
                };
                self.controller_cmd(endpoint, cmd);
            }
            MainToSim::NetBytes {
                endpoint,
                channel: Channel::State,
                bytes,
            } => {
                let Some(&conn) = self.conns.get(&endpoint) else {
                    return;
                };
                let Ok(StateMessage::Batch(batch)) = StateMessage::decode(&bytes) else {
                    self.rejected_frames += 1;
                    return;
                };
                for r in batch.records {
                    // br-nfs9: heard from, whether or not the seat has its car yet (the Lobby's seats wait for the grid).
                    if let Some(input) = self
                        .seats
                        .seat_at(conn, r.source)
                        .and_then(|s| self.inputs.get_mut(&s))
                    {
                        input.unheard_since_ms = None;
                    }
                    let Some(seat) = self.seats.input_seat(conn, r.source) else {
                        continue;
                    };
                    if let Some(input) = self.inputs.get_mut(&seat) {
                        let flags = SampleFlags {
                            available: r.flags.has(StateFlags::AVAILABLE),
                            drive_touch: r.flags.has(StateFlags::DRIVE_TOUCH),
                            action_touch: r.flags.has(StateFlags::ACTION_TOUCH),
                            menu_open: r.flags.has(StateFlags::MENU_OPEN),
                            classic: r.flags.has(StateFlags::CLASSIC),
                        };
                        input.state.sample(r.drive, r.action, flags, now_ms);
                        input.wire_seq = Some(r.seq);
                        input.note_plug(flags.available, now_ms);
                        // Seen the moment it arrives: a short deflection between two ticks still counts for the prompts.
                        if input.prompt.on {
                            input.prompt.sample(&input.state.semantics());
                        }
                    }
                }
            }
            MainToSim::LocalSource {
                source,
                axes,
                buttons,
                seq,
            } => {
                let neutral = axes == [0; 4] && buttons & !LOCAL_UNAVAILABLE == 0;
                // After leaving and letting go, the next press is a new player: forget the old connection so the
                // source joins again under its next endpoint generation.
                let lb = self.local_buttons.entry(source).or_default();
                if lb.left && neutral {
                    lb.left_released = true;
                }
                if lb.left && lb.left_released && !neutral {
                    (lb.left, lb.left_released) = (false, false);
                    lb.generation += 1;
                    self.locals.remove(&source);
                }
                let seat = self.local_seat(source);
                let conn = self.locals[&source];
                let lb = self.local_buttons.entry(source).or_default();
                let pressed = |bit: u32| buttons & bit != 0 && lb.last & bit == 0;
                let (leave, identify, sit_out, ready_pressed) = (
                    pressed(LOCAL_LEAVE),
                    pressed(LOCAL_IDENTIFY),
                    pressed(LOCAL_SIT_OUT),
                    pressed(LOCAL_READY),
                );
                lb.last = buttons;
                if leave {
                    lb.left = true;
                }
                let mut outs = Vec::new();
                if leave {
                    outs.extend(self.seats.apply(seats::Input::Leave {
                        conn,
                        source: seats::PRIMARY_SOURCE,
                    }));
                }
                if sit_out && let Some(id) = seat {
                    let sitting = self
                        .seats
                        .seats()
                        .any(|s| s.id == id && s.presence == seats::Presence::SittingOut);
                    outs.extend(self.seats.apply(seats::Input::SitOut {
                        conn,
                        source: seats::PRIMARY_SOURCE,
                        on: !sitting,
                    }));
                }
                // The leave chord holds Identify too: leaving doesn't flash.
                if identify && !leave {
                    outs.extend(self.seats.apply(seats::Input::Identify {
                        conn,
                        source: seats::PRIMARY_SOURCE,
                    }));
                }
                for o in outs {
                    self.seat_output(o);
                }
                // READY (`LOCAL_READY`) toggles this seat's Ready for the round director (G01).
                if ready_pressed && let Some(id) = seat {
                    let ready = !self.round.director.is_ready(id);
                    self.set_ready(id, ready);
                }
                // A host pad unplugged in the Lobby shows as unplugged there too (council review 2026-11-15: it stayed
                // READY with its pad on the floor, though the race already showed it): the plug state counts with or
                // without a car.
                if let Some(input) = seat.and_then(|s| self.inputs.get_mut(&s)) {
                    input.note_plug(buttons & LOCAL_UNAVAILABLE == 0, now_ms);
                    // br-nfs9: a host pad or key cluster sends every poll once claimed, car or not: it is heard from.
                    input.unheard_since_ms = None;
                }
                // Like the wire (`Seats::input_seat`), a sample only counts once the seat has a car.
                if let Some(input) = seat
                    .and_then(|s| self.inputs.get_mut(&s))
                    .filter(|i| i.car.is_some())
                {
                    let flags = SampleFlags {
                        available: buttons & LOCAL_UNAVAILABLE == 0,
                        drive_touch: axes[0] != 0 || axes[1] != 0,
                        action_touch: axes[2] != 0 || axes[3] != 0,
                        menu_open: false,
                        classic: false,
                    };
                    let fired =
                        input
                            .state
                            .sample([axes[0], axes[1]], [axes[2], axes[3]], flags, now_ms);
                    input.wire_seq = Some(seq);
                    input.note_plug(flags.available, now_ms);
                    // A host pad's gestures are detected here (a controller sends its own as `Action`).
                    if let Some(car) = input.car {
                        for a in fired {
                            // The first-drive prompts tick on a host pad's gestures as they do on a phone's `Action`.
                            input.prompt.action(a.kind);
                            match a.kind {
                                ActionKind::Wheelie { preload_ms } => {
                                    launch(
                                        &mut self.sim,
                                        &mut self.round.start_launches,
                                        grid_held,
                                        go_in_ms,
                                        car,
                                        preload_ms,
                                    );
                                }
                                ActionKind::UtilityForward => {
                                    self.sim.utility(car, UtilityKind::Forward);
                                }
                                ActionKind::UtilityRear => {
                                    self.sim.utility(car, UtilityKind::Rear);
                                }
                            }
                        }
                    }
                }
            }
            MainToSim::Ui { ui, .. } => match ui {
                UiCommand::Pause { on } => self.set_pause(Pause::Manual, on),
                UiCommand::LocalJoin { source } => {
                    let lb = self.local_buttons.entry(source).or_default();
                    if lb.left {
                        lb.left = false;
                        lb.left_released = false;
                        lb.last = 0;
                        lb.generation += 1;
                        self.locals.remove(&source);
                    }
                    self.local_seat(source);
                }
                UiCommand::LocalLeave { source } => {
                    if let Some(&conn) = self.locals.get(&source) {
                        let lb = self.local_buttons.entry(source).or_default();
                        lb.left = true;
                        lb.left_released = false;
                        for o in self.seats.apply(seats::Input::Leave {
                            conn,
                            source: seats::PRIMARY_SOURCE,
                        }) {
                            self.seat_output(o);
                        }
                    }
                }
                UiCommand::LocalSitOut { source, on } => {
                    if let Some(&conn) = self.locals.get(&source) {
                        for o in self.seats.apply(seats::Input::SitOut {
                            conn,
                            source: seats::PRIMARY_SOURCE,
                            on,
                        }) {
                            self.seat_output(o);
                        }
                    }
                }
                UiCommand::LocalReady { source } => {
                    if let Some(&conn) = self.locals.get(&source)
                        && let Some(seat) = self.seats.seat_at(conn, seats::PRIMARY_SOURCE)
                        && self.picks.get(&seat).is_some_and(|p| !p.1)
                    {
                        self.set_ready(seat, !self.round.director.is_ready(seat));
                    }
                }
                UiCommand::LocalPick {
                    source,
                    vehicle,
                    open,
                } => {
                    if let Some(&conn) = self.locals.get(&source)
                        && let Some(seat) = self.seats.seat_at(conn, seats::PRIMARY_SOURCE)
                    {
                        self.pick_seat(seat, vehicle, open);
                    }
                }
                // Start/End/Disband, laps and free drive are the round loop's (G01); cameras (R05) come from the
                // controllers and the drawer's Remove is G07's.
                other => self.round_ui(other),
            },
            // A prepared round map (M08a): validated and kept for the next Countdown.
            MainToSim::MapReady {
                preparation,
                map_bytes,
            } => self.map_ready(preparation, &map_bytes),
            // br-f3rz: a closed or failed peer's seats read neutral at once (a silent one holds its last sample for
            // HOLD_MS, then neutral; the autopilot after DROPOUT_MS either way).
            MainToSim::PeerGone { endpoint } => {
                if let Some(&conn) = self.conns.get(&endpoint) {
                    let gone: Vec<SeatId> = self
                        .seats
                        .seats()
                        .filter(|s| s.conn == Some(conn))
                        .map(|s| s.id)
                        .collect();
                    for seat in gone {
                        if let Some(input) = self.inputs.get_mut(&seat) {
                            input.state.neutralise(Neutralise::Disconnected);
                            // Council review 2026-11-15: a phone that's gone looked like a live player in the Lobby. Its
                            // seats read as unplugged (the room view's `unpluggedMs`: away in the Lobby, the tile's chip)
                            // until a fresh sample from it arrives.
                            input.note_plug(false, tick_ms(tick));
                        }
                    }
                }
            }
            // Buffers are main-thread plumbing; Init and Lifecycle act on arrival.
            _ => {}
        }
    }

    fn conn_for(&mut self, endpoint: &EndpointId) -> ConnId {
        if let Some(&c) = self.conns.get(endpoint) {
            return c;
        }
        let c = self.next_conn;
        self.next_conn += 1;
        self.conns.insert(endpoint.clone(), c);
        c
    }

    /// A host→controller command for one seat: wrapped with its source when the seat was claimed through a `ForSource`.
    pub(super) fn seat_cmd(&self, seat: SeatId, cmd: HostCmd) -> Vec<u8> {
        match self.seats.seat(seat) {
            Some(s) if self.wrapped.contains(&seat) => HostCmd::ForSource {
                source: s.source,
                cmd: Box::new(cmd),
            }
            .encode(),
            _ => cmd.encode(),
        }
    }

    fn controller_cmd(&mut self, endpoint: EndpointId, cmd: ControllerCmd) {
        let grid_held = self.driving() == jj_session::director::Driving::Held;
        let go_in_ms = self.round.director.remaining_ms().unwrap_or(u64::MAX);
        // One level of `ForSource`: the command is for that source of the endpoint (a hub's pad or key cluster); the
        // wrapper never nests and never wraps a Hello (that is the connection's).
        let (via, cmd) = match cmd {
            ControllerCmd::ForSource { source, cmd } => match *cmd {
                ControllerCmd::ForSource { .. } | ControllerCmd::Hello { .. } => return,
                inner => (Some(source), inner),
            },
            plain => (None, plain),
        };
        let src = via.unwrap_or(seats::PRIMARY_SOURCE);
        self.reply_source = via;
        // br-qw28: any press (an action) skips the flyover between rounds; READY does too (`set_ready`).
        if matches!(cmd, ControllerCmd::Action { .. }) && self.skip_flyover() {
            return;
        }
        let mut conn = self.conn_for(&endpoint);
        // Hello is the first message on a connection (plan §5.4): a Hello on an endpoint that already said one is a new
        // connection (a reloaded page, a rebuilt link), so it gets a fresh ConnId; the seat reducer then fences the old
        // one and welcomes the new one back to its seat.
        if matches!(cmd, ControllerCmd::Hello { .. }) && !self.helloed.insert(conn) {
            conn = self.next_conn;
            self.next_conn += 1;
            self.conns.insert(endpoint.clone(), conn);
            self.helloed.insert(conn);
        }
        let outputs = match cmd {
            // A controller built for another protocol is told so (the page says "Updating…" and reloads once) and never
            // reaches the seat reducer: its Claim has no connection to land on.
            ControllerCmd::Hello { protocol, .. } if protocol != jj_protocol::PROTOCOL_VERSION => {
                vec![seats::Output::ClaimRejected {
                    conn,
                    reason: jj_protocol::cmd::ClaimRejection::Build,
                }]
            }
            ControllerCmd::Hello {
                endpoint: claimed,
                resume,
                ..
            } => {
                // The secret is hashed at once and never stored; a first connection without one hashes its endpoint id.
                let secret = resume.unwrap_or_else(|| claimed.0.clone());
                let outs = self.seats.apply(seats::Input::Hello {
                    conn,
                    endpoint: claimed,
                    secret_hash: sha(secret.as_bytes()),
                });
                // Council review 2026-11-15: a phone that reloaded got its own seat back at once, but the seats of the pads it
                // carries stayed "Active" on the TV with nothing driving them. Those come back only when their pad is
                // pressed again on the new page (its claim is welcomed back to the same seat), so until a fresh sample
                // arrives they read as unplugged, as a dropped phone's do.
                let now_ms = tick_ms(self.sim.tick());
                for o in &outs {
                    if let seats::Output::Welcome { seat, .. } = o
                        && self.wrapped.contains(seat)
                        && let Some(input) = self.inputs.get_mut(seat)
                    {
                        input.note_plug(false, now_ms);
                    }
                }
                // P1-C10: a phone not seated yet hears the room's phase, so its join screen can offer Practice while a
                // round runs.
                if !outs
                    .iter()
                    .any(|o| matches!(o, seats::Output::Welcome { .. }))
                {
                    self.room_state_unseated(&endpoint);
                }
                outs
            }
            ControllerCmd::Claim { request, name } => {
                let outs = self.seats.apply(seats::Input::Claim {
                    conn,
                    source: src,
                    request,
                    name,
                });
                if via.is_some() {
                    for o in &outs {
                        if let seats::Output::Welcome { seat, .. } = o {
                            self.wrapped.insert(*seat);
                        }
                    }
                }
                outs
            }
            ControllerCmd::Leave => self.seats.apply(seats::Input::Leave { conn, source: src }),
            ControllerCmd::SitOut => self.seats.apply(seats::Input::SitOut {
                conn,
                source: src,
                on: true,
            }),
            ControllerCmd::Identify => self
                .seats
                .apply(seats::Input::Identify { conn, source: src }),
            ControllerCmd::Menu { open } => {
                // G03: an open menu (Settings, Help) hands the car to the autopilot; the next deliberate input after it
                // closes takes it back (the dropout handback).
                if let Some(input) = self
                    .seats
                    .seat_at(conn, src)
                    .and_then(|s| self.inputs.get_mut(&s))
                {
                    input.menu_open = open;
                }
                vec![]
            }
            ControllerCmd::Pick { vehicle, open } => {
                if let Some(seat) = self.seats.seat_at(conn, src) {
                    self.pick_seat(seat, vehicle, open);
                }
                vec![]
            }
            ControllerCmd::Ready { on } => {
                if let Some(seat) = self.seats.seat_at(conn, src) {
                    self.set_ready(seat, on);
                }
                vec![]
            }
            ControllerCmd::Vote { choice } => {
                if let Some(seat) = self.seats.seat_at(conn, src) {
                    self.vote(seat, choice);
                }
                vec![]
            }
            ControllerCmd::SetCamera { camera } => {
                // P1-C10: a practising seat's tile follows its practice car, so the camera choice is that car's.
                if let Some(seat) = self.seats.seat_at(conn, src)
                    && let Some(car) = self
                        .practice_snapshot_id(seat)
                        .or_else(|| self.inputs.get(&seat).and_then(|i| i.car).map(|c| c.0))
                {
                    self.events.push(SimEvent::CameraSet { seat, car, camera });
                }
                vec![]
            }
            ControllerCmd::SetCameraDistance { distance } => {
                if let Some(seat) = self.seats.seat_at(conn, src) {
                    self.events
                        .push(SimEvent::CameraDistanceSet { seat, distance });
                }
                vec![]
            }
            ControllerCmd::SetAssist { level } => {
                if let Some(input) = self
                    .seats
                    .seat_at(conn, src)
                    .and_then(|s| self.inputs.get_mut(&s))
                {
                    input.assist = match level {
                        jj_protocol::cmd::AssistLevel::Off => jj_sim::assist::AssistLevel::Off,
                        jj_protocol::cmd::AssistLevel::Some => jj_sim::assist::AssistLevel::Some,
                        jj_protocol::cmd::AssistLevel::Lots => jj_sim::assist::AssistLevel::Lots,
                    };
                }
                self.session_rev += 1;
                vec![]
            }
            ControllerCmd::Tutorial { on } => {
                if let Some(input) = self
                    .seats
                    .seat_at(conn, src)
                    .and_then(|s| self.inputs.get_mut(&s))
                {
                    input.prompt.set(on);
                }
                self.session_rev += 1;
                vec![]
            }
            ControllerCmd::Recover => {
                if let Some((sim, car)) = self
                    .seats
                    .seat_at(conn, src)
                    .and_then(|s| self.practice_car(s))
                {
                    sim.recover(car);
                } else if let Some(car) = self
                    .seats
                    .seat_at(conn, src)
                    .and_then(|s| self.inputs.get(&s))
                    .and_then(|i| i.car)
                {
                    self.sim.recover(car);
                }
                vec![]
            }
            // The wheelie (P1-S03c) and the ACTION utilities (P1-S08): the controller validated the gesture; each is
            // applied once per action id (a resent action does nothing).
            ControllerCmd::Action {
                action,
                source,
                kind,
                ..
            } => {
                let action_seat = self.seats.input_seat(conn, source);
                let mut outcome = None;
                if let Some(input) = self
                    .seats
                    .input_seat(conn, source)
                    .and_then(|s| self.inputs.get_mut(&s))
                    && !input.seen_actions.contains(&action)
                {
                    if input.seen_actions.len() == SEEN_ACTIONS {
                        input.seen_actions.remove(0);
                    }
                    input.seen_actions.push(action);
                    input.prompt.action(kind);
                    let main_car = input.car;
                    // P1-C10: a practising seat's actions go to its practice car.
                    if let Some((sim, car)) = action_seat.and_then(|s| self.practice_car(s)) {
                        outcome = practice::practice_action(sim, car, kind);
                    } else if let Some(car) = main_car {
                        match kind {
                            ActionKind::Wheelie { preload_ms } => {
                                launch(
                                    &mut self.sim,
                                    &mut self.round.start_launches,
                                    grid_held,
                                    go_in_ms,
                                    car,
                                    preload_ms,
                                );
                            }
                            ActionKind::UtilityForward => {
                                outcome = Some(self.utility_outcome(car, UtilityKind::Forward));
                            }
                            ActionKind::UtilityRear => {
                                outcome = Some(self.utility_outcome(car, UtilityKind::Rear));
                            }
                        }
                    }
                }
                if let (Some(seat), Some(outcome)) = (action_seat, outcome) {
                    self.out.push(SimToMain::Outbound {
                        endpoint: endpoint.clone(),
                        channel: Channel::Cmd,
                        bytes: self.seat_cmd(seat, HostCmd::ActionResult { action, outcome }),
                    });
                }
                vec![]
            }
            ControllerCmd::Practice { on } => {
                self.practice_cmd(conn, src, on);
                vec![]
            }
            // Other actions, Ready, names, cameras, menus and pings are wired by their beads (S08, G01, R05, C-beads).
            _ => vec![],
        };
        for o in outputs {
            self.seat_output(o);
        }
    }

    /// A host pad or keyboard player's seat, claimed through the seat reducer on its first sample.
    fn pick_seat(&mut self, seat: SeatId, vehicle: String, open: bool) {
        let slug = !vehicle.is_empty()
            && vehicle.len() <= MAX_VEHICLE_ID
            && vehicle
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if !slug {
            return;
        }
        let before = self.vehicle_of_seat(seat);
        self.picks.insert(seat, (vehicle, open));
        if self.vehicle_of_seat(seat) != before {
            // P1-C10: a practising seat's practice car follows its pick.
            self.practice_repick(seat);
            if self.round.free_drive {
                self.rebuild_for_vehicles();
            }
        }
    }

    /// A host pad or key cluster's seat name: a family-friendly name from the join card's list (`names.json`, P1-C03) that
    /// no seat in the room has had, starting from a place the session seed and the source pick, so the same room and source
    /// replay the same name (R90). Every name taken (no cap on seats): the list's first name, which the room's duplicate
    /// rule numbers.
    fn local_name(&self, source: LocalSourceId) -> String {
        let names = local_names();
        let Some(first) = names.first() else {
            return String::new();
        };
        let taken: BTreeSet<String> = self
            .seats
            .seats()
            .map(|s| seats::names::fold(s.name.as_deref().unwrap_or_default()))
            .collect();
        let start = self
            .round
            .seed
            .wrapping_add(u64::from(source.0).wrapping_mul(0x9E37_79B9))
            % names.len() as u64;
        (0..names.len())
            .map(|k| &names[(start as usize + k) % names.len()])
            .find(|n| !taken.contains(&seats::names::fold(n)))
            .unwrap_or(first)
            .clone()
    }

    fn local_seat(&mut self, source: LocalSourceId) -> Option<SeatId> {
        let conn = match self.locals.get(&source) {
            Some(&c) => c,
            None => {
                let c = self.next_conn;
                self.next_conn += 1;
                self.locals.insert(source, c);
                let generation = self.local_buttons.get(&source).map_or(0, |b| b.generation);
                let endpoint = EndpointId(match generation {
                    0 => format!("local:{}", source.0),
                    g => format!("local:{}#{}", source.0, g + 1),
                });
                let mut outs = self.seats.apply(seats::Input::Hello {
                    conn: c,
                    endpoint: endpoint.clone(),
                    secret_hash: sha(endpoint.0.as_bytes()),
                });
                // Council review rounds 2-3: a host pad was "Player N" all night. It gets a name people can shout
                // ("Gazza wins"), drawn from the join card's own name list; the seat keeps it every round.
                let name = self.local_name(source);
                outs.extend(self.seats.apply(seats::Input::Claim {
                    conn: c,
                    source: seats::PRIMARY_SOURCE,
                    request: jj_types::RequestId(1),
                    name,
                }));
                for o in outs {
                    self.seat_output(o);
                }
                c
            }
        };
        self.seats.seat_of(conn)
    }

    fn seat_output(&mut self, o: seats::Output) {
        match o {
            seats::Output::Welcome {
                conn,
                seat,
                number,
                colour,
                source,
            } => {
                let origin = self
                    .locals
                    .iter()
                    .find(|(_, c)| **c == conn)
                    .map_or(Origin::Net(conn), |(&l, _)| Origin::Local(l));
                self.sent_inventory.remove(&seat);
                let tuned = self.input_profile.resolve();
                self.inputs.entry(seat).or_insert_with(|| SeatInput {
                    state: SourceState::with_profile(source, tuned),
                    wire_seq: None,
                    car: None,
                    seen_actions: Vec::new(),
                    dropped: false,
                    hands_off: false,
                    active_ms: 0,
                    idle_cued: false,
                    menu_open: false,
                    unplugged_since_ms: None,
                    unheard_since_ms: Some(tick_ms(self.sim.tick())),
                    assist: jj_sim::assist::AssistLevel::Off,
                    start_lock: false,
                    // P1-C14: a host pad, wheel or key cluster has no phone to turn the prompts on, so its seat starts with them on.
                    prompt: {
                        let mut p = prompts::PromptTrack::default();
                        p.set(matches!(origin, Origin::Local(_)));
                        p
                    },
                });
                if let Origin::Net(_) = origin
                    && let Some(endpoint) = self.endpoint_of(conn)
                {
                    let bytes = self.seat_cmd(
                        seat,
                        HostCmd::Welcome {
                            seat,
                            number,
                            colour,
                            source,
                        },
                    );
                    self.out.push(SimToMain::Outbound {
                        endpoint: endpoint.clone(),
                        channel: Channel::Cmd,
                        bytes,
                    });
                    // A tuned input profile (owner tuning menu) reaches a controller that joins after the change.
                    if self.input_profile != jj_input::InputProfile::standard() {
                        self.out.push(SimToMain::Outbound {
                            endpoint,
                            channel: Channel::Cmd,
                            bytes: HostCmd::InputProfile(self.input_profile.to_wire()).encode(),
                        });
                    }
                }
                self.events.push(SimEvent::SeatJoined { seat, number });
                self.session_rev += 1;
                self.director_apply(jj_session::director::Input::SetEligible {
                    seat,
                    eligible: true,
                });
                self.room_state(seat);
                // P1-C10: Practice asked for before the claim: the seat practises instead of dropping into the round.
                self.practice_on_welcome(conn, source, seat);
            }
            seats::Output::CarAdded { seat } => {
                // Through the placement service: a drop-in once a round is running, a grid slot in free drive; in the
                // Lobby (R110) and the held phases the seat waits for the next Countdown's grid.
                // P1-C10: a practising seat enters the round when it chooses Join the race.
                if self.inputs.get(&seat).is_some_and(|i| i.car.is_none())
                    && !self.practice.contains_key(&seat)
                {
                    let car = self.car_wanted(seat);
                    if let Some(input) = self.inputs.get_mut(&seat) {
                        input.car = car;
                    }
                    // A drop-in races as a late entrant: it gets a standings row like everyone else (G02, N07c).
                    if car.is_some()
                        && self.round.round.is_some()
                        && !self.round.cohort.contains(&seat)
                    {
                        self.round.cohort.push(seat);
                        self.round.late.push(seat);
                    }
                }
                self.session_rev += 1;
            }
            seats::Output::CarWithdrawn { seat, .. } => {
                // P1-C10: leaving or sitting out ends practice too.
                self.end_practice(seat, false);
                // The car stays where it is as debris-free scenery until S04c's withdrawal rules; it just stops driving.
                if let Some(input) = self.inputs.get_mut(&seat)
                    && let Some(car) = input.car.take()
                {
                    // A withdrawn car stops at once: no player input and no autopilot (a silent seat's car was on it) keeps it
                    // racing. The body stays where it is (S04c's rules decide the rest).
                    self.sim.set_autopilot(car, false);
                    self.sim.set_input(car, DriveInput::default());
                }
                self.events.push(SimEvent::SeatLeft { seat });
                self.session_rev += 1;
                self.director_apply(jj_session::director::Input::SetEligible {
                    seat,
                    eligible: false,
                });
            }
            seats::Output::Identify { seat } => {
                self.events.push(SimEvent::Identify { seat });
            }
            seats::Output::ClaimRejected { conn, reason } => {
                if let Some(endpoint) = self.endpoint_of(conn) {
                    let rejected = HostCmd::ClaimRejected { reason };
                    let bytes = match self.reply_source {
                        Some(source) => HostCmd::ForSource {
                            source,
                            cmd: Box::new(rejected),
                        }
                        .encode(),
                        None => rejected.encode(),
                    };
                    self.out.push(SimToMain::Outbound {
                        endpoint,
                        channel: Channel::Cmd,
                        bytes,
                    });
                }
            }
            _ => {}
        }
    }

    /// The round director hears which seats' sources are away (unplugged, R119; a phone's pads before it has them again): an
    /// away seat keeps its place and its car on the autopilot but never holds the all-Ready start (council review
    /// 2026-11-15: a pad on the floor kept a ready room in the Lobby, against the director's "source-fresh" contract).
    fn sync_away(&mut self) {
        let changed: Vec<(SeatId, bool)> = self
            .inputs
            .iter()
            .map(|(&seat, i)| (seat, i.unplugged_since_ms.is_some()))
            .filter(|&(seat, away)| self.round.director.is_away(seat) != away)
            .collect();
        for (seat, away) in changed {
            self.director_apply(jj_session::director::Input::SetAway { seat, away });
        }
    }

    fn endpoint_of(&self, conn: ConnId) -> Option<EndpointId> {
        self.conns
            .iter()
            .find(|(_, c)| **c == conn)
            .map(|(e, _)| e.clone())
    }

    fn seat_of_car(&self, car: u32) -> Option<SeatId> {
        self.inputs
            .iter()
            .find(|(_, i)| i.car == Some(CarId(car)))
            .map(|(s, _)| *s)
    }

    /// The sim's accepted ACTION utilities since the last step, as seat events for the host's cues (P1-S08).
    fn collect_utility_events(&mut self) {
        let fired = self.sim.utility_events().to_vec();
        for (_, e) in &fired[self.seen_utility_events..] {
            match *e {
                UtilityEvent::Oi { car } => {
                    if let Some(seat) = self.seat_of_car(car) {
                        self.events.push(SimEvent::Oi { seat });
                    }
                }
                UtilityEvent::Cone { car, prop } => {
                    if let Some(seat) = self.seat_of_car(car) {
                        self.events
                            .push(SimEvent::ConeDropped { seat, debris: prop });
                    }
                }
            }
        }
        self.seen_utility_events = fired.len();
    }

    /// The sim's damage episodes and part-state changes since the last step, as seat events (P1-S04a).
    fn collect_damage_events(&mut self) {
        let fresh = self.sim.damage_events()[self.seen_damage_events..].to_vec();
        self.seen_damage_events += fresh.len();
        // br-ennm: each car's latest wreck and why, for its tile's banner (bots too).
        for (tick, e) in &fresh {
            if let DamageEvent::Wrecked {
                car,
                why,
                instigator,
                ..
            } = e
            {
                let why = match why {
                    jj_sim::damage::WreckWhy::OutOfBounds => "outOfBounds",
                    jj_sim::damage::WreckWhy::Flipped => "flipped",
                    jj_sim::damage::WreckWhy::WheelLoss => "wheelLoss",
                };
                // br-bhkz.2: and the car whose hit it was, so the banner says who ("I seemed to die more somehow").
                self.wrecks_seen.insert(*car, (*tick, why, *instigator));
            }
        }
        let body = |o: DamageOther| match o {
            DamageOther::Car { car } => (
                HitBody::Car {
                    seat: self.seat_of_car(car),
                },
                DamageCause::Car,
            ),
            DamageOther::Prop { prop } => (HitBody::Debris { index: prop }, DamageCause::Debris),
            DamageOther::Scenery => (HitBody::Scenery, DamageCause::Scenery),
        };
        let mut out = Vec::new();
        for (_, e) in fresh {
            let event = match e {
                DamageEvent::Episode(r) => {
                    let (Some(seat), (other, _)) = (self.seat_of_car(r.car), body(r.other)) else {
                        continue;
                    };
                    SimEvent::Episode {
                        record: EpisodeRecord {
                            seat,
                            part: u16::from(r.part),
                            other,
                            owner: r.other_owner.and_then(|o| self.seat_of_car(o.car)),
                            owner_tick: r.other_owner.map(|o| Tick(o.tick)),
                            impulse_ns: r.impulse.round() as u32,
                            closing_mm_s: (r.closing_mps * 1000.0).round() as u32,
                            tick: Tick(r.tick),
                        },
                    }
                }
                DamageEvent::PartLoose {
                    car,
                    part,
                    cause,
                    instigator,
                } => {
                    let Some(seat) = self.seat_of_car(car) else {
                        continue;
                    };
                    SimEvent::PartLoose {
                        seat,
                        part: u16::from(part),
                        cause: body(cause).1,
                        instigator: instigator.and_then(|c| self.seat_of_car(c)),
                    }
                }
                DamageEvent::Wrecked {
                    car,
                    why,
                    cause,
                    instigator,
                } => {
                    let Some(seat) = self.seat_of_car(car) else {
                        continue;
                    };
                    let cause = match why {
                        jj_sim::damage::WreckWhy::OutOfBounds => DamageCause::OutOfBounds,
                        jj_sim::damage::WreckWhy::Flipped => DamageCause::Flipped,
                        jj_sim::damage::WreckWhy::WheelLoss => {
                            cause.map_or(DamageCause::Scenery, |c| body(c).1)
                        }
                    };
                    SimEvent::Wrecked {
                        seat,
                        cause,
                        instigator: instigator.and_then(|c| self.seat_of_car(c)),
                    }
                }
                DamageEvent::PartDetached {
                    car,
                    part,
                    cause,
                    instigator,
                } => {
                    let Some(seat) = self.seat_of_car(car) else {
                        continue;
                    };
                    SimEvent::PartDetached {
                        seat,
                        part: u16::from(part),
                        cause: body(cause).1,
                        instigator: instigator.and_then(|c| self.seat_of_car(c)),
                    }
                }
            };
            out.push(event);
        }
        self.events.extend(out);
    }

    /// Sends `cmd` to the seat's phone, if it has one (a host pad's player reads the TV instead).
    fn send_seat_phone(&mut self, seat: SeatId, cmd: HostCmd) {
        let endpoint = self
            .seats
            .seat(seat)
            .and_then(|s| s.conn)
            .and_then(|c| self.endpoint_of(c))
            .filter(|e| !e.0.starts_with("local:"));
        if let Some(endpoint) = endpoint {
            let bytes = self.seat_cmd(seat, cmd);
            self.out.push(SimToMain::Outbound {
                endpoint,
                channel: Channel::Cmd,
                bytes,
            });
        }
    }

    fn collect_race_events(&mut self) {
        let race = self.sim.race().events().to_vec();
        let mut over = false;
        for (tick, e) in &race[self.seen_race_events..] {
            match *e {
                Event::StartLaunch { car, outcome } => {
                    if let Some(seat) = self.seat_of_car(car) {
                        let outcome = match outcome {
                            jj_sim::race::StartLaunch::Early => LaunchOutcome::Early,
                            jj_sim::race::StartLaunch::Perfect => LaunchOutcome::Perfect,
                            jj_sim::race::StartLaunch::Launch => LaunchOutcome::Launch,
                        };
                        self.events.push(SimEvent::StartLaunch { seat, outcome });
                        self.send_seat_phone(seat, HostCmd::StartLaunch { outcome });
                    }
                }
                Event::Landed {
                    car, tier, long, ..
                } => {
                    let tier = match tier {
                        jj_sim::air::LandingTier::Clean => jj_protocol::abi::LandingTier::Clean,
                        jj_sim::air::LandingTier::Ok => jj_protocol::abi::LandingTier::Ok,
                        jj_sim::air::LandingTier::Bad => jj_protocol::abi::LandingTier::Bad,
                        jj_sim::air::LandingTier::Crash => jj_protocol::abi::LandingTier::Crash,
                    };
                    let seat = self.seat_of_car(car);
                    self.events.push(SimEvent::Landed {
                        car,
                        seat,
                        tier,
                        long,
                    });
                }
                Event::Takedown {
                    attacker,
                    victim,
                    how,
                } => {
                    let wreck = how == jj_sim::takedown::TakedownHow::Wreck;
                    let seat = self.seat_of_car(attacker);
                    self.events.push(SimEvent::Takedown {
                        attacker,
                        victim,
                        seat,
                        wreck,
                    });
                    if let Some(seat) = seat {
                        self.send_seat_phone(seat, HostCmd::Takedown { wreck });
                    }
                }
                Event::LapCompleted { car, laps } => {
                    if let Some(seat) = self.seat_of_car(car) {
                        // br-m1xe: when each lap ended, for the seat's lap times (best laps per track and car).
                        self.round.lap_ticks.entry(seat).or_default().push(*tick);
                        self.events.push(SimEvent::Lap {
                            seat,
                            lap: laps as u16,
                        });
                    }
                    // br-654o.2.4: one lap to go (a one-lap race is its last lap from the lights).
                    let total = self.sim.race().laps;
                    if total > 1 && laps + 1 == total && !self.round.derby_now {
                        self.call_final_lap(car);
                    }
                }
                Event::Finished { car } => {
                    if let Some(seat) = self.seat_of_car(car) {
                        let place = self
                            .sim
                            .race()
                            .standings()
                            .iter()
                            .position(|r| r.car == car)
                            .map_or(0, |p| p as u32 + 1);
                        let start = self.sim.race().started_at.unwrap_or(0);
                        let time_ms = tick_ms(self.sim.tick() - start) as u32;
                        self.events.push(SimEvent::Finished {
                            seat,
                            place,
                            time_ms,
                        });
                        // br-654o.2.2: the phone says it as the tile does ("FINISHED! 1st 2:28.0").
                        self.send_seat_phone(
                            seat,
                            HostCmd::Finished {
                                place: place.min(u32::from(u16::MAX)) as u16,
                                // The tick it crossed the line, which is the time the tile and the results show.
                                time_ms: tick_ms(tick.saturating_sub(start)) as u32,
                                // br-654o.2.13: the autopilot drove most of this one, so nothing is scored.
                                autopilot: !self.sim.race().is_driven(car),
                            },
                        );
                    }
                }
                // br-8h3u.18: a car that missed a gate is shown the way back on the TV (and its phone, through the HUD).
                Event::MissedGate { car, gate } => {
                    let [x, y, z] = self.sim.race().course.gate_point(gate as usize);
                    let mm = |v: f32| (v * 1000.0).round() as i32;
                    let seat = self.seat_of_car(car);
                    self.events.push(SimEvent::MissedGate {
                        car,
                        seat,
                        x_mm: mm(x),
                        y_mm: mm(y),
                        z_mm: mm(z),
                    });
                }
                Event::BackOnCourse { car } => {
                    let seat = self.seat_of_car(car);
                    self.events.push(SimEvent::BackOnCourse { car, seat });
                }
                Event::RaceOver { .. } => {
                    over = true;
                    // The race is done: no car is still being pointed back to a gate.
                    let lost: Vec<u32> = self
                        .sim
                        .cars()
                        .map(|c| c.0)
                        .filter(|&c| self.sim.race().missed_gate(c).is_some())
                        .collect();
                    for car in lost {
                        let seat = self.seat_of_car(car);
                        self.events.push(SimEvent::BackOnCourse { car, seat });
                    }
                }
                _ => {}
            }
        }
        self.seen_race_events = race.len();
        // The race rules froze the result (everyone home, or the finish window closed): the director finalises.
        if over && self.driving() == jj_session::director::Driving::Racing {
            self.director_apply(jj_session::director::Input::RoundOver);
        }
    }

    /// The next message for main, in order: queued events first (one ordered batch), then outbound controller bytes.
    pub fn next_message(&mut self) -> Option<SimToMain> {
        if !self.events.is_empty() {
            return Some(SimToMain::Events {
                batch: std::mem::take(&mut self.events),
            });
        }
        if self.out.is_empty() {
            None
        } else {
            Some(self.out.remove(0))
        }
    }

    /// Bytes a snapshot needs now.
    pub fn snapshot_size(&self) -> usize {
        SNAPSHOT_HEADER
            + SNAPSHOT_CAR * (self.sim.cars().count() + self.practice.len())
            + SNAPSHOT_DEBRIS
                * (self.sim.debris_poses().len()
                    + self.sim.boomerang_poses().len()
                    + self.sim.station_poses().len()
                    + self.sim.weapon_poses().len())
            + SNAPSHOT_PART * (self.sim.part_records().len() + self.sim.piece_records().len())
            + if self.sim.rail_count() == 0 {
                0
            } else {
                4 + 8 * self.sim.rail_count()
            }
            + self.practice_trailer_size()
    }

    /// Writes the snapshot into `buf` (a pooled buffer). Returns the bytes written, or 0 if it doesn't fit.
    ///
    /// Header: magic u32, version u16, flags u16, tick u64, session_rev u32, pause mask u32, countdown ms u32, cars u32,
    /// debris u32, parts u32 (the part records after the debris, P1-R02's layout in web/host/src/render/snapshot.ts:
    /// one 40 B record per part that isn't intact, P1-S04b: car u32, part u16 (the sidecar's `parts` order), state u16
    /// (1 loose, 2 detached), hinge angle f32 (radians, loose), world position 3×f32 and rotation 4×f32 (the debris
    /// body's pose, detached; identity and zero otherwise)). Car (64 B): car u32, life u32, position 3×f32, rotation 4×f32, linvel 3×f32, steer f32,
    /// flags u32 (1 protected, bit 9 tanked up (sanga), bit 10 tinnie boost, bit 11 a practice car (host::practice), bit 12 shielded after a weapon's hit, 2 finished, 4 autopilot, 8 held, 16 boosting, 32 sliding (an arcade slide past half), bits 6-7 the ground under it: 0
    /// tarmac, 1 dirt, 2 gravel; bits 16-31 the car's roster vehicle, R123: an index into the room's `vehicles`), boost meter f32 (0..1), the applied throttle f32 (0..1; the engine audio's input, P1-A05). Debris (32 B): position 3×f32, rotation 4×f32, kind u32 (0 debris, 1 a dropped cone; P1-S08; 2 a detached
    /// car part or a husk, P1-S04b/c: drawn from its part record, not as a box, and it keeps its slot so debris indices
    /// stay stable). After the part records of living cars come those of husks and of parts that came off a car since
    /// wrecked and rebuilt (state 3; part 255 for a husk; the pose is the part's pivot frame, the vehicle frame for a husk).
    pub fn write_snapshot(&self, buf: &mut [u8]) -> usize {
        let need = self.snapshot_size();
        if buf.len() < need {
            return 0;
        }
        let mut w = Writer { buf, at: 0 };
        let cars: Vec<CarId> = self.sim.cars().collect();
        let debris = self.sim.debris_poses();
        w.u32(SNAPSHOT_MAGIC);
        w.u16(1);
        // JJS1 flags bit 0: a rail trailer after the part records (count u32, dressing u32/offset f32 each).
        let rails = self.sim.rail_states();
        // Bit 1 (P1-C10): a practice trailer after that (each practice world's debris, see `write_practice_debris`).
        w.u16(u16::from(!rails.is_empty()) | (u16::from(!self.practice.is_empty()) << 1));
        w.u64(self.sim.tick());
        w.u32(self.session_rev);
        w.u32(self.pause_mask());
        w.u32((self.countdown_us() / 1000) as u32);
        // The practice cars (P1-C10) follow the round's cars.
        w.u32((cars.len() + self.practice.len()) as u32);
        // Boomerangs in the air (P1-W02a) follow the props as debris records of their own kind.
        let boomerangs = self.sim.boomerang_poses();
        // ... and item stations (P1-W04), each with its box there or recharging.
        let stations = self.sim.station_poses();
        // ... and the other weapons in play (br-bhkz.3): magpies, lit bungers and their blasts, fitted roo bars.
        let weapons = self.sim.weapon_poses();
        w.u32((debris.len() + boomerangs.len() + stations.len() + weapons.len()) as u32);
        let parts = self.sim.part_records();
        let pieces = self.sim.piece_records();
        w.u32((parts.len() + pieces.len()) as u32);
        let race = self.sim.race();
        for car in cars {
            let s = self.sim.car_state(car).expect("listed car");
            let steer = self
                .sim
                .applied_input(car)
                .map_or(0.0, |i| jj_types::axis::dequantise_axis(i.steer));
            let action = self.sim.action_state(car).unwrap_or_default();
            let flags = u32::from(self.sim.is_protected(car))
                | (u32::from(race.is_finished(car.0)) << 1)
                | (u32::from(self.sim.has_autopilot(car)) << 2)
                | (u32::from(race.is_held(car.0, self.sim.tick())) << 3)
                | (u32::from(action.boosting) << 4)
                | (u32::from(action.slide() > 0.5) << 5)
                | (u32::from(self.sim.car_surface(car).unwrap_or(0)) << 6)
                // Presentation contact readout for P1-R09 air clips: raised ramps/bridges are ground too.
                | (u32::from(s.wheels_in_contact == 0) << 8)
                // Bits 9 and 10: tanked up on a sanga, boosted by a tinnie (items; drives the TV's steam and glow).
                | (u32::from(self.sim.sanga_state(car).is_some()) << 9)
                | (u32::from(self.sim.tinnie_active(car)) << 10)
                // Bit 12: no weapon can hit it for now (a weapon hit it under `items::HIT_SHIELD_TICKS` ago, br-654o.1.2):
                // the TV draws the shield, so a weapon that does nothing to it is explained.
                | (u32::from(self.sim.hit_shielded(car)) << 12)
                // Bits 16-31: the car's roster vehicle (R123), an index into the room's `vehicles`.
                | ((self.sim.vehicle_of(car).unwrap_or(0) as u32 & 0xFFFF) << 16);
            let throttle = self.sim.applied_input(car).map_or(0.0, |i| {
                jj_types::axis::dequantise_axis(i.throttle).clamp(0.0, 1.0)
            });
            w.u32(car.0);
            w.u32(self.sim.car_life(car).unwrap_or(0));
            s.position
                .iter()
                .chain(&s.rotation)
                .chain(&s.linvel)
                .for_each(|&v| w.f32(v));
            w.f32(steer);
            w.u32(flags);
            w.f32(action.boost);
            w.f32(throttle);
        }
        self.write_practice_cars(&mut w);
        for ((p, r), k) in debris.iter().zip(self.sim.prop_kinds()) {
            // Kind 2 (a detached part or a husk) is drawn from its part record, not as a box; it keeps its slot so debris
            // indices stay stable.
            let kind = match k {
                jj_sim::PropKind::Part | jj_sim::PropKind::Husk => 2,
                other => other.code(),
            };
            p.iter().chain(r).for_each(|&v| w.f32(v));
            w.u32(kind);
        }
        for (p, r) in &boomerangs {
            p.iter().chain(r).for_each(|&v| w.f32(v));
            w.u32(jj_sim::items::boomerang::SNAPSHOT_KIND);
        }
        for (p, kind) in &stations {
            p.iter()
                .chain(&[0.0, 0.0, 0.0, 1.0])
                .for_each(|&v| w.f32(v));
            w.u32(*kind);
        }
        for (p, r, kind) in &weapons {
            p.iter().chain(r).for_each(|&v| w.f32(v));
            w.u32(*kind);
        }
        for (car, part, state, angle, body) in parts {
            w.u32(car);
            w.u16(u16::from(part));
            w.u16(match state {
                jj_sim::damage::PartState::Detached => 2,
                _ => 1,
            });
            w.f32(angle);
            // The part mesh is in its own pivot's frame, so the record's pose is the pivot's: the debris body's pose
            // (the chassis frame at detach) times the part's pivot.
            let (p, r) = body.and_then(|i| debris.get(i as usize).copied()).map_or(
                ([0.0; 3], [0.0, 0.0, 0.0, 1.0]),
                |(p, r)| {
                    let pivot = self.part_pivot(car, part);
                    (add_rotated(p, r, pivot), r)
                },
            );
            p.iter().chain(&r).for_each(|&v| w.f32(v));
        }
        // Husks and the parts of cars since wrecked and rebuilt (P1-S04c): state 3, drawn on their own.
        for (car, part, body) in pieces {
            let (p, r) = debris.get(body as usize).copied().map_or(
                ([0.0; 3], [0.0, 0.0, 0.0, 1.0]),
                |(p, r)| {
                    let pivot = self.part_pivot(car, part);
                    // A husk (part 255) is the vehicle frame itself.
                    (
                        if part == 255 {
                            p
                        } else {
                            add_rotated(p, r, pivot)
                        },
                        r,
                    )
                },
            );
            w.u32(car);
            w.u16(u16::from(part));
            w.u16(3);
            w.f32(0.0);
            p.iter().chain(&r).for_each(|&v| w.f32(v));
        }
        if !rails.is_empty() {
            w.u32(rails.len() as u32);
            for rail in rails {
                w.u32(rail.dressing);
                w.f32(rail.displacement_m);
            }
        }
        self.write_practice_debris(&mut w);
        w.at
    }
}

impl Host {
    /// Part `part`'s pivot in car `car`'s own vehicle space (each roster vehicle has its own parts, R123).
    fn part_pivot(&self, car: u32, part: u8) -> [f32; 3] {
        self.sim
            .profile_of(CarId(car))
            .and_then(|p| p.geometry.parts.get(usize::from(part)))
            .map_or([0.0; 3], |g| g.pivot)
    }
}

/// The way from a car at `p` heading `heading` (radians about +y, 0 = +z) to the point (`x`, `z`): 1/256ths of a turn
/// clockwise as its driver sees it (0 straight ahead, 64 to the right, 128 behind, 192 to the left).
fn bearing_256(p: [f32; 3], heading: f32, x: f32, z: f32) -> u8 {
    let (dx, dz) = (x - p[0], z - p[2]);
    // Not sim state (the phone's arrow only), so the platform's maths is fine here.
    let (s, c) = heading.sin_cos();
    // Forward (sin h, cos h); the driver's right is forward × up = (−cos h, sin h).
    let along = dx * s + dz * c;
    let right = -dx * c + dz * s;
    let turn = right.atan2(along) / core::f32::consts::TAU;
    ((turn * 256.0).round() as i32).rem_euclid(256) as u8
}

/// `p + q · v` for the unit quaternion `q` = (x, y, z, w).
fn add_rotated(p: [f32; 3], q: [f32; 4], v: [f32; 3]) -> [f32; 3] {
    let [qx, qy, qz, qw] = q;
    // v' = v + 2w(u × v) + 2u × (u × v), u = (qx, qy, qz)
    let cross = |a: [f32; 3], b: [f32; 3]| {
        [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ]
    };
    let u = [qx, qy, qz];
    let t = cross(u, v).map(|x| 2.0 * x);
    let tt = cross(u, t);
    [
        p[0] + v[0] + qw * t[0] + tt[0],
        p[1] + v[1] + qw * t[1] + tt[1],
        p[2] + v[2] + qw * t[2] + tt[2],
    ]
}

struct Writer<'a> {
    buf: &'a mut [u8],
    at: usize,
}

impl Writer<'_> {
    fn put(&mut self, b: &[u8]) {
        self.buf[self.at..self.at + b.len()].copy_from_slice(b);
        self.at += b.len();
    }
    fn u16(&mut self, v: u16) {
        self.put(&v.to_le_bytes());
    }
    fn u32(&mut self, v: u32) {
        self.put(&v.to_le_bytes());
    }
    fn u64(&mut self, v: u64) {
        self.put(&v.to_le_bytes());
    }
    fn f32(&mut self, v: f32) {
        self.put(&v.to_le_bytes());
    }
}

mod awards;
mod between;
mod calls;
mod items;
mod practice;
mod prompts;
mod round;

#[cfg(feature = "testing")]
pub mod testing;

#[cfg(test)]
mod tests;
