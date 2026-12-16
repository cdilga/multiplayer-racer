//! Learner assists and gentle catch-up (R125, br-2mxa). Both are part of the sim state: journaled setup commands
//! ([`crate::journal::Setup::Assist`], [`crate::journal::Setup::CatchUp`]), hashed, replayed bit for bit.
//!
//! **Assists are input-side.** Each tick, before the normal vehicle path, a car with an assist level edits its player's
//! input. Nothing here applies a force of its own except the flip assist's self-righting torque (the same one the race
//! rules use, integrated once per tick). The levels, from data (`assets/profiles/assist.json`):
//!
//! - **Some**: steering pulled toward the line when the stick is near centre, brake assist before bends, and slides
//!   damped (half a slide catch).
//! - **Lots**: auto-throttle (the player steers; the brake still works), a stronger steer-to-line, brake assist, slides
//!   caught, the wheelie launch off, and the flip assist acts at once.
//! - **Off**: the raw car (R128: the assists carry the stability; the arcade handling itself lets go on purpose).
//!
//! **Never fights the player's line.** The steer-to-line weight is full while the stick is within `nearCentre` of
//! centre and falls to zero at `zeroAt`, so a full-lock input passes through exactly; a stick pushed the other way from
//! the line also gets no help. It fades in with speed (`line.fromMps` to `line.fullMps`), so a car leaving the grid is
//! not turned toward the centre line before it is moving. The brake assist and auto-throttle only ever add brake or throttle the player isn't
//! giving.
//!
//! **The slide catch** (P1-FL06, R128) is the one help that acts under any stick: once the arcade controller's drift
//! angle passes `slide.startDeg` the level's `slideCatch` share of the steering goes to a counter-steer (the drift angle
//! over `slide.fullDeg`, against the slide), and the throttle eases toward `slide.liftTo`, below the power slide's hold.
//! Steering against a slide is what catches one in the arcade controller, so this is a learner's own catch, done for
//! them: Lots catches a slide, Some damps one (half the steering, so a slide held at full lock lets go), Off leaves it.
//!
//! **Catch-up** (for every car, lobby Off / Light) scales a trailing car's engine force: a car more than `startS` behind
//! the leader (gap metres over a reference speed) gets up to `topSpeedGain` more drive, linearly to full at `fullS`, and
//! its boost meter refills `boostRefill`× as fast at full. The leader (and any car not behind) gets exactly 1.0. The
//! scale multiplies the engine force the vehicle path already commands, so it is honest physics: the ledger counts it,
//! and the car's top speed rises by the force ratio under the profile's linear drag.

use serde::{Deserialize, Serialize};

use crate::autopilot::{LineProbe, Path, Pose2};
use crate::journal::DriveInput;
use jj_types::axis::{dequantise_axis, quantise_axis};

pub const ASSIST_JSON: &str = include_str!("../../../assets/profiles/assist.json");
const CONTRACT: &str = "jj-assist/1";

/// A player's assist level (R125).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AssistLevel {
    #[default]
    Off,
    Some,
    Lots,
}

impl AssistLevel {
    pub fn from_u8(v: u8) -> Self {
        match v {
            1 => Self::Some,
            2 => Self::Lots,
            _ => Self::Off,
        }
    }

    pub fn as_u8(self) -> u8 {
        self as u8
    }
}

/// The lobby's catch-up choice.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CatchUp {
    #[default]
    Off,
    Light,
}

impl CatchUp {
    pub fn from_u8(v: u8) -> Self {
        if v == 1 { Self::Light } else { Self::Off }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LineTuning {
    pub look_ahead_s: f32,
    pub min_look_ahead_m: f32,
    pub plan_brake: f32,
    /// Steer-to-line is at full strength while the stick is within this of centre (0..1) ...
    pub near_centre: f32,
    /// ... and gone at this deflection, linearly between.
    pub zero_at: f32,
    /// The pull fades in with speed: none below `fromMps`, all of it from `fullMps` (m/s). A car that is barely moving
    /// has no line to keep: on the grid, a slot beside the centre line asked a centred stick for full lock toward it, and
    /// an arcade car turns on the spot under steer at walking pace (br-654o.3.2.1.1: the Cruz 45 degrees round in the
    /// first second after GO with nobody touching the steer stick).
    pub from_mps: f32,
    pub full_mps: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SpeedPlanTuning {
    /// Lateral acceleration the plan assumes (m/s²).
    pub lateral_grip: f32,
    pub min_speed: f32,
    pub cap_mps: f32,
    /// Over the plan by this much (m/s) before the brake assist starts.
    pub overspeed_margin: f32,
    pub brake_gain: f32,
    pub throttle_gain: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LevelTuning {
    pub steer_to_line: f32,
    /// Share of the steering given to the slide catch at full drift angle (0 none, 1 a full catch).
    pub slide_catch: f32,
    /// Scales the planned speed this level brakes for and cruises at.
    pub speed_skill: f32,
    pub brake_assist: bool,
    pub auto_throttle: bool,
    pub wheelie: bool,
    pub flip_instant: bool,
    /// In the air the car's nose is pitched to the landing's grade, whatever the player's stick (br-bbki.7.1, R125).
    #[serde(default)]
    pub landing_help: bool,
}

/// When the slide catch starts and how hard it counter-steers (P1-FL06).
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SlideTuning {
    /// The drift angle (deg) where the catch starts, rising linearly to its full share at `fullDeg`.
    pub start_deg: f32,
    pub full_deg: f32,
    /// The throttle the catch eases toward (0..1), below the arcade power slide's hold.
    pub lift_to: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FlipTuning {
    pub up_below: f32,
    pub speed_below_mps: f32,
    pub done_above: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatchUpTuning {
    /// Gap metres are turned into seconds at this speed.
    pub reference_speed_mps: f32,
    pub start_s: f32,
    pub full_s: f32,
    /// Extra engine force at full catch-up, as a fraction (0.06 is +6 %).
    pub top_speed_gain: f32,
    /// The boost meter's refill multiplier at full catch-up.
    pub boost_refill: f32,
}

/// The autopilot's speed plan (bots, idle and finished cars; br-4tbo): it plans up to a share of each car's own top
/// speed, so filler bots keep up with the arcade cars, and holds to `takeoffMps` on a jump's ramp.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutopilotTuning {
    /// The cornering grip the plan assumes (m/s²) for a car without the arcade controller (the bikes).
    pub lateral_grip: f32,
    /// An arcade car corners at this share of its authored turn (`arcade.turnG` × g).
    pub turn_share: f32,
    pub skill: f32,
    pub plan_brake: f32,
    pub min_speed: f32,
    /// The plan's ceiling as a share of the car's top speed (`VehicleProfile::top_speed_mps`).
    pub top_speed_share: f32,
    pub takeoff_mps: f32,
    /// The host's bot skill levels (br-8h3u.14): a bot's pace as a share of this plan ([`crate::Sim::set_bot_pace`]).
    pub bot_skills: BotSkills,
}

/// One bot level (br-654o.2.14.1): how fast it drives the autopilot's speed plan, how much more it slows for a bend,
/// and whether it spends its boost meter. `assist.json` `autopilot.botSkills` says why each number is what it is.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotSkill {
    /// A share (0..=1.5) of the whole speed plan, straights and bends: 1 is the plan itself. It also sets how early the
    /// bot brakes (the plan's braking scales with the square of it).
    pub pace: f32,
    /// A further share (0..=1.5) of the plan's speed for a bend or a ramp: under 1 the bot is slower through corners
    /// than its pace alone makes it.
    pub corners: f32,
    /// It boosts on a clear straight once its meter is this full (0..=1). Absent: it never boosts.
    #[serde(default)]
    pub boost_from: Option<f32>,
    /// The level's bots in one room differ: their `corners` run evenly from `corners x (1 - spread)` to
    /// `corners x (1 + spread)` by each bot's turn ([`BotSkills::turn_milli`]), so the level strings out along the
    /// road and a player has a car to race wherever they are in it. The bends, not the pace: a jump is built for a
    /// take-off speed, and a bot under 0.75 of the plan falls short of them. 0 (the default): every bot of the level
    /// drives the same.
    #[serde(default)]
    pub spread: f32,
}

impl BotSkill {
    /// This level's share of the plan's bend speeds for a bot at `turn_milli` (-1000 the level's slowest, 1000 its
    /// quickest, 0 the level itself), per mille.
    pub fn corner_milli(&self, turn_milli: i16) -> u16 {
        let turn = f32::from(turn_milli.clamp(-1000, 1000)) / 1000.0;
        (self.corners * (1.0 + self.spread * turn) * 1000.0).round() as u16
    }
}

/// Bot skill levels (0 easy, 1 normal, 2 hard), and the pace of a player's car the autopilot holds.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BotSkills {
    pub easy: BotSkill,
    pub normal: BotSkill,
    pub hard: BotSkill,
    /// A player's car while the autopilot holds it (idle, menu open, dropped out): a share of the whole plan under
    /// `easy`'s pace, so putting the phone down never beats steering (council review 2026-11-15: idle phones won 5 of
    /// 6 races at `hard`'s pace). Since br-654o.2.13 such a seat scores nothing either.
    pub idle: f32,
}

impl BotSkills {
    /// A skill level's pace per mille for [`crate::Sim::set_bot_pace`]: 0 easy, 1 normal, 2 hard (others hard).
    /// The idle pace per mille for [`crate::Sim::set_bot_pace`] on a player's car the autopilot holds.
    pub fn idle_milli(&self) -> u16 {
        (self.idle * 1000.0).round() as u16
    }

    pub fn pace_milli(&self, level: u8) -> u16 {
        (self.level(level).pace * 1000.0).round() as u16
    }

    /// The turn (per mille, -1000..=1000) of the `k`th of the `n` bots of one level in a room, in the order the host
    /// added them, which is their order on the grid: slowest first, so pace shows by passing. One bot alone is the
    /// level itself (0). [`crate::Sim::set_bot_skill`] turns it into the bot's bends by the level's `spread`.
    pub fn turn_milli(k: usize, n: usize) -> i16 {
        if n < 2 {
            return 0;
        }
        ((2.0 * k.min(n - 1) as f32 / (n - 1) as f32 - 1.0) * 1000.0).round() as i16
    }

    /// A skill level's data: 0 easy, 1 normal, 2 hard (others hard).
    pub fn level(&self, level: u8) -> BotSkill {
        match level {
            0 => self.easy,
            1 => self.normal,
            _ => self.hard,
        }
    }
}

/// How an autopilot car races in traffic (council review 2026-11-15: bots formed a procession on one line and never
/// touched an item). Plain data from `assist.json` `bots`; [`crate::autopilot`] uses it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BotTuning {
    pub pass: PassTuning,
    pub items: BotItemTuning,
    pub derby: DerbyBotTuning,
}

/// How a derby bot keeps hunting instead of parking (council review 2026-11-16: idle seats and Easy bots sat pinned on
/// the bowl's rim, grinding against a rival or the bank, for most of a minute).
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DerbyBotTuning {
    /// A bot under this speed (m/s) for `stallS` has stalled: against a rival, the bank or the rock.
    pub stall_mps: f32,
    pub stall_s: f32,
    /// A stalled bot backs off this long (s), away from what stopped it and towards the floor's centre ...
    pub back_s: f32,
    /// ... and for `shunS` hunts none of the cars within `shunM` of where it stalled (the rival it pinned, a pile-up).
    pub shun_s: f32,
    pub shun_m: f32,
    /// After this many back-offs without getting `shunM` clear of where it stalled, it presses Recover instead.
    pub back_tries: u32,
    /// A rival up the bank or against the rock costs this much more (m) to pick than one in the open: rams on the floor,
    /// not into the rim.
    pub rim_penalty_m: f32,
    /// A bot more than this far (m, in plan) up the bank heads for the floor's centre until it is this far inside the
    /// floor's edge, then hunts again.
    pub rim_m: f32,
    /// Heading out across the floor, a bot goes no faster than brakes at `edgeBrakeMps2` to a stop on its edge, and never
    /// slower than `minMps` for it; coming down off the bank it goes no faster than twice `minMps` until it faces down.
    pub edge_brake_mps2: f32,
    pub min_mps: f32,
}

/// Overtaking: a car closing on one ahead in its lane moves to a side of the road to pass it.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PassTuning {
    /// A car ahead within this many seconds at the passer's speed (at least `minLookM`) is in the way.
    pub look_s: f32,
    pub min_look_m: f32,
    /// ... when it is within this of the passer's lane, sideways (m), and the passer closes on it faster than `closingMps`.
    pub width_m: f32,
    pub closing_mps: f32,
    /// The passing lane is this far to the side of the car being passed (m).
    pub gap_m: f32,
    /// The passing lane stays this far inside the road's edge (m).
    pub edge_m: f32,
    /// How fast the lane moves sideways (m/s): a lane change, not a swerve.
    pub lane_rate_mps: f32,
    /// The lane is held this long after the last car in the way (s), then eases back to the line.
    pub hold_s: f32,
}

/// When an autopilot car uses the item at the front of its queue.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotItemTuning {
    /// A new front item waits this long first (s): a reaction, not a reflex.
    pub react_s: f32,
    /// One held this long with nothing to use it on is used anyway (s), so the queue keeps taking boxes.
    pub hold_max_s: f32,
    /// A boomerang is thrown forward at a car up to this far ahead (m) in the throw's aim cone (`aimCos`), back at one
    /// up to `boomerangBehindM` behind.
    pub boomerang_ahead_m: f32,
    pub boomerang_behind_m: f32,
    pub aim_cos: f32,
    /// An esky is dropped when a car is up to this far behind (m) and within `eskyWidthM` of this car's line sideways.
    pub esky_behind_m: f32,
    pub esky_width_m: f32,
    /// A sanga or a tinnie is used on a straight: nothing within this far ahead (m) asks the plan to slow.
    pub straight_m: f32,
    /// A bunger is lobbed at a car up to this far ahead (m) in the aim cone, or dropped for one up to `bungerBehindM`
    /// behind (br-bhkz.3).
    pub bunger_ahead_m: f32,
    pub bunger_behind_m: f32,
    /// A roo bar is fitted when a car is up to this far ahead (m) in the aim cone: something to ram.
    pub roo_bar_ahead_m: f32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BotsFile {
    #[allow(dead_code)]
    what: String,
    pass: PassTuning,
    items: BotItemTuning,
    derby: DerbyBotTuning,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
struct Levels {
    some: LevelTuning,
    lots: LevelTuning,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AssistFile {
    contract: String,
    #[allow(dead_code)]
    what: String,
    line: LineTuning,
    speed_plan: SpeedPlanTuning,
    levels: Levels,
    slide: SlideTuning,
    flip: FlipTuning,
    catch_up: CatchUpTuning,
    autopilot: AutopilotTuning,
    bots: BotsFile,
}

/// The assist data, validated.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AssistProfile {
    pub line: LineTuning,
    pub speed_plan: SpeedPlanTuning,
    pub some: LevelTuning,
    pub lots: LevelTuning,
    pub slide: SlideTuning,
    pub flip: FlipTuning,
    pub catch_up: CatchUpTuning,
    pub autopilot: AutopilotTuning,
    pub bots: BotTuning,
}

impl AssistProfile {
    /// The autopilot's speed plan for a car: up to a share of its top speed, cornering on a share of its own turn.
    pub fn speed_plan(&self, car: &crate::VehicleProfile) -> crate::autopilot::SpeedPlan {
        let a = &self.autopilot;
        let top_speed_mps = car.top_speed_mps();
        crate::autopilot::SpeedPlan {
            lateral_grip: car
                .tuning
                .arcade
                .as_ref()
                .map_or(a.lateral_grip, |arc| a.turn_share * arc.turn_g * 9.81),
            skill: a.skill,
            plan_brake: a.plan_brake,
            min_speed: a.min_speed,
            max_speed: (a.top_speed_share * top_speed_mps).max(a.min_speed),
            takeoff_mps: a.takeoff_mps,
            scale: 1.0,
            corners: 1.0,
            boost: false,
        }
    }

    pub fn from_json(json: &str) -> Result<Self, String> {
        let f: AssistFile =
            serde_json::from_str(json).map_err(|e| format!("bad assist profile: {e}"))?;
        if f.contract != CONTRACT {
            return Err(format!(
                "assist contract {:?}, expected {CONTRACT:?}",
                f.contract
            ));
        }
        let p = Self {
            line: f.line,
            speed_plan: f.speed_plan,
            some: f.levels.some,
            lots: f.levels.lots,
            slide: f.slide,
            flip: f.flip,
            catch_up: f.catch_up,
            autopilot: f.autopilot,
            bots: BotTuning {
                pass: f.bots.pass,
                items: f.bots.items,
                derby: f.bots.derby,
            },
        };
        p.validate()?;
        Ok(p)
    }

    /// The compiled-in `assets/profiles/assist.json`.
    pub fn standard() -> Self {
        Self::from_json(ASSIST_JSON).expect("the compiled-in assist profile parses")
    }

    fn validate(&self) -> Result<(), String> {
        let unit = |name: &str, v: f32| {
            if (0.0..=1.0).contains(&v) {
                Ok(())
            } else {
                Err(format!("assist {name} = {v}, expected 0..1"))
            }
        };
        let l = &self.line;
        unit("line.nearCentre", l.near_centre)?;
        unit("line.zeroAt", l.zero_at)?;
        if l.zero_at <= l.near_centre {
            return Err("assist line.zeroAt must be above line.nearCentre".into());
        }
        if l.look_ahead_s <= 0.0 || l.min_look_ahead_m <= 0.0 || l.plan_brake <= 0.0 {
            return Err("assist line look-ahead and plan brake must be positive".into());
        }
        if l.from_mps < 0.0 || l.full_mps <= l.from_mps {
            return Err("assist line needs 0 <= fromMps < fullMps".into());
        }
        let s = &self.speed_plan;
        if s.lateral_grip <= 0.0 || s.cap_mps <= s.min_speed || s.min_speed <= 0.0 {
            return Err("assist speedPlan needs lateralGrip > 0 and 0 < minSpeed < capMps".into());
        }
        if s.brake_gain < 0.0 || s.throttle_gain < 0.0 || s.overspeed_margin < 0.0 {
            return Err("assist speedPlan gains and margin must not be negative".into());
        }
        for (name, lv) in [("some", &self.some), ("lots", &self.lots)] {
            unit(&format!("levels.{name}.steerToLine"), lv.steer_to_line)?;
            unit(&format!("levels.{name}.slideCatch"), lv.slide_catch)?;
            if lv.speed_skill <= 0.0 || lv.speed_skill > 2.0 {
                return Err(format!("assist levels.{name}: speedSkill 0..2"));
            }
        }
        let sl = &self.slide;
        unit("slide.liftTo", sl.lift_to)?;
        if sl.start_deg < 0.0 || sl.full_deg <= sl.start_deg {
            return Err("assist slide needs 0 <= startDeg < fullDeg".into());
        }
        let f = &self.flip;
        if f.up_below >= f.done_above || f.speed_below_mps < 0.0 {
            return Err("assist flip needs upBelow < doneAbove and speedBelowMps >= 0".into());
        }
        let a = &self.autopilot;
        if a.lateral_grip <= 0.0
            || !(a.turn_share > 0.0 && a.turn_share <= 1.0)
            || a.skill <= 0.0
            || a.plan_brake <= 0.0
            || a.min_speed <= 0.0
            || !(a.top_speed_share > 0.0 && a.top_speed_share <= 1.5)
            || a.takeoff_mps <= a.min_speed
            || !(a.bot_skills.idle > 0.0 && a.bot_skills.idle <= 1.5)
            || [a.bot_skills.easy, a.bot_skills.normal, a.bot_skills.hard]
                .iter()
                .any(|k| {
                    !(k.pace > 0.0 && k.pace <= 1.5 && k.corners > 0.0 && k.corners <= 1.5)
                        || k.boost_from.is_some_and(|b| !(0.0..=1.0).contains(&b))
                        || !(0.0..=0.3).contains(&k.spread)
                })
        {
            return Err("assist autopilot needs positive grip, skill, planBrake, minSpeed, 0 < topSpeedShare <= 1.5, takeoffMps > minSpeed, botSkills pace and corners in 0..1.5, boostFrom in 0..1 and spread in 0..0.3".into());
        }
        // The levels mean what they say: each is no quicker than the next, on the straights and through the bends.
        let s = &a.bot_skills;
        // (Each level at its own middle: the spreads may overlap.)
        let bend = |k: &BotSkill| k.pace * k.corners;
        if !(s.easy.pace <= s.normal.pace
            && s.normal.pace <= s.hard.pace
            && bend(&s.easy) <= bend(&s.normal)
            && bend(&s.normal) <= bend(&s.hard))
        {
            return Err("assist botSkills: easy is no quicker than normal and normal no quicker than hard, on the straights (pace) and through the bends (pace x corners)".into());
        }
        let bd = &self.bots.derby;
        if [bd.stall_mps, bd.stall_s, bd.back_s, bd.shun_s, bd.shun_m]
            .iter()
            .any(|&v| v <= 0.0)
            || bd.rim_penalty_m < 0.0
            || bd.rim_m < 0.0
            || bd.min_mps < 0.0
            || bd.edge_brake_mps2 <= 0.0
        {
            return Err("assist bots.derby needs positive stallMps, stallS, backS, shunS and shunM, rimPenaltyM, rimM and minMps >= 0 and edgeBrakeMps2 > 0".into());
        }
        let (bp, bi) = (&self.bots.pass, &self.bots.items);
        if [
            bp.look_s,
            bp.min_look_m,
            bp.width_m,
            bp.gap_m,
            bp.lane_rate_mps,
        ]
        .iter()
        .any(|&v| v <= 0.0)
            || [bp.closing_mps, bp.edge_m, bp.hold_s]
                .iter()
                .any(|&v| v < 0.0)
            || [
                bi.boomerang_ahead_m,
                bi.boomerang_behind_m,
                bi.esky_behind_m,
                bi.esky_width_m,
                bi.straight_m,
            ]
            .iter()
            .any(|&v| v <= 0.0)
            || bi.react_s < 0.0
            || bi.hold_max_s <= bi.react_s
            || !(bi.aim_cos > 0.0 && bi.aim_cos < 1.0)
        {
            return Err("assist bots needs positive pass distances and rates, non-negative closing, edge and hold, positive item ranges, holdMaxS > reactS >= 0 and 0 < aimCos < 1".into());
        }
        let c = &self.catch_up;
        if c.reference_speed_mps <= 0.0
            || c.start_s < 0.0
            || c.full_s <= c.start_s
            || c.top_speed_gain < 0.0
            || c.boost_refill < 1.0
        {
            return Err(
                "assist catchUp needs referenceSpeedMps > 0, 0 <= startS < fullS, gain >= 0, boostRefill >= 1"
                    .into(),
            );
        }
        Ok(())
    }

    fn level(&self, level: AssistLevel) -> Option<&LevelTuning> {
        match level {
            AssistLevel::Off => None,
            AssistLevel::Some => Some(&self.some),
            AssistLevel::Lots => Some(&self.lots),
        }
    }

    /// Whether this level lets the wheelie launch through.
    pub fn allows_wheelie(&self, level: AssistLevel) -> bool {
        self.level(level).is_none_or(|l| l.wheelie)
    }

    /// Whether this level pitches the car to the landing in the air (Lots, br-bbki.7.1).
    pub fn landing_help(&self, level: AssistLevel) -> bool {
        self.level(level).is_some_and(|l| l.landing_help)
    }

    /// The catch-up scale for a car `gap_m` behind the leader (1.0 at or before `startS`), and the share of the full
    /// effect (0..1) it represents.
    pub fn catch_up_share(&self, gap_m: f32) -> f32 {
        let c = &self.catch_up;
        let gap_s = gap_m / c.reference_speed_mps;
        ((gap_s - c.start_s) / (c.full_s - c.start_s)).clamp(0.0, 1.0)
    }
}

/// What the assist did to a car's input last tick (introspection, R90).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistReport {
    pub level: AssistLevel,
    /// Steer-to-line weight actually used (0 at full lock), and the line's steer it pulled toward.
    pub line_weight: f32,
    pub line_steer: f32,
    pub target_speed: f32,
    pub brake_assist: f32,
    pub auto_throttle: f32,
    /// The slide catch's share of the steering this tick (0 when not sliding), and the drift angle it read.
    pub slide_catch: f32,
    pub drift_deg: f32,
    pub flip_active: bool,
    /// Catch-up share (0..1) and the engine-force scale it gave.
    pub catch_share: f32,
    pub catch_scale: f32,
}

/// One car's assist state.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AssistState {
    pub level: AssistLevel,
    route_idx: Option<usize>,
    flip_active: bool,
    pub report: AssistReport,
}

impl AssistState {
    /// The route point the line probe last tracked (None until the assist has run).
    pub fn route_point(&self) -> Option<usize> {
        self.route_idx
    }

    pub fn set_level(&mut self, level: AssistLevel) {
        if self.level != level {
            *self = Self {
                level,
                ..Self::default()
            };
        }
    }

    /// The input after the assist: `car` is where the car is and how fast, `max_steer`/`wheelbase` its geometry, and
    /// `drift_deg` the arcade controller's drift angle (+ a left-hand slide; 0 off its wheels or without the controller).
    /// `hand` is the stick's response to speed for a car whose stick has one (`crate::steer`): the pull to the line
    /// mixes turns, not sticks, so the line gets the turn it asks for and a quicker stick at speed changes nothing
    /// about how much of the steering is the player's.
    /// A car with no assist returns `input` untouched.
    #[allow(clippy::too_many_arguments)]
    pub fn apply(
        &mut self,
        prof: &AssistProfile,
        path: &Path,
        car: Pose2,
        max_steer: f32,
        wheelbase: f32,
        drift_deg: f32,
        hand: Option<&crate::steer::StickSpeed>,
        input: DriveInput,
    ) -> DriveInput {
        let Some(lv) = prof.level(self.level) else {
            return input;
        };
        let (line, plan) = (&prof.line, &prof.speed_plan);
        let probe: LineProbe = path.probe(
            self.route_idx,
            car,
            max_steer,
            wheelbase,
            [line.look_ahead_s, line.min_look_ahead_m, line.plan_brake],
        );
        self.route_idx = Some(probe.idx);
        let target_speed = if probe.max_curvature > 1e-4 {
            lv.speed_skill * libm::sqrtf(plan.lateral_grip / probe.max_curvature)
        } else {
            plan.cap_mps
        }
        .clamp(plan.min_speed, plan.cap_mps)
            // Catch-up (R125) raises a trailing car's planned speed as well as its drive, so it helps at the plan too.
            * self.report.catch_scale.max(1.0);
        let mut out = input;
        let mut rep = AssistReport {
            level: self.level,
            line_steer: probe.steer,
            target_speed,
            catch_share: self.report.catch_share,
            catch_scale: self.report.catch_scale,
            ..AssistReport::default()
        };

        // Steering: pulled toward the line while the stick is near centre; nothing at full lock, and nothing when the
        // player is steering the other way from the line.
        let s = dequantise_axis(input.steer);
        let fade = ((line.zero_at - s.abs()) / (line.zero_at - line.near_centre)).clamp(0.0, 1.0);
        let opposed = s.abs() > line.near_centre && s * probe.steer < 0.0;
        let moving =
            ((car.forward_speed - line.from_mps) / (line.full_mps - line.from_mps)).clamp(0.0, 1.0);
        let w = if opposed {
            0.0
        } else {
            lv.steer_to_line * fade * moving
        };
        // The line's steer is a share of the turn; the player's stick asks for a share of it too (`crate::steer`). The
        // two shares are mixed and the stick that asks for the mix is sent. With no pull the stick passes through
        // untouched.
        let mut steer = match hand {
            Some(h) if w > 0.0 => {
                let v = car.forward_speed.abs();
                let turn = h.share(s, v);
                h.stick(turn + w * (probe.steer - turn), v)
            }
            _ => s + w * (probe.steer - s),
        };
        rep.line_weight = w;

        // The slide catch: past `startDeg` of drift, a share of the steering goes against the slide, and the throttle
        // eases off below the power slide's hold.
        let sl = &prof.slide;
        let excess =
            ((drift_deg.abs() - sl.start_deg) / (sl.full_deg - sl.start_deg)).clamp(0.0, 1.0);
        let catch = lv.slide_catch * excess;
        if catch > 0.0 {
            let counter = -(drift_deg / sl.full_deg).clamp(-1.0, 1.0);
            // It only adds counter-steer: a player already counter-steering harder keeps their own lock.
            if steer * -drift_deg.signum() < counter * -drift_deg.signum() {
                steer += catch * (counter - steer);
            }
            let t = dequantise_axis(out.throttle);
            if t > sl.lift_to {
                out.throttle = quantise_axis(t + catch * (sl.lift_to - t));
            }
        }
        rep.slide_catch = catch;
        rep.drift_deg = drift_deg;
        out.steer = quantise_axis(steer);

        // Speed: brake before a bend the car is too fast for, and (Lots) hold the throttle to the plan. A deliberate
        // brake or reverse from the player is never reduced.
        let speed = car.forward_speed;
        let over = speed - target_speed;
        let player_brake = dequantise_axis(input.brake)
            .max(0.0)
            .max((-dequantise_axis(input.throttle)).max(0.0));
        if lv.brake_assist && speed > 1.0 && over > plan.overspeed_margin {
            let help = (plan.brake_gain * (over - plan.overspeed_margin)).min(1.0);
            if help > player_brake {
                out.brake = quantise_axis(help);
                rep.brake_assist = help;
            }
            if help > 0.0 && dequantise_axis(out.throttle) > 0.0 {
                out.throttle = 0;
            }
        }
        if lv.auto_throttle
            && player_brake <= 0.0
            && rep.brake_assist == 0.0
            && target_speed > speed
        {
            let t = (plan.throttle_gain * (target_speed - speed)).min(1.0);
            if t > dequantise_axis(out.throttle) {
                out.throttle = quantise_axis(t);
                rep.auto_throttle = t;
            }
        }

        self.report = rep;
        out
    }

    /// Whether the instant flip assist holds the car now: tipped over and nearly still starts it, and it runs until the
    /// car is upright again.
    pub fn flip_wanted(&mut self, prof: &AssistProfile, up_y: f32, speed: f32) -> bool {
        let on = prof.level(self.level).is_some_and(|l| l.flip_instant);
        self.flip_active = on
            && if self.flip_active {
                up_y < prof.flip.done_above
            } else {
                up_y < prof.flip.up_below && speed.abs() < prof.flip.speed_below_mps
            };
        self.report.flip_active = self.flip_active;
        self.flip_active
    }

    /// Bytes for the full-state hash (only for cars that have an assist on).
    pub fn hash_into(&self, out: &mut Vec<u8>) {
        out.push(self.level.as_u8());
        out.extend(self.route_idx.map_or(u64::MAX, |i| i as u64).to_le_bytes());
        out.push(u8::from(self.flip_active));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_standard_profile_is_valid_and_bad_ones_are_refused() {
        let p = AssistProfile::standard();
        // Lots pulls toward the line harder than Some; the shares themselves are tuning data.
        assert!(
            0.0 < p.some.steer_to_line
                && p.some.steer_to_line < p.lots.steer_to_line
                && p.lots.steer_to_line <= 1.0
        );
        assert!(p.allows_wheelie(AssistLevel::Some) && !p.allows_wheelie(AssistLevel::Lots));
        let bad = ASSIST_JSON.replace("\"zeroAt\": 0.85", "\"zeroAt\": 0.1");
        assert!(AssistProfile::from_json(&bad).is_err());
        let bad = ASSIST_JSON.replace("jj-assist/1", "jj-assist/2");
        assert!(AssistProfile::from_json(&bad).is_err());
    }

    #[test]
    fn catch_up_share_is_zero_to_3_s_and_linear_to_full_at_12_s() {
        let p = AssistProfile::standard();
        let m = |s: f32| s * p.catch_up.reference_speed_mps;
        assert_eq!(p.catch_up_share(m(2.0)), 0.0);
        assert_eq!(p.catch_up_share(0.0), 0.0);
        assert!((p.catch_up_share(m(7.5)) - 0.5).abs() < 1e-6);
        assert_eq!(p.catch_up_share(m(40.0)), 1.0);
    }
}
