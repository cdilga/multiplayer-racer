# Handoff: forks read from the tile, the way back to a missed gate (br-654o.2.3, br-654o.2.6), DarkIsland, 2026-12-15

Branch `main`. One task, one worker session. Evidence and what was looked at: `docs/evidence/br-654o.2.3/self-review.md`
(measurements in `measurements.json`) and `docs/evidence/br-654o.2.6/self-review.md`. Traps: `docs/learnings/render.md`,
"Which side a fork leaves by".

## What a player sees now

- Coming up to a fork, their tile puts up "Fork N m" and a pill at each edge: the branch on the side it leaves by, the
  shorter way in orange as "Shortcut" with its surface and the metres saved, the other as "Road". It goes up 5 s out at
  the car's speed and never nearer than 150 m, and stays until the car is through the mouth.
- In the world, from the map's own fork features: arrows painted on the road (130, 95, 60, 28 m out), an advance board
  95 m out, a board on the gore naming both ways, chevrons down the branch's mouth. Paint only: no collision, no change
  to maps, hashes or the sim.
- A spun car's chase turns to the way on (the road's or the branch's direction, or the bearing of a missed gate).
- A car that missed a gate: an arrow on its tile turned to the gate, which way and how far, and "back on the road in
  N s" counting the race's own no-progress rule (8e7c8c80). No rule added.

## How it was checked

- `node --test web/host/tests/wayfinding.test.mjs` (5 tests, Mac and eris); `tsc --noEmit`; `cargo test -p jj-sim
  --test race` (missed-gate and no-progress tests) and `clippy -p jj-wasm-host` through RCH; `cargo fmt --check`.
- eris, Chromium on the RTX 2080, c8cb67da, five tracks (seeds 37, 28, 32, 4, 39), one race each: 15 approaches at
  speed had 4.4 to 11.6 s of cue; 28 camera turns took 0.12 to 0.68 s. `lap-lines.test.mjs` test 2 passes with the new
  assertion on the tile's guide.

## What is left

- **br-654o.2.10 (new, P1):** track 28's fork approach is still a close, top-down view in the hairpin, before and after.
  The car is cornering, not spun. Cause not confirmed (hypothesis in the bead).
- **br-fahy (new, P2):** `lap-lines.test.mjs` test 1 fails "the track has a fork": seed 2 outback-dirt has none on
  current main. GPU lane only; not caused by this work.
- One respawn 27 m before a split gave 2.9 s of cue (1 s of it the hold). Not changed.
- Not seen: a spin within sight of a fork; a missed gate in a live room; the put-back's moment; any tile size but a
  2x2 grid on a 1080p TV; the last CSS nudge (pills from 22 % to 24.5 % of the tile, to clear the gap chip).
- The bridge and the jump still read as a bend and a ramp: this work marks forks only.
- Not run: the workspace matrix, any browser file other than the capture, lap-lines and the unit test. CI runs them.

## State

- Beads: br-654o.2.3 and br-654o.2.6 handed off `batch_pending` on this push. br-9wre is still `batch_pending`: no CI
  run containing 4019c7e5 had completed when checked (twice).
- eris: nothing running. Left behind, because the shell guard refused the recursive delete: `~/Work/runs/darkisland-forks`
  (32 MB: the stills and logs of the before, after and final runs) and `/tmp/jj-ll-check` (2.8 MB, one generated map).
  Both can be deleted. The clone is clean at c8cb67da with its wasm packages built at 4247537d (no Rust change since).
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
- Identity DarkIsland, no reservations.
