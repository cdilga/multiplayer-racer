//! The steer stick's response to speed (br-654o.3.6). Data in `assets/profiles/steer.json`, checked by
//! [`StickSpeed::parse`].
//!
//! A hand's stick is a share of the turn the car has at its speed ([`crate::vehicle::arcade::Arcade::grip_yaw`]). That
//! turn fades with speed, so a plain share made half a thumb a small turn flat out. Here the share the stick asks for
//! depends on speed: the stick itself up to `fromMps`, then moving toward the `fast` curve (calm near centre, quick
//! through the middle, gentle to the rim), which it is from `fullMps` up. Full stick is the full turn at every speed.
//!
//! One copy for every hand: the phone's stick, a pad, a keyboard and the scripted thumbs all reach the sim as a stick
//! and go through this. The autopilot's stick does not (`Arcade::pursuit_yaw`). The slide rules read the stick itself,
//! not its share, so what starts, holds and catches a slide is unchanged.
//!
//! Straight lines between points and nothing but `+ − × ÷`, so it replays bit for bit, and under `fromMps` the share
//! is the stick exactly.

use serde::Deserialize;
use std::sync::OnceLock;

pub const STEER_JSON: &str = include_str!("../../../assets/profiles/steer.json");

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StickSpeed {
    pub version: u32,
    #[serde(default)]
    pub what: String,
    #[serde(default)]
    pub why: String,
    /// Up to this speed (m/s) the stick is the share of the turn.
    pub from_mps: f32,
    /// From this speed (m/s) the response is `fast`.
    pub full_mps: f32,
    /// The response at speed: `[stick, share of the turn]` points between (0, 0) and (1, 1).
    pub fast: Vec<[f32; 2]>,
}

impl StickSpeed {
    pub fn parse(json: &str) -> Result<Self, String> {
        let t: Self = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if !(t.from_mps > 0.0 && t.full_mps > t.from_mps) {
            return Err("steer: 0 < fromMps < fullMps".into());
        }
        let mut last = [0.0f32, 0.0];
        for p in t.fast.iter().chain(std::iter::once(&[1.0, 1.0])) {
            // Rising on both axes (every bit of stick adds turn, and the curve can be read backwards), and never under
            // the plain share: speed only ever quickens the stick.
            if !(p[0] > last[0] && p[1] > last[1] && p[1] >= p[0] && p[0] <= 1.0) {
                return Err(format!("steer: fast point {p:?} after {last:?}"));
            }
            last = *p;
        }
        Ok(t)
    }

    /// How much of `fast` the response has at `speed` m/s, 0..1.
    pub fn weight(&self, speed: f32) -> f32 {
        ((speed.abs() - self.from_mps) / (self.full_mps - self.from_mps)).clamp(0.0, 1.0)
    }

    /// The response's points at weight `w`, from (0, 0) to (1, 1).
    fn points(&self, w: f32) -> impl Iterator<Item = [f32; 2]> + '_ {
        std::iter::once([0.0, 0.0])
            .chain(
                self.fast
                    .iter()
                    .map(move |p| [p[0], p[0] + w * (p[1] - p[0])]),
            )
            .chain(std::iter::once([1.0, 1.0]))
    }

    /// The share of the car's turn (−1..1) a hand's `stick` (−1..1) asks for at `speed` m/s.
    pub fn share(&self, stick: f32, speed: f32) -> f32 {
        let w = self.weight(speed);
        if w <= 0.0 {
            return stick;
        }
        let s = stick.abs().min(1.0);
        let mut a = [0.0f32, 0.0];
        for b in self.points(w).skip(1) {
            if s <= b[0] {
                let y = a[1] + (s - a[0]) * (b[1] - a[1]) / (b[0] - a[0]);
                return if stick < 0.0 { -y } else { y };
            }
            a = b;
        }
        if stick < 0.0 { -1.0 } else { 1.0 }
    }

    /// The stick (−1..1) that asks for `share` of the turn at `speed` m/s: [`StickSpeed::share`] read backwards, for a
    /// pursuit that drives through a hand's stick (the assists' pull to the line, a scripted hand).
    pub fn stick(&self, share: f32, speed: f32) -> f32 {
        let w = self.weight(speed);
        if w <= 0.0 {
            return share;
        }
        let y = share.abs().min(1.0);
        let mut a = [0.0f32, 0.0];
        for b in self.points(w).skip(1) {
            if y <= b[1] {
                let s = a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
                return if share < 0.0 { -s } else { s };
            }
            a = b;
        }
        if share < 0.0 { -1.0 } else { 1.0 }
    }
}

static TABLE: OnceLock<StickSpeed> = OnceLock::new();

/// The response every hand's stick goes through: the built-in one (`assets/profiles/steer.json`) unless a tool
/// installed another first.
pub fn table() -> &'static StickSpeed {
    TABLE.get_or_init(|| StickSpeed::parse(STEER_JSON).expect("assets/profiles/steer.json"))
}

/// Uses `t` for this process in place of the built-in response, for a tool measuring a candidate (`jj feel` with
/// `JJ_STEER_JSON`). It has to come before anything reads [`table`]; false if something already has.
pub fn install(t: StickSpeed) -> bool {
    TABLE.set(t).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_stick_is_its_share_at_low_speed_and_full_stick_is_the_full_turn_at_any() {
        let t = table();
        for i in -20..=20 {
            let s = i as f32 / 20.0;
            assert_eq!(t.share(s, t.from_mps), s, "exactly the stick at {s}");
            assert_eq!(t.stick(s, 10.0), s);
        }
        for v in [0.0, 30.0, 46.0, 70.0] {
            assert_eq!(t.share(1.0, v), 1.0);
            assert_eq!(t.share(-1.0, v), -1.0);
            assert_eq!(t.share(0.0, v), 0.0);
        }
    }

    #[test]
    fn at_speed_the_middle_is_quicker_the_centre_calm_and_every_tenth_adds_turn() {
        let t = table();
        for v in [30.0, 40.0, t.full_mps, 65.0] {
            let mut last = 0.0;
            for i in 1..=100 {
                let s = i as f32 / 100.0;
                let y = t.share(s, v);
                assert!(y > last, "rising at {s}, {v} m/s");
                assert!(
                    y >= s - 1e-6,
                    "never slower than the plain share at {s}, {v} m/s"
                );
                assert!(
                    (t.stick(y, v) - s).abs() < 1e-4,
                    "read backwards at {s}, {v} m/s"
                );
                assert!((t.share(-s, v) + y).abs() < 1e-6, "the same both ways");
                last = y;
            }
        }
        // Half a phone thumb is 0.39 of the stick; four fifths of its travel is 0.745 (stick.json gentle).
        let top = t.full_mps;
        assert!(
            t.share(0.39, top) >= 0.69,
            "half a thumb is the turn it was before 15 Dec"
        );
        assert!(
            t.share(0.745, top) < 0.9,
            "nine tenths of the turn not before 0.8 of the thumb"
        );
        assert!(
            t.share(0.05, top) <= 0.05 + 1e-6,
            "a resting thumb is as calm as it was"
        );
        // Speed quickens it steadily.
        assert!(t.share(0.39, 30.0) < t.share(0.39, 40.0));
        assert!(t.share(0.39, 40.0) < t.share(0.39, top));
        assert_eq!(t.share(0.39, top), t.share(0.39, 70.0));
    }

    #[test]
    fn a_curve_that_falls_or_slows_the_stick_is_refused() {
        let with = |fast: &str| {
            StickSpeed::parse(&format!(
                r#"{{"version":1,"fromMps":25,"fullMps":46,"fast":{fast}}}"#
            ))
        };
        assert!(with("[[0.1,0.1],[0.4,0.7]]").is_ok());
        assert!(with("[[0.4,0.7],[0.3,0.8]]").is_err());
        assert!(with("[[0.4,0.7],[0.6,0.7]]").is_err());
        assert!(with("[[0.4,0.3]]").is_err());
        assert!(StickSpeed::parse(r#"{"version":1,"fromMps":46,"fullMps":25,"fast":[]}"#).is_err());
    }
}
