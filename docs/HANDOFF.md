# Handoff: what the TV tile says, and numbers that stay (br-654o.1.2.3, .1.2.2, .4.2), FoggyFinch, 2026-12-16

Branch `main`. One task, one worker session. What was looked at: `docs/evidence/br-654o.1.2.3/self-review.md`.
Everything below ran in Playwright Chromium on eris with SwiftShader (software, as CI's slots), eris at load 6 to 21
of 12 threads, from a scratch copy of the clone with the change laid over it and fresh WASM. **Not the RTX, not a
phone, not a person, not the CI image.**

## What holds

- `web/host/tests/tile-says.test.mjs`, 8 of 8, three runs: the order is one table; tags over a twelve-car pack; and one
  tile given a hit, a place call, the fork (then the missed gate, then Wrecked) and the first-drive card at once, at 1,
  2, 4, 6 and 12 tiles at 1080p and 4 at 4K: no two drawn boxes intersect, none leaves its tile, the hit is drawn and
  largest, coaching is the caption, the way signs come back when the hit is gone.
- `web/tests/journeys/drop-in-numbers.test.mjs`, 2 of 2, once: a newcomer walks into a race and a derby with three
  bots; every bot car keeps its number in the room view, on the car, in the derby's labels and the race's results; the
  newcomer is #5; no two cars share a number.
- Host test `a_newcomer_mid_round_renumbers_no_car_and_collides_with_none` and the `jj-session` and `jj-wasm-host`
  suites through RCH (see the final message for the count).
- Green once with the change: `race-calls` (twice), `w05-weapons`, `fl19-takedown`, `finish-feedback`, `drop-in`,
  `c06-tutorial`, `round-screens` (host). No journey was restated; no assertion weakened.
- A real room before and after (`live-room-capture.mjs`, twelve cars, one race): stills in the evidence folder.

## What I changed

- `web/host/src/round/tile-says.ts` (new): `TILE_SAYS`, the order and what each kind does when it loses; `placeTags`.
- `web/host/src/round/hud.ts`: `settle` walks the table after every repaint; `says` takes the callouts each tile's
  camera sees; the tile's own car's call is `.hud-me`, others are `.hud-tag`; a race call goes up only when its place
  is clear (`callCand`, `putUp`); `saysNow` is the introspection. `round.css`: the lanes centre with auto margins.
- `web/host/src/render/launch-callout.ts`, `world.ts`: the grid draws no billboards; `see` and `onCallouts` hand the
  HUD data. The Overview banner and single-camera views are unchanged.
- `crates/jj-wasm-host/src/host/round.rs`: `bot_numbers` fixed when the grid is built (the lowest numbers no seat
  holds), sent as `botCars[].number`, `botList[].number`, `botResults[].number`. `crates/jj-session` `Seats`:
  `set_number_floor`, set above the bots while their round runs. `chrome.ts`, `main.ts`, `screens.ts` read the numbers.
- Test surfaces: `__jjRender.tileSays`, `.callout`, `.numberOf`; `__jjRoundFixture.callout`, `.raceCall`, `.guides`,
  `.tileSays`.

## Not done

- **br-654o.1.2.3.1** (new): the arrival call is still its own layer (over the top result rows; outside the tile's
  order on a race tile). **br-654o.4.6** (new): the landing line on the two smallest phones.
- `lap-lines`' fork test fails at "the track has a fork" before it opens a page (twice with this change; not run
  without it; one of gpu.yml's older reds, br-fahy/br-jzwi). Its other tests passed.
- Not run: the other journeys, WebKit, the RTX, a derby in the grid view with callouts, first-person tiles, 21:9.
  The highlight reel records the canvas: its clips no longer carry the grid's callouts (not looked at).
- Owner's calls, both in the self-review: a place call that loses to a hit on a small tile can be dropped unseen; at
  twelve tiles a hit hides the fork's way signs for up to 3 s.
- Not published as a preview by me: CI's publish step does it for the pushed commit.

## State

- br-654o.1.2.3, br-654o.1.2.2, br-654o.4.2: handed to CI with `close.sh`; finalising is the manager's. CI was not
  waited for. br-cjko.2 (c13 carrier drop) can still turn a batch red on an eris-browser slot.
- eris, mine: `~/Work/runs/foggyfinch` (see the final message for what was removed). Nothing of mine is running.
- Not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`, `P1-M-presets/workspace-matrix.txt`.
