# Self-review br-654o.1.2.3, br-654o.1.2.2 (what the TV tile says) and br-654o.4.2 (numbers)

FoggyFinch, 2026-12-16. Everything here was drawn by Playwright Chromium on eris with its default software rasteriser
(SwiftShader, as CI's browser slots; the renderer string was not read). **Not the RTX, not the owner's TV, not a phone,
not a person.** The real-room stills are `web/tests/journeys/live-room-capture.mjs` (TV 1920x1080, nine bots, three
phones through the Join page, twelve cars, one race of one lap on session seed 3): "before" at 2735d6e1, "after" with
this change. The `fixture-*` stills are `web/host/tests/tile-says.test.mjs` on `host/?roundfixture=race-<n>` (the real
HUD and renderer on a synthetic world), where one tile is given everything at once. Stills are scaled down.

## The rule (`web/host/src/round/tile-says.ts`, walked by `hud.ts` `settle`)

| Loudest first | Place on the tile | When a louder one is in its way |
|---|---|---|
| Wrecked, Finished | the middle | never gives way |
| What I did, what hit me (hit, hit by, shielded, takedown, item used, landing, start) | over my own car, the largest words a car gets | never hidden; one line, above the Wrecked words |
| Where to go (fork, missed gate) | top: distance between name and place, a sign at each edge, the gate arrow in the middle | shrinks to arrow and title; a part still covered is not drawn until clear |
| My race (final lap, the lead, a place) | under the name row | waits; dropped at 3.5 s old (the pill carries place and lap) |
| Gap to the next car | under the place pill | not drawn while covered |
| First-drive card | a card in a quiet moment, else a caption at the foot | the caption whenever anything louder speaks |
| Other cars' calls | small tags over those cars | stacked clear of everything, whole inside the tile, else not drawn |

The grid no longer draws callouts as billboards in the 3D scene: each tile's camera reports what it sees and the HUD
places it. The Overview's banner and a single-camera view are as they were.

## Looked at

- `before-hit-pie-tv.jpg` (before, real room): "PIED #4!" over Davo's car with a second callout half hidden behind it;
  the full "1/5 STEER" card over the top of Shazza's and Kev's tiles. Older sightings of the same thing are in the
  evidence folders of br-654o.1.2.1 (the callouts pile, the card over the callouts) and br-654o.2.3 (the place call
  over a hit under the fork banner), which the beads cite.
- `after-hit-pie-tv.jpg` (after, real room, twelve cars): Kev's tile says "DOWN TO 8TH" under the name row and
  "BOOMERANGED BY #4 / SHIELDED FOR 3 S" over his car, with two small tags over other cars; Shazza's the same with the
  card as a caption at the foot. Nothing touches anything. The caption sits over the lower part of her own car
  (its place since 2026-11-15; left alone).
- `after-hit-boomerang-tv.jpg`: a boomerang through the pack. Kev's tile carries seven tags over six cars, none on
  another, none on his own call, all inside the tile. One tag sits a row above its car where the row below was taken.
- `after-call-lead-tile.jpg`: "INTO THE LEAD!" alone under the name row; two tags over cars ahead, small.
- `after-fork-and-hit-tile.jpg`: the fork cue at full size (distance, both way signs) with "ESKIED BY #5 / SHIELDED FOR
  3 S" over the car and a tag over the car ahead. This is the moment br-654o.2.3's fork still showed piled up.
- `after-hit-thong-tile.jpg`: "THONGED #9!" over Kev's car, three tags above it in two rows, the caption at the foot.
- `fixture-12-all-at-once.jpg` (twelve tiles at 1080p, every car with a callout): each tile's own call is the largest
  thing on it; tags are small and inside their tiles; two wrecked tiles carry the call above "WRECKED!".
- `fixture-12-tile1.jpg`, `fixture-4-tile1.jpg`, `fixture-1-tile1.jpg`, `fixture-4-4k-tile1.jpg`: one tile with the
  hit, a place call, the fork and the card on step 1 all due. At twelve tiles the fork's signs and the place call give
  way to the hit (the tile is 475 px wide); at four the signs shrink and the place call waits; at one everything but the
  place call is at full size.
- `fixture-12-gate-tile1.jpg`: the missed-gate arrow in its small form above "ESKIED #7!", two tags, the caption.
- `fixture-12-wrecked-tile1.jpg`: "ESKIED #7!" on one line above "WRECKED! / Back in 3 s".

## Defects found and fixed

- First fixture still at twelve tiles: on a wrecked tile the hit's call was put above "WRECKED!" and over the name and
  the place pill. It is now one line and a little smaller with the Wrecked words up, and goes below them if the name
  row is in the way.
- A twelve-tile still taken just after a repaint showed no fork signs although the HUD said they were drawn: the signs
  are rebuilt on every repaint and each rebuild replayed their pop-in from nothing. The pop class now comes off once
  they have popped. (Seen once in a still; not seen moving.)
- A place call under the name row was held back by the name row itself (the tilt allowance touched it). The name row
  only counts for the fork's distance chip, which sits in it.

## Remaining defects

- A place call that loses to a hit on a small tile waits up to 3 s and is dropped at 3.5 s: on a busy twelve-tile
  screen a player may never see "DOWN TO 8TH" (the pill shows the place). Owner's call whether that is the right loser.
- At twelve tiles a hit takes the fork's way signs away for up to 3 s. The road's own signs and arrows stay.
- The arrival call ("#2 NAME IS IN!") is still outside this order: br-654o.1.2.3.1. The phone's landing line on the
  smallest phones: br-654o.4.6.

## Not covered

- Not looked at: a derby in the grid view with callouts, first-person tiles (the mirror), the highlight reel (it
  records the canvas, so its clips no longer carry grid callouts), 21:9, a portrait host, more than twelve tiles in a
  real room, any of it moving on a GPU.
