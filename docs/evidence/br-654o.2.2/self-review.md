# Self-review: the end of a round on the phone (br-654o.2.2) and on the TV (br-654o.2.7)

DustyGrove, 2026-12-15. One folder for both beads: they are one moment seen on two screens.

Everything below was drawn by Playwright's Chromium on eris. The live rooms ran through ANGLE on Vulkan on the RTX 2080
Super (`JJ_CHROMIUM_GPU=1`; each `summary.json` recorded `ANGLE (NVIDIA, Vulkan 1.4.341 (NVIDIA GeForce RTX 2080 SUPER))`).
The `tv-board-*` stills are the host's round fixture (`?roundfixture=results-N`) on SwiftShader. Not a phone, not the
owner's TV, not Safari.

## What was captured

`web/tests/journeys/live-room-capture.mjs`: a real room, TV 1920x1080, nine bots, three phones through the Join page
(Davo 915x412, Shazza 412x915, Kev 375x667; their cars on the sim's autopilot), a two-lap race on track seed 4
(`JJ_LIVE_ROUNDS=race:3`), stilled at a finish, 2 s after it, at the results and twice more into them. Kev's car was left
to its phone's held stick for the first 70 to 110 s (`JJ_LIVE_SLOW`, new) so that it runs out of time. Seven live rooms in
all (one before, six while fixing); a derby in one of them.

Before: 9178bb2a. After: each still is from the last live room or fixture run that shows its state, taken with the
code as it is committed with this file, except `after-derby-results-tv.jpg` (4571cd2e, before fixes 2, 3, 6 and 8 below)
and the six `after-finish-*`, `after-still-racing-*` and `after-results-phone-*` stills (fa2065b3; the phone's card did
not change after it).

## Looked at

| Still | Screen, state | What I checked |
|---|---|---|
| `before-finish-phone-915x412.jpg` | phone landscape, across the line (before) | a tilted banner, "Finished 1st! Waiting for the others": no time, the place in 26 px |
| `before-results-phone-915x412.jpg` | phone landscape, results (before) | the fault: nothing but READY. The page's banner said "You came 1st · 30 points" (captures.jsonl) and was drawn under the "#1 You" tray |
| `before-results-phone-412x915.jpg`, `before-results-phone-375x667.jpg` | portrait phones, results (before) | "You came 6th · 23 points" / "You came 10th · 20 points" on a banner above the turn-sideways card: 10th with 20 points and no word on why |
| `before-results-tv-gpu.jpg` | TV, results at 12 s (before, GPU) | on a GPU host the replay does play in a race (the empty panel in `docs/evidence/br-654o.1.2.1/results-tv.jpg` is the software host); players at 1, 6 and 10 among nine "Bot" rows, no award, no line of their own |
| `after-finish-phone-915x412.jpg` | phone landscape, across the line | FINISHED!, 1ST in the seat's colour at 68 px, 3:08.1, "Results in 48 s · watch the TV"; clear of the strip and the tray; the sticks under it |
| `after-finish-phone-412x915.jpg` | phone portrait, across the line | the same card under the tool rows, the turn-sideways card stood down |
| `after-still-racing-phone-375x667.jpg` | small phone, still racing while two have finished | unchanged: "Race ends in 45 s" in the strip, no card (the card is for a car that has finished) |
| `after-results-phone-915x412.jpg` | phone landscape, results, winner | YOU WON!, 1ST, 3:08.1, +30 pts, BEST COMEBACK up 4 places, "Vote for the next track here in 10 s" |
| `after-results-phone-412x915.jpg` | phone portrait, results, second | ROUND OVER, 2ND, 3:11.8, +23 pts, MOST HITS 21 landed, the vote line; READY above it stays live |
| `after-results-phone-375x667.jpg` | small phone, results, last and out of time | OUT OF TIME, 12TH, +15 pts, "3rd of 3 players", MOST TAKEDOWNS 3, the vote line; the card ends above the tray |
| `after-vote-phone-915x412.jpg`, `after-vote-phone-412x915.jpg`, `after-vote-phone-375x667.jpg` | the three phones with the vote open | the vote's three buttons with the round's line over them ("12th · +15 pts · Fastest car"); on the small phone the buttons are all in reach and the panel is clear of the tool row |
| `after-results-tv-0s.jpg`, `after-results-tv-12s.jpg` | TV, results as they appear and 6 s of game time later (GPU, final code) | the players' board along the bottom of the replay; the two stills lay over each other exactly (rows, foot, buttons); Keep this track has its outline; players' rows marked in the placings |
| `after-tv-board-3-players-9-bots-1920x1080.jpg` | TV fixture, no replay | the panel with no replay: the board in the middle of it, three two-line cards, a long name whole to 24 letters, "5th over the line · out of time" |
| `after-tv-board-1-player-9-bots-1920x1080.jpg` | TV fixture, one player and nine bots | "Your round", one card; the rest of the panel is stripes (see Remaining) |
| `after-tv-board-12-players-long-names-1920x1080.jpg` | TV fixture, twelve players | twelve one-line rows, every award in words, names cut with an ellipsis at the award's column |
| `after-tv-board-30-players-1920x1080.jpg` | TV fixture, thirty players (a sample, not a limit) | two columns of fifteen full lines after the fix below |
| `after-tv-board-12-players-laptop-1366x768.jpg` | laptop host, twelve players and three bots | every line whole; the award's number is small (see Remaining) |
| `after-derby-results-tv.jpg` | TV, derby results (GPU, at 4571cd2e) | the board on a derby too: derby points on each line, MOST HITS 33 landed, BIGGEST HIT +100 pts, TAKEDOWNS 3 (a number of its own, not a title: white, not saffron) |

## Defects found and fixed (each seen in a still, in order)

1. The first player's award read "Best laps here Cruz Missile 1:19.98 Davo": the host's best-laps line looked for
   `[data-best]` and found my award's attribute first. The award's attribute is `data-title`; the line asks for its own
   element.
2. The placings changed tier 6 s after they appeared (no times, then times): the results screen ended a caption's
   height higher while the announcer's caption was up, and every round opens with one. This is the bead's "the rows
   change height between 0 s and 12 s". The results now keep a lane for the caption (64 px, the caption's measured 56
   and some) on screens 900 px high and more. Two tries were short: 38 px (the wrong size variable) moved 17 px, 63 px
   of the wrong variable moved 3 px.
3. "Keep this track" lost its brush outline: it now holds its room from the first paint, so it was outlined and then
   its words were set again, which replaced the outline. Its words are set only when they change, and it is outlined
   again after.
4. The phone's time was a tenth off the TV tile's (3:07.2 against 3:07.1 in the journey): the tile cuts tenths, I had
   rounded. Both cut, and the phone's time is the tick the car crossed the line.
5. The small phone's card head sat on the launch meter, and "Next: vote for the next track here in 10 s" wrapped with
   "10 s" alone: the card starts 20 px lower and the line is "Vote for the next track here in 10 s".
6. Two players who both came from the back were both told BEST COMEBACK up 9 places while one of them had led the most:
   a title held alone now comes before a shared one.
7. Thirty players fell to badge-and-award rows with no names: the one-line row's floor is 34 px, and thirty get full
   lines.
8. Three players' names were cut at 14 letters with half the card empty: 24, and the card's own width does the rest.
9. A bigger type for a few players cut an award's name ("Best comeback…"): the cards grow taller, the type stays.
10. With the vote open on the 375x667 phone the turn-sideways card sat over the vote's second and third buttons, and
    the panel (taller by my line) reached up over the tool row. The card stands down while the vote is open; on a
    narrow phone the panel sits lower with shorter buttons and its line is one line.

## Remaining defects

- **One player among bots, no replay:** the board is one card and the panel under it is empty stripes
  (`after-tv-board-1-player-9-bots-1920x1080.jpg`). On a host that records a replay the panel is the replay. Not fixed:
  br-654o.2.11.
- **A laptop host (under 900 px high) keeps no caption lane:** its placings still refit when the caption goes. Eleven
  rows at 1280x720 need the room (the lane put them under their readable size).
- **Laptop host, twelve players:** the award's number ("4 landed") is about 11 px.
- **The phone says "the next track" after a derby too** (the TV says "arena"); the phone is not told the next mode.
  This and the two laptop items: br-654o.2.12.
- **A phone-size host in short landscape loses the board when Hide replay is pressed** (the panel goes, as before).
- "Best comeback" is common with bots: players start behind them, so the winner has usually gained most places.

## Not covered

- No real phone, no real TV, no WebKit run. iPhone Safari has no vibration; the card does not depend on it.
- A full-screen toggle and a resize of the phone during the card (the card is plain CSS on the play screen; the host's
  board is refitted by the same observer as the placings, which the reel journey exercises at four sizes).
- The vote's result ("Next: Rematch · tap READY to go again") and the flyover: the capture ends before the vote closes.
  Read from the code only.
- A software host's live room after the change (the fixture stills stand in for the panel with no replay).
- Twelve and thirty players in a live room (fixture only).
