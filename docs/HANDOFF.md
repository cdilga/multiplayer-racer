## R151/R152 build and validation

Start Copper Creek with `scripts/dev.sh`. Vite serves web edits and reloads
after targeted incremental WASM builds. Gitea builds the same game in its
preview image, then drives it through the public edge. Full journeys, Rust
scenarios, GPU and soak run separately. See `docs/infra/ci.md`.

The deployment and production-promotion unit suite was checked locally.
Use the Gitea CI run and the preview index for the live smoke result on main.

# Handoff: 0.3 "Chaos" direction and first look pass (SunnyMouse, 2026-12-24)

Branch `main`. Owner asked for an overhaul around fun: rulings **R143-R149**, plan `docs/plans/v0.3-chaos-plan.md`,
epic **br-7nqk**.

## Done (pushed)

- **8e70a93f**: rulings, plan, beads br-7nqk.1-.6; br-o0x2 (shortcut jumps crash the car) raised to P0.
- **c9b38b01 … 2aa559fd br-7nqk.1**: WebGL look: golden-hour sky with lit cumulus, lower warm sun, dust haze, patchy
  ground; toon ramp and halftone removed, outlines only on small tiles. `toon()` is now `surface()`.

## Checked

- `tsc --noEmit` clean. eris RTX 2080 Super, Chromium, 1280x720, one keyboard car: before/after and self-review in
  `docs/evidence/P1-CH-look/`. No page errors.
- **Not checked:** CI on these commits, the vehicle identity-paint check under the new light, 4- and 12-car tiles,
  frame time, and whether a preview was published.

## Open

- **br-7nqk.1** stays open: dust and tyre smoke, bloom on large tiles, 4/12-car captures, frame time. The WebGPU
  path still draws plain materials.
- Next: **br-o0x2** (reproduce the jump crash first), then **br-7nqk.3** (crash launches and callouts).
- **br-7nqk.2** L plates: the cars have none yet. Assists already default to off (br-2zch).
- Carried over from 2026-12-19: **br-gu7a** race-calls CI-only flake; **br-8ju5** Pig Catcher LEDs; **br-4l4n** owner
  feel verdict; close beads with `scripts/beads/close.sh`, promote with `scripts/promote.sh`.
- eris refused SSH briefly several times on 24 Dec when connections came close together; a pause fixed it.
- Modified `docs/evidence/P1-A04*`, `P1-V02` and `P1-M-presets/` in the tree predate this session; left alone.
