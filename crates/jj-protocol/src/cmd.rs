//! The `cmd` channel (ordered, reliable, plan §5.4): `u8 version` + a postcard-encoded enum.
//!
//! Discrete actions (wheelie release, forward/rear utility) are detected on the controller and sent as [`ControllerCmd::Action`]
//! with a stable `actionId`; the host deduplicates, applies at a tick or answers `Expired`/`Rejected`, never runs an
//! expired action late and never infers an edge from the lossy state stream (master §4.1).

use jj_types::{
    ActionId, BuildId, EndpointId, LifeId, RequestId, RoundId, SeatColour, SeatId, SeatNumber,
    SourceHandle, Tick,
};
use serde::{Deserialize, Serialize};

use crate::DecodeError;

/// The version byte in front of every command. 2: `InputThresholds` lost `launch_reverse_delay_ms` (R127, instant reverse).
/// 3: `HostCmd::StartLaunch` (R127 gated start). 4: `InputThresholds` lost the `drift_*` fields (R128, no drift input).
/// 5: `HostCmd::Takedown` (R134, P1-FL19). 6: `ControllerCmd::Vote`, `HostCmd::Between` (br-qw28). 7: `Practice` both ways
/// (P1-C10). 8: `HostCmd::RaceCall` (br-654o.2: the final lap, a place won or lost). 9: `ResultRow` gained `rank`, `total`
/// and `award`, `Between` gained `results_left_ms`, and `HostCmd::Finished` (br-654o.2.2: the phone's finish and results).
/// 10: `ResultRow` and `HostCmd::Finished` say when the host's autopilot drove the seat's car (br-654o.2.13).
pub const CMD_VERSION: u8 = 10;

/// First- or third-person camera for the seat's tile.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum CameraMode {
    ThirdPerson,
    FirstPerson,
}

/// How far back a player wants their own tile's chase camera (R98): the host's own choice, or Near / Far.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum CameraDistance {
    /// Whatever the host picks for the number of players on screen.
    Host,
    Near,
    Far,
}

/// A player's learner-assist level (R125), chosen in the phone's settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum AssistLevel {
    Off,
    Some,
    Lots,
}

/// A discrete action, detected on the controller.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum ActionKind {
    /// Wheelie release with its validated preload, so a later neutral sample can't erase it.
    Wheelie {
        preload_ms: u16,
    },
    UtilityForward,
    UtilityRear,
}

/// Controller → host.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum ControllerCmd {
    /// First message on a connection. `resume` carries the endpoint secret when reconnecting to a seat.
    Hello {
        protocol: u16,
        build: BuildId,
        endpoint: EndpointId,
        resume: Option<String>,
    },
    /// Ask for a seat (idempotent on `request`).
    Claim {
        request: RequestId,
        name: String,
    },
    Action {
        action: ActionId,
        source: SourceHandle,
        kind: ActionKind,
        round: RoundId,
        life: LifeId,
        at_source_seq: u16,
    },
    /// Flash my car on the TV.
    Identify,
    SetName {
        name: String,
    },
    SetCamera {
        camera: CameraMode,
    },
    Ready {
        on: bool,
    },
    Recover,
    SitOut,
    Leave,
    Menu {
        open: bool,
    },
    /// Wrapping ms on the controller's monotonic clock.
    Ping {
        t: u32,
    },
    /// The car the player has picked in the lobby: an id from the roster (`[a-z0-9-]`, at most 32 bytes) and whether the
    /// picker is still open (the TV shows "Choosing car…" while it is, then the car). Any roster size.
    Pick {
        vehicle: String,
        open: bool,
    },
    /// The player's own camera distance for their tile (Settings, C07); `Host` goes back to the host's default.
    SetCameraDistance {
        distance: CameraDistance,
    },
    /// The player's first-drive prompts (C06) are wanted (`on: true`, when the phone's tutorial opens or repeats from Help)
    /// or over (`on: false`: skipped, finished, or skipped before on this device). The host tracks the seven controls
    /// itself and shows the next one on the seat's tile while it is on; it never pauses or blocks anything.
    Tutorial {
        on: bool,
    },
    /// `cmd` is for one source of this endpoint (a hub: pads, key clusters and the phone's own sticks over ONE connection).
    /// A `Claim` inside it claims that source's seat (keyed by `source` within the endpoint; the source's own `Welcome`
    /// comes back wrapped the same way), and `Identify`, `Ready`, `Leave`, `SitOut`, `SetName`, `Menu`, `Pick`,
    /// `SetCamera` and `Recover` act on that source's seat. A command without the wrapper is the endpoint's primary
    /// source (`SourceHandle(1)`, a phone's own sticks). Wrappers don't nest (the inner one is ignored) and there is no
    /// source cap.
    ForSource {
        source: SourceHandle,
        cmd: Box<ControllerCmd>,
    },
    /// The player's learner-assist level (R125: Off / Some / Lots), from the phone's settings. Appended after `ForSource`:
    /// variant order is the wire format. The host applies it to the seat's car in the sim and shows an L-plate on the tile.
    SetAssist {
        level: AssistLevel,
    },
    /// br-qw28 (R125): the player's vote for the next track while the vote is open between rounds. Appended: variant order
    /// is the wire format. A later vote replaces the seat's earlier one.
    Vote {
        choice: NextTrack,
    },
    /// P1-C10: Practice (`on`) from Help or the join screen while a round runs: the seat drives its own small practice world
    /// in its tile instead of the round; `on: false` is "Join the race" (it enters the running round at the tail, R63). Sent
    /// before `Claim`, it applies to the seat that claim gets, so the newcomer never drops into the round first. Appended:
    /// variant order is the wire format.
    Practice {
        on: bool,
    },
}

/// br-qw28 (R125): what the next race runs on, as voted between rounds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum NextTrack {
    /// The same track again (the same seed and generator).
    Rematch,
    /// A new track in the same style (a new seed, the same recipe).
    NewTrack,
    /// A new track in a style the host draws at random.
    Surprise,
}

/// br-qw28: between rounds, what the phone shows: the vote (open with its time left, the tally, this seat's own vote,
/// the result once decided) and the next track's flyover on the TV (any press skips it).
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub struct Between {
    /// Ms left to vote while the vote is open.
    pub vote_left_ms: Option<u32>,
    /// Votes for Rematch, New track and Surprise me, in that order.
    pub votes: [u32; 3],
    pub mine: Option<NextTrack>,
    /// The result once the vote has closed (or the host chose).
    pub decided: Option<NextTrack>,
    /// Ms left of the flyover on the TV while it runs.
    pub flyover_left_ms: Option<u32>,
    /// Ms until the vote opens, while the results hold (br-654o.2.2: the phone says "vote here in N s").
    pub results_left_ms: Option<u32>,
}

/// Why a claim was refused. There is no "room full": seats aren't capped (R36).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum ClaimRejection {
    /// The controller's `protocol` differs from the host's: it reloads once.
    Build,
    /// The room has ended.
    Ended,
    /// The name failed validation (empty, too long, or not allowed).
    Name,
}

/// Why an action was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum ActionRejection {
    /// `round` isn't the seat's current round.
    StaleRound,
    /// `life` isn't the seat's current life (the car respawned).
    StaleLife,
    /// The source isn't this connection's, or has no seat.
    NotYourSource,
    /// The action isn't available now (no utility held, wheelie not allowed in this phase…).
    NotAvailable,
    /// P1-W01: a failed front-item use keeps the item and reports its reason.
    Item {
        reason: crate::items::ItemUseRefusal,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum ActionOutcome {
    Applied { tick: Tick },
    Expired,
    Rejected { reason: ActionRejection },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum RoomPhase {
    Lobby,
    Countdown,
    Racing,
    Results,
}

/// The receiving seat's own state.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub struct You {
    pub seat: SeatId,
    pub number: SeatNumber,
    pub colour: SeatColour,
    pub name: String,
    /// `Action`s echo these two.
    pub round: RoundId,
    pub life: LifeId,
    pub ready: bool,
    pub camera: CameraMode,
    pub sitting_out: bool,
}

/// One line of a round's results.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub struct ResultRow {
    pub number: SeatNumber,
    pub name: String,
    /// 1-based finishing place among every car in the round, the host's bots included (what the HUD showed).
    pub place: u32,
    /// Race time; `None` for a car that didn't finish.
    pub time_ms: Option<u32>,
    pub points: u32,
    /// 1-based place among the players, which is what the points follow (br-epyj: a bot never takes a player's placement
    /// points; an unfinished player is placed by progress behind every finisher). 0: not placed.
    pub rank: u32,
    /// The seat's points in the room once this round is counted.
    pub total: u32,
    /// What the seat is cheered for this round (br-654o.2.7), from what its car did. `None`: it had no car, or the
    /// autopilot drove it.
    pub award: Option<Award>,
    /// The host's autopilot drove this seat's car for most of the round (its phone sat untouched or went quiet): it is
    /// placed where its car came, with no points, no `rank` and no award, like a bot (br-654o.2.13).
    pub autopilot: bool,
}

/// A named award from the round (br-654o.2.7): one a seat, judged from the round's own records (the race's event log, the
/// weapons' hits, the derby ledger, the host's place and speed notes). `value` is in the kind's unit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub struct Award {
    pub kind: AwardKind,
    pub value: u32,
    /// The seat did this better than anyone it is judged against (the other players; the bots too when it plays alone):
    /// the award is a title ("Biggest air"). False: its own best number from the round ("Air time 1.4 s").
    pub best: bool,
}

/// What an [`Award`] is for, and its `value`'s unit. Variant order is the wire format: append.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum AwardKind {
    /// Places won between the worst place the car held and where it ended up.
    Comeback,
    /// Crossed the line this close to the car ahead or behind (ms).
    PhotoFinish,
    /// Weapon hits landed on other cars; in a derby, scoring hits.
    MostHits,
    /// Cars spun or wrecked (R134).
    Takedowns,
    /// The longest single flight (ms).
    BiggestAir,
    /// The best lap (ms).
    FastestLap,
    /// Time spent leading the race (ms).
    LedMost,
    /// Launched just after GO (R127).
    PerfectLaunch,
    /// The highest forward speed (km/h).
    TopSpeed,
    /// Weapon hits taken; in a derby, scoring hits taken.
    MostHit,
    /// Times wrecked.
    Wrecks,
    /// Finished without a wreck, a recovery or a hit taken.
    CleanRun,
    /// A derby's biggest single hit (half points).
    BiggestHit,
}

/// Host → controller.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum HostCmd {
    Welcome {
        seat: SeatId,
        number: SeatNumber,
        colour: SeatColour,
        source: SourceHandle,
    },
    ClaimRejected {
        reason: ClaimRejection,
    },
    ActionResult {
        action: ActionId,
        outcome: ActionOutcome,
    },
    RoomState {
        phase: RoomPhase,
        you: Option<You>,
        countdown_ms: Option<u32>,
        results: Option<Vec<ResultRow>>,
    },
    /// Echoes the Ping's `t` with the host's clock when it answered (wrapping ms).
    Pong {
        t: u32,
        host_t: u32,
    },
    /// The room is over; the controller shows the end card.
    Ended,
    /// The seat has given no deliberate input while racing (G03): the autopilot takes the car in `autopilot_in_ms`
    /// unless the player steers; the phone shows the cue.
    IdleCue {
        autopilot_in_ms: u32,
    },
    /// The host removed this player (P1-G07): the phone shows so, with Join again.
    Removed,
    /// `cmd` answers one source of the endpoint (the reply to a `ForSource` claim, and every later message for that
    /// source's seat: `RoomState`, `IdleCue`, `Removed`). Endpoint-wide messages (`Ended`, `Pong`) are never wrapped.
    ForSource {
        source: SourceHandle,
        cmd: Box<HostCmd>,
    },
    /// The owner tuning menu (br-2sdu.2) changed the input profile: every threshold the controller's `jj-input` reads,
    /// whole, in fixed point. Endpoint-wide (never wrapped), and sent again to a controller that joins afterwards. Only a
    /// host with a tuned profile sends it; the shipped profile is compiled into the controller.
    InputProfile(InputThresholds),
    Inventory(crate::items::Inventory),
    ItemEvent(crate::items::ItemEvent),
    /// R127 gated start: how this seat's launch went (the phone shows it, as the TV does).
    StartLaunch {
        outcome: LaunchOutcome,
    },
    /// R134 (P1-FL19): this seat's car wrecked (`wreck`) or spun another car and its boost filled (the phone shows it).
    Takedown {
        wreck: bool,
    },
    /// br-qw28: the between-rounds vote and flyover, sent when they change and to a seat that joins meanwhile.
    Between(Between),
    /// P1-C10: whether this seat is practising now (its own practice world): the answer to `Practice`, and `false` when the
    /// host ends it (the next round's countdown, or practice refused outside a running round).
    Practice {
        on: bool,
    },
    /// br-654o.2: what the race just did to this seat (its last lap began, a place won or lost): the phone toasts it and
    /// buzzes, as the seat's TV tile calls it out.
    RaceCall(RaceCall),
    /// br-654o.2.2: this seat's car crossed the line: its place among every car and its race time, as its TV tile says
    /// them ("FINISHED! 1st 2:28.0"). The phone shows them large until the results.
    /// `autopilot`: the host's autopilot drove the car for most of the race, so it scores nothing (br-654o.2.13) and
    /// the phone says so in place of a cheer.
    Finished {
        place: u16,
        time_ms: u32,
        autopilot: bool,
    },
    /// The seat's car was just hit: the phone vibrates for `ms` (unless its player turned vibration off).
    Rumble {
        ms: u16,
    },
}

/// A race fact worth a callout on a seat's phone (br-654o.2.4, br-654o.2.5). The TV gets the same facts as
/// `SimEvent::FinalLap` and `SimEvent::PlaceChanged`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum RaceCall {
    /// The seat's car started its last lap (never sent in a one-lap race).
    FinalLap,
    /// The seat's car holds `place` (1-based) where it last held `was`, and has held it for the host's hold-off. `other`:
    /// the number worn by the car it passed (a place won) or that passed it (a place lost), when one car explains it.
    Place {
        place: u16,
        was: u16,
        other: Option<u16>,
    },
}

/// How a seat's start went (R127): `Early` snapped during the countdown and lost the launch for this start; `Perfect`
/// launched just after GO, with the bonus; `Launch` launched later in the start window.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
pub enum LaunchOutcome {
    Early,
    Perfect,
    Launch,
}

/// The input profile (`assets/profiles/input.json`) on the wire, in fixed point so the host and every controller resolve
/// the very same thresholds: fractions in 1/10000, angles in 1/100 degree, gamma in 1/1000, times in ms.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(any(test, feature = "arbitrary"), derive(arbitrary::Arbitrary))]
#[serde(rename_all = "camelCase")]
pub struct InputThresholds {
    pub steer_radial_deadzone: u16,
    pub steer_gamma: u16,
    pub launch_snap_to: u16,
    pub launch_snap_window_ms: u32,
    pub launch_cooldown_ms: u32,
    pub flick_rim: u16,
    pub flick_arm_below: u16,
    pub flick_max_travel_ms: u32,
    pub flick_max_angle: u16,
    pub flick_cooldown_ms: u32,
}

macro_rules! codec {
    ($t:ty) => {
        impl $t {
            pub fn encode(&self) -> Vec<u8> {
                crate::postcard_with_prefix(&[CMD_VERSION], self)
            }

            pub fn decode(bytes: &[u8]) -> Result<Self, DecodeError> {
                match bytes {
                    [CMD_VERSION, body @ ..] => crate::postcard_exact(body),
                    [v, ..] => Err(DecodeError::Version {
                        expected: CMD_VERSION.into(),
                        got: (*v).into(),
                    }),
                    [] => Err(DecodeError::Short { need: 1, got: 0 }),
                }
            }
        }
    };
}
codec!(ControllerCmd);
codec!(HostCmd);
