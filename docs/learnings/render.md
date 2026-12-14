# Render learnings (append-only)

## 2026-10-04 · WebGPURenderer throws on an InstancedMesh of a morph-target GLB (P1-R01)

- **Symptom:** `TypeError: Cannot read properties of null (reading 'element')` deep in a `ShaderCallNode` while
  WebGPURenderer builds the material for an `InstancedMesh` made from a baked Cruz Missile part. WebGLRenderer draws
  the same mesh fine.
- **Cause:** the V02 bake carries damage warp morph targets; three's WebGPU morph node reads
  `mesh.morphTargetInfluences`, which a fresh `InstancedMesh` doesn't have.
- **Fix:** give the instanced mesh the influences (`im.morphTargetInfluences = src.morphTargetInfluences.map(() => 0)`);
  P1-R02 needs the same once per part mesh.

## 2026-10-04 · The headless-shell Chromium drops some GL lines (P1-R01)

- **Symptom:** `GridHelper` lines running away from the camera are missing from CI-style captures; lines across the
  view draw. Same in WebGLRenderer and WebGPURenderer's WebGL2 backend.
- **Cause:** the `--only-shell` headless Chromium's software rasteriser; full Chromium (`channel: 'chromium'`, which
  `art/ui/lib/live-check.mjs` uses) and Chrome draw them.
- **Use:** judge line art (grids, outlines) from live-check or headed captures, not from the shell.

## 2026-10-04 · Software-GL hosts starve main-thread timers (P1-R01)

- **Symptom:** with the host page rendering, the C05 journey's local sources sent ~165 samples instead of ~308 alone,
  and ~35 when `node --test web/host/tests/` ran its files in parallel; wall-clock waits saw cars travel much less.
- **Cause:** every headless page rasterises in software on the CPU, and `LocalInput` samples on a 16 ms `setInterval`
  on the main thread; the live sim's clock also slows.
- **Use:** browser journeys wait on sim ticks, seat counts and sample counts, never fixed wall time. On a real GPU
  the frame costs a few ms, so this is a CI-environment cost, not a host budget.

## 2026-10-12 · Opaque scroll layer can punch a hole in the world canvas after resize (br-dx0e)

- Symptom: Chromium SwiftShader shows navy below the drawer, while DOM hit testing reports the world canvas there. Fresh portrait-only navigation can pass; laptop → TV → phone resizing reproduces it.
- Cause isolated: raw WebGL pixel is road colour but composited screenshot is page ink. Shadows, containment, clip-path, border radius and layer promotion do not fix it; making the opaque aside non-scrolling does.
- Fix: opaque non-scrolling flex frame with a transparent inner scroll element (min-height 0). All rows remain reachable. Test real screenshot pixels outside the frame against the same page with the frame visibility hidden; DOM bounds alone missed the defect.

## 2026-10-12 · Stepped fixture captures need explicit readiness (P1-PT-rooftop)

- Symptom: the full generated Town map passes live-check but its initial image shows grid spawn,
  while after-resize shows the rooftop. An 800ms post-load delay does not imply worker/render readiness.
- Fix: optional `live-check.mjs --ready <CSS selector>`. The scratch adapter sets its marker only
  after the fixture reaches tick 960 and the renderer paints that tick. Judge every resulting image;
  a nonblank canvas alone does not prove the intended state. Do not raise arbitrary capture sleeps.

## 2026-12-15 · Which side a fork leaves by, and what the aim does in a swing (br-654o.2.3)

- jj-map's fork `side` (+1 "left of travel") is the generator's lateral sign, not the screen's: in the renderer's
  right-handed, y-up world a driver heading `yaw` (atan2(dx, dz)) has their right at (-cos yaw, sin yaw), and a `side: 1`
  branch is drawn on the right. Anything a player reads (signs, HUD arrows) takes the side from geometry
  (`Wayfinder.forks[].onRight`); `web/host/tests/wayfinding.test.mjs` checks it against a three.js camera.
- The chase's aim leads its heading spring (`lookYaw = want`). For a turn of half a circle (a spun car's chase turning to
  the way on) that lead looks past the car and it leaves the tile until the spring catches up. While `wayOn` blends in
  the aim rides the spring heading instead. Seen in lap-lines' missed-gate stills at c1063bc6 (the car at the tile's edge).
- A per-frame "is the car spun" test flickers for cars tumbling over jumps and loops (runs of one-frame triggers in the
  rig's log on tracks 28 and 4). It is debounced (`wayOn.afterS`) and left to the air camera while the body is steep.
- The sim runs 120 ticks a second (`TICK_HZ`): tick spans from `forkApproaches()` divide by 120, not 60.
