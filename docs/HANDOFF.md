# Handoff: br-654o.1.2.1 weapons seen landing in live rooms, race-clarity beads, MistyHill, 2026-12-14

Branch `main`. One push at the end of the session (commits 7bc32b23 to the handoff commit). br-654o.1.2.1 is handed off
`batch_pending`. Evidence: `docs/evidence/br-654o.1.2.1/` (self-review, 30 stills, `summary-full.json`).

## What works and how it was checked

- **A capture that works: `web/tests/journeys/live-room-capture.mjs`** (documented in the jammers-ui skill and
  `docs/learnings/ui.md`). Real rooms in real time (TV 1920x1080, nine bots from the Host menu, three phones through the
  Join page); it stills each fact the room's own surfaces report and pauses the sim and the host page's clock only while
  a still is taken. Options: rounds and seeds, `JJ_LIVE_SKIP` (kinds not to still), `JJ_LIVE_HOST_QUERY` (`&look=on`),
  `JJ_BASE_URL` (a published preview). Runs on eris: three two-lap races (track seeds 4, 28, 29) and a derby, 417 stills,
  0 page errors; then a route-only run and two short runs with the look on.
- **Weapons seen** (self-review has the table): all eight race items used; boomerang, thong, pie, magpie, bunger and
  esky landing, on the TV tile or in the phone's own words; the roo bar in the derby. Hit callouts and phone toasts read
  well. "SHIELDED FOR 3 S" on the TV and "shielded for 3 s" on the phone were seen.
- **A refused hit is now an event**: the sim's item ledger records a weapon that reaches a car inside its shield (once
  per use and car, not hashed), the host sends `ItemShielded`, the TV pops "NO HIT · #n SHIELDED" over the thrower.
  rch: host test `a_weapon_use_and_its_hit_reach_the_tv_and_both_phones` (a second thong at a shielded car), `cargo test
  -p jj-sim -p jj-fixture`, clippy `-p jj-sim -p jj-wasm-host -p jj-fixture -p jj-protocol --all-targets`; web `tsc`.
- **The shield's ring** was invisible on eris until the look was switched on (a software renderer draws no particles).
  It is now larger and bluer than fd910701's and was seen once at its committed size, reading as a ring of bubbles
  (`shield-ring-final-look-on-tile.jpg`); on a second car in the same run it was not clear. Not seen on a GPU.
- **rust-lint**: the four yanked crates are updated in `Cargo.lock` (serde 1.0.230, pin-project-lite 0.2.19).

## What is left

- **Preview**: the newest published preview is still `v02-b87cb9a2` (smoke passed). Nothing after it was published: the
  image job of run 30173 (fd910701) died on `rustc` SIGSEGV and 30182/30185 were cancelled by pushes. This session's push
  starts the next batch; whoever picks up checks that its image built and its preview's smoke passed
  (`docs/evidence/owner-2026-12-14/README.md` says which rows need a newer preview).
- **Not seen** (self-review, Not covered): "NO HIT" over a thrower in a picture; the tinnie on a TV tile with the look
  on; a race bunger on the TV; anything on a GPU or a real phone.
- **Race clarity, filed under br-654o.2 with pictures, none fixed**: .2.1 start says nothing (P0), .2.2 phone at finish
  and results (P0), .2.3 fork unreadable (P0), .2.4 no final-lap callout, .2.5 no callout for a place won or lost and
  no gap, .2.6 missed gate has no direction, .2.7 race results on the TV. br-654o.2 has a comment mapping these to its
  acceptance lines.
- **Weapon presentation, filed under br-654o.1.2**: .2 the first-drive card covers hit callouts, .3 callouts pile up
  and are cut at tile edges, .4 derby header clipped and cars stacked at the start.
- The derby had 75 refused hits in 75 s among twelve cars: "NO HIT" may be too frequent there; look before the couch.

## Found on the way

- Track seed 4 (session seed 3): none of the three phone cars finished two laps in 423 s of race time. Not investigated.
- Track seed 29 (session seed 28): that round was spoiled by the capture, not the track (the host handed the phone cars
  back 13 s in and they ran at full throttle unsteered). The script now re-asks for the autopilot every tick; not rerun.
- A software renderer shows the plain look with no particle effects, so every still any agent takes on eris without
  `&look=on` is missing sparks, flames and rings. `JJ_CHROMIUM_GPU=1` outside the CI container never reaches the Lobby.
- CI run 30173 read at 05:24Z (`docs/learnings/ci.md`, last section): image SIGSEGV, rust-lint yanked crates (fixed),
  a corrupt pack in browser (9)'s checkout on truenas-ci, triton-ci slots still slow with the gate working. No repair
  bead was claimed here (`pickup.py --claim` said `running`).

## State

- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- eris: `~/Work/runs/mh1` and `mh2` (snapshots, a target dir, stills; about 3 GiB) and `/tmp/mh-scan` can be deleted;
  the shell guard refused my deletes. Nothing running. Agent Mail identity MistyHill; no reservations held.
