# Handoff: br-nfs9, a seat never heard from is silent since its welcome (WildPond, 2026-12-17)

Branch `main`. Fix commit **2aa83130**, handed off `batch_pending` with `scripts/beads/close.sh`. Not promoted.

## What changed

- `crates/jj-wasm-host/src/host.rs`: `SeatInput::unheard_since_ms` is set to the welcome's sim ms. The dropout rule
  reads `age.or_else(|| now - unheard_since_ms)`, so a phone whose link dies before its first sample goes to the
  autopilot DROPOUT_MS (2 s) after the welcome. It used to wait for `PeerGone`, about 30 s. Any sample clears the flag,
  car or not: wire records through `seats.seat_at` (before `input_seat`'s has-car filter) and host pad or key samples
  before their has-car filter. Handback is unchanged: a stick at rest doesn't take the car back, a pushed stick does.
- `host/round.rs` `reset_world`: the flag is rebased to 0. Every Countdown or Lobby builds a new `Sim` whose clock starts at 0.
- Bots have no seat, so the rule never sees them. A host pad sends every poll once claimed, so it is heard in the
  Lobby and keeps its car through the countdown. Real phones start their 20 Hz refresh at the welcome
  (`web/controller/src/app/session.ts` poll), so nothing changes for people.

## Tests

- New: `a_seat_welcomed_and_never_heard_from_goes_to_the_autopilot_dropout_ms_after_its_welcome` (AC1, plus a slow
  phone whose first sample comes at 1.5 s and keeps its car) and
  `seats_that_send_keep_their_cars_through_the_countdown_and_a_never_heard_phone_is_on_the_autopilot_by_go`
  (late phone, drawer-joined host pad, dead phone, bot).
- Replaced: `a_seat_that_never_sent_a_sample_goes_to_the_autopilot_once_its_peer_is_gone`. It asserted the old rule
  (no handover until PeerGone).
- The five tests that model present players with silent phones now send `tests::neutral_refresh` every 6 ticks. They
  are `practice::racing_room`, `finishing_the_race_on_demand…`, `a_race_tells_the_tile…`,
  `the_first_driven_seat…` and `a_derby_seat_nobody_touched…`. No expected value changed.
- Checked: `cargo test -p jj-wasm-host` through rch, plain 101 and `--features testing` 108, all passing; clippy
  `-D warnings` and fmt clean.
- Checked on eris (SwiftShader, fresh WASM, `taskset -c 0-5`): the 37 journey files that seat synthetic controllers.
  At concurrency 3, 89 passed. wheel, fl19-takedown and g06-derby failed only under that load: solo they pass at both
  the parent (edfe7bf1) and 2aa83130. The lap-lines fork test fails at the parent too (br-fahy). The c12 Firefox test
  needs Xvfb, which eris doesn't have. c13-one-join passed 13 of 13 in the batch and 3 of 3 solo.

## Open

- **br-c40o** (P3, filed): `SourceState`'s last-sample time and `unplugged_since_ms` are old-world sim ms after a
  Countdown, so they read as age 0 until the new clock passes them. A phone that went quiet in the Lobby, or a pad
  unplugged there, isn't handed to the autopilot on the grid; only the idle rule or PeerGone takes it.
- The test surface's fakes (`__jjTest.join`) send only while `drive` is set. A journey that seats a fake, never drives
  it and runs over 2 s now sees its car on the autopilot. None of the 37 files failed for that reason. A new journey
  that needs an idle player should drive `[0, 0]` through `untilFact`.
- Trap noted in `docs/learnings/controllers.md` ("Silence from the welcome").

## Tree

Uncommitted and not mine, left alone: `docs/evidence/P1-A04*`, `docs/evidence/P1-V02/*`,
`docs/evidence/P1-M-presets/workspace-matrix.txt`. Nothing is left running. The eris scratch in `/tmp/nfs9-*` is removed.
