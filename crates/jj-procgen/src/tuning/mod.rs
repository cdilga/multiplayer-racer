//! The generator's tunable values as versioned data (br-2sdu.3, R125): `assets/profiles/generator.json`.
//!
//! The owner tuning menu edits these and the export patches that file. They are the numbers the generator reads: the
//! course's length classes (sprint, standard, epic: weight, length band, laps) and straights, each biome's terrain
//! (relief, grade, curvature, bank, wavelength, blend) and feature densities, and the biome mix (weights for one to
//! four biomes per track). A committed tuning changes the file, the goldens and `GENERATOR_VERSION` together.

use std::sync::OnceLock;

use jj_map::Biome;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::features::Density;
use crate::terrain::TerrainParams;

/// The contract name inside the file.
pub const VERSION: u32 = 1;
const SHIPPED: &str = include_str!("../../../../assets/profiles/generator.json");

/// One length class (R125): how often it is drawn, the lap length band its courses are built to, and the laps a race
/// on such a track runs by default (the host may override them).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LengthClass {
    /// Relative weight (a share of seeds when the weights sum to 100).
    pub weight: f64,
    pub length_min_m: f64,
    pub length_max_m: f64,
    pub laps: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LengthClasses {
    pub sprint: LengthClass,
    pub standard: LengthClass,
    pub epic: LengthClass,
}

/// The name of a length class.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum ClassName {
    Sprint,
    Standard,
    Epic,
}

impl ClassName {
    pub const ALL: [ClassName; 3] = [ClassName::Sprint, ClassName::Standard, ClassName::Epic];

    pub fn name(self) -> &'static str {
        match self {
            ClassName::Sprint => "sprint",
            ClassName::Standard => "standard",
            ClassName::Epic => "epic",
        }
    }
}

impl LengthClasses {
    pub fn get(&self, c: ClassName) -> &LengthClass {
        match c {
            ClassName::Sprint => &self.sprint,
            ClassName::Standard => &self.standard,
            ClassName::Epic => &self.epic,
        }
    }
}

fn one() -> u32 {
    1
}

fn two() -> usize {
    2
}

fn default_link_m() -> [f64; 2] {
    [15.0, 30.0]
}

fn default_set_piece_straight_m() -> [f64; 2] {
    [0.0, 0.0]
}

/// The course designer's numbers (metres).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CourseData {
    /// The length classes: one is drawn per seed by weight, and the course is built to its band.
    pub classes: LengthClasses,
    pub start_straight_min_m: f64,
    pub start_straight_max_m: f64,
    /// How uneven the straights are, 0 (all equal) to 1: each straight's share of the lap is drawn from 1 +/- this.
    pub straight_spread: f64,
    /// The shortest straight the course may leave.
    pub min_straight_m: f64,
    /// One extra left-right bend pair per this many metres of lap beyond the first few (longer tracks bend more).
    pub bend_spacing_m: f64,
    /// Set-piece beats (R132): straights this long (m, drawn in the range) are kept out of the lap's scaling so a set
    /// piece (P1-FL15b) has its run; at least one per lap, then this many per km.
    #[serde(default = "default_set_piece_straight_m")]
    pub set_piece_straight_m: [f64; 2],
    #[serde(default)]
    pub set_piece_straights_per_km: f64,
    /// The rhythm (P1-FL15c, R20): at least one technical corner (hairpin, medium, chicane) per this much lap, m, spread
    /// evenly between the flowing ones; 0 leaves the corner order as drawn.
    #[serde(default)]
    pub technical_spacing_m: f64,
    /// Technical corners per cluster (a technical beat), joined by links `technicalLinkM` long (m, drawn).
    #[serde(default = "two")]
    pub technical_cluster: usize,
    #[serde(default = "default_link_m")]
    pub technical_link_m: [f64; 2],
    /// A lap of only these biomes spaces its technical top-up this far apart instead (m, the largest of the lap's; 0 for
    /// none): Town's street corners are its technical beat, and the straights between them hold its rooftop lots.
    #[serde(default)]
    pub technical_spacing_in: std::collections::BTreeMap<String, f64>,
    /// A lap of only these biomes never draws these families (Town is streets: a speedway's 800 m straights through it
    /// are one long flow beat with no corner to break it). With no family left the lap is twisty.
    #[serde(default)]
    pub families_off_in: std::collections::BTreeMap<String, Vec<PresetName>>,
    /// The fewest set-piece beats a lap gets (P1-FL15c: two set pieces a lap), a minimum, never a maximum.
    #[serde(default = "one")]
    pub set_piece_straights_min: u32,
    pub presets: CoursePresets,
    pub crossing: CrossingData,
    /// Laps that cross themselves (br-xlvx.10): loop-over motifs in the ordinary families (absent: none).
    #[serde(default)]
    pub crossover: CrossoverData,
}

/// A loop-over (br-xlvx.10): one big same-hand corner whose exit straight crosses its own entry straight at 60-90°. The
/// exit straight is the upper road (a deck or a leap), the entry straight the lower.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrossoverData {
    /// The share of ordinary laps that cross themselves.
    pub share: f64,
    /// Loop-overs per km of such a lap (at least one), at most `max` and only as many as fit `maxLapShare` of the lap.
    pub per_km: f64,
    pub max: u32,
    pub max_lap_share: f64,
    /// The loop's turn (degrees, 240-300: the crossing angle is 360 less it) and radius (m, raised where the crossing
    /// would come closer than `clearM` to the arc).
    pub turn_deg: [f64; 2],
    pub radius_m: [f64; 2],
    /// Straight road either side of the crossing on both roads, m: the deck's ramps, the underpass's approaches.
    pub clear_m: f64,
    /// The exit straight past the crossing on a loop-over square enough for an overpass leap (br-xlvx.10.3), m: the
    /// leap's gap half, landing and run-out (`overpass.json`). 0 keeps `clearM`.
    #[serde(default)]
    pub leap_clear_m: f64,
    /// The exit straight before the crossing on such a loop-over, m: the leap's climb to its take-off, level core and
    /// kicker (the loop's radius grows to give it). 0 keeps `clearM`.
    #[serde(default)]
    pub leap_before_m: f64,
}

impl CrossoverData {
    pub fn problems(&self) -> Vec<String> {
        let mut bad = Vec::new();
        if !(0.0..=1.0).contains(&self.share) {
            bad.push("course.crossover.share: must be 0..1".into());
        }
        if self.share > 0.0 {
            if !(self.per_km > 0.0 && self.max >= 1) {
                bad.push("course.crossover: perKm must be positive and max at least 1".into());
            }
            if !(self.max_lap_share > 0.0 && self.max_lap_share <= 1.0) {
                bad.push("course.crossover.maxLapShare: must be in (0, 1]".into());
            }
            let [t0, t1] = self.turn_deg;
            if !(240.0 <= t0 && t0 <= t1 && t1 <= 300.0) {
                bad.push(
                    "course.crossover.turnDeg: 240 <= lo <= hi <= 300 (a 60-120 deg crossing)"
                        .into(),
                );
            }
            let [r0, r1] = self.radius_m;
            if !(r0 >= 30.0 && r0 <= r1) {
                bad.push("course.crossover.radiusM: 30 <= lo <= hi".into());
            }
            if self.clear_m.is_nan() || self.clear_m < 40.0 {
                bad.push("course.crossover.clearM: at least 40 m".into());
            }
            if !(self.leap_clear_m == 0.0 || self.leap_clear_m >= self.clear_m) {
                bad.push("course.crossover.leapClearM: 0, or at least clearM".into());
            }
        }
        bad
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PresetName {
    Twisty,
    Flowing,
    Speedway,
    FigureEight,
}

impl PresetName {
    pub const ALL: [Self; 4] = [
        Self::Twisty,
        Self::Flowing,
        Self::Speedway,
        Self::FigureEight,
    ];
    pub fn name(self) -> &'static str {
        match self {
            Self::Twisty => "twisty",
            Self::Flowing => "flowing",
            Self::Speedway => "speedway",
            Self::FigureEight => "figureEight",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CoursePreset {
    pub weight: f64,
    pub hairpin_probability: f64,
    pub second_hairpin_probability: f64,
    pub sweeper_probability: f64,
    pub opposite_corner_probability: f64,
    pub bend_spacing_scale: f64,
    pub chicanes_per_km: f64,
    pub chicane_angle_scale: f64,
    pub radius_scale: f64,
    /// Scales `technicalSpacingM` for this family (P1-FL15c): under 1 a twistier lap, over 1 longer flowing stretches.
    #[serde(default = "unit")]
    pub technical_spacing_scale: f64,
}

fn unit() -> f64 {
    1.0
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CoursePresets {
    pub twisty: CoursePreset,
    pub flowing: CoursePreset,
    pub speedway: CoursePreset,
    pub figure_eight: CrossingPreset,
}

/// The crossing family uses `CourseData::crossing`, rather than unused corner knobs.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrossingPreset {
    pub weight: f64,
    /// A figure eight is never shorter than this, m (within its length class's band): on a short sprint lap the deck's
    /// span takes a third of the road and the lobes have no room to climb or breathe.
    pub min_length_m: f64,
}

/// Figure-eight topology and crossing safety, consumed by course and deck generation.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrossingData {
    pub lobe_turn_min_deg: f64,
    pub lobe_turn_max_deg: f64,
    pub deck_height_m: f64,
    pub plateau_half_m: f64,
    pub thickness_mm: i64,
    pub barrier_height_mm: i64,
    pub barrier_width_mm: i64,
    pub clearance_mm: i64,
    pub max_grade_milli: i64,
}

/// Item pickup station rows (P1-W04): where along the route, and the boxes' offsets across the road.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StationData {
    /// The first row's arc length from the route's start, m.
    pub first_m: f64,
    /// Arc length between rows, m.
    pub spacing_m: f64,
    /// Each box's offset from the centre line, m (+ = left of travel).
    pub lateral_m: Vec<f64>,
}

/// Ordinary jump ramp grades (rise/run), tunable before regeneration.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JumpData {
    pub min_ramp_slope: f64,
    pub max_ramp_slope: f64,
    /// The take-off speed a jump's table is long enough for, m/s (at least the validator's design speed).
    pub takeoff_speed_mps: f64,
    /// The landing ramp's slope back to the road (fall over run), at most the envelope's.
    pub landing_slope: f64,
    /// Jumps that span the whole road (owner 2026-10-12).
    pub road_wide: RoadWideJumps,
}

/// Road-wide jumps: the share of placed jumps that span the road, and their steeper ramp grades.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoadWideJumps {
    /// 0..1: each placed jump is road-wide with this probability.
    pub share: f64,
    pub min_ramp_slope: f64,
    pub max_ramp_slope: f64,
}

impl CoursePresets {
    pub fn get(&self, n: PresetName) -> Option<&CoursePreset> {
        match n {
            PresetName::Twisty => Some(&self.twisty),
            PresetName::Flowing => Some(&self.flowing),
            PresetName::Speedway => Some(&self.speedway),
            PresetName::FigureEight => None,
        }
    }
    pub fn weight(&self, n: PresetName) -> f64 {
        self.get(n).map_or(self.figure_eight.weight, |p| p.weight)
    }
    pub fn set_weight(&mut self, n: PresetName, weight: f64) {
        let slot = match n {
            PresetName::Twisty => &mut self.twisty.weight,
            PresetName::Flowing => &mut self.flowing.weight,
            PresetName::Speedway => &mut self.speedway.weight,
            PresetName::FigureEight => &mut self.figure_eight.weight,
        };
        *slot = weight;
    }
}

/// The biome mix (R125): the weights for a track using one, two, three or four biomes; which biomes, and in which
/// order, are drawn uniformly per seed.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MixData {
    pub one_biome: f64,
    pub two_biomes: f64,
    pub three_biomes: f64,
    pub four_biomes: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerrainData {
    pub relief_m: f64,
    pub ground_relief_m: f64,
    pub wavelength_m: f64,
    pub max_grade: f64,
    pub max_curvature: f64,
    pub max_bank_cdeg: i16,
    pub blend_m: f64,
    /// The biome's landform kit (P1-FL15a).
    pub landforms: crate::terrain::landforms::Landforms,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FeatureData {
    pub jump: f64,
    pub crest: f64,
    pub whoops: f64,
    pub creek: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BiomeTuning {
    pub terrain: TerrainData,
    pub features: FeatureData,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Biomes {
    pub greybox: BiomeTuning,
    pub town: BiomeTuning,
    pub rocks: BiomeTuning,
    pub outback_dirt: BiomeTuning,
    pub outback_bitumen: BiomeTuning,
}

/// The whole file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratorData {
    pub version: u32,
    pub what: String,
    pub mix: MixData,
    pub course: CourseData,
    pub jumps: JumpData,
    pub item_stations: StationData,
    pub biomes: Biomes,
    pub roof_stunts: crate::roofs::RoofStunts,
    /// Route forks (R134, P1-FL16).
    pub forks: crate::forks::ForkData,
    /// Set pieces (R132, P1-FL15b) on or off; their own data is `assets/profiles/set-pieces.json`. Banks that study
    /// one stage of the pipeline alone (terrain, crossings) turn them off.
    #[serde(default = "set_pieces_on")]
    pub set_pieces: bool,
    /// Loop-the-loops a lap takes where its beat straights allow (br-xlvx.6.4; owner 2026-10-17: "let me playtest and
    /// have it tunable"); 0 turns them off. The loop's own shape stays in `assets/profiles/loops.json`.
    #[serde(default = "one")]
    pub loops_per_lap: u32,
    /// Loose dynamic props where cars crash into them (br-pz5a.5, [`crate::crashables`]); absent, none.
    #[serde(default)]
    pub crashables: crate::crashables::CrashData,
    /// Each seed's personality (br-pz5a.5): drawn by weight, it skews the rest of this document for that seed
    /// ([`crate::personality`]); absent, every seed generates from the document as it is.
    #[serde(default)]
    pub personalities: std::collections::BTreeMap<String, crate::personality::Personality>,
    /// × the set pieces' extra density (`perKm` in `assets/profiles/set-pieces.json`; a personality's knob, 1 as shipped).
    #[serde(default = "unit")]
    pub set_piece_density: f64,
    /// The biomes' terrain before a personality skewed it: a lap that crosses itself keeps it (br-pz5a.5: a steeper
    /// landscape asked a longer take-off than a figure eight's straight has, and its overpass leap fell back to a bridge).
    #[serde(skip)]
    pub crossing_biomes: Option<Box<Biomes>>,
}

fn set_pieces_on() -> bool {
    true
}

/// Why a document or a change was refused: one line per problem.
#[derive(Clone, Debug, PartialEq)]
pub struct GeneratorError(pub Vec<String>);

impl std::fmt::Display for GeneratorError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0.join("; "))
    }
}

impl std::error::Error for GeneratorError {}

fn err(m: impl Into<String>) -> GeneratorError {
    GeneratorError(vec![m.into()])
}

impl GeneratorData {
    /// The file that ships (`assets/profiles/generator.json`), parsed once.
    pub fn shipped() -> &'static GeneratorData {
        static DATA: OnceLock<GeneratorData> = OnceLock::new();
        DATA.get_or_init(|| {
            Self::from_json(SHIPPED)
                .expect("assets/profiles/generator.json is valid (a test checks)")
        })
    }

    /// Parses and validates a generator document.
    pub fn from_json(text: &str) -> Result<Self, GeneratorError> {
        let d: Self = serde_json::from_str(text).map_err(|e| err(e.to_string()))?;
        d.validate()?;
        Ok(d)
    }

    /// The same document with each `(dotted path, json value)` set (`course.classes.standard.lengthMinM`,
    /// `biomes.town.terrain.reliefM`, `mix.twoBiomes`). Refuses an unknown path, a value of the wrong type or one the validator rejects; the original is
    /// untouched.
    pub fn with_fields(&self, set: &[(String, String)]) -> Result<Self, GeneratorError> {
        let mut v = serde_json::to_value(self).map_err(|e| err(e.to_string()))?;
        for (path, raw) in set {
            let value: Value =
                serde_json::from_str(raw).map_err(|e| err(format!("{path}: {e}")))?;
            let mut slot = &mut v;
            for part in path.split('.') {
                slot = slot
                    .get_mut(part)
                    .ok_or_else(|| err(format!("no generator field {path:?}")))?;
            }
            if slot.is_object() || path == "version" {
                return Err(err(format!("{path}: not a tunable value")));
            }
            *slot = value;
        }
        let d: Self =
            serde_json::from_value(v).map_err(|e| err(e.to_string().replace('\n', " ")))?;
        d.validate()?;
        Ok(d)
    }

    /// The checks every generator document passes before the generator reads it.
    pub fn validate(&self) -> Result<(), GeneratorError> {
        let mut bad = Vec::new();
        bad.extend(self.roof_stunts.problems());
        bad.extend(self.forks.problems());
        bad.extend(self.crashables.problems(&crate::biome::registry()));
        if !(0.0..=10.0).contains(&self.set_piece_density) {
            bad.push("setPieceDensity: 0..=10".into());
        }
        for (name, p) in &self.personalities {
            bad.extend(p.problems(name));
        }
        let jump = &self.jumps;
        if !jump.min_ramp_slope.is_finite()
            || !jump.max_ramp_slope.is_finite()
            || jump.min_ramp_slope < crate::features::LIMITS.jump_min_ramp_slope
            || jump.max_ramp_slope > crate::features::LIMITS.jump_ramp_slope
            || jump.min_ramp_slope > jump.max_ramp_slope
            || !(jj_map::limits::JUMP_DESIGN_SPEED_MPS..=45.0).contains(&jump.takeoff_speed_mps)
            || !(0.04..=crate::features::LIMITS.jump_down_slope).contains(&jump.landing_slope)
            || !(0.0..=1.0).contains(&jump.road_wide.share)
            || !jump.road_wide.min_ramp_slope.is_finite()
            || !jump.road_wide.max_ramp_slope.is_finite()
            || jump.road_wide.min_ramp_slope < crate::features::LIMITS.jump_min_ramp_slope
            || jump.road_wide.max_ramp_slope > crate::features::LIMITS.jump_wide_ramp_slope
            || jump.road_wide.min_ramp_slope > jump.road_wide.max_ramp_slope
        {
            bad.push(
                "jumps: ramp slopes ordered inside the ordinary-jump envelope, take-off speed 26-45 m/s, landing slope 0.04-0.16, roadWide share 0-1 with slopes ordered inside 0.16-0.30"
                    .into(),
            );
        }
        let st = &self.item_stations;
        if !(st.first_m.is_finite() && st.first_m >= 0.0)
            || !(st.spacing_m.is_finite() && st.spacing_m >= 60.0)
            || st
                .lateral_m
                .iter()
                .any(|l| !(l.is_finite() && l.abs() <= 4.5))
        {
            bad.push("itemStations: firstM >= 0, spacingM >= 60 and each lateralM within 4.5 m of the centre".into());
        }
        if self.version != VERSION {
            bad.push(format!("version {} (expected {VERSION})", self.version));
        }
        let c = &self.course;
        let pos = |name: &str, v: f64, bad: &mut Vec<String>| {
            if !(v > 0.0 && v.is_finite()) {
                bad.push(format!("{name} = {v}: must be positive"));
            }
        };
        {
            let (name, lo, hi) = (
                "course.startStraight",
                c.start_straight_min_m,
                c.start_straight_max_m,
            );
            pos(&format!("{name}MinM"), lo, &mut bad);
            pos(&format!("{name}MaxM"), hi, &mut bad);
            if lo > hi {
                bad.push(format!("{name}MinM {lo} is above {name}MaxM {hi}"));
            }
        }
        pos("course.minStraightM", c.min_straight_m, &mut bad);
        pos("course.bendSpacingM", c.bend_spacing_m, &mut bad);
        bad.extend(c.crossover.problems());
        let bridge = c.crossing;
        for (key, value) in [
            ("deckHeightM", bridge.deck_height_m),
            ("plateauHalfM", bridge.plateau_half_m),
        ] {
            pos(&format!("course.crossing.{key}"), value, &mut bad);
        }
        if !(210.0..=235.0).contains(&bridge.lobe_turn_min_deg)
            || bridge.lobe_turn_max_deg < bridge.lobe_turn_min_deg
            || bridge.lobe_turn_max_deg > 235.0
        {
            bad.push("course.crossing: lobe turns must be ordered within 210..235 degrees".into());
        }
        use jj_map::bridge::limits as bl;
        for (key, value, minimum) in [
            ("thicknessMm", bridge.thickness_mm, bl::MIN_THICKNESS_MM),
            (
                "barrierHeightMm",
                bridge.barrier_height_mm,
                bl::MIN_BARRIER_HEIGHT_MM,
            ),
            (
                "barrierWidthMm",
                bridge.barrier_width_mm,
                bl::MIN_BARRIER_WIDTH_MM,
            ),
            ("clearanceMm", bridge.clearance_mm, bl::MIN_CLEARANCE_MM),
        ] {
            if value < minimum {
                bad.push(format!(
                    "course.crossing.{key}: below crossing safety minimum {minimum}"
                ));
            }
        }
        let min_eight = self.course.presets.figure_eight.min_length_m;
        if !(min_eight >= 0.0 && min_eight.is_finite()) {
            bad.push("course.presets.figureEight.minLengthM: must not be negative".into());
        }
        if !(1..=bl::MAX_GRADE_MILLI).contains(&bridge.max_grade_milli) {
            bad.push("course.crossing.maxGradeMilli: outside crossing safety envelope".into());
        }
        let mut preset_weight = 0.0;
        for name in PresetName::ALL {
            let prefix = format!("course.presets.{}", name.name());
            let weight = c.presets.weight(name);
            if !weight.is_finite() || weight < 0.0 {
                bad.push(format!("{prefix}.weight: must be finite and nonnegative"));
            }
            preset_weight += weight;
            let Some(p) = c.presets.get(name) else {
                continue;
            };
            for (key, value) in [("weight", p.weight), ("chicanesPerKm", p.chicanes_per_km)] {
                if !value.is_finite() || value < 0.0 {
                    bad.push(format!("{prefix}.{key}: must be finite and nonnegative"));
                }
            }
            for (key, value) in [
                ("hairpinProbability", p.hairpin_probability),
                ("secondHairpinProbability", p.second_hairpin_probability),
                ("sweeperProbability", p.sweeper_probability),
                ("oppositeCornerProbability", p.opposite_corner_probability),
            ] {
                if !value.is_finite() || !(0.0..=1.0).contains(&value) {
                    bad.push(format!("{prefix}.{key}: must be in 0..1"));
                }
            }
            for (key, value) in [
                ("bendSpacingScale", p.bend_spacing_scale),
                ("chicaneAngleScale", p.chicane_angle_scale),
                ("radiusScale", p.radius_scale),
            ] {
                pos(&format!("{prefix}.{key}"), value, &mut bad);
            }
        }
        if !preset_weight.is_finite() || preset_weight <= 0.0 {
            bad.push("course.presets: total weight must be finite and positive".into());
        }
        if !(0.0..1.0).contains(&c.straight_spread) {
            bad.push(format!(
                "course.straightSpread = {}: must be from 0 up to (not including) 1",
                c.straight_spread
            ));
        }
        let mut total_weight = 0.0;
        for n in ClassName::ALL {
            let k = c.classes.get(n);
            let id = format!("course.classes.{}", n.name());
            if !(k.weight >= 0.0 && k.weight.is_finite()) {
                bad.push(format!("{id}.weight = {}: must not be negative", k.weight));
            }
            total_weight += k.weight;
            pos(&format!("{id}.lengthMinM"), k.length_min_m, &mut bad);
            pos(&format!("{id}.lengthMaxM"), k.length_max_m, &mut bad);
            if k.length_min_m > k.length_max_m {
                bad.push(format!(
                    "{id}.lengthMinM {} is above lengthMaxM {}",
                    k.length_min_m, k.length_max_m
                ));
            }
            if k.length_max_m > 20_000.0 {
                bad.push(format!("{id}.lengthMaxM: above 20 km"));
            }
            if k.laps == 0 {
                bad.push(format!("{id}.laps: at least 1"));
            }
        }
        if total_weight <= 0.0 {
            bad.push("course.classes: every weight is zero".to_owned());
        }
        // The bands are ordered and apart, so a lap length names its class.
        let (s, m, e) = (&c.classes.sprint, &c.classes.standard, &c.classes.epic);
        if s.length_max_m >= m.length_min_m || m.length_max_m >= e.length_min_m {
            bad.push(
                "course.classes: the sprint, standard and epic bands must be in order and not overlap"
                    .to_owned(),
            );
        }
        let mix = self.mix.weights();
        if mix.iter().any(|w| !(*w >= 0.0 && w.is_finite())) || mix.iter().sum::<f64>() <= 0.0 {
            bad.push("mix: weights must not be negative and must not all be zero".to_owned());
        }
        for (id, b) in self.biomes.all() {
            let t = &b.terrain;
            for (n, v) in [
                ("reliefM", t.relief_m),
                ("wavelengthM", t.wavelength_m),
                ("maxGrade", t.max_grade),
                ("maxCurvature", t.max_curvature),
                ("blendM", t.blend_m),
            ] {
                pos(&format!("biomes.{id}.terrain.{n}"), v, &mut bad);
            }
            if t.ground_relief_m < 0.0 || !t.ground_relief_m.is_finite() {
                bad.push(format!(
                    "biomes.{id}.terrain.groundReliefM: must not be negative"
                ));
            }
            if t.max_grade > 0.5 {
                bad.push(format!("biomes.{id}.terrain.maxGrade: above 0.5 (a wall)"));
            }
            t.landforms
                .check(&format!("biomes.{id}.terrain.landforms"), &mut bad);
            if !(0..=4500).contains(&t.max_bank_cdeg) {
                bad.push(format!("biomes.{id}.terrain.maxBankCdeg: outside 0..4500"));
            }
            let f = &b.features;
            for (n, v) in [
                ("jump", f.jump),
                ("crest", f.crest),
                ("whoops", f.whoops),
                ("creek", f.creek),
            ] {
                if v < 0.0 || !v.is_finite() {
                    bad.push(format!("biomes.{id}.features.{n}: must not be negative"));
                }
            }
        }
        if bad.is_empty() {
            Ok(())
        } else {
            Err(GeneratorError(bad))
        }
    }

    /// The class a lap of `length_m` metres belongs to: the one whose band holds it, else the nearest band.
    pub fn class_of_length(&self, length_m: f64) -> ClassName {
        let dist = |k: &LengthClass| {
            if length_m < k.length_min_m {
                k.length_min_m - length_m
            } else {
                (length_m - k.length_max_m).max(0.0)
            }
        };
        let mut best = ClassName::Standard;
        let mut best_d = f64::INFINITY;
        for n in ClassName::ALL {
            let d = dist(self.course.classes.get(n));
            if d < best_d {
                (best, best_d) = (n, d);
            }
        }
        best
    }

    /// The race's default laps for a track whose lap is `length_m` metres (the host may override).
    pub fn laps_for_length(&self, length_m: f64) -> u32 {
        self.course.classes.get(self.class_of_length(length_m)).laps
    }

    /// The biomes of the seed's track in lap order: how many by the mix weights, then which and in what order drawn
    /// uniformly, all from the seed's own `mix` stream (so nothing else's draws move).
    pub fn draw_mix(&self, seed: u64) -> Vec<Biome> {
        let mut rng = crate::seed::Rng::stream(seed, "mix");
        let w = self.mix.weights();
        let total: f64 = w.iter().sum();
        let mut pick = rng.unit() * total;
        let mut count = w.len();
        for (i, x) in w.iter().enumerate() {
            if pick < *x {
                count = i + 1;
                break;
            }
            pick -= x;
        }
        let mut pool = crate::playtest::POOL.to_vec();
        for i in 0..count {
            let j = i + (rng.next_u64() % (pool.len() - i) as u64) as usize;
            pool.swap(i, j);
        }
        pool.truncate(count);
        pool
    }

    /// The terrain numbers the generator uses for `biome`.
    pub fn terrain(&self, biome: Biome) -> TerrainParams {
        self.terrain_of(&self.biomes, biome)
    }

    /// The terrain a lap that crosses itself is built on: the unskewed biomes when a personality set them aside.
    pub fn crossing_terrain(&self, biome: Biome) -> TerrainParams {
        self.terrain_of(
            self.crossing_biomes.as_deref().unwrap_or(&self.biomes),
            biome,
        )
    }

    fn terrain_of(&self, biomes: &Biomes, biome: Biome) -> TerrainParams {
        let t = biomes.get(biome).terrain;
        TerrainParams {
            relief_m: t.relief_m,
            ground_relief_m: t.ground_relief_m,
            wavelength_m: t.wavelength_m,
            max_grade: t.max_grade,
            max_curvature: t.max_curvature,
            max_bank_cdeg: t.max_bank_cdeg,
            blend_m: t.blend_m,
            landforms: t.landforms,
        }
    }

    /// The feature mix the generator uses for `biome`.
    pub fn density(&self, biome: Biome) -> Density {
        let f = self.biomes.get(biome).features;
        Density {
            jump: f.jump,
            crest: f.crest,
            whoops: f.whoops,
            creek: f.creek,
        }
    }
}

impl MixData {
    /// The weights for one, two, three and four biomes.
    pub fn weights(&self) -> [f64; 4] {
        [
            self.one_biome,
            self.two_biomes,
            self.three_biomes,
            self.four_biomes,
        ]
    }
}

impl Biomes {
    pub fn get(&self, b: Biome) -> &BiomeTuning {
        match b {
            Biome::Greybox => &self.greybox,
            Biome::Town => &self.town,
            Biome::Rocks => &self.rocks,
            Biome::OutbackDirt => &self.outback_dirt,
            Biome::OutbackBitumen => &self.outback_bitumen,
        }
    }

    fn all(&self) -> [(&'static str, &BiomeTuning); 5] {
        [
            ("greybox", &self.greybox),
            ("town", &self.town),
            ("rocks", &self.rocks),
            ("outbackDirt", &self.outback_dirt),
            ("outbackBitumen", &self.outback_bitumen),
        ]
    }
}

impl Default for CourseData {
    fn default() -> Self {
        GeneratorData::shipped().course.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shipped_file_validates_and_matches_the_owner_rulings() {
        let d = GeneratorData::shipped();
        let c = &d.course.classes;
        assert_eq!(
            (c.sprint.weight, c.standard.weight, c.epic.weight),
            (30.0, 50.0, 20.0)
        );
        assert_eq!((c.sprint.laps, c.standard.laps, c.epic.laps), (5, 3, 2));
        assert_eq!(d.mix.weights(), [35.0, 35.0, 15.0, 15.0]);
        assert_eq!(d.class_of_length(750.0), ClassName::Sprint);
        assert_eq!(d.class_of_length(1300.0), ClassName::Standard);
        assert_eq!(d.class_of_length(2400.0), ClassName::Epic);
        assert_eq!(d.laps_for_length(940.0), 5);
    }

    #[test]
    fn a_change_applies_whole_or_not_at_all() {
        let d = GeneratorData::shipped();
        let ok = d
            .with_fields(&[
                ("course.classes.standard.lengthMinM".into(), "1100".into()),
                ("biomes.town.terrain.reliefM".into(), "9.5".into()),
                ("mix.twoBiomes".into(), "10".into()),
            ])
            .unwrap();
        assert_eq!(ok.course.classes.standard.length_min_m, 1100.0);
        assert_eq!(ok.biomes.town.terrain.relief_m, 9.5);
        assert_eq!(ok.mix.two_biomes, 10.0);
        for (path, raw) in [
            ("course.classes.standard.lengthMinM", "5000"),
            ("course.classes.standard.lengthMinM", "-1"),
            ("course.classes.standard.lengthMinM", "700"),
            ("course.classes.standard.laps", "0"),
            ("course.classes.sprint.lengthMaxM", "\"long\""),
            ("course.nope", "1"),
            ("course", "1"),
            ("version", "2"),
            ("mix.oneBiome", "-3"),
            ("biomes.rocks.terrain.maxGrade", "0.9"),
            ("biomes.rocks.features.jump", "-1"),
            ("course.presets.twisty.hairpinProbability", "1.2"),
            ("course.presets.flowing.chicanesPerKm", "-1"),
            ("course.presets.speedway.bendSpacingScale", "0"),
            ("jumps.minRampSlope", "0.1"),
            ("jumps.maxRampSlope", "0.3"),
            ("jumps.roadWide.share", "1.5"),
            ("jumps.roadWide.maxRampSlope", "0.4"),
        ] {
            let e = d.with_fields(&[(path.into(), raw.into())]);
            assert!(e.is_err(), "{path}={raw} should be refused");
        }
        assert!(
            d.with_fields(
                &PresetName::ALL
                    .into_iter()
                    .map(|n| (format!("course.presets.{}.weight", n.name()), "0".into()))
                    .collect::<Vec<_>>()
            )
            .is_err()
        );
    }

    #[test]
    fn the_validator_names_each_problem() {
        let mut d = GeneratorData::shipped().clone();
        d.course.straight_spread = 1.5;
        d.biomes.town.features.creek = -2.0;
        let GeneratorError(lines) = d.validate().unwrap_err();
        assert_eq!(lines.len(), 2, "{lines:?}");
        assert!(GeneratorData::from_json("{}").is_err());
    }
}
