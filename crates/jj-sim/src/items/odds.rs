//! What an item box gives (br-654o.1, R134): `assets/items/odds.json`, validated by `jj_contracts::item`. A race's draw
//! depends on where the car taking the box is among the cars still racing; a derby has one table.

use jj_contracts::item::{Mode, Weights};
use jj_types::items::ItemId;

use super::Cards;

const N: usize = ItemId::ALL.len();
/// The position bands, front to back.
pub const BANDS: [&str; 3] = ["front", "middle", "back"];

/// Each table's weights in [`ItemId::ALL`]'s order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Odds {
    pub version: u32,
    race: [[u32; N]; 3],
    derby: [u32; N],
    strong: [bool; N],
}

/// A car's band (0 front, 1 middle, 2 back) at `rank` (0 the leader) of `racing` cars still racing: thirds by rank, the
/// leader always front and the last car always back; a car racing alone is middle.
pub fn band(rank: usize, racing: usize) -> usize {
    if racing < 2 {
        1
    } else if rank == 0 {
        0
    } else if rank + 1 >= racing {
        2
    } else {
        (rank * 3 / racing).min(2)
    }
}

impl Odds {
    /// The shipped table, checked against the shipped cards.
    pub fn shipped() -> Result<Self, Vec<String>> {
        Self::parse(
            include_bytes!("../../../../assets/items/odds.json"),
            &Cards::shipped()?,
        )
    }

    /// A validated table; an item with a weight in a mode's table must be one its card lets that mode pick up.
    pub fn parse(bytes: &[u8], cards: &Cards) -> Result<Self, Vec<String>> {
        let ids: Vec<&str> = ItemId::ALL.iter().map(|i| i.id()).collect();
        let odds = jj_contracts::item::parse_odds(bytes, &ids)?;
        let row = |w: &Weights| ItemId::ALL.map(|i| w.get(i.id()).copied().unwrap_or(0));
        let out = Self {
            version: odds.version,
            race: [
                row(&odds.race.front),
                row(&odds.race.middle),
                row(&odds.race.back),
            ],
            derby: row(&odds.derby),
            strong: ItemId::ALL.map(|i| odds.strong.iter().any(|s| s == i.id())),
        };
        let mut problems = Vec::new();
        for (mode, tables) in [(Mode::Race, &out.race[..]), (Mode::Derby, &[out.derby][..])] {
            for item in ItemId::ALL {
                if tables.iter().any(|t| t[item.index()] > 0)
                    && !cards.get(item).pickup_compatibility.contains(&mode)
                {
                    problems.push(format!(
                        "{}: its card isn't picked up in this mode",
                        item.id()
                    ));
                }
            }
        }
        if problems.is_empty() {
            Ok(out)
        } else {
            Err(problems)
        }
    }

    /// A race band's weights (0 front, 1 middle, 2 back).
    pub fn race(&self, band: usize) -> &[u32; N] {
        &self.race[band.min(2)]
    }

    pub fn derby(&self) -> &[u32; N] {
        &self.derby
    }

    /// Whether `item` is one of the catch-up items.
    pub fn is_strong(&self, item: ItemId) -> bool {
        self.strong[item.index()]
    }

    /// The item `roll` picks from `weights` (a validated table has a positive total).
    pub fn pick(weights: &[u32; N], roll: u64) -> ItemId {
        let total: u64 = weights.iter().map(|&w| u64::from(w)).sum();
        let mut at = roll % total.max(1);
        for (item, &w) in ItemId::ALL.iter().zip(weights) {
            if at < u64::from(w) {
                return *item;
            }
            at -= u64::from(w);
        }
        ItemId::ALL[0]
    }
}
