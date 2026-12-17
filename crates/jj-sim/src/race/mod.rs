//! Race rules and recovery (P1-S05, plan §7.4–§7.5): legal progress through gates in order, recovery anchors, flip
//! assist, Recover, out of bounds, laps, the finish window and the absolute deadline.
//!
//! Pure logic over what each car looks like after a tick ([`CarView`]); [`crate::Sim`] owns the physics and applies the
//! [`Effect`]s (respawn at an anchor, ghost a finished car, push the flip-assist torque). Every number here is
//! plan-given or TUNE; nothing caps cars (R36).
//!
//! - **Gates in order.** The route's gates, starting at the finish line, must be crossed in order (forward through the
//!   gate's line, within its window: the whole corridor beside its road, out to half way to the nearest other part of
//!   the course, and at least [`GATE_MARGIN_M`] past the road's edge). Only the next expected gate counts (or one a
//!   little further round, [`GATE_CATCH_UP_M`]), so a shortcut across the infield earns nothing. Teleports
//!   (placements, respawns) never cross a gate.
//! - **A missed gate shows.** A car that crosses a gate further round than the catch-up has left its stretch (an
//!   infield cut, or a gate missed by more than the catch-up): it is flagged as having missed the gate it expects
//!   ([`Event::MissedGate`], [`Race::missed_gate`]) until it goes back and takes it ([`Event::BackOnCourse`]), so the
//!   TV and its phone show where to go instead of the lap silently never counting (br-8h3u.18).
//! - **Legal progress** is the route distance at the last gate passed, plus how far along the route the car is towards
//!   the next one. That second term comes from projecting only onto the route between those two gates, never the
//!   nearest point of the whole spline, which a crossing or shortcut would fool.
//! - **The anchor** is the last gate passed, on the centerline facing along the route (the spawn pose before any gate).
//!   Respawns land there. Making it a clear pose against other cars is the placement service's job (S06).
//! - **Flip assist.** Up·Y < 0.2 and speed < 2 m/s for 1 s starts a self-righting torque. If the car isn't righted
//!   3 s later (4 s after coming to rest inverted), it's wrecked. Until S04c's husks land, a wreck respawns at the anchor
//!   like Recover.
//! - **Recover** is allowed after 1 s under 3 m/s, or when inverted. It respawns at the anchor and holds the car for the
//!   2 s penalty.
//! - **Stuck.** A racing car under 3 m/s for 3 s is flagged stuck ([`Race::is_stuck`]: the TV tile tells its player to
//!   tap Recover), and once it has been under 3 m/s for 6 s *of its driver pressing to go* (throttle or reverse:
//!   [`Race::set_driving`]), the race recovers it itself (council review round 3: a wedged car sat at 0 m/s until the
//!   race ended). Only pressed ticks count towards those 6 s (br-kbxc): a car parked or creeping with no input is left
//!   where it is, and drives off from there when its driver presses again, however long it sat (an idle player's car
//!   is the autopilot's, which presses Recover itself). Letting go pauses the count; getting up to speed or a respawn
//!   ends it. The numbers are `assets/profiles/race.json` `recover`.
//! - **No progress.** A racing car whose legal progress has not risen for `recover.noProgressAfterS` (10 s) of its
//!   driver pressing to go is put back on its anchor the same way (br-654o.2.9: a car can be moving and still going
//!   nowhere). As with the stuck rule, only pressed ticks count (br-kbxc): a car stopped mid-race isn't moved the moment
//!   its driver presses again.
//! - **Carried past.** The `recover.carryAfterRespawns`-th respawn in a row on the same anchor (3: no gate passed in
//!   between) puts the car on the next gate's anchor with that gate counted (br-654o.2.9: cars fell into the same gap for
//!   the rest of the race). Never across the last finish line.
//! - **Out of bounds.** Below the kill height or outside the map bounds is a wreck, then a respawn. It always recovers.
//! - **Race end.** `laps` (default 3). The first car a player drove over the line opens the finish window, 60 s plus
//!   10 s a lap (`race.json` `finishWindow`: 80 s for 2 laps, 90 s for 3), and the round ends when it closes
//!   ([`Race::window_closes_at`]). A bot's finish opens nothing while a seat is racing ([`Race::set_bot`]), and neither
//!   does the finish of a seat its player did not drive ([`Race::set_absent`], [`Race::is_driven`]: the host's autopilot
//!   held it for more than half its race), br-654o.2.14: with the clock running from the first bot, most first-evening
//!   players read OUT OF TIME. In a room of only bots the first finish opens it. Until a player is home the race runs
//!   on, to every car's finish or the absolute deadline, `max(180 s, 2 × laps × refLap)` after the start (countdown
//!   completion); [`Race::clock`] says which of these a screen should show. Finished cars are ghosted against racers
//!   and debris, and unfinished cars rank by legal progress.
//!
//! Maths goes through `libm` (not the platform's), so native and WASM decide every crossing identically.

use jj_map::LoadedMap;
use serde::{Deserialize, Serialize};

use crate::journal::SpawnPose;
use crate::placement::{
    DROP_IN_BEHIND_TICKS, DROP_IN_MIN_GAP_M, HISTORY_EVERY_TICKS, HISTORY_KEEP_TICKS,
    ProgressSample,
};
use crate::sim::{TICK_HZ, route_spawn};

const SECOND: u64 = TICK_HZ as u64;
pub const DEFAULT_LAPS: u32 = 3;
/// Inverted: the car's up axis has y below this.
pub const FLIP_UP_Y: f32 = 0.2;
/// Righted again: up·Y at least this.
pub const RIGHTED_UP_Y: f32 = 0.9;
pub const FLIP_REST_SPEED: f32 = 2.0;
pub const FLIP_REST_TICKS: u64 = SECOND;
pub const FLIP_ASSIST_TICKS: u64 = 3 * SECOND;
/// The hold after a respawn: the car waits at its anchor this long, then rolls off (R125, 2026-10-10: 1 s, then a rolling
/// start; was R20's 2 s standing hold).
pub const RESPAWN_HOLD_TICKS: u64 = SECOND;
/// A respawned car rolls off at this fraction of the autopilot's planned speed there (R125).
pub const RESPAWN_ROLL_FRACTION: f32 = 0.6;
/// The plan a respawn's roll-off speed is a fraction of: a gentle start (R125), not the bots' pace (br-4tbo plans bots to
/// each car's top speed, which rolled a respawned car off at ~26 m/s).
pub const RESPAWN_ROLL_PLAN: crate::autopilot::SpeedPlan = crate::autopilot::SpeedPlan {
    lateral_grip: 7.0,
    skill: 0.7,
    plan_brake: 6.0,
    min_speed: 4.0,
    max_speed: 26.0,
    takeoff_mps: 26.0,
    scale: 1.0,
    corners: 1.0,
    boost: false,
};
/// An anchor has at least this much recovery span ahead of it, m (R125: never on, or just before, a hazard).
pub const ANCHOR_CLEAR_M: f32 = 15.0;
pub const DEADLINE_MIN_TICKS: u64 = 180 * SECOND;
/// The absolute deadline shows on the screens' clock for this long before it ends a round no finish window has opened in.
pub const DEADLINE_SHOWN_TICKS: u64 = 60 * SECOND;
/// Lateral slack beyond the road's half-width for a gate crossing: the least a gate's window reaches. Past that, each
/// gate reaches out to half way to the nearest other part of the course (route points more than [`GATE_OTHER_ROAD_M`]
/// round the lap), with no cap (owner 2026-10-31: wide lines, cut merges and corner cuts at arcade speed lost gates and
/// laps never counted; a 20 m cap still lost every lap a wide line ran 21-38 m off centre, br-8h3u.18's lap audit). Any
/// point on a gate's line within its window is nearer that gate's own road than any other part of the course, so a car
/// anywhere on the ground beside its own road gets it, and a cut across the infield onto another part of the lap still
/// meets no gate it can take.
pub const GATE_MARGIN_M: f32 = 2.0;
/// Route points at least this far round the lap from a gate are another part of the course, m.
pub const GATE_OTHER_ROAD_M: f32 = 80.0;
/// A car that misses a gate (ran wide, flew past) still gets it by crossing a later one at most this far round the route
/// past it (m): gates stand about 40-55 m apart, so a missed gate or two never strands a lap, and an infield shortcut,
/// which meets the road hundreds of metres further round, still earns nothing.
pub const GATE_CATCH_UP_M: f32 = 120.0;
pub const RESPAWN_LIFT_M: f32 = crate::placement::SPAWN_LIFT_M;
/// Flip-assist PD gains about the axis that turns the car's up towards world up (TUNE, S03).
pub const ASSIST_K: f32 = 9_000.0;
pub const ASSIST_D: f32 = 3_000.0;
pub const ASSIST_MAX: f32 = 30_000.0;

pub const RACE_JSON: &str = include_str!("../../../../assets/profiles/race.json");
const RACE_CONTRACT: &str = "jj-race/1";

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FinishWindowFile {
    base_s: f32,
    per_lap_s: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RecoverFile {
    speed_below_mps: f32,
    manual_after_s: f32,
    stuck_after_s: f32,
    auto_after_s: f32,
    no_progress_after_s: f32,
    carry_after_respawns: u32,
}

/// What `jj finish --check` holds a full-grid run of the seed bank to (br-654o.2.9): the race length R125 aims at and
/// the spread measured round it, and that every car finishes. Read by `jj-tools`; validated here with the rest.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EnvelopeFile {
    race_target_s: f32,
    first_finish_min_s: f32,
    first_finish_max_s: f32,
    after_first_finish_max_s: f32,
    dnf_share_max: f32,
    stall_max_s: f32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RaceFile {
    contract: String,
    #[serde(default)]
    #[allow(dead_code)]
    what: String,
    finish_window: FinishWindowFile,
    recover: RecoverFile,
    envelope: EnvelopeFile,
}

/// `assets/profiles/race.json` in ticks: the finish window and the recovery timings.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RaceRules {
    pub window_base_ticks: u64,
    pub window_per_lap_ticks: u64,
    /// Under this speed a car counts as slow (Recover, stuck), m/s.
    pub recover_speed: f32,
    /// Slow this long and the Recover button works.
    pub recover_slow_ticks: u64,
    /// Slow this long while racing and the car shows as stuck.
    pub stuck_ticks: u64,
    /// Slow this long while racing and the race recovers it itself.
    pub auto_recover_ticks: u64,
    /// No legal progress for this long while racing, its driver pressing to go, and the race puts the car back on its
    /// anchor (br-654o.2.9): moving is not progress (a car circling, going the wrong way or failing the same place).
    pub no_progress_ticks: u64,
    /// A racing car respawned this many times in a row on the same anchor (no gate passed in between) is carried to the
    /// next gate's anchor instead (br-654o.2.9): a place it cannot get through never stops it for good.
    pub carry_after_respawns: u32,
}

impl RaceRules {
    pub fn from_json(json: &str) -> Result<Self, String> {
        let f: RaceFile =
            serde_json::from_str(json).map_err(|e| format!("bad race profile: {e}"))?;
        if f.contract != RACE_CONTRACT {
            return Err(format!(
                "race contract {:?}, expected {RACE_CONTRACT:?}",
                f.contract
            ));
        }
        let (w, r, e) = (f.finish_window, f.recover, f.envelope);
        if !(e.first_finish_min_s > 0.0
            && e.first_finish_min_s < e.race_target_s
            && e.race_target_s < e.first_finish_max_s
            && e.first_finish_max_s.is_finite())
        {
            return Err(format!(
                "race envelope: expected 0 < firstFinishMinS ({}) < raceTargetS ({}) < firstFinishMaxS ({})",
                e.first_finish_min_s, e.race_target_s, e.first_finish_max_s
            ));
        }
        if !(e.after_first_finish_max_s.is_finite()
            && e.after_first_finish_max_s > 0.0
            && e.stall_max_s.is_finite()
            && e.stall_max_s > 0.0)
        {
            return Err(
                "race envelope: afterFirstFinishMaxS and stallMaxS must be finite and above 0"
                    .into(),
            );
        }
        if !(0.0..=1.0).contains(&e.dnf_share_max) {
            return Err(format!(
                "race envelope: dnfShareMax = {}, expected a share from 0 to 1",
                e.dnf_share_max
            ));
        }
        for (name, v) in [
            ("finishWindow.baseS", w.base_s),
            ("finishWindow.perLapS", w.per_lap_s),
            ("recover.speedBelowMps", r.speed_below_mps),
            ("recover.manualAfterS", r.manual_after_s),
        ] {
            if !(v.is_finite() && v >= 0.0) {
                return Err(format!("race {name} = {v}, expected a finite value >= 0"));
            }
        }
        if !(r.stuck_after_s.is_finite() && r.stuck_after_s > 0.0) {
            return Err(format!(
                "race recover.stuckAfterS = {}, expected > 0",
                r.stuck_after_s
            ));
        }
        if !(r.auto_after_s.is_finite() && r.auto_after_s > r.stuck_after_s) {
            return Err(format!(
                "race recover.autoAfterS = {}, expected more than stuckAfterS ({}): the player sees the hint first",
                r.auto_after_s, r.stuck_after_s
            ));
        }
        if !(r.no_progress_after_s.is_finite() && r.no_progress_after_s > r.auto_after_s) {
            return Err(format!(
                "race recover.noProgressAfterS = {}, expected more than autoAfterS ({}): a wedged car is recovered first",
                r.no_progress_after_s, r.auto_after_s
            ));
        }
        if r.carry_after_respawns < 2 {
            return Err(format!(
                "race recover.carryAfterRespawns = {}, expected at least 2: one respawn is a second go, not a carry",
                r.carry_after_respawns
            ));
        }
        let ticks = |s: f32| (s * TICK_HZ as f32).round() as u64;
        Ok(Self {
            window_base_ticks: ticks(w.base_s),
            window_per_lap_ticks: ticks(w.per_lap_s),
            recover_speed: r.speed_below_mps,
            recover_slow_ticks: ticks(r.manual_after_s),
            stuck_ticks: ticks(r.stuck_after_s),
            auto_recover_ticks: ticks(r.auto_after_s),
            no_progress_ticks: ticks(r.no_progress_after_s),
            carry_after_respawns: r.carry_after_respawns,
        })
    }

    /// The compiled-in `assets/profiles/race.json`.
    pub fn standard() -> Self {
        Self::from_json(RACE_JSON).expect("assets/profiles/race.json is valid")
    }
}

#[derive(Clone, Debug)]
struct Gate {
    at: usize,
    x: f32,
    /// The road's height at the gate, m.
    y: f32,
    z: f32,
    /// Only layered courses need a height window: a car under a gate cannot pass it.
    layer_y: Option<f32>,
    /// On a crossing, the other level's height at the gate (m), when it was found.
    other_y: Option<f32>,
    /// Unit route tangent (x, z) at the gate.
    tx: f32,
    tz: f32,
    /// How far either side of the route the gate's line counts a car, m (see [`GATE_MARGIN_M`]).
    reach: f32,
    /// Route distance from the finish line.
    from_finish: f32,
    anchor: SpawnPose,
}

/// The map's route as the race sees it: gates in race order (the finish first), arc lengths and bounds.
#[derive(Clone, Debug)]
pub struct Course {
    pts: Vec<(f32, f32)>,
    s: Vec<f32>,
    total: f32,
    gates: Vec<Gate>,
    bounds: [f32; 4],
    kill_y: f32,
    /// Set pieces' pits: a car that falls in respawns (jj_map::setpiece).
    pits: Vec<jj_map::setpiece::Pit>,
    ref_lap_ticks: u64,
    /// How far behind the last gate it took a car can be crossing gates again, m: the furthest any gate's respawn anchor
    /// stands behind it, plus [`GATE_CATCH_UP_M`] (see [`Event::MissedGate`]).
    behind_m: f32,
}

impl Course {
    pub fn new(map: &LoadedMap) -> Self {
        let m = &map.map;
        let pts: Vec<(f32, f32)> = m
            .route
            .points
            .iter()
            .map(|p| (p.x as f32 / 1000.0, p.z as f32 / 1000.0))
            .collect();
        let n = pts.len();
        let mut s = Vec::with_capacity(n);
        let mut total = 0.0;
        for i in 0..n {
            s.push(total);
            let (a, b) = (pts[i], pts[(i + 1) % n]);
            total += libm::hypotf(b.0 - a.0, b.1 - a.1);
        }
        let mut sorted: Vec<&jj_map::Gate> = m.route.gates.iter().collect();
        sorted.sort_by_key(|g| g.at);
        let finish = sorted.iter().position(|g| g.finish).unwrap_or(0);
        sorted.rotate_left(finish);
        let finish_s = sorted.first().map_or(0.0, |g| s[g.at as usize % n]);
        // R125 respawn placement (br-ilne): a gate's anchor is the nearest route point at or behind it that sits in a
        // recovery span (the map leaves jump flights and landings, and any later hazard, out of them) with at least
        // ANCHOR_CLEAR_M of that span ahead, so a respawn never lands on a hazard or rolls straight into one.
        let in_recovery = |i: usize| {
            m.route.recovery.iter().any(|sp| {
                let (a, b) = (sp.from as usize, sp.to as usize);
                if a <= b {
                    a <= i && i <= b
                } else {
                    i >= a || i <= b
                }
            })
        };
        let clear_ahead = |i: usize| {
            let mut j = i;
            let mut d = 0.0;
            while d < ANCHOR_CLEAR_M {
                if !in_recovery(j) {
                    return false;
                }
                let k = (j + 1) % n;
                d += libm::hypotf(pts[k].0 - pts[j].0, pts[k].1 - pts[j].1);
                j = k;
                if j == i {
                    break;
                }
            }
            true
        };
        let anchor_at = |at: usize| {
            (0..n)
                .map(|back| (at + n - back) % n)
                .find(|&i| clear_ahead(i))
                .unwrap_or(at)
        };
        let layered = jj_map::bridge::layered_points(m);
        // The other road at a crossing gate: the nearest layered point well away along the route (its own road's
        // neighbours are within a few points), within a road's width across.
        let other_level = |at: usize| {
            layered
                .iter()
                .filter(|&&j| {
                    let d = (j + n - at) % n;
                    d.min(n - d) > 16
                })
                .map(|&j| (libm::hypotf(pts[j].0 - pts[at].0, pts[j].1 - pts[at].1), j))
                .filter(|&(d, _)| d < 12.0)
                .min_by(|a, b| a.0.total_cmp(&b.0))
                .map(|(_, j)| m.route.points[j].y as f32 / 1000.0)
        };
        // A gate's window: half way to the nearest other part of the course, and at least the road's edge plus
        // GATE_MARGIN_M.
        let reach_at = |at: usize| {
            let half = m.route.points[at].width as f32 / 2000.0;
            let clear = (0..n)
                .filter(|&j| {
                    let d = libm::fabsf(s[j] - s[at]);
                    d.min(total - d) > GATE_OTHER_ROAD_M
                })
                .map(|j| {
                    libm::hypotf(pts[j].0 - pts[at].0, pts[j].1 - pts[at].1)
                        - m.route.points[j].width as f32 / 2000.0
                })
                .fold(f32::INFINITY, f32::min);
            (clear / 2.0).max(half + GATE_MARGIN_M)
        };
        let mut behind_m = 0.0f32;
        let gates: Vec<Gate> = sorted
            .iter()
            .map(|g| {
                let at = g.at as usize % n;
                let (prev, next) = (pts[(at + n - 1) % n], pts[(at + 1) % n]);
                let (dx, dz) = (next.0 - prev.0, next.1 - prev.1);
                let len = libm::hypotf(dx, dz).max(1e-6);
                Gate {
                    at,
                    x: pts[at].0,
                    y: m.route.points[at].y as f32 / 1000.0,
                    z: pts[at].1,
                    // On either level of a crossing (a bridge or an overpass leap) a gate counts only at its road's height.
                    layer_y: layered
                        .binary_search(&at)
                        .is_ok()
                        .then_some(m.route.points[at].y as f32 / 1000.0),
                    other_y: if layered.binary_search(&at).is_ok() {
                        other_level(at)
                    } else {
                        None
                    },
                    tx: dx / len,
                    tz: dz / len,
                    reach: reach_at(at),
                    from_finish: (s[at] - finish_s).rem_euclid(total),
                    anchor: {
                        let a = anchor_at(at);
                        behind_m = behind_m.max((s[at] - s[a]).rem_euclid(total));
                        route_spawn(map, a, 0.0, RESPAWN_LIFT_M)
                    },
                }
            })
            .collect();
        let b = &m.header.bounds;
        Self {
            pts,
            s,
            total,
            gates,
            bounds: [
                b.min_x as f32 / 1000.0,
                b.min_z as f32 / 1000.0,
                b.max_x as f32 / 1000.0,
                b.max_z as f32 / 1000.0,
            ],
            kill_y: b.kill_y as f32 / 1000.0,
            pits: jj_map::setpiece::pits(m),
            ref_lap_ticks: u64::from(m.header.ref_lap_ms) * SECOND / 1000,
            behind_m: behind_m + GATE_CATCH_UP_M,
        }
    }

    pub fn gate_count(&self) -> usize {
        self.gates.len()
    }

    pub fn length_m(&self) -> f32 {
        self.total
    }

    /// The route point of gate `i` in race order (0 = the finish line).
    pub fn gate_route_point(&self, i: usize) -> usize {
        self.gates[i].at
    }

    /// Where gate `i` (race order) stands on the route's centreline, (x, y, z) m (y: the road's height there).
    pub fn gate_point(&self, i: usize) -> [f32; 3] {
        [self.gates[i].x, self.gates[i].y, self.gates[i].z]
    }

    /// How far either side of the route gate `i` counts a car, m.
    pub fn gate_reach_m(&self, i: usize) -> f32 {
        self.gates[i].reach
    }

    /// Where a respawn at gate `i` lands.
    pub fn anchor(&self, i: usize) -> SpawnPose {
        self.gates[i].anchor
    }

    /// Below the kill plane, outside the bounds, or down a set piece's pit (a missed gap leap, R132). An overpass leap's
    /// pit (br-xlvx.5) belongs to its upper road, so it isn't counted here; see [`Course::out_of_bounds_for`].
    pub fn out_of_bounds(&self, p: [f32; 3]) -> bool {
        self.out_of_bounds_for(p, None)
    }

    /// [`Course::out_of_bounds`] for a car racing between race-order gates `window` (the gate it last passed, the next):
    /// an overpass leap's pit counts only while that stretch takes in the leap's span, so a car that misses the leap
    /// falls and respawns while the cars on the road beneath drive through.
    pub fn out_of_bounds_for(&self, p: [f32; 3], window: Option<(usize, usize)>) -> bool {
        let [x0, z0, x1, z1] = self.bounds;
        p[1] < self.kill_y
            || p[0] < x0
            || p[0] > x1
            || p[2] < z0
            || p[2] > z1
            || self.pits.iter().any(|pit| {
                let racing = match (pit.span, window) {
                    (None, _) => true,
                    (Some(span), Some((a, b))) => self.window_takes_in(a, b, span),
                    (Some(_), None) => false,
                };
                racing && pit.contains(f64::from(p[0]), f64::from(p[1]), f64::from(p[2]))
            })
    }

    /// The stranded limit (ticks) of the pit a car racing between race-order gates `window` is over (in plan, at any
    /// height), if any: one over it longer than that has fallen short of the leap (br-n1xx).
    pub fn over_pit_for(&self, p: [f32; 3], window: Option<(usize, usize)>) -> Option<u64> {
        self.pits
            .iter()
            .find(|pit| {
                let racing = match (pit.span, window) {
                    (None, _) => true,
                    (Some(span), Some((a, b))) => self.window_takes_in(a, b, span),
                    (Some(_), None) => false,
                };
                racing && pit.over(f64::from(p[0]), f64::from(p[2]))
            })
            .map(|pit| (pit.stranded_s * TICK_HZ as f64).ceil() as u64)
    }

    /// Whether the route between race-order gates `a` and `b` (going forward) takes in route span `span`.
    fn window_takes_in(&self, a: usize, b: usize, span: (u32, u32)) -> bool {
        let n = self.pts.len();
        if n == 0 || a >= self.gates.len() || b >= self.gates.len() {
            return false;
        }
        let (from, to) = (self.gates[a].at, self.gates[b].at);
        let along = |i: usize| (i + n - from) % n;
        let len = along(to);
        let len = if len == 0 { n } else { len };
        along(span.0 as usize % n) <= len && along(span.1 as usize % n) <= len
    }

    /// Distance along the route from gate `from`'s route point, projecting only onto the route between gates `from`
    /// and `to` and clamped to that stretch.
    fn window_progress(&self, from: usize, to: usize, x: f32, z: f32) -> f32 {
        let n = self.pts.len();
        let (a_at, b_at) = (self.gates[from].at, self.gates[to].at);
        let span = (self.s[b_at] - self.s[a_at]).rem_euclid(self.total);
        let span = if span == 0.0 { self.total } else { span };
        let (mut best, mut along) = (f32::INFINITY, 0.0);
        let mut i = a_at;
        loop {
            let (p, q) = (self.pts[i], self.pts[(i + 1) % n]);
            let (dx, dz) = (q.0 - p.0, q.1 - p.1);
            let len2 = dx * dx + dz * dz;
            let t = if len2 > 0.0 {
                (((x - p.0) * dx + (z - p.1) * dz) / len2).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let d = libm::hypotf(x - (p.0 + t * dx), z - (p.1 + t * dz));
            if d < best {
                best = d;
                along = (self.s[i] - self.s[a_at]).rem_euclid(self.total) + t * len2.sqrt();
            }
            i = (i + 1) % n;
            if i == b_at {
                break;
            }
        }
        along.clamp(0.0, span)
    }
}

/// What the race needs from a car after a tick.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CarView {
    pub position: [f32; 3],
    pub up_y: f32,
    pub speed: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Respawned {
    Recover,
    OutOfBounds,
    FlipWreck,
    /// A wheel came off and its grace ran out (R121; was two wheels, P1-S04c).
    WheelLoss,
}

/// What the sim must do after a race update or command.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Effect {
    Respawn {
        car: u32,
        pose: SpawnPose,
        why: Respawned,
    },
    Ghost {
        car: u32,
    },
    /// A respawn's hold is over: the car rolls off its anchor (R125).
    Roll {
        car: u32,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RaceEnd {
    AllFinished,
    Window,
    Deadline,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Event {
    GatePassed {
        car: u32,
        gate: u32,
        gates_passed: u32,
    },
    LapCompleted {
        car: u32,
        laps: u32,
    },
    Finished {
        car: u32,
    },
    AssistStarted {
        car: u32,
    },
    Righted {
        car: u32,
    },
    Respawned {
        car: u32,
        why: Respawned,
    },
    RaceOver {
        why: RaceEnd,
    },
    /// The car crossed a gate further round than [`GATE_CATCH_UP_M`] past the one it expects: it missed `gate` (race
    /// order) and must go back for it.
    MissedGate {
        car: u32,
        gate: u32,
    },
    /// The car took the gate it had missed.
    BackOnCourse {
        car: u32,
    },
    /// R127 gated start: how this car's launch went. `Early` when it snapped during the countdown (the launch is
    /// forfeited for this start); `Perfect` or `Launch` when it fired inside the start window after GO.
    StartLaunch {
        car: u32,
        outcome: StartLaunch,
    },
    /// R134 (P1-FL19): `attacker` wrecked or spun `victim` ([`crate::takedown`]); its boost meter filled, and the TV and
    /// the attacker's phone call it out.
    Takedown {
        attacker: u32,
        victim: u32,
        how: crate::takedown::TakedownHow,
    },
    /// R129 (P1-FL07): how this car came down from a jump, judged by [`crate::air`]; the TV pops a callout over it.
    Landed {
        car: u32,
        tier: crate::air::LandingTier,
        angle_deg: f32,
        airtime_ms: u32,
        /// A clean landing after a long flight (the higher boost tier).
        long: bool,
    },
}

/// How a car's start went (R127).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StartLaunch {
    Early,
    Perfect,
    Launch,
}

/// What the screens say of a running race's end ([`Race::clock`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RaceClock {
    /// Nothing to say: nobody is home (or the race has not started, or is over).
    None,
    /// A car is home, but none a player drove (bots, or a seat on the host's autopilot): the first player over the line
    /// starts the clock.
    WaitsForPlayer,
    /// The round ends at this tick: the finish window closing, or the absolute deadline.
    EndsAt(u64),
}

/// One car's race state.
#[derive(Clone, Debug, PartialEq)]
pub struct CarRace {
    pub gates_passed: u32,
    /// Index (race order) of the last gate passed: the anchor.
    pub last_gate: Option<usize>,
    pub anchor: SpawnPose,
    pub finished_at: Option<u64>,
    pub hold_until: u64,
    /// The tick a respawned car rolls off its anchor (its hold's end), until it has.
    pub roll_at: Option<u64>,
    pub assist_since: Option<u64>,
    pub wrecks: u32,
    pub recoveries: u32,
    /// How far through the finishing tick's step the line was crossed, 0..=65535 (results order same-tick finishes by it).
    pub finish_fraction: u16,
    /// The legal-progress high-water mark (mm) and the tick it was reached: what unfinished entrants rank by.
    pub best_progress_mm: u64,
    pub best_progress_tick: u64,
    /// Joined mid-round through drop-in (P1-S06).
    pub late: bool,
    /// A host's bot (no seat): its finish doesn't open the finish window while a seat races ([`Race::set_bot`]).
    pub bot: bool,
    /// Its player is not driving it now: the host's autopilot holds it because its phone went quiet, sat still or has a
    /// menu open ([`Race::set_absent`]). Not a bot, and not every autopilot: a fixture's or a test's autopilot car is
    /// its player's driving unless the host says otherwise.
    pub absent: bool,
    /// The ticks of the round this car was live for (from GO, or from dropping in, to its finish or the round's end),
    /// and how many of them it was `absent` for ([`Race::count_presence`]).
    pub live_ticks: u64,
    pub absent_ticks: u64,
    /// Its driver is pressing to go this tick (throttle or reverse), set by the sim from the applied controls before each
    /// update ([`Race::set_driving`]); derived from journaled input, so it isn't hashed.
    driving: bool,
    /// Recent legal progress, for placing a drop-in behind this car.
    history: Vec<ProgressSample>,
    rest_inverted: u64,
    /// Ticks in a row under `recover.speedBelowMps` (Recover's 1 s, the stuck hint's 3 s), pressed or not.
    slow: u64,
    /// Of this slow run while racing, the ticks its driver pressed to go (br-kbxc): the automatic recovery's 6 s.
    /// Letting go pauses it; the car's getting up to speed, a respawn or a new start clears it.
    pressed_slow: u64,
    /// Ticks its driver pressed to go since its legal progress last rose (or its hold ended, or the start): the
    /// no-progress rule's clock (br-kbxc). Paused while nobody presses.
    pressed_no_progress: u64,
    /// Ticks in a row over a pit it is racing (see [`Course::over_pit_for`]).
    over_pit: u64,
    /// The gate (race order) this car missed: it has since crossed one further round than the catch-up allows, so it
    /// must go back. Cleared when it takes a gate.
    pub missed: Option<usize>,
    last: Option<CarView>,
}

/// A row of the standings: finished cars by finish tick, then the rest by legal progress.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Standing {
    pub car: u32,
    pub finished_at: Option<u64>,
    pub laps: u32,
    pub gates_passed: u32,
    pub progress_m: f32,
}

#[derive(Clone, Debug)]
pub struct Race {
    pub course: Course,
    pub laps: u32,
    pub started_at: Option<u64>,
    pub first_finish: Option<u64>,
    /// The tick the finish window opened: the finish of the first car its player drove (any car's in a room of only
    /// bots).
    pub window_from: Option<u64>,
    pub over: Option<(u64, RaceEnd)>,
    pub rules: RaceRules,
    cars: Vec<CarRace>,
    events: Vec<(u64, Event)>,
}

impl Race {
    pub fn new(course: Course) -> Self {
        Self {
            course,
            laps: DEFAULT_LAPS,
            started_at: None,
            first_finish: None,
            window_from: None,
            over: None,
            rules: RaceRules::standard(),
            cars: Vec::new(),
            events: Vec::new(),
        }
    }

    pub fn add_car(&mut self, spawn: SpawnPose) {
        self.cars.push(CarRace {
            gates_passed: 0,
            last_gate: None,
            anchor: spawn,
            finished_at: None,
            hold_until: 0,
            roll_at: None,
            assist_since: None,
            wrecks: 0,
            recoveries: 0,
            finish_fraction: 0,
            best_progress_mm: 0,
            best_progress_tick: 0,
            late: false,
            bot: false,
            absent: false,
            live_ticks: 0,
            absent_ticks: 0,
            driving: false,
            history: Vec::new(),
            rest_inverted: 0,
            slow: 0,
            pressed_slow: 0,
            pressed_no_progress: 0,
            over_pit: 0,
            missed: None,
            last: None,
        });
    }

    /// Sets a car's gate count (fixtures and the Feel Lab start a car mid-lap with the race state of that point, R90):
    /// it has passed `gates` gates, so the next is `gates % n` in race order.
    pub fn set_gates_passed(&mut self, car: u32, gates: u32) {
        let n = self.course.gates.len();
        if let Some(c) = self.cars.get_mut(car as usize) {
            c.gates_passed = gates;
            c.missed = None;
            c.last_gate = (gates > 0 && n > 0).then(|| (gates as usize - 1) % n);
            // A wreck respawns at the last gate passed, as in a race (not back on the grid).
            if let Some(g) = c.last_gate {
                c.anchor = self.course.gates[g].anchor;
            }
            c.last = None;
        }
    }

    /// Marks `car` as a host's bot (no seat): while any seated car is in the race, a bot's finish doesn't open the finish
    /// window (council review round 3: the Hard bot's finish ended a 3-lap race 30 s later with every human DNF).
    pub fn set_bot(&mut self, car: u32) {
        if let Some(c) = self.cars.get_mut(car as usize) {
            c.bot = true;
        }
    }

    pub fn is_bot(&self, car: u32) -> bool {
        self.cars.get(car as usize).is_some_and(|c| c.bot)
    }

    /// Whether `car`'s player is away from it (the host's autopilot holds a seat's car: idle, dropped out, in a menu),
    /// from now until told otherwise. Counted tick by tick while a round is live ([`Race::count_presence`]).
    pub fn set_absent(&mut self, car: u32, absent: bool) {
        if let Some(c) = self.cars.get_mut(car as usize) {
            c.absent = absent;
        }
    }

    /// One tick of a live round: every car still in it has been live a tick longer, and absent a tick longer if its
    /// player is away. The sim calls it once a tick while a race runs (after GO, until the round is over; a finished car
    /// stops counting) or, with `derby`, while a derby round runs.
    pub fn count_presence(&mut self, tick: u64, derby: bool) {
        let racing = self.started_at.is_some_and(|s| tick >= s) && self.over.is_none();
        if !(racing || derby) {
            return;
        }
        for c in &mut self.cars {
            if c.finished_at.is_some() {
                continue;
            }
            c.live_ticks += 1;
            c.absent_ticks += u64::from(c.absent);
        }
    }

    /// Whether a player drove `car` this round: a seat's car (not a bot) whose player was away for no more than half
    /// the ticks it was live. A car the host's autopilot drove for most of its race is placed like any other, opens no
    /// finish window, and the session gives it no points and no awards (br-654o.2.13); a player who drove most of the
    /// way and then put the phone down keeps what they earned.
    pub fn is_driven(&self, car: u32) -> bool {
        self.cars
            .get(car as usize)
            .is_some_and(|c| !c.bot && c.absent_ticks * 2 <= c.live_ticks)
    }

    /// How long the finish window runs: `finishWindow.baseS + perLapS × laps`.
    pub fn finish_window_ticks(&self) -> u64 {
        self.rules.window_base_ticks + self.rules.window_per_lap_ticks * u64::from(self.laps)
    }

    /// The tick the round ends on the clock: the finish window after the first finish by a car its player drove (any
    /// car's in a room of only bots). `None` until then: a bot's finish, or an untouched phone's car coming home on the
    /// autopilot, starts no clock (br-654o.2.14).
    pub fn window_closes_at(&self) -> Option<u64> {
        self.window_from.map(|f| f + self.finish_window_ticks())
    }

    /// What a screen should say of the round's end at `tick` (the TV tiles and the phones): nothing yet, that the clock
    /// waits for the first player, or the tick the round ends at. The absolute deadline is on the clock too: it shows
    /// for its last [`DEADLINE_SHOWN_TICKS`] when no finish window has opened, so no round ends unannounced.
    pub fn clock(&self, tick: u64) -> RaceClock {
        let (Some(deadline), None) = (self.deadline(), self.over) else {
            return RaceClock::None;
        };
        match self.window_closes_at() {
            Some(t) => RaceClock::EndsAt(t.min(deadline)),
            None if tick + DEADLINE_SHOWN_TICKS >= deadline => RaceClock::EndsAt(deadline),
            None if self.first_finish.is_some() => RaceClock::WaitsForPlayer,
            None => RaceClock::None,
        }
    }

    /// How long `car` has made no legal progress while racing and its driver pressing to go (ticks): pressed ticks since
    /// its progress high-water mark last rose, counted from no earlier than the start or the end of its last respawn's
    /// hold (br-kbxc: ticks nobody pressed don't count); zero before its first gate, once it has finished, once the race
    /// is over and while it is held. The rule moves the car when this reaches `recover.noProgressAfterS`.
    pub fn no_progress_ticks(&self, car: u32, tick: u64) -> u64 {
        let (Some(start), None, Some(c)) =
            (self.started_at, self.over, self.cars.get(car as usize))
        else {
            return 0;
        };
        // Before its first gate (the start line) a car has no legal progress to gain: a long grid's back rows take as
        // long as they take to reach the line, and the rule waits for them.
        if c.finished_at.is_some() || tick < c.hold_until || c.gates_passed == 0 || tick <= start {
            return 0;
        }
        c.pressed_no_progress
    }

    /// How long `car` has been slow while racing (ticks): its slow run, counted from no earlier than the start, and zero
    /// once it has finished, the race is over or it is held.
    fn racing_slow_ticks(&self, car: u32, tick: u64) -> u64 {
        let (Some(start), None, Some(c)) =
            (self.started_at, self.over, self.cars.get(car as usize))
        else {
            return 0;
        };
        if c.finished_at.is_some() || tick < c.hold_until {
            return 0;
        }
        c.slow.min(tick.saturating_sub(start))
    }

    /// Of `car`'s racing slow run, the ticks its driver pressed to go (br-kbxc): what the automatic recovery counts.
    /// Zero once it has finished, the race is over or while it is held.
    fn pressed_slow_ticks(&self, car: u32, tick: u64) -> u64 {
        let (Some(_), None, Some(c)) = (self.started_at, self.over, self.cars.get(car as usize))
        else {
            return 0;
        };
        if c.finished_at.is_some() || tick < c.hold_until {
            return 0;
        }
        c.pressed_slow
    }

    /// The car has been under `recover.speedBelowMps` for `recover.stuckAfterS` while racing: its tile and phone tell its
    /// player to tap Recover (the race recovers it itself at `recover.autoAfterS` if its driver is pressing to go).
    pub fn is_stuck(&self, car: u32, tick: u64) -> bool {
        self.racing_slow_ticks(car, tick) >= self.rules.stuck_ticks
    }

    /// Whether `car`'s driver is pressing to go this tick (throttle or reverse): the sim sets it from the applied controls
    /// before each [`Race::update`]. A stuck car is recovered automatically only while it is.
    pub fn set_driving(&mut self, car: u32, driving: bool) {
        if let Some(c) = self.cars.get_mut(car as usize) {
            c.driving = driving;
        }
    }

    /// The race-order index of the first gate at or after route point `at` (going forward), for a fixture that starts a
    /// car before a given stretch.
    pub fn next_gate_after(&self, at: usize) -> usize {
        let n = self.course.pts.len();
        let g = self.course.gates.len();
        (0..g)
            .min_by_key(|&k| (self.course.gates[k].at + n - at % n) % n)
            .unwrap_or(0)
    }

    /// A drop-in (P1-S06): a car joining at legal progress `progress_m` with the gate state there, marked late.
    pub fn add_late_car(&mut self, spawn: SpawnPose, progress_m: f32, tick: u64) {
        self.add_car(spawn);
        let gates = self.gates_for_progress(progress_m);
        let n = self.course.gates.len();
        let c = self.cars.last_mut().expect("just added");
        c.late = true;
        c.gates_passed = gates;
        c.best_progress_mm = (progress_m.max(0.0) * 1000.0) as u64;
        c.best_progress_tick = tick;
        if gates > 0 && n > 0 {
            let g = (gates as usize - 1) % n;
            c.last_gate = Some(g);
            c.anchor = self.course.anchor(g);
        }
    }

    /// How many in-order gate crossings a car at legal progress `p` (m) has made: the start line counts at 0 m.
    pub fn gates_for_progress(&self, p: f32) -> u32 {
        let n = self.course.gates.len();
        if n == 0 || p < 0.0 {
            return 0;
        }
        let mut k = 0u32;
        loop {
            let i = k as usize;
            let d = (i / n) as f32 * self.course.total + self.course.gates[i % n].from_finish;
            if d > p {
                return k;
            }
            k += 1;
        }
    }

    /// The route arc length of the finish line.
    pub fn finish_s(&self) -> f32 {
        self.course
            .gates
            .first()
            .map_or(0.0, |g| self.course.s[g.at])
    }

    /// The last still-racing car: the lowest legal progress among unfinished cars (then the lowest id).
    pub fn last_racer(&self) -> Option<u32> {
        self.started_at?;
        (0..self.cars.len() as u32)
            .filter(|&c| self.cars[c as usize].finished_at.is_none())
            .min_by(|&a, &b| {
                self.progress_m(a)
                    .total_cmp(&self.progress_m(b))
                    .then(a.cmp(&b))
            })
    }

    /// Where a drop-in goes (legal progress, m): where the last racer was 3 s ago, and at least
    /// [`DROP_IN_MIN_GAP_M`] behind where it is now. `None` before the race has that much history (use the grid).
    pub fn drop_in_progress(&self, tick: u64) -> Option<f32> {
        let last = self.last_racer()?;
        let then = tick.checked_sub(DROP_IN_BEHIND_TICKS)?;
        let sample = self.cars[last as usize]
            .history
            .iter()
            .rev()
            .find(|s| s.tick <= then)?;
        let p = sample
            .progress_m
            .min(self.progress_m(last) - DROP_IN_MIN_GAP_M);
        (p >= 0.0).then_some(p)
    }

    pub fn car(&self, car: u32) -> Option<&CarRace> {
        self.cars.get(car as usize)
    }

    /// Records an event the sim decided (the race rules record their own).
    pub(crate) fn note(&mut self, tick: u64, event: Event) {
        self.events.push((tick, event));
    }

    /// Everything that happened, with the tick it happened at.
    pub fn events(&self) -> &[(u64, Event)] {
        &self.events
    }

    /// The race starts (countdown completion): progress counts from now.
    pub fn start(&mut self, tick: u64, laps: u32) {
        self.started_at = Some(tick);
        self.laps = laps.max(1);
        // The pressed clocks count racing ticks only: a new start begins them again (the plain slow run is clamped to
        // the start where it is read).
        for c in &mut self.cars {
            c.pressed_slow = 0;
            c.pressed_no_progress = 0;
        }
    }

    /// The absolute deadline: `max(180 s, 2 × laps × refLap)` after the start.
    pub fn deadline(&self) -> Option<u64> {
        let lap = 2 * u64::from(self.laps) * self.course.ref_lap_ticks;
        self.started_at.map(|s| s + DEADLINE_MIN_TICKS.max(lap))
    }

    pub fn is_held(&self, car: u32, tick: u64) -> bool {
        self.cars
            .get(car as usize)
            .is_some_and(|c| tick < c.hold_until)
    }

    pub fn is_assisting(&self, car: u32) -> bool {
        self.cars
            .get(car as usize)
            .is_some_and(|c| c.assist_since.is_some())
    }

    pub fn is_finished(&self, car: u32) -> bool {
        self.cars
            .get(car as usize)
            .is_some_and(|c| c.finished_at.is_some())
    }

    /// The gate (race order) the car missed and must go back for, if any.
    pub fn missed_gate(&self, car: u32) -> Option<usize> {
        self.cars.get(car as usize).and_then(|c| c.missed)
    }

    /// A placement (setup or respawn) moved the car: the jump never crosses a gate.
    pub fn placed(&mut self, car: u32) {
        if let Some(c) = self.cars.get_mut(car as usize) {
            c.last = None;
        }
    }

    fn respawn(&mut self, tick: u64, car: u32, why: Respawned) -> Effect {
        // Respawned again and again on the same anchor: a place this car cannot get through (a gap it comes to too
        // slowly, an anchor with too short a run-up). The `carryAfterRespawns`-th respawn in a row puts it on the next
        // gate's anchor with that gate counted, so it goes on from past the place. The count is the race's own event
        // log since the car's last gate (no extra state); the last crossing of the finish line is never given.
        let n = self.course.gates.len();
        let c = &self.cars[car as usize];
        if self.started_at.is_some() && c.finished_at.is_none() && c.gates_passed > 0 && n > 0 {
            let mut before = 0;
            for (_, e) in self.events.iter().rev() {
                match e {
                    Event::GatePassed { car: who, .. } if *who == car => break,
                    Event::Respawned { car: who, .. } if *who == car => before += 1,
                    _ => {}
                }
            }
            let next = c.gates_passed as usize % n;
            let finishes = next == 0 && (c.gates_passed as usize / n) as u32 >= self.laps;
            if before + 1 >= self.rules.carry_after_respawns && !finishes {
                self.events.push((tick, Event::Respawned { car, why }));
                let mut none = Vec::new();
                self.pass(tick, car, next, 0, &mut none);
                return self.hold_at_anchor(tick, car, why);
            }
        }
        self.events.push((tick, Event::Respawned { car, why }));
        self.hold_at_anchor(tick, car, why)
    }

    /// The respawn itself: the hold, the counters and the pose (the car's anchor).
    fn hold_at_anchor(&mut self, tick: u64, car: u32, why: Respawned) -> Effect {
        let c = &mut self.cars[car as usize];
        c.hold_until = tick + RESPAWN_HOLD_TICKS;
        c.roll_at = Some(c.hold_until);
        c.assist_since = None;
        c.rest_inverted = 0;
        c.slow = 0;
        c.pressed_slow = 0;
        c.pressed_no_progress = 0;
        c.over_pit = 0;
        c.last = None;
        match why {
            Respawned::Recover => c.recoveries += 1,
            Respawned::OutOfBounds | Respawned::FlipWreck | Respawned::WheelLoss => c.wrecks += 1,
        }
        Effect::Respawn {
            car,
            pose: c.anchor,
            why,
        }
    }

    /// A wreck the race didn't detect itself (P1-S04c: two wheels gone): the car respawns at its anchor after the same
    /// 2 s hold. Refused during a hold or for a finished car.
    pub fn wreck(&mut self, tick: u64, car: u32, why: Respawned) -> Option<Effect> {
        let c = self.cars.get(car as usize)?;
        if tick < c.hold_until || c.finished_at.is_some() {
            return None;
        }
        Some(self.respawn(tick, car, why))
    }

    /// The Recover button: allowed after 1 s under 3 m/s, or when inverted, and not during a hold.
    pub fn recover(&mut self, tick: u64, car: u32) -> Option<Effect> {
        let c = self.cars.get(car as usize)?;
        let inverted = c.last.is_some_and(|v| v.up_y < FLIP_UP_Y);
        if tick < c.hold_until || !(c.slow >= self.rules.recover_slow_ticks || inverted) {
            return None;
        }
        Some(self.respawn(tick, car, Respawned::Recover))
    }

    /// After the step to `tick`: recovery, gates, laps, finish and the race end. Returns what the sim must apply.
    pub fn update(&mut self, tick: u64, views: &[CarView]) -> Vec<Effect> {
        let mut effects = Vec::new();
        for (i, &v) in views.iter().enumerate().take(self.cars.len()) {
            let car = i as u32;
            if self.cars[i].roll_at.is_some_and(|t| tick >= t) {
                self.cars[i].roll_at = None;
                effects.push(Effect::Roll { car });
            }
            if tick < self.cars[i].hold_until {
                self.cars[i].last = Some(v);
                continue;
            }
            let window = {
                let g = self.course.gates.len();
                (g > 0).then(|| {
                    let next = (self.cars[i].gates_passed as usize) % g;
                    ((next + g - 1) % g, next)
                })
            };
            if self.course.out_of_bounds_for(v.position, window) {
                effects.push(self.respawn(tick, car, Respawned::OutOfBounds));
                continue;
            }
            match self.course.over_pit_for(v.position, window) {
                Some(limit) => {
                    self.cars[i].over_pit += 1;
                    if self.cars[i].over_pit > limit {
                        effects.push(self.respawn(tick, car, Respawned::OutOfBounds));
                        continue;
                    }
                }
                None => self.cars[i].over_pit = 0,
            }
            // Flip assist: 1 s at rest inverted starts it; righted ends it; 3 s later still not righted is a wreck.
            let c = &mut self.cars[i];
            if let Some(since) = c.assist_since {
                if v.up_y >= RIGHTED_UP_Y {
                    c.assist_since = None;
                    c.rest_inverted = 0;
                    self.events.push((tick, Event::Righted { car }));
                } else if tick - since >= FLIP_ASSIST_TICKS {
                    effects.push(self.respawn(tick, car, Respawned::FlipWreck));
                    continue;
                }
            } else if v.up_y < FLIP_UP_Y && v.speed < FLIP_REST_SPEED {
                c.rest_inverted += 1;
                if c.rest_inverted >= FLIP_REST_TICKS {
                    c.assist_since = Some(tick);
                    self.events.push((tick, Event::AssistStarted { car }));
                }
            } else {
                c.rest_inverted = 0;
            }
            let slow_below = self.rules.recover_speed;
            let racing = self.started_at.is_some_and(|start| tick > start);
            let c = &mut self.cars[i];
            let slow = v.speed < slow_below;
            c.slow = if slow { c.slow + 1 } else { 0 };
            // br-kbxc: the automatic rules count only the ticks its driver presses to go. Counting every slow tick put a
            // car parked for 6 s back on its anchor, held, the moment its driver touched the throttle.
            if !slow {
                c.pressed_slow = 0;
            } else if racing && c.driving && c.finished_at.is_none() {
                c.pressed_slow += 1;
            }
            if racing
                && c.driving
                && c.gates_passed > 0
                && c.finished_at.is_none()
                && tick > c.hold_until
            {
                c.pressed_no_progress += 1;
            }
            // Slow for `recover.autoAfterS` of its driver pressing to go while racing: the race recovers it itself
            // (deterministic: the pressed slow run is race state, the controls journaled input).
            if self.cars[i].driving
                && self.pressed_slow_ticks(car, tick) >= self.rules.auto_recover_ticks
            {
                effects.push(self.respawn(tick, car, Respawned::Recover));
                continue;
            }
            // Moving but getting nowhere (circling, the wrong way, failing the same place), its driver still pressing to
            // go: back on its anchor, facing along the route. The high-water mark and the hold are hashed race state.
            if self.cars[i].driving
                && self.no_progress_ticks(car, tick) >= self.rules.no_progress_ticks
            {
                effects.push(self.respawn(tick, car, Respawned::Recover));
                continue;
            }
            let c = &self.cars[i];
            if self.started_at.is_some()
                && c.finished_at.is_none()
                && let Some(prev) = c.last
            {
                self.cross(tick, car, prev, v, &mut effects);
            }
            self.cars[i].last = Some(v);
            if self.started_at.is_some() && self.cars[i].finished_at.is_none() {
                let mm = (self.progress_m(car) * 1000.0) as u64;
                let c = &mut self.cars[i];
                if mm > c.best_progress_mm {
                    c.best_progress_mm = mm;
                    c.best_progress_tick = tick;
                    c.pressed_no_progress = 0;
                }
                if tick.is_multiple_of(HISTORY_EVERY_TICKS) {
                    let progress_m = self.progress_m(car);
                    let c = &mut self.cars[i];
                    c.history.push(ProgressSample { tick, progress_m });
                    let keep_from = tick.saturating_sub(HISTORY_KEEP_TICKS);
                    let old = c.history.iter().take_while(|s| s.tick < keep_from).count();
                    c.history.drain(..old);
                }
            }
        }
        self.check_end(tick);
        effects
    }

    /// Whether the move from `prev` to `now` crosses gate `g` forward (within its window, on its layer): where in the step
    /// it was crossed, 0..=1.
    fn crossing(g: &Gate, prev: CarView, now: CarView) -> Option<f32> {
        let f = |p: [f32; 3]| (p[0] - g.x) * g.tx + (p[2] - g.z) * g.tz;
        let lateral = ((now.position[0] - g.x) * -g.tz + (now.position[2] - g.z) * g.tx).abs();
        let (before, after) = (f(prev.position), f(now.position));
        if !(before < 0.0 && after >= 0.0 && lateral <= g.reach) {
            return None;
        }
        let t = (-before / (after - before)).clamp(0.0, 1.0);
        let y = prev.position[1] + t * (now.position[1] - prev.position[1]);
        // On a crossing the deck is the divide (a car can't pass through it): the lower road's gate counts a car anywhere
        // below the deck, so one flying off a crest just before the gate still gets it; the upper road's gate counts a
        // car no lower than half the minimum clearance under its own surface. A gate on a crossing's span with no other
        // road under or over it (an overpass leap's landing end) has no other level to mistake, so it counts at any
        // height: a fast car still in the air over the landing gets it (relief seed 7 never lapped at the new pace).
        if let Some(h) = g.layer_y {
            let half = jj_map::bridge::limits::MIN_CLEARANCE_MM as f32 / 2000.0;
            let on_its_level = match g.other_y {
                Some(o) if h < o => y < o,
                Some(_) => y > h - half,
                None => true,
            };
            if !on_its_level {
                return None;
            }
        }
        Some(t)
    }

    fn cross(
        &mut self,
        tick: u64,
        car: u32,
        prev: CarView,
        now: CarView,
        effects: &mut Vec<Effect>,
    ) {
        let n = self.course.gates.len() as u32;
        if n == 0 {
            return;
        }
        // The expected gate, or a later one within GATE_CATCH_UP_M of route past it (owner playtest 2026-10-17: a car
        // that ran wide past a gate never finished, with no sign why). Crossing a later gate counts every gate up to it.
        let first = self.cars[car as usize].gates_passed;
        let expected = &self.course.gates[(first % n) as usize];
        let mut hit = None;
        for k in 0..n {
            let g = &self.course.gates[((first + k) % n) as usize];
            let ahead = (g.from_finish - expected.from_finish).rem_euclid(self.course.total);
            if k > 0 && ahead > GATE_CATCH_UP_M {
                break;
            }
            if let Some(t) = Self::crossing(g, prev, now) {
                hit = Some((k, t));
                break;
            }
        }
        let Some((skipped, t)) = hit else {
            // A gate further round than the catch-up, crossed forward on its own level within its window, means the car
            // has left its stretch, unless it is one the car already took and a respawn (or a turn back) put it behind.
            if self.cars[car as usize].missed.is_none() {
                let last = &self.course.gates[((first + n - 1) % n) as usize];
                for k in 1..n {
                    let g = &self.course.gates[((first + k) % n) as usize];
                    let ahead =
                        (g.from_finish - expected.from_finish).rem_euclid(self.course.total);
                    let behind_last =
                        (last.from_finish - g.from_finish).rem_euclid(self.course.total);
                    if ahead <= GATE_CATCH_UP_M || behind_last <= self.course.behind_m {
                        continue;
                    }
                    if Self::crossing(g, prev, now).is_some() {
                        let gate = first % n;
                        self.cars[car as usize].missed = Some(gate as usize);
                        self.events.push((tick, Event::MissedGate { car, gate }));
                        break;
                    }
                }
            }
            return;
        };
        // Where in this tick's step the line was crossed, linearly between the two positions.
        let fraction = (t * 65535.0) as u16;
        for _ in 0..=skipped {
            let gi = (self.cars[car as usize].gates_passed % n) as usize;
            self.pass(tick, car, gi, fraction, effects);
            if self.cars[car as usize].finished_at.is_some() {
                break;
            }
        }
    }

    /// Car `car` passes gate `gi` (the next it expects): its anchor, the lap and the finish.
    fn pass(&mut self, tick: u64, car: u32, gi: usize, fraction: u16, effects: &mut Vec<Effect>) {
        let n = self.course.gates.len() as u32;
        let anchor = self.course.gates[gi].anchor;
        let c = &mut self.cars[car as usize];
        c.gates_passed += 1;
        c.last_gate = Some(gi);
        c.anchor = anchor;
        let back = c.missed.take().is_some();
        let passed = c.gates_passed;
        if back {
            self.events.push((tick, Event::BackOnCourse { car }));
        }
        self.events.push((
            tick,
            Event::GatePassed {
                car,
                gate: gi as u32,
                gates_passed: passed,
            },
        ));
        // The first crossing of the finish line is the start; each later one completes a lap.
        if gi == 0 && passed > 1 {
            let laps = (passed - 1) / n;
            self.events.push((tick, Event::LapCompleted { car, laps }));
            if laps >= self.laps {
                let c = &mut self.cars[car as usize];
                c.finished_at = Some(tick);
                c.finish_fraction = fraction;
                self.first_finish.get_or_insert(tick);
                // A car its player drove opens the window; a bot's finish only when no seat is in the race, and a
                // seat the host's autopilot drove for most of its race never.
                if self.is_driven(car) || self.cars.iter().all(|c| c.bot) {
                    self.window_from.get_or_insert(tick);
                }
                self.events.push((tick, Event::Finished { car }));
                effects.push(Effect::Ghost { car });
            }
        }
    }

    fn check_end(&mut self, tick: u64) {
        if self.over.is_some() {
            return;
        }
        let Some(deadline) = self.deadline() else {
            return;
        };
        let why = if !self.cars.is_empty() && self.cars.iter().all(|c| c.finished_at.is_some()) {
            Some(RaceEnd::AllFinished)
        } else if self.window_closes_at().is_some_and(|t| tick >= t) {
            Some(RaceEnd::Window)
        } else if tick >= deadline {
            Some(RaceEnd::Deadline)
        } else {
            None
        };
        if let Some(why) = why {
            self.over = Some((tick, why));
            self.events.push((tick, Event::RaceOver { why }));
        }
    }

    /// Ends the race now the way the finish window closing would (`RaceEnd::Window`): the result freezes at this tick with
    /// every car ranked as `standings` ranks it (finishers by finish time, the rest by legal progress). Returns whether it
    /// ended: refused before the start or once the race is over.
    pub fn end_now(&mut self, tick: u64) -> bool {
        if self.started_at.is_none() || self.over.is_some() {
            return false;
        }
        let why = RaceEnd::Window;
        self.over = Some((tick, why));
        self.events.push((tick, Event::RaceOver { why }));
        true
    }

    /// Laps completed.
    pub fn laps_completed(&self, car: u32) -> u32 {
        let n = self.course.gates.len() as u32;
        self.cars.get(car as usize).map_or(0, |c| {
            c.gates_passed.saturating_sub(1).checked_div(n).unwrap_or(0)
        })
    }

    /// Legal progress in metres: the route distance at the last gate passed plus the windowed progress towards the next.
    pub fn progress_m(&self, car: u32) -> f32 {
        let n = self.course.gates.len();
        let Some(c) = self.cars.get(car as usize) else {
            return 0.0;
        };
        if c.gates_passed == 0 || n == 0 {
            return 0.0;
        }
        let k = c.gates_passed as usize;
        let (g, next) = ((k - 1) % n, k % n);
        let base = ((k - 1) / n) as f32 * self.course.total + self.course.gates[g].from_finish;
        let pos = c.last.map_or([0.0; 3], |v| v.position);
        base + if c.finished_at.is_some() {
            0.0
        } else {
            self.course.window_progress(g, next, pos[0], pos[2])
        }
    }

    pub fn standings(&self) -> Vec<Standing> {
        let mut rows: Vec<Standing> = (0..self.cars.len() as u32)
            .map(|car| Standing {
                car,
                finished_at: self.cars[car as usize].finished_at,
                laps: self.laps_completed(car),
                gates_passed: self.cars[car as usize].gates_passed,
                progress_m: self.progress_m(car),
            })
            .collect();
        // The same order the session's results use (P1-N07c): finish time with its crossing fraction, then the progress
        // high-water mark and the tick it was reached.
        let key = |car: u32| {
            let c = &self.cars[car as usize];
            (
                c.finished_at.map(|t| (t, c.finish_fraction)),
                std::cmp::Reverse(c.best_progress_mm),
                c.best_progress_tick,
            )
        };
        rows.sort_by(|a, b| match (key(a.car), key(b.car)) {
            ((Some(x), ..), (Some(y), ..)) => x.cmp(&y).then(a.car.cmp(&b.car)),
            ((Some(_), ..), (None, ..)) => std::cmp::Ordering::Less,
            ((None, ..), (Some(_), ..)) => std::cmp::Ordering::Greater,
            ((None, pa, ta), (None, pb, tb)) => (pa, ta).cmp(&(pb, tb)).then(a.car.cmp(&b.car)),
        });
        rows
    }

    /// Bytes for the full-state hash: everything here that changes what happens next.
    pub fn hash_into(&self, out: &mut Vec<u8>) {
        for v in [self.started_at, self.first_finish] {
            out.extend(v.unwrap_or(u64::MAX).to_le_bytes());
        }
        // Without bots or absent players the window opens at the first finish (already hashed); only a race with one
        // of them adds bytes.
        if self.cars.iter().any(|c| c.bot || c.absent_ticks > 0) {
            out.extend(self.window_from.unwrap_or(u64::MAX).to_le_bytes());
        }
        out.extend(self.laps.to_le_bytes());
        for c in &self.cars {
            out.extend(c.gates_passed.to_le_bytes());
            out.extend(c.hold_until.to_le_bytes());
            out.extend(c.assist_since.unwrap_or(u64::MAX).to_le_bytes());
            out.extend(c.finished_at.unwrap_or(u64::MAX).to_le_bytes());
            out.extend(c.rest_inverted.to_le_bytes());
            out.extend(c.slow.to_le_bytes());
            out.extend(c.over_pit.to_le_bytes());
            out.extend(c.wrecks.to_le_bytes());
            out.extend(c.recoveries.to_le_bytes());
            out.extend(c.finish_fraction.to_le_bytes());
            out.extend(c.best_progress_mm.to_le_bytes());
            out.extend(c.best_progress_tick.to_le_bytes());
            out.push(u8::from(c.late));
            // Only a bot adds bytes, so sims without bots keep their hashes.
            if c.bot {
                out.push(0xb0);
            }
            // br-kbxc: the pressed clocks, only while one runs, so sims that never count one keep their hashes.
            if c.pressed_slow > 0 || c.pressed_no_progress > 0 {
                out.push(0x9e);
                out.extend(c.pressed_slow.to_le_bytes());
                out.extend(c.pressed_no_progress.to_le_bytes());
            }
            // Likewise only a car whose player has been away.
            if c.absent || c.absent_ticks > 0 {
                out.push(0xab);
                out.push(u8::from(c.absent));
                out.extend(c.absent_ticks.to_le_bytes());
            }
            for s in &c.history {
                out.extend(s.tick.to_le_bytes());
                out.extend(s.progress_m.to_bits().to_le_bytes());
            }
        }
    }

    /// The flip-assist torque for an assisting car: PD about the axis turning its up towards world up (N·m).
    pub fn assist_torque(up: [f32; 3], forward: [f32; 3], angvel: [f32; 3]) -> [f32; 3] {
        // axis = up × Y; when exactly upside down it vanishes, so roll about the car's forward axis instead.
        let mut axis = [-up[2], 0.0, up[0]];
        let mut len = (axis[0] * axis[0] + axis[2] * axis[2]).sqrt();
        if len < 1e-3 {
            axis = forward;
            len = (forward[0] * forward[0] + forward[1] * forward[1] + forward[2] * forward[2])
                .sqrt()
                .max(1e-6);
        }
        let angle = libm::acosf(up[1].clamp(-1.0, 1.0));
        let k = (ASSIST_K * angle).min(ASSIST_MAX);
        [0, 1, 2].map(|i| axis[i] / len * k - ASSIST_D * angvel[i])
    }
}
