//! Track personalities (br-pz5a.5; owner 2026-12-05: "the rng seeded track generation has a very static similar feel
//! ... More rnd variation in track gen! Better tracks! More z axis variance, and more focus on crashes").
//!
//! Every seed draws one personality (`personalities` in `assets/profiles/generator.json`, by weight, from its own
//! `personality` stream so no other draw moves), and it skews the generator data before the track is prepared: the
//! landscape's relief and grade (the z axis), the course families' weights, the small features' mix, the forks, cuts and
//! loop-overs, the loops a lap takes and the crashables' density. Each is a multiplier on the shipped value (1 leaves it
//! alone), so a personality never sets a count and the validator's limits still hold: a skewed value is clamped to the
//! data validator's own range. No personalities in the document (an older tuning export) leaves the data as it is.

use serde::{Deserialize, Serialize};

use crate::seed::Rng;
use crate::tuning::{GeneratorData, PresetName};

/// The steepest grade a personality may give any biome's road (rise over run): the roster's climb on the bank's bots.
pub const MAX_GRADE: f64 = 0.24;

fn one() -> f64 {
    1.0
}

/// One personality: a weight and its multipliers (all 1 by default).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Personality {
    pub weight: f64,
    /// × every biome's swell relief, landform heights and climbs.
    #[serde(default = "one")]
    pub relief: f64,
    /// × every biome's grade limit (at most [`MAX_GRADE`]).
    #[serde(default = "one")]
    pub grade: f64,
    /// × every biome's road ride-up (`landforms.fill`, at most 1: over the hills rather than through them).
    #[serde(default = "one")]
    pub fill: f64,
    /// × every biome's swell wavelength (under 1: hills come closer together).
    #[serde(default = "one")]
    pub wavelength: f64,
    /// × each small feature's density.
    #[serde(default = "one")]
    pub jumps: f64,
    #[serde(default = "one")]
    pub crests: f64,
    #[serde(default = "one")]
    pub whoops: f64,
    #[serde(default = "one")]
    pub creeks: f64,
    /// × each course family's weight.
    #[serde(default = "one")]
    pub twisty: f64,
    #[serde(default = "one")]
    pub flowing: f64,
    #[serde(default = "one")]
    pub speedway: f64,
    #[serde(default = "one")]
    pub figure_eight: f64,
    /// × the course's corners per kilometre (its bend spacing divided by it) and × every family's chicanes per kilometre.
    #[serde(default = "one")]
    pub corners: f64,
    #[serde(default = "one")]
    pub chicanes: f64,
    /// × the course's set-piece beat straights per kilometre, and × their length (the long straights every set piece and
    /// loop is laid on: more of them, longer, give a lap more of both).
    #[serde(default = "one")]
    pub beats: f64,
    #[serde(default = "one")]
    pub beat_length: f64,
    /// × the forks' and the cuts' densities.
    #[serde(default = "one")]
    pub forks: f64,
    #[serde(default = "one")]
    pub cuts: f64,
    /// × the loop-overs' density and share.
    #[serde(default = "one")]
    pub crossovers: f64,
    /// × the loops a lap takes (rounded).
    #[serde(default = "one")]
    pub loops: f64,
    /// × every biome's flow beats (level stretches where jumps fit).
    #[serde(default = "one")]
    pub flow: f64,
    /// × the set pieces' extra density.
    #[serde(default = "one")]
    pub set_pieces: f64,
    /// × every crashable density.
    #[serde(default = "one")]
    pub crashables: f64,
}

impl Personality {
    pub fn problems(&self, name: &str) -> Vec<String> {
        let mut bad = Vec::new();
        if !(self.weight >= 0.0 && self.weight.is_finite()) {
            bad.push(format!("personalities.{name}.weight: must not be negative"));
        }
        for (k, v) in [
            ("relief", self.relief),
            ("grade", self.grade),
            ("wavelength", self.wavelength),
            ("fill", self.fill),
            ("jumps", self.jumps),
            ("crests", self.crests),
            ("whoops", self.whoops),
            ("creeks", self.creeks),
            ("twisty", self.twisty),
            ("flowing", self.flowing),
            ("speedway", self.speedway),
            ("figureEight", self.figure_eight),
            ("corners", self.corners),
            ("chicanes", self.chicanes),
            ("beats", self.beats),
            ("beatLength", self.beat_length),
            ("forks", self.forks),
            ("cuts", self.cuts),
            ("crossovers", self.crossovers),
            ("loops", self.loops),
            ("flow", self.flow),
            ("setPieces", self.set_pieces),
            ("crashables", self.crashables),
        ] {
            if !((0.0..=10.0).contains(&v) && v.is_finite()) {
                bad.push(format!("personalities.{name}.{k}: 0..=10"));
            }
        }
        if !(0.25..=4.0).contains(&self.corners) {
            bad.push(format!("personalities.{name}.corners: 0.25..=4"));
        }
        if !(0.5..=2.0).contains(&self.beat_length) {
            bad.push(format!("personalities.{name}.beatLength: 0.5..=2"));
        }
        if !(0.25..=4.0).contains(&self.wavelength) {
            bad.push(format!("personalities.{name}.wavelength: 0.25..=4"));
        }
        bad
    }
}

impl GeneratorData {
    /// The personality `seed` draws (its name), from the seed's own `personality` stream; None with no personalities.
    pub fn personality_of(&self, seed: u64) -> Option<(&str, &Personality)> {
        let total: f64 = self.personalities.values().map(|p| p.weight).sum();
        if total <= 0.0 {
            return None;
        }
        let mut pick = Rng::stream(seed, "personality").unit() * total;
        self.personalities
            .iter()
            .find(|(_, p)| {
                if pick < p.weight {
                    true
                } else {
                    pick -= p.weight;
                    false
                }
            })
            .or_else(|| {
                self.personalities
                    .iter()
                    .rev()
                    .find(|(_, p)| p.weight > 0.0)
            })
            .map(|(n, p)| (n.as_str(), p))
    }

    /// The data `seed` generates from: its personality's skew applied (the personalities themselves dropped, so it is
    /// applied once), and the personality's name.
    pub fn personalised(&self, seed: u64) -> (GeneratorData, Option<String>) {
        let mut d = self.clone();
        let Some((name, p)) = self.personality_of(seed) else {
            return (d, None);
        };
        let (name, p) = (name.to_string(), p.clone());
        d.personalities.clear();
        if p.relief != 1.0
            || p.grade != 1.0
            || p.fill != 1.0
            || p.wavelength != 1.0
            || p.flow != 1.0
        {
            d.crossing_biomes = Some(Box::new(self.biomes.clone()));
        }
        for b in [
            &mut d.biomes.greybox,
            &mut d.biomes.town,
            &mut d.biomes.rocks,
            &mut d.biomes.outback_dirt,
            &mut d.biomes.outback_bitumen,
        ] {
            let t = &mut b.terrain;
            t.relief_m *= p.relief;
            t.wavelength_m *= p.wavelength;
            if p.grade > 1.0 {
                t.max_grade = (t.max_grade * p.grade).min(MAX_GRADE.max(t.max_grade));
            } else {
                t.max_grade *= p.grade;
            }
            let l = &mut t.landforms;
            for f in [&mut l.domes, &mut l.ridges, &mut l.mesas] {
                f.height_m = [f.height_m[0] * p.relief, f.height_m[1] * p.relief];
            }
            l.climb_m *= p.relief;
            l.fill = (l.fill * p.fill).min(1.0);
            l.flow_per_km *= p.flow;
            let f = &mut b.features;
            f.jump *= p.jumps;
            f.crest *= p.crests;
            f.whoops *= p.whoops;
            f.creek *= p.creeks;
        }
        for (n, k) in [
            (PresetName::Twisty, p.twisty),
            (PresetName::Flowing, p.flowing),
            (PresetName::Speedway, p.speedway),
            (PresetName::FigureEight, p.figure_eight),
        ] {
            let w = d.course.presets.weight(n);
            d.course.presets.set_weight(n, w * k);
        }
        d.course.bend_spacing_m /= p.corners;
        for q in [
            &mut d.course.presets.twisty,
            &mut d.course.presets.flowing,
            &mut d.course.presets.speedway,
        ] {
            q.chicanes_per_km *= p.chicanes;
        }
        d.course.set_piece_straights_per_km *= p.beats;
        d.course.set_piece_straight_m = d.course.set_piece_straight_m.map(|m| m * p.beat_length);
        let co = &mut d.course.crossover;
        co.per_km *= p.crossovers;
        co.share = (co.share * p.crossovers).min(1.0);
        d.forks.per_km *= p.forks;
        d.forks.cut.per_km *= p.cuts;
        d.set_piece_density *= p.set_pieces;
        d.loops_per_lap = libm::round(f64::from(d.loops_per_lap) * p.loops) as u32;
        let c = &mut d.crashables;
        c.corner_share = (c.corner_share * p.crashables).min(1.0);
        c.apex_share = (c.apex_share * p.crashables).min(1.0);
        c.roadworks_per_km *= p.crashables;
        (d, Some(name))
    }
}
