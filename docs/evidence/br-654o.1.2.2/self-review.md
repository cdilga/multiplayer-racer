# Self-review br-654o.1.2.2 (the first-drive card and the hit callouts)

FoggyFinch, 2026-12-16. Done with br-654o.1.2.3; the rule, the renderer (Playwright Chromium on eris, SwiftShader; not
a TV, not a person) and the full list are in `docs/evidence/br-654o.1.2.3/self-review.md`. Stills are in that folder.

## Looked at

- `before-hit-pie-tv.jpg` (real room, 2735d6e1): the full "1/5 STEER" card across the top of Shazza's and Kev's tiles,
  where a callout over a car ahead would be (as `docs/evidence/br-654o.1.2.1/tv-prompt-over-callouts.jpg`).
- `after-hit-pie-tv.jpg`, `after-hit-boomerang-tv.jpg`, `after-hit-thong-tile.jpg` (real room, seats still on step 1,
  a hit on their own car): the hit is over the car at full size and the card is the caption at the foot. Nothing is
  under the card.
- `fixture-4-tile1.jpg`, `fixture-1-tile1.jpg`, `fixture-12-tile1.jpg`: the same with a fork cue and a place call due.
- With nothing else said the card is full size under the name row (`tile-says.test.mjs`, "the card alone", every size).

## Not right yet

- The caption sits over the lower part of the player's own car (its place since 2026-11-15); it covers no words.
- A derby hit's points now also send the card to its caption; that was not stilled in a derby.
