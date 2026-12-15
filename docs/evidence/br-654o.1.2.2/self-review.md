# Self-review br-654o.1.2.2 (the first-drive card and the hit callouts)

FoggyFinch, 2026-12-16. Done with br-654o.1.2.3: the rule and the full list are in that bead's self-review, in the
folder beside this one. Playwright Chromium on eris, SwiftShader (as CI's slots); not the RTX, not a TV, not a person.
The stills here are copies of the ones judged for this bead.

## Looked at

- `before-hit-pie-tv.jpg` (real room, twelve cars, 2735d6e1): the full "1/5 STEER" card across the top of Shazza's and
  Kev's tiles, where a callout over a car ahead would be.
- `after-hit-pie-tv.jpg`, `after-hit-thong-tile.jpg` (real room, the seats still on step 1, a hit on their own car):
  the hit is over the car at full size and the card is the caption at the foot. Nothing is under the card.
- `fixture-4-tile1.jpg`, `fixture-12-tile1.jpg`: the same with a fork cue and a place call due at once.
- With nothing else said the card is full size under the name row (`tile-says.test.mjs`, "the card alone", every size);
  that state was read as data, not stilled.

## Defects found and fixed

- The old stylesheet hid a derby hit's points while the card was up ("no callout across it"): the wrong way round. A
  derby hit now sends the card to its caption like any other call.

## Remaining defects

- The caption sits over the lower part of the player's own car (its place since 2026-11-15); it covers no words.

## Not covered

- A derby in the grid view was not stilled. Nothing was watched moving. No GPU, no real TV.
