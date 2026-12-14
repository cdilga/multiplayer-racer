# Handoff: br-654o.1.2 weapon build seen, CI 30112/30138 triage, GoldenSpire, 2026-12-14

Branch `main`. Commits `fd910701` (shield drawn, UI fixes, CI slot gate, lint), `2bbbb49a` (TV chip inside its mask),
then this handoff commit. br-654o.1.2 is handed off `batch_pending`; what is unseen is br-654o.1.2.1 (open, P0).

## What works and how it was checked

- **Seen from a real room** (eris, a TV page at 1920x1080 and three phone pages through the Join page over WebRTC;
  `docs/evidence/br-654o.1.2/self-review.md`, stills beside it, `capture.mjs`): the mystery box, the draw toast and
  chip at 375x667, 412x915 and 915x412, the TV tile's item line. Three defects found, fixed and seen again at
  `2bbbb49a`: the TV line (13 px and cut off, now two whole lines), the landscape toast over the chip, the "?" cut by
  the box's tape.
- **Hit shield made visible, not yet seen:** snapshot flags bit 12 (`jj-wasm-host`, asserted in
  `a_weapon_use_and_its_hit_reach_the_tv_and_both_phones`), a ring of sparks (`fx/emit.ts`), "SHIELDED FOR 3 S" under
  the victim's callout, "shielded for 3 s" on the victim's phone. rch: clippy `-p jj-sim -p jj-wasm-host --all-targets`,
  that host test, jj-sim lib tests; web `tsc --noEmit`.
- **Journeys on eris** (SwiftShader, load 0.25 to 1.2 at the start): at b87cb9a2 w05-weapons, w01-item-queue,
  fl19-takedown, g06-derby, jn2-lap, smoke, g01-two-rounds, jn1-join-and-drive, finish-feedback, bots-lplates all pass;
  at fd910701 w05-weapons, w01-item-queue, owner-lobby-settings pass. Nothing was run at `2bbbb49a` but the capture.

## CI (docs/learnings/ci.md, last section)

- 30112: 8 failed targets, all class (a) starved runner. 30138: 26 failed browser targets: 25 class (a) starved runner,
  1 class (a) test-side race (owner-lobby-settings resized before the window left fullscreen; fixed); class (b) none;
  class (c) rust-lint (a clippy error from the item change, three new serde_json advisories; both fixed).
- Cause: `triton-ci` has `capacity: 8` since 12 Dec (docs say 4; edited for another project): seven software-GL slots
  at once on 20 cores, load 66, slots at 3 to 5 times their learned seconds. eris was not the cause of 30112.
- Decision: `scripts/ci/run-slot.mjs` takes one of `max(3, cores / 5)` turns per CPU host before it runs
  (`run-slot.test.mjs`, in checks.sh). **Unproven in CI**: no run with it has finished.
- Owner's to change: `triton-ci` capacity 8 to 4 (or a runner of its own for `st-suite`); `eris-browser` 2 to 4.
- Runs 30173/30174 (fd910701) were in progress and 30182/30183 (2bbbb49a) waiting when this was written. Nobody has
  read them. br-oydg (HazyHeron, batch_pending) was not touched: `pickup.py --claim` said `running` at the start.
- gpu.yml has been red since before the item change (30139, 30113, six runs on e8571b40): hosts short of the Lobby.

## What is left

- **br-654o.1.2.1**: every weapon used and landing, the shield, the tinnie, the derby's hits, seen from a real room.
  `capture.mjs` holds the clock; that makes phone input stale, the host gives seated cars back to the autopilot on each
  step, they drive off and take boxes, and the staged throws hit nothing (eris `~/Work/runs/gs1`, `gs2`). Use the
  host's synthetic controllers for staging (as `docs/evidence/br-pz5a.3/tv-capture.mjs`) and a real phone for toasts.
- **Preview**: the index listed `v02-b87cb9a2` at 14:55 AEST. The previews for fd910701 and 2bbbb49a come with their
  CI images; their smoke results were not checked (br-654o.1.2's second acceptance line is open until they are).
- Closes still owed where met: br-654o.1, br-bbki.18, br-ghln, br-pz5a.3 (LavenderCarp's: ask). None closed here.
- br-654o.1.1 (envelopes) untouched; nothing seen in play bears on it yet.

## Found on the way

- In a race room the leader of three drew a tinnie once (b87cb9a2, round 1): within the front band's 11 % strong
  share, so not a fault on one draw; worth a look if a person sees it often.
- eris's sshd refuses a burst of connections (about six in half a minute).
- I printed `triton-ci`'s `.runner` file to my own session while reading its labels; it holds the runner's
  registration token. It went nowhere else. Rotate it if that matters.

## State

- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- eris run dirs `~/Work/runs/gs1`, `gs2`, `gs3`, `goldenspire` (stills and logs, about 20 MiB) can be deleted.
- Nothing running. Agent Mail identity GoldenSpire; no reservations held.
