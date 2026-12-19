# Handoff: owner playtest 2026-12-19 fixes (CrimsonHarbor, 2026-12-19)

Branch `main`. Owner asked for these fixed and pushed to production.

## Done (pushed)

- **b96a42fd br-vv1m**: phone tutorial card. Takes no touches (only its buttons), sits between the sticks in landscape
  (40 % wide), the step's stick glows (`.sticks[data-coach-zone]`), undone goals are a ring and label, Identify left the
  step card, Skip keeps the accessible name "Skip tutorial". Settings closes the card and opens (it returned early).
  Director keeps the all-Ready start armed after End and after the party empties: phones alone start the race
  (`crates/jj-session/src/director/mod.rs` settle/end). Journeys jn3-edges and g-kept-tracks follow.
- **64f9c638 br-2zch br-4l4n br-8ttm**: Driving help defaults to Off (Some braked before bends and pulled steering to
  the line); steering response defaults to Direct with a `steeringChosen` flag; the right-stick flick fires on fast
  vertical motion from anywhere (`crates/jj-input/src/dual.rs`, profile fields reinterpreted, documented in
  `profile.rs`). feel.json: newcomer = off, the six flat-out-first-timer road targets removed (owner ruled out the brake
  help they measured).

## Checked

- jj-session director 27/27; jj-input 66; jj-tools scenario bank, feel targets, tune; jj-fixture, jj-wasm-host,
  jj-wasm-input (rch). tsc clean. assist-default journey 3/3.
- eris (b96a42fd): c06-tutorial, portrait-coach, c14-controls pass; screenshots looked at (landscape 844 and 375
  wide: both stick bases visible, target stick lit). jn3-edges failed first on eris's stale prebuilt wasm (17 Dec);
  rerun after `scripts/build-host-wasm.sh` in run `vv1m-2`.

## Open

- **br-gu7a** (P0, ci:flake): race-calls red on the CI runner three times (32128, 32136 twice) but 5/5 on eris
  (`taskset -c 0-2`) and green in 32112. 7a8487cf (L-plater wording, text/CSS only past green 12e73f6f) was promoted on
  that basis. Find the runner-only cause.
- Assists are now presented as **L-plater mode** (Pro default | L-plates | Lots), owner 2026-12-19.

- **br-o0x2** (P1): shortcut jumps crash the car; big jumps should be easy. Not started.
- **br-8ju5** (P1): Pig Catcher LEDs sit outside the model; emissive look bad. Not started. Lamps:
  `art/vehicles/pig-catcher/model.js` ~L214-222; check the host's lamp/emissive placement against the model.
- **br-4l4n** stays open for the owner's feel verdict: only the Direct default and help Off changed; the speed curve
  (`assets/profiles/steer.json`) and the arcade turn rates are untouched.
- Portrait tutorial card still covers the toolbar (taps pass through now). Classic layout's sector flicks unchanged.
- Close beads with `scripts/beads/close.sh` once CI is green; promote with `scripts/promote.sh`.
