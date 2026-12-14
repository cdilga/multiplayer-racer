# Self-review br-654o.2.9: the round's clock after the first finish

AzureFrog, 2026-12-15. What a player sees at the end of a race: "Race ends in N s" on an unfinished TV tile (it was
there already), and new, the same clock on every phone ("Race ends in N s", or "Results in N s" once that phone's car
has finished). Seen on eris in Playwright Chromium on a software renderer (SwiftShader): not a phone, not a TV, not a
GPU, not played by a person.

Two things were run. `web/tests/journeys/finish-feedback.test.mjs` (a TV page at 1920x1080 and one phone page at
915x412 through the real Join page, a one-lap race, WASM rebuilt from this commit) passed and took the `journey-*`
stills. `web/tests/journeys/live-room-capture.mjs` (a TV, nine bots, three phones, track seed 4, two laps) took the
`room-*` stills, twice, and neither round shows the phones' new clock: see Defects.

## Looked at

| File | Viewport, state | What I checked |
|---|---|---|
| journey-tv-finished.jpg | TV 1920x1080 (scaled to 1600), two seats, Davo finished, Shazza on lap 1/1 | Davo's tile: "FINISHED! 1st 0:30.5" and "1st Finished" in the pill. Shazza's tile: "Race ends in 40 s" chip at the bottom right, orange on dark, inside the tile, beside the Autopilot chip, nothing over it |
| journey-phone-finished-915x412.jpg | phone landscape 915x412, Davo finished | Under "1st / Finished" in the strip: "Results in 40 s" in a yellow pill, one line, inside the strip above the yellow rule, clear of the Identify button; the banner "Finished 1st! Waiting for the others" between the sticks |
| room-race-ending-tile.jpg | TV tile (952x504 of the 1080p TV), twelve cars, Kev on his final lap after two phones' cars finished | "Race ends in 48 s" chip at the bottom right, readable; the announcer ticker ("WE'VE GOT A FINISHER!...") crosses the chip's bottom right corner |
| room-results-tv.jpg | TV 1920x1080, results of the twelve-car round | Twelve rows, places 1 to 12; the three players carry points (+30, +23, +20: 25, 18, 15 and the +5 for finishing), the nine bots a BOT tag and no points; "bots don't score" in the banner |
| room-stale-wasm-phone-375x667.jpg | phone portrait 375x667, Kev on his final lap, same moment as the tile above | "3rd" and the yellow "Final lap" pill; **no clock line**: this page ran WASM built before the change (see Defects) |

## Defects found and fixed

- **The capture stopped rounds at half its cap** (round 1: no finish in "361 s"). It counted the sim's 120 ticks a
  second as 60, so `JJ_LIVE_MAX_S=360` was 180 s of game time. This is also why the two rooms of 2026-12-14 "did not
  end" (README.md). The round's length is now counted at 120 (`SIM_HZ`); round 2 ran with a cap of 700.
- **Round 2 showed no clock on any phone.** Not the page: eris's clone held WASM packages built before the change
  (`web/host/src/worker/pkg`, `web/controller/src/pkg` are git-ignored; only `scripts/build-host-wasm.sh` rebuilds them
  and the Vite build bundles whatever is there). The finish journey failed the same way (its new wait for "Results in
  N s" timed out), passed once the packages were rebuilt, and took the `journey-*` stills.
- The TV chip said nothing new on a finished tile in a first draft ("Results in N s" on the finished tile too): taken
  back to unfinished tiles only, where the FINISHED! card is not in the way.

## Remaining defects

- The announcer ticker crosses the corner of a bottom-right tile's "Race ends" chip (room-race-ending-tile.jpg). Not
  new with this bead; br-654o.2.9.2.
- The phones' clock was not seen at phone portrait (412x915, 375x667) or in a twelve-car room: the two capture rounds
  allowed were spent as above. br-654o.2.9.2 carries the acceptance box.

## Not covered

- A round whose clock is opened by a bot's finish, and an unfinished player's row in the results (placed by progress,
  scored among players): asserted in `crates/jj-wasm-host/src/host/tests.rs`, not seen in a still. In the captured round
  all three phones' cars finished.
- A real phone, a real TV, a GPU host, WebKit, a person playing.
