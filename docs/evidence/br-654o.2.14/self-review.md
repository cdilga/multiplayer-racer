# Self-review br-654o.2.14, br-654o.2.13: the clock that waits and the seat nobody drove (SageGorge, 2026-12-16)

## What was run

| Run | Build | Host | What |
|---|---|---|---|
| The room, before | `main` at 1a34bf16 (web) with its WASM | Chromium on eris, SwiftShader, TV 1920x1080 | `web/tests/journeys/clock-capture.mjs`: one lap of the greybox, three Normal bots added from the Host menu, two phones through the Join page (Davo 915x412, Shazza 412x915), the sim held and stepped. `room-before.json` |
| The room, after | this change's tree, WASM and server built from it on eris | the same | the same script. `room-after.json` |
| TV board and tiles | this change | SwiftShader, 1920x1080 and 1366x768 | `web/host/tests/round-screens.test.mjs` on fixture room views |
| Phone states | this change | SwiftShader, 375x667, 412x915, 667x375, 915x412 | `web/tests/journeys/c03-states.test.mjs` state openers |

In the room, Shazza's phone is never touched (the host's idle rule takes her car at 18 s). Davo is driven from GO by
the test surface's autopilot, which stands for a player, and is put back on his grid slot at 10, 22 and 34 s so the
bots and Shazza's car are home first. **Nobody touched either phone and no person drove: these are scripted pages in
desktop Chromium, not phones, and not a TV across a room.**

## Looked at

| Still | Screen, state | What I checked, what I saw |
|---|---|---|
| `tv-bots-home-before-after.jpg` | TV, the three bots home, both seats still racing (before left, after right) | Before: both tiles count "Race ends in 67 s" from the first bot. After: "No clock yet" on the tile of the car still racing, whole, beside its Autopilot chip; Shazza's tile says FINISHED! 4th with Autopilot. The announcer's caption lies over the chip's lower edge in both (br-654o.2.15, open). Davo's tile says Autopilot and MISSED GATE in both: the capture's doing (his car is on the test autopilot and was put back on the grid) |
| `phones-1-bots-home-before-after.jpg` | both phones at the same moment | Before: "Race ends in 67 s" on both. After: Davo's line reads "No clock until a player finishes", whole, clear of Identify; Shazza's phone already has her card |
| `phones-2-untouched-car-home-before-after.jpg` | Shazza's car across the line | Before: "FINISHED! 4TH 0:37.5 · Results in 38 s", as for a player who drove. After: "AUTOPILOT DROVE THIS ONE · 4TH 0:41.7 · NO POINTS THIS ROUND · Push a stick to take over · Waiting for the others", whole on 412x915 |
| `tv-results-before-after.jpg` | TV results | Before: the untouched phone is 1ST, +30, FASTEST LAP; the player who drove is 2ND, +23. After: Davo 1ST +30 with his award; Shazza's card last with "–", +0, "AUTOPILOT nobody steered · no points", "4th over the line · 0:41.7"; her row in the placings is 4th with an AUTOPILOT tag and +0; the head says "bots and autopilot cars score nothing". Nothing cut |
| `phones-4-results-before-after.jpg` | both phones on the results | Before: Shazza "TOP PLAYER! +30, 1st of 2 players, FASTEST LAP"; Davo "ROUND OVER +23, 2nd of 2 players". After: Davo "TOP PLAYER! +30, 1st of 1 player"; Shazza "AUTOPILOT DROVE THIS ONE, NO POINTS THIS ROUND, Push a stick to take over", no points row |
| `tv-board-autopilot-4-players-3-bots-1920x1080.jpg`, `tv-board-autopilot-6-players-3-bots-laptop-1366x768.jpg` | TV results, fixture, four and six players with three bots | The autopilot seat is first of the seats over the line and last on the players' board; the driven seats rank 1st to 3rd and 1st to 5th; every card and row whole at 1080p and on a laptop |
| `tv-tiles-no-clock-yet-1920x1080.jpg` | TV, four tiles, fixture | "No clock yet" whole on the three tiles still racing; none on the finished tile |
| `phone-no-clock-four-sizes.jpg` | phone, racing, the clock waiting | 667x375: "No clock yet", Identify and all six tools whole. 915x412, 375x667, 412x915: "No clock until a player finishes", whole |
| `phone-autopilot-cards-upright.jpg`, `phone-autopilot-cards-sideways.jpg` | the autopilot's card across the line and on the results, four sizes | Head, place and time, "No points this round · Push a stick to take over" and the next-step line all whole inside the card and the screen; the strip above says 4th, Finished |

## Defects found and fixed

| Found in | What | Fix |
|---|---|---|
| The first phone stills, 667x375 | "No clock yet · it starts when a player finishes" ran under the Identify button and pushed Leave off the strip. The test passed: it measured the words, not what they lay over | A phone held sideways under 800 px wide says "No clock yet"; the test now checks every tool is on the screen, on top and clear of the line |
| The first TV tile still | The same sentence as a chip was cut at both ends ("o clock yet … finishe"). The test passed: it measured the chip's box | The words were shortened to "No clock until a player finishes"; that still only just fitted a tile's bottom row, which also holds the boost bar, the item and the Autopilot chip, so the tile's chip is "No clock yet" and the phone carries the sentence. The test now measures the words inside the chip |
| The first room capture | Both phones were the autopilot's: Davo's scripted stick pulls did not register as input, so the host took his car at 18 s as well, and the stills showed no player at all | Davo is driven by the test autopilot from GO and delayed by being put back; captured again |
| The phone state opener | With `lap=4` the strip said "3rd · 12 m behind #5" over a card that said 4th | The opener's place and gap follow the finish |

## Remaining defects

| What | Where seen | State |
|---|---|---|
| The announcer's caption lies over a tile's bottom chips | `tv-bots-home-before-after.jpg`, both builds | br-654o.2.15 (open, not this bead's) |
| A first-evening player is last behind every bot at every level | `thumbs.md` | br-654o.2.14.1 |
| After the line, "Push a stick to take over" has nothing to take over until the next round | The autopilot's finish card | Left: the same words stand on the results, where they are the thing to do; the manager's wording |
| A tile's FINISHED! banner cheers a car its autopilot drove home, as it does a player's | `tv-bots-home-before-after.jpg` | Left: the tile's Autopilot chip is beside it |

## Not covered

- A phone in a hand, a person, a TV across a room, Wi-Fi, sound, haptics, WebKit.
- A clock counting down behind a first player in a real room with bots (the room here ended as its last car came
  home): held by the state tests (`Race ends in 62 s`), the finish journey (no bots) and the host test.
- The hard limit's last minute on a screen: held by the sim and host tests only.
- A derby with an untouched phone in a browser: session and host tests only.
- Twelve tiles with the "No clock yet" chip: four tiles and two were looked at.
