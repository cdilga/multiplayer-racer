# Self-review br-654o.4

Playwright Chromium on eris (RTX 2080 Super), phone-sized pages with touch, the TV at 1920x1080 (the journey's at
1280x720). Emulated sizes, not phones. Stills here are scaled down; `before-summary.json` and `after-summary.json` are
the runs' own records (every screen met, its words, its time).

## Looked at

- `before-race-412x915-turn-sideways.jpg`, 412x915, mid-race, preview `v02-a22455b0`: the card over both sticks with the
  car on the road (5th, lap 1/3 in the strip).
- `before-lobby-412x915-tutorial-over-ready.jpg`, 412x915, Lobby: the coaching card over the toolbar; "Tap Ready when you
  are" below it and no Ready in reach.
- `before-race-412x915-tv-arrive-1s.jpg`, TV 1080p, a second after a mid-race join: a new tile, the number flashed over
  the car, the caption in small type; and the resident's "BOOMERANGED BY #2" (the bots had just been renumbered).
- `before-derby-915x412-tv-after-3s.jpg`, TV 1080p, derby: no join code in the footer; the header's rule line clipped;
  two cars labelled "#3 Bot".
- `after-race-tv-arrive.jpg`, TV 1080p: "#2 BANDIT IS IN! dropping in at the back" inside the newcomer's own tile, clear
  of its HUD pills and its prompt, covering nothing of the other tile.
- `after-derby-tv-arrive.jpg`, TV 1080p, derby: the callout at the top centre under the strip; the footer now has the
  code; nothing of the strip covered.
- `after-results-tv-arrive.jpg`, TV (1080p scaled), results: the callout at the top centre. It lies over the left end
  of the first two result rows while it is up (see Remaining).
- `after-landing-portrait-375-412.jpg`: race and derby at 375x667 and 412x915 as the newcomer lands, before a thumb
  goes down: the yellow line in two lines, the sticks' homes uncovered, "Turn sideways" as a small line above the tray.
- `after-landing-landscape-915-667.jpg`: the same at 915x412 and 667x375: the line low between the sticks, above the
  tray, clear of both stick bases.
- `after-results-412x915-phone.jpg`: "YOU'RE IN! Vote for the next track here in 8 s", Ready in the toolbar.
- `after-lobby-412x915-ready.jpg`: the Lobby upright after the vehicle is chosen: Ready in the toolbar, the yellow line
  (now also Ready) and the Turn sideways card under it, not touching.
- Also looked at, not committed: both sheets of the first after-capture (the eight upright and four sideways states
  before the placement fix), the phone with the thumb down in the last lap at 915x412 and in a race at 375x667, and the
  journey's four stills at 1280x720.

## Defects found and fixed

- Loop 1 (journey stills): the TV callout was cut to "MACCA I…" while its tile was still growing into place. It is now
  never cut: over the tile only when all of it fits, else at the top.
- Loop 1: the slim "Turn sideways" line was hidden under the device tray. Moved above it.
- Loop 2 (after-capture): a Lobby joiner read "You're in, at the back!" when the race started within 12 s of joining.
  The line is now only for someone who pressed Join while a round was running (held in `drop-in.test.mjs`).
- Loop 2: at 375x667 the line wrapped to three lines over the launch meter, and sideways it covered the launch meter and
  the top of the derby car. Shorter words ("Left stick up to go · right stick steers"), placed where the round's other
  lines sit upright and low between the sticks sideways; "Turn sideways" made smaller so it clears the stick bases.

## Remaining defects

- TV, results and vote: the arrival callout lies over the left end of the top result rows for its 4.5 s
  (`after-results-tv-arrive.jpg`). br-654o.4.4.
- Phone, 375x667 upright: the landing line covers the words DRIVE and STEER, and in a derby the foot of the car
  diagram, until the first push or 12 s. Phone, 667x375 sideways in a derby: it covers the "Wheels 100%" line.
  br-654o.4.4.
- The TV's docked join code is 46 px at 1080p: on screen in every state now, not scannable from a couch. br-654o.4.1.
- Bots renumbered by an arrival; the derby header's clipped line; Leave's wording: br-654o.4.2, br-654o.4.5.

## Not covered

- A real phone, Safari or WebKit for the new lines (the existing WebKit journeys for the turn-sideways and coaching cards
  passed), Firefox.
- The TV at a 4K-scaled layout and at 1366x768; grids of more than two tiles (the callout's fall-back to the top of the
  screen when a tile is too small was not photographed).
- The Buttons and one-stick layouts' wording of the landing line (read in the code only).
- The countdown and the flyover as moments of arrival (the callout's words for them exist and were not photographed).
- The Lobby on the TV as someone arrives (the round had started before the TV was photographed).
