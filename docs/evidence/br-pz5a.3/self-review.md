# Self-review br-pz5a.3 (weapons: easy to use, obvious when used, more of them)

Build: the working tree of 2026-12-05 (uncommitted, with other helpers' work in progress), `scripts/build-host-wasm.sh --dev`,
`jj-server` debug, Vite build into `web/dist-test/weapons`. Browser: Playwright Chromium on the Mac (Metal,
`JJ_CHROMIUM_GPU=native`). Not a phone, not Safari, not the owner's TV.

## Looked at

TV (`tv-capture.mjs`: a real room in derby mode, two synthetic controllers, the clock held and stepped):

- `tv-1920x1080-thong-thrown.jpg`, grid, Davo just flicked a thong: "THWACK!" over his car in his tile, the thong in the
  air on its way to Shazza. Checked: readable from across a room, the car's own identity not covered.
- `tv-1920x1080-thong-hit.jpg`, grid, the slap: "THONGED #2!" (saffron) over Davo, "THONGED BY #1" (red) over Shazza in
  her tile; both tiles' derby HUD also score it (+7 T-BONE). Checked: who hit whom with what is on both tiles; the
  victim's callout no longer crowds the thrower's tile (see fixes).
- `tv-1920x1080-pie-spin.jpg`, grid, Davo drove into Shazza's gravy: "PIED BY #2" over him, "PIED #1!" over her (and
  small in his tile, behind his own), the puddle under his car, his car turned off its line, +3 WHEEL HIT in her HUD.
- `thong-in-flight.jpg`, close peek: the blue sole tumbling, the yellow strap, its whoosh puffs. (Davo's own THWACK
  callout fills the left of this peek: the peek camera sits next to his car; not seen in play.)
- `pie-puddle.jpg`, close peek: the brown puddle with crust lumps and the squashed tin, steaming.

Phone (`phone-capture.mjs` on `phone-harness.html`: the driving screen's markup as `view.ts`, `sticks.ts` and
`buttons.ts` write it, with the built controller CSS; NOT the live controller, see "Not covered"):

- `phone-915x412-sticks-thong-held.jpg`: chip "THONG +1 · FLICK ↑ · finds the nearest car · slaps it sideways"; the right
  (Steer) stick armed: its base glows, "↑ THONG" sits in its zone.
- `phone-915x412-sticks-thong-used.jpg`, `phone-412x915-sticks-thong-used.jpg`: "THWACK! THONG AWAY" toast (seat colour),
  the chip flashes; buzz [30, 30, 60] ms.
- `phone-915x412-sticks-thong-hit.jpg`, `phone-375x667-sticks-thong-hit.jpg`: "THONGED 'EM!" (green); buzz pattern.
- `phone-412x915-sticks-thong-ouch.jpg`: the victim's "THONGED!" (red); a long buzz.
- `phone-412x915-sticks-pie-got.jpg`: a pickup: "SERVO PIE! FLICK ↓" and the stick armed with a down arrow.
- `phone-915x412-buttons-thong-held.jpg`, `phone-915x412-buttons-pie-held.jpg`: Buttons layout: Fire (thong) or Drop
  (pie) wears the item's name in cardboard with a glow; the chip says PRESS FIRE / PRESS DROP.
- All 27 harness stills (3 viewports x 9 states) were checked for horizontal overflow: none.

## Defects found and fixed

1. A hit's victim callout was as big as the thrower's own in the thrower's tile (billboards keep one on-screen size out
   to 40 m), so two big boxes crowded it. Weapon callouts now shrink beyond 16 m from a tile's camera
   (`launch-callout.ts` `ITEM_FAR_M`).
2. The thong's yellow strap hardly showed while it tumbled: the strap now stands proud on both faces.
3. The phone toast sat over the strip and covered the item chip: moved below it (`top: max(96px, 26%)`).
4. Upright, the chip's one-liner spilled out of the chip: in portrait the chip keeps the name and the action only.
5. The armed Buttons-layout Fire/Drop was saffron, the same as Gas: now the item's cardboard with a glow.
6. A pie splat on a 25-degree swing was not a spin-out (fixture `a_pie_behind_spins_out...` measured 25 degrees): the
   yaw kick went from 2 + 0.12/m/s (max 6) to 3.5 + 0.2/m/s (max 8) rad/s; measured 105 degrees off line at 15 m/s.

## Remaining defects

- The pie's puddle is a flat disc at its landing height: on a slope or a mound edge it overhangs (seen in
  `pie-puddle.jpg`, which landed beside a bowl mound). Roads are mostly flat; draping it like the road ribbon would fix it.
- The derby HUD names the thong's slap "+7 T-BONE!" (it scores as a side hit). Not wrong, but not the item's word; the
  derby helper owns that text.

## Not covered

- The live controller on a phone: local WebRTC between Playwright contexts doesn't connect on this Mac (VPN utun4,
  `docs/learnings/emulators.md`), and eris runs committed code only. The phone stills are the static harness with the
  built CSS (brush buttons drawn as flat fills because the kit paints them at runtime). The toasts' and chip's wiring
  (`view.ts` `itemFact`, `paintItem`, `paintArmed`) is typechecked but was not exercised in a browser; the host side of
  it (both phones get the hit) is `a_weapon_use_and_its_hit_reach_the_tv_and_both_phones`.
- Haptics (`navigator.vibrate`) need a real Android phone; iOS Safari has no vibrate.
- Race-mode captures (the boxes with the new prints on a generated track, the doubled box density): procgen is another
  helper's work in progress; the station prints for thong and pie are code-built like the others but unseen here.
- WebKit, the 1366x768 laptop and the Overview banner with item callouts (`tv-1920x1080-overview-after-thong` was taken
  but not judged closely).
