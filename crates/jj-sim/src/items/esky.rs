//! The esky: a heavy box dropped behind the car as dynamic debris. It stays on the road for the round (debris persists).

/// Half extents of the box, m.
pub const HALF: [f32; 3] = [0.55, 0.38, 0.4];
/// Density, kg/m^3: about 170 kg, heavy enough to wreck a bumper and knock a car about. At 800 (535 kg, not the 280 kg
/// this once said) a car meeting it square at racing speed climbed it and was thrown 3 m into the air (br-8h3u.8,
/// crates/jj-sim/tests/item_contact.rs); at this weight the car shoves it aside, slowed and nudged.
pub const DENSITY: f32 = 250.0;
/// Dropped this far behind the rear bumper, m.
pub const BEHIND_M: f32 = 1.2;
/// Thrown backwards at this speed relative to the car, m/s.
pub const TOSS_MPS: f32 = 6.0;
/// br-654o.1: the rival that springs it (the first to meet it) loses this share of its speed; a sanga'd one
/// `SANGA_SCALE` of that. The box alone was shoved aside for 0.1 s (docs/evidence/br-654o.1/before.md).
/// br-654o.1.1: 0.4 (at most 10 m/s) -> 0.65 with no cap. A Cruz gets 10 m/s back in a second, so the capped slow cost
/// 0.12 s on a straight (scenarios/items/one-hit-esky.json) and the esky was a dead item (0.13 s a use). It may not spin
/// the car (below), so what it costs is speed: two thirds of it, the thud of a full esky.
pub const SLOW_SHARE: f32 = 0.65;
pub const SANGA_SCALE: f32 = 0.2;
/// ... and is knocked off line with this yaw kick, rad/s. Speed alone is back in a second: taking 8 m/s off a car cost
/// it 0.17 s in the pack report; what costs time is having to catch the car. No more than this: a car driving into an
/// item is never set spinning past 3 rad/s (owner 2026-10-24, crates/jj-sim/tests/item_contact.rs), and 5.5 broke that.
/// br-654o.1.1: 2.0 -> 1.5, a wobble: the arcade controller turns a kicked car's travel with its nose
/// (`items::spin_out`), so the kick is a swerve at full speed, not a cost.
pub const SPIN_RAD_S: f32 = 1.5;
/// The snapshot's debris kind word for an esky.
pub const SNAPSHOT_KIND: u32 = 10;
