# Self-review br-654o.2.1, br-654o.2.4, br-654o.2.5: a race says what is going on

CyanMountain, 2026-12-14. One review for the three beads: the countdown's plan line (.2.1), the final lap (.2.4), places
won and lost and the gap to the next car (.2.5).

Where it was seen: real rooms on eris, run by `web/tests/journeys/live-room-capture.mjs` (a TV page at 1920x1080, nine
bots from the Host menu, three phone pages through the Join page at 915x412, 412x915 and 375x667; track seed 28, two
laps, four runs) and by `web/tests/journeys/race-calls.test.mjs` (a TV and one phone). Playwright Chromium on a software
renderer (SwiftShader): not a phone, not a TV, not a GPU. The twelve-seat stills are a TV page with twelve synthetic
seats; the one fixture still is the phone page opened at `#state=playing&round=racing&lead=1&call=lead`.

## Looked at

| File | Viewport, state | What I checked |
|---|---|---|
| countdown-tv.jpg | TV 1920x1080, three seats, countdown at 2 | Each tile says "2 LAPS · FIRST OVER THE LINE WINS · +5 PTS FOR FINISHING" under its name row, about 29 px, inside the tile, clear of the big number; no second copy in the middle |
| countdown-tv-12-seats.jpg | TV 1920x1080, twelve seats (476x338 tiles), countdown at 3 | The line wraps to two rows at 23 px and stays inside every tile; the big number covers part of two tiles' lines for its second |
| countdown-phone-915x412.jpg | phone landscape, countdown | "Get ready: 2", the plan line and "Hold the left stick back · snap it forward on GO!" in one banner between the sticks, nothing clipped; "2 laps" in the strip |
| countdown-phone-412x915.jpg | phone portrait, countdown | The same three lines, the plan wrapping to two rows, above the existing Turn sideways card |
| countdown-phone-375x667.jpg | small phone portrait, countdown | The same at 375 px wide; all three lines inside the banner |
| final-lap-tv.jpg | TV, Davo starts his last lap | FINAL LAP! on Davo's tile (about 61 px), the pill yellow and reading "9th Final lap"; Kev's pill (already on his last lap) yellow too; Shazza's unchanged |
| final-lap-phone-915x412.jpg | phone landscape, the same moment | FINAL LAP! toast, the lap line a yellow "Final lap" chip, the gap under it (this still is from before the strip was made one row shorter: see defects) |
| final-lap-phone-375x667.jpg | small phone portrait | FINAL LAP! toast, yellow "Final lap", "8 m behind #5" |
| place-won-tile.jpg | TV tile, Kev takes a place in a pack | "UP TO 9TH! · PASSED #11" in green in the tile's own lane, on top of the hit billboards over the cars ahead; gap chip under the pill |
| place-won-phone-375x667.jpg | small phone portrait, the same moment | "UP TO 9TH! · PASSED #11" toast, place and gap in the strip |
| place-lost-tile.jpg | TV tile, Shazza after a pie | "DOWN TO 11TH · #10 GOT PAST" in red at the top; the hit callout over a car close by ("PIED BY #1 · SHIELDED FOR 3 S") sits beside and below it, not under it |
| place-lost-phone-412x915.jpg | phone portrait | "DOWN TO 10TH · #10 GOT PAST" toast; "10th", "Lap 1/2", "7 m behind #10" |
| place-lost-phone-915x412.jpg | phone landscape, after the strip fix | "DOWN TO 4TH · #2 GOT PAST"; the strip is one row shorter: place beside lap and gap |
| lead-tile.jpg | TV tile, Davo takes the lead | "INTO THE LEAD! · PASSED #3" in yellow, the biggest call (about 61 px); "1st Final lap", "25 m ahead of #3" |
| lead-phone-915x412.jpg | phone landscape | "YOU'RE IN THE LEAD! · PASSED #4", "1st", "17 m ahead of #4", the held-item chip under them |
| lead-phone-375x667-fixture.jpg | small phone portrait (fixture) | The lead toast fits at 375 px (it was cut to "YOU'RE IN THE LE…" before the fix) |
| lead-already-lost-tv.jpg | TV, round two | The defect that led to the live-place check: "INTO THE LEAD!" on Shazza's tile while her pill reads 2nd |
| calls-tv-12-seats.jpg | TV, twelve seats, one call put on every tile | Every kind of call fits inside a 476 px tile; the gap chip is hidden while a call is up, so nothing overlaps (see Not covered for why they are all up at once) |

`captures-r4.jsonl` and `summary-r4.json` are the last run's record (each still's tile and phone words; the counts).

## Defects found and fixed

- **The plan line was on the TV twice** (round 1): on each tile and again in a box across the bottom of the TV, over
  Kev's car. The box now shows only when there are no tiles (the Overview).
- **The phone's countdown banner cut its third line** at all three sizes (the banner's torn-edge mask). More padding;
  seen whole at 915x412, 412x915 and 375x667.
- **The gap line made the landscape strip a row taller** and pushed the sticks down. In landscape the place sits beside
  the lap and the gap; the strip is as tall as it was.
- **"YOU'RE IN THE LEAD!" was cut off at 375 px.** The lead's and the final lap's toasts scale with the width.
- **A sinking car was told every four seconds** (round 2, Shazza: six "DOWN TO…" calls in under half a minute). A place
  lost now waits eight seconds after a seat's last call, a place won four; the lead never waits.
- **A call could contradict the place beside it** (round 2: "INTO THE LEAD!" over a pill reading 2nd; round 3: "DOWN TO
  3RD" over 5th). After 0.6 s a place call is held to the place the seat has now: reworded if the car has moved further
  the same way, taken down if the place no longer holds, on the tile and the phone. A still taken inside that 0.6 s
  can still show the two a place apart (`captures-r4.jsonl`, race27-003 and -007).
- **On twelve tiles a call reached the gap chip.** The gap is hidden while a call is up.
- The gap text on the phone went from 13/14 px to 15 px.

## Remaining defects

- A race call sits at the top of the tile on top of the world, so for its two seconds it can cover hit callouts over
  cars far ahead (place-won-tile.jpg). A callout over a car close to the camera sits lower (place-lost-tile.jpg).
  br-654o.1.2.3 (hit callouts over a pack cover each other) is untouched and still open.
- On twelve tiles the countdown's big number covers part of the plan line on the two middle tiles while each digit is up.
- On a small portrait phone a toast covers the row of tool buttons for its two seconds (final-lap-phone-375x667.jpg);
  the item toasts already did. Taps still reach the buttons.
- Cars are named by number only ("PASSED #11"); bots have no names.
- The first-drive card hides while a call or the plan line is up and comes back after (it shares the lane).

## Not covered

- A real phone, a real TV, a GPU, Safari or WebKit: everything above is Chromium on a software renderer on eris.
  Whether the phone buzzes was checked only as the page asking for it (`race-calls.test.mjs` records the patterns).
- The Buttons and one-stick layouts' launch words ("Hold Brake · let go on GO!", "Hold the stick back…") were not
  stilled; only the default two-stick layout was.
- A laptop at 1366x768, and a full-screen toggle or resize while a call is up.
- calls-tv-12-seats.jpg was made by a scratch script whose page clock did not run, so calls that would have expired are
  all still up and "GO!" is still on screen; it shows sizes and positions only. Calls there were set by hand
  (`__jjRender.raceCall`), not made by the host.
- The Overview camera's countdown (the plan line in the middle of the TV) was not stilled.
- A one-lap race (no final-lap call by design) and a derby (the code makes no race calls and no gap there) were not
  looked at after the change, and no test covers the derby case.
