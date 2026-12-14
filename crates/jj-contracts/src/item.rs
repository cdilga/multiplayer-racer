//! The shared item card contract (P1-W01). Physical effects belong to the individual item implementations.

use serde::{Deserialize, Serialize};

pub const ITEM: &str = "jj.item.v1";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Class {
    Projectile,
    Buff,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Activation {
    SectorEntry,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Direction {
    ForwardRear,
    SelfUse,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Cleanup {
    NaturalExpiryOrRoundEnd,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Mode {
    Race,
    Derby,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Timing {
    pub arming_ms: u32,
    pub cooldown_ms: u32,
    /// Projectiles expire naturally; their causal owner survives a respawn.
    pub lifetime_ms: Option<u32>,
    /// Buffs change authority for a bounded time and never add a second hidden multiplier.
    pub duration_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Presentation {
    pub vfx: String,
    pub sfx: String,
    pub comic: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub item: String,
    pub id: String,
    pub version: u32,
    pub class: Class,
    pub activation: Activation,
    pub direction: Direction,
    pub uses: u32,
    pub offensive: bool,
    pub timing: Timing,
    pub cleanup: Cleanup,
    pub pickup_compatibility: Vec<Mode>,
    pub counterplay: Vec<String>,
    pub presentation: Presentation,
    pub rationale: String,
}

/// Parse and validate at the boundary: a partially valid card never enters the item pool.
pub fn parse(bytes: &[u8]) -> Result<Card, Vec<String>> {
    let card: Card = serde_json::from_slice(bytes).map_err(|e| vec![e.to_string()])?;
    let problems = validate(&card);
    if problems.is_empty() {
        Ok(card)
    } else {
        Err(problems)
    }
}

pub fn validate(card: &Card) -> Vec<String> {
    let mut problems = Vec::new();
    if card.item != ITEM {
        problems.push(format!("item: expected {ITEM}"));
    }
    if card.version != 1 {
        problems.push("version: unsupported item card version".into());
    }
    if card.id.is_empty()
        || !card
            .id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        problems.push("id: use a nonempty lower-case item id".into());
    }
    if card.uses == 0 {
        problems.push("uses: must be positive".into());
    }
    if card.pickup_compatibility.is_empty() {
        problems.push("pickup_compatibility: name at least one round mode".into());
    }
    if card.counterplay.is_empty() || card.counterplay.iter().any(|s| s.trim().is_empty()) {
        problems.push("counterplay: name how another player can respond".into());
    }
    for (field, value) in [
        ("presentation.vfx", &card.presentation.vfx),
        ("presentation.sfx", &card.presentation.sfx),
        ("presentation.comic", &card.presentation.comic),
        ("rationale", &card.rationale),
    ] {
        if value.trim().is_empty() {
            problems.push(format!("{field}: must not be blank"));
        }
    }
    match card.class {
        Class::Projectile => {
            if card.direction != Direction::ForwardRear || !card.offensive {
                problems
                    .push("class: a projectile is offensive and fires forward or rearward".into());
            }
            if card
                .timing
                .lifetime_ms
                .is_none_or(|ms| ms == 0 || ms <= card.timing.arming_ms)
                || card.timing.duration_ms.is_some()
            {
                problems.push("timing: a projectile needs a positive lifetime beyond arming, and no buff duration".into());
            }
        }
        Class::Buff => {
            if card.direction != Direction::SelfUse || card.offensive {
                problems.push(
                    "class: a buff is non-offensive and self-use in either vertical direction"
                        .into(),
                );
            }
            if card
                .timing
                .duration_ms
                .is_none_or(|ms| ms == 0 || ms <= card.timing.arming_ms)
                || card.timing.lifetime_ms.is_some()
            {
                problems.push("timing: a buff needs a positive duration beyond arming, and no projectile lifetime".into());
            }
        }
    }
    problems
}

/// The item draw odds contract (br-654o.1, R134): what a box gives, by where the car taking it is in the race.
pub const ODDS: &str = "jj.item-odds.v1";
/// A front-band table gives at most this share of its weight to the strong items, and a back-band table at least
/// [`ODDS_BACK_STRONG_MIN`]: the leader draws light and defensive items, the back of the pack the catch-up ones.
pub const ODDS_FRONT_STRONG_MAX: f64 = 0.2;
pub const ODDS_BACK_STRONG_MIN: f64 = 0.6;

/// Weights by item id. Every registered item is listed in every table; a weight of 0 keeps it out of that table.
pub type Weights = std::collections::BTreeMap<String, u32>;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RaceOdds {
    pub front: Weights,
    pub middle: Weights,
    pub back: Weights,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Odds {
    pub odds: String,
    pub version: u32,
    pub what: String,
    /// The catch-up items: the back of the pack draws mostly these, the front hardly any.
    pub strong: Vec<String>,
    /// A race's tables by position band: thirds of the cars still racing (the leader is always front, the last car back).
    pub race: RaceOdds,
    /// A derby's one table: there is no race position in the bowl.
    pub derby: Weights,
}

/// Parse and validate at the boundary, against the registered item ids.
pub fn parse_odds(bytes: &[u8], ids: &[&str]) -> Result<Odds, Vec<String>> {
    let odds: Odds = serde_json::from_slice(bytes).map_err(|e| vec![e.to_string()])?;
    let problems = validate_odds(&odds, ids);
    if problems.is_empty() {
        Ok(odds)
    } else {
        Err(problems)
    }
}

pub fn validate_odds(odds: &Odds, ids: &[&str]) -> Vec<String> {
    let mut problems = Vec::new();
    if odds.odds != ODDS {
        problems.push(format!("odds: expected {ODDS}"));
    }
    if odds.version == 0 {
        problems.push("version: must be positive".into());
    }
    if odds.what.trim().is_empty() {
        problems.push("what: must not be blank".into());
    }
    if odds.strong.is_empty() || odds.strong.iter().any(|s| !ids.contains(&s.as_str())) {
        problems
            .push("strong: name at least one registered item, and only registered items".into());
    }
    let strong_share = |w: &Weights| {
        let total: u64 = w.values().map(|&v| u64::from(v)).sum();
        let strong: u64 = w
            .iter()
            .filter(|(id, _)| odds.strong.contains(id))
            .map(|(_, &v)| u64::from(v))
            .sum();
        if total == 0 {
            0.0
        } else {
            strong as f64 / total as f64
        }
    };
    for (name, w) in [
        ("race.front", &odds.race.front),
        ("race.middle", &odds.race.middle),
        ("race.back", &odds.race.back),
        ("derby", &odds.derby),
    ] {
        if w.len() != ids.len() || ids.iter().any(|id| !w.contains_key(*id)) {
            problems.push(format!(
                "{name}: list every registered item exactly once (0 keeps one out)"
            ));
        }
        if w.values().all(|&v| v == 0) {
            problems.push(format!("{name}: at least one item needs a weight"));
        }
    }
    if strong_share(&odds.race.front) > ODDS_FRONT_STRONG_MAX {
        problems.push(format!(
            "race.front: the leader draws light items (strong share at most {ODDS_FRONT_STRONG_MAX})"
        ));
    }
    if strong_share(&odds.race.back) < ODDS_BACK_STRONG_MIN {
        problems.push(format!(
            "race.back: the back of the pack draws the catch-up items (strong share at least {ODDS_BACK_STRONG_MIN})"
        ));
    }
    if strong_share(&odds.race.middle) < strong_share(&odds.race.front)
        || strong_share(&odds.race.middle) > strong_share(&odds.race.back)
    {
        problems
            .push("race.middle: its strong share sits between the front's and the back's".into());
    }
    problems
}
