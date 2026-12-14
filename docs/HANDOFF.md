# Handoff: br-654o.1 weapon balance, BlackGlacier, 2026-12-14

Branch `main`. Commits `50afe467` (`jj balance` and the before table) and `794c8e9f` (the change and the after table).
br-654o.1 stays `in_progress`: it was **not** handed off with `close.sh` (a `visual` bead needs a self-review and there
has been no browser run). What is unmet is split into br-654o.1.1 and br-654o.1.2, acceptance moved verbatim.

## What works and how it was checked

- `jj balance [--check]`: 8 bots on bank seeds 0 to 19 with items, as the host runs them; per-item and pack data to
  `balance.json` / `balance.md`. Before and after are in `docs/evidence/br-654o.1/` (README.md explains the measure).
- Item odds by race position are data (`assets/items/odds.json`), validated (`jj validate`, `jj_contracts`), applied in
  `Sim::offer_stations`; a race's box is a mystery box (snapshot kind 23), the derby has its own table.
- 3 s hit shield after any weapon hit; shoves never push a car along; pie, magpie, bunger, boomerang, esky, tinnie,
  thong retuned (reasons and numbers in the evidence README and at each constant).
- Bot packs, before to after: lead changes 3.0 to 3.9 a race, finishing spread 45 s to 33 s, last car's median gap
  31 s to 23 s (worst 104 s to 74 s), re-hits within 3 s 267 to 0, pie 8.4 s a use to 0.6, magpie lands 0.25 to 0.66.
- Checked on eris through RCH, release: `cargo test --no-fail-fast -p jj-sim -p jj-contracts -p jj-tools -p jj-fixture
  -p jj-wasm-host` all passing (includes the scenario bank), then `-p jj-tools` again after the last edit; `tsc
  --noEmit` in `web/`. **Not run:** jj-procgen's tests, any browser journey, any capture. No CI run has seen this.

## What is left

- **br-654o.1.1** (envelopes): `jj balance --check` exits 1 on three: the esky is worth 0.17 s a use (floor 0.3; it may
  not spin a car past 3 rad/s, `tests/item_contact.rs`), a magpie hit costs 3.88 s (cap 3.0; there is a cliff between
  3.5 and 5 rad/s), the fastest bot wins 8 of 20 (10; it was 7 before). The lost-control cap is measured as lag, not
  asserted on a one-hit fixture, and nothing in CI runs the check. The evidence README's "four passes" table says which
  way each knob moved the pack.
- **br-654o.1.2** (seen): the mystery box model, the TV tile's "what it does" line, the phone's draw toast second line
  and the new item wording are typechecked and unseen. Needs a real room on a preview carrying `794c8e9f`
  (`.claude/skills/jammers-ui`), a self-review, the preview published as the default, then the closes: br-654o.1,
  br-bbki.18 (AC1-AC2 delivered here; AC3 is the owner's couch note), br-ghln and br-pz5a.3 (claimed by LavenderCarp:
  ask for a handoff). None of those three was closed here.
- `docs/evidence/owner-2026-12-14/README.md` has this bead's rows; it says plainly that nothing was seen or played.

## CI

- Run 30112 (973cfeda, the previous worker's repair handoff br-oydg) finished **failed**: browser slots 2, 4, 5, 6, 7,
  8 and 9. I did not read its logs or claim the repair (out of session budget). `scripts/ci/pickup.py --claim` at the
  next boundary returns br-oydg to rework for whoever is next; this push's batch will show whether they persist.

## Found on the way

- Before any change the fastest bot won 7 of 20 pack races from the back of the grid (seeds 0 to 19, `before.json`).
- A hit that only takes speed off costs almost nothing (8 m/s: 0.17 s); a spin has a cliff (docs/learnings/sim.md).
- The tinnie pushed whatever the pedal did; at 6 s that carried a bot off the first corner (`autopilot.rs`, seed 12).
- RCH's daemon had eris marked offline while ssh reached it; `rch workers enable eris` fixed it. devbox's circuit is
  open (45,017 consecutive failures). RCH runs one job per project at a time (docs/learnings/build.md).

## State

- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `docs/evidence/P1-V02/*`,
  `docs/evidence/P1-M-presets/workspace-matrix.txt`.
- `rch exec -- cargo run` pulled a Linux `target/release/jj` onto the Mac; it is in `~/.Trash`. Nothing is running.
- Agent Mail identity BlackGlacier; no reservations held.
