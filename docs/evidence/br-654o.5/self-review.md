# Self-review br-654o.5: a whole evening on the published preview (JadeCliff, 2026-12-16)

## What was played

| Run | Build | Host | What |
|---|---|---|---|
| ev4 (the record) | published `v02-ea3b1cf7`, `https://jammers-preview.dilger.dev/p/v02-ea3b1cf7/` (it contains ea3b1cf7, the held-stick fix) | Playwright Chromium on eris, ANGLE on Vulkan on the RTX 2080 Super, TV page 1920x1080 | race (track 28), race (track 29), derby (arena), one host page, 757 s |
| ev2, ev3 | the same preview | the same | a first race alone; then race, race and a third round that was not a derby (my script looked for the Host menu mid-race, where the TV offers Pause). ev3 used the phone's Leave button for the leaver |
| ev5 (after) | a build of bd036cd9 plus this bead's fixes, served by `jj-server` on eris's loopback | the same | the same evening again, 751 s |
| ev6 | the same local build | Chromium on SwiftShader (software) | one race, two bots, for the held-stick question |

Six Normal bots from the Host menu. Phones through the real pages: A 915x412 and B 412x915 typed the TV's code into
the landing page's join card, C 375x667 and D 667x375 opened the QR's link; names and cars left as given. E 390x844
walked in mid-race in round 2 with one tap; F 844x390 walked into the derby typing A's name. A is a regular (launches on
GO, lifts for bends, takes the fork's branch, Driving help Off from Settings in round 2), B a newcomer (thumbs resting
through GO, tutorial left up, never lifts below 12 m/s; put down untouched for round 2), C slow and off the road twice
(tab closed mid-race in round 2, join link opened again), D a regular. Every stick was moved by CDP touch events on the
page's own zones (`web/tests/journeys/evening-capture.mjs`); nothing was put past the page. **A scripted touch in desktop
Chromium is not a phone or a person, and eris to the preview is a wired LAN and a tunnel, not Wi-Fi.**

Each still was taken with every text box on the screen and its rectangle, the room's view and each phone's
`__jjController.inspect()`; 374 stills in ev4, taken a median 0.00 s and at most 0.64 s after the moment they are named
for. (ev5's first 30 s of stills ran up to 30 s late and ev6's minutes late: those are not used below.)

## The round loop, in seconds (ev4; ev5 within 0.1 s)

| | Round 1 to 2 | Round 2 to derby |
|---|---|---|
| Race length | 241.5 | 239.8 (the derby: 180.4) |
| Results to the next green light, nobody pressing Ready | 33.7 (two votes cast) | 33.8 (no phone touched; the host picked Derby on the TV) |
| Last player over the line to the next green light | 49.5 | 64.5 (30.8 of it waiting for the round's clock) |

Screens that left a player with nothing to do and nothing said: **two**. (1) After GO with the thumbs down since the
vote: the sticks were dead and nothing said so (fixed, below). (2) A car stopped off the road facing a cliff had no
words on its tile for several seconds before "Stuck? Tap ↺" (br-654o.3.1 is the camera). Every other wait had its
words: "Race ends in N s" / "Results in N s", "Get your phone out: the vote opens in 8 s", "Next track? N s", "it starts
by itself", "Get ready: N".

## Looked at

| Still | Screen, state | What I checked, what I saw |
|---|---|---|
| `before-lobby-phones.jpg` | four phones, Lobby (ev2) | Upright: the yellow "Tap Ready when you are" is there. Sideways (915x412, 667x375): it is not; "#1 You" is where it should be. Tutorial card left up on B covers its strip |
| `r1-countdown-tv.jpg` | TV, countdown, 4 tiles | Plan line on every tile, L-plates. The digit covers tile 4's number badge and tile 2's Boost label |
| `r1-go+5s-tv.jpg`, `r1-go+5s-phones.jpg` | TV and phones 5 s after GO | "PIED #2!" large over the thrower's car, "PIED BY #1 · SHIELDED FOR 3 S" large on the victim's tile, small tags on the rest: five cars pied by one pie. Phones: draw toast with its second line, chip in the strip; the strip has grown and the Launch label is cut under it (br-654o.3.6.3); "#N You" box between the sticks |
| `r1-fork-cue-tv.jpg` | TV, fork approach | "FORK 130 m", Road left, Shortcut right with "gravel · 10 m shorter", arrows: clear. "SWOOPED #9!" on another tile. Tile 3's camera faces a cliff; tile 2's tutorial caption is 11 px on this 1440 px still |
| `before-r1-results-tv.jpg`, `r1-results-phones.jpg` | TV results and phone cards, round 1 | Placings with bots, players' points among players, awards. **The players' cards are cut through their second line.** Phone cards agree with the TV rows (place, time, points, award); three of four say OUT OF TIME |
| `before-vote-over-sticks-phones.jpg` | four phones, vote open | The vote panel covers both sticks on 667x375 and 375x667, the lower half of them on 412x915 |
| `r2-idle-cue-tv.jpg`, `before-idle-cue-phone.jpg` | TV and the untouched phone 15 s after GO | Phone: "Still there? Steer to keep your ca" **runs off both edges**. TV: the announcer's caption lies over "Stuck? Tap ↺" on tile 3 |
| `r2-newcomer-tv.jpg` | TV, the late joiner's first seconds | "#11 WOODY IS IN! dropping in at the back" over its new tile, tutorial caption above it, "Autopilot" chip on the untouched phone's tile, "UP TO 5TH! PASSED #5" on another: all in their places |
| `r2-missed-gate-tv.jpg` | TV, five tiles and the join card | "MISSED GATE! Gate to your right · 240 m · Or keep driving: back on the road in 1 s", "FINISHED! 7th 3:18.6", "Race ends in 17 s" on the rest. The Autopilot chip is cut at tile 5's edge by a few px; the announcer's caption over an item line |
| `r2-results-six-tv.jpg` | TV results, six players (ev3) | One-line cards, whole. The untouched phone is 1ST with MOST HITS. Placings read 9, 10, 11, 13 |
| `before-r3-derby-countdown-tv.jpg` | TV, derby countdown (ev4) | The how-to-win card is clear. **"#11 Larrikin" is on two cars.** Header rule line clipped, cars stacked under the digit (br-654o.1.2.4) |
| `r3-derby-42s-tv.jpg` | TV, derby, 42 s in | One arena view, plates over cars. **The header's score strip is cut at both ends** (six players). "#12 Tezza #12" |
| `r3-derby-phones.jpg` | six phones mid-derby | Car diagram, "Hit with your nose · side hits score double", wheels %, points and time left on every phone, upright and sideways; toasts sit over the tools for their second |
| `r3-derby-results-tv.jpg` | TV, derby results | "DERBY 3 COMPLETE", derby points, round points and totals, awards, "Next round: Derby". Nothing cut |
| `after-r1-results-tv.jpg` | TV results, round 1, fixed build (ev5) | Both lines of each card whole ("MOST HITS 12 landed" over "7th over the line · 3:31.3") at 20 px type |
| `after-vote-phones.jpg` | the vote on four phones, fixed build (state opener) | Sideways the three buttons are stacked between the sticks, both sticks clear. Upright the panel still covers the inner half of both bases (br-654o.2.17) |
| `after-idle-cue-phones.jpg` | the idle cue at 375x667 and 412x915, fixed build (state opener) | Two lines, whole |
| `after-r3-derby-countdown-tv.jpg`, `after-r3-derby-countdown-phones.jpg` | derby countdown, fixed build (ev5) | Eleven cars, eleven different plates ("#11 Tommo" once, "#10 Bot"). "Get ready: 2" is on the sideways phones too, above the "You" box |

## Remaining defects, and the whole list ranked by what a player would feel

Every row not marked Fixed is a remaining defect with its bead. Cross-feature faults (two changes of the last three days disagreeing on one screen) are marked ✕.

| # | What | Where seen | What a player feels | State |
|---|---|---|---|---|
| 1 ✕ | Thumbs put down during the vote are dead after GO (vote panel × held thumbs and the launch hint) | ev3 round 2: 667x375 dead 12.6 s until Recover was tapped, 375x667 15 s and the idle cue. ev4: 2 phones at round 2's GO, 4 of 5 at the derby's (`dead-thumbs` in the timeline: `sticks.*.touch` false while the thumb moves) | "My car won't go", at the start of every round after the first, on every phone under 915x412 | **Fixed**: the panel passes touches, its buttons stacked between the sticks sideways. ev5 before the stacking: one stick of one phone |
| 2 ✕ | A phone nobody touches scores and wins awards (idle autopilot × players' points) | ev4 round 2: untouched 412x915 phone 8th, 3:24.6, +23, MOST HITS, ahead of a driving player. ev3: TOP PLAYER, +30 | The player who left the room beat me | br-654o.2.13 (owner's ruling) |
| 3 ✕ | Most players are OUT OF TIME in the first race (round clock × Normal bots) | Round 1 of ev2, ev3, ev4, ev5: 2, 0, 1 and 1 of 4 scripted players finished; one crossed the line 0.8 s after the results | The first card of the evening says I failed | br-654o.2.14 (measure with people first) |
| 4 ✕ | Results: the players' cards cut through the second line (replay × players' board) | Round 1 results, 1920x1080, 4 players | The award under my name is half a line | **Fixed** |
| 5 | Derby: the header's score strip cut at both ends | Derby, 6 players, 1080p | Two players have no score on the TV | br-654o.1.2.4.1 |
| 6 ✕ | Two cars with the late joiner's plate at the next countdown (fixed numbers × the next grid) | Derby countdown after round 2's mid-race join | "Which one is me?" | **Fixed** |
| 7 ✕ | Sideways: "Tap Ready when you are", "Ready! Waiting…", a derby's "Get ready: N" under the "You" box (yellow Ready line × players' tray) | Lobby and derby countdown, 915x412 and 667x375 | The line meant to tell me what to do is not there | **Fixed** |
| 8 | The idle cue runs off an upright phone | 412x915, 15 s after GO | I cannot read why my car is about to be taken | **Fixed** |
| 9 | One pie at the first boxes hits five cars; a derby's item hits take the sticks 20 to 25 s in 180 | Round 1, 5 s after GO, three evenings; ev4 derby `drive.jsonl` | PIED! before I have steered; in a derby I am a passenger a fifth of the time | br-654o.1.4 |
| 10 ✕ | Countdown digit over tile 4's number; announcer's caption over a tile's bottom slot; tutorial caption 14 px | Countdown; races with the announcer talking | I cannot find my tile's number at the one moment I look for it | br-654o.2.15 |
| 11 | The phone at a derby's countdown says only "Get ready" | Derby countdown, all five phones | I do not know the game changed | br-654o.2.16 |
| 12 | A finished player waits for the clock, then 34 s | Round 2: 64.5 s from the last finish to green | A minute of watching | br-654o.4.3 (open) |
| 13 | "#12 Tezza #12"; placings 9, 10, 11, 13 after a Leave; Leave then scan again is a new player with no points | ev3 round 2, ev4 derby | Small confusions | br-654o.4.7 |
| 14 | Put back at the same spot before a jump every 11 s, five times | ev5 round 1, the newcomer's thumb on Some | Stuck in a loop to the end of the race | comment on br-654o.2.9.1 (open) |
| 15 | Stick zones move when a chip joins the strip; the Launch label cut under it | Every race | Covered | br-654o.3.6.3 (open) |
| 16 | Upright, the vote panel over the inner half of both sticks; 667x375 tutorial card over the Ready line | After the fix | A thumb a little inside its stick votes | br-654o.2.17 |
| 17 | The camera faces a cliff after a car leaves the road; derby rule line clipped and cars stacked | Round 1; derby countdown | Covered | br-654o.3.1, br-654o.1.2.4 (open) |
| 18 | The preview's signalling answered 502 six times on every page in two of three evenings | ev2, ev3 (`summary.json` badResponses); none in ev4 | Nothing seen: play rides WebRTC. A join in those seconds was not tried | not filed |

## Defects found and fixed (each fails its test without the fix, passes with it; SwiftShader and RTX)

| Fix | Files | Test |
|---|---|---|
| The vote panel takes touches on its buttons only; sideways its buttons are stacked between the sticks | `controller.css`, `layout-short.css` | `c03-states.test.mjs` "a thumb put down on the vote panel…" (new state opener `&vote=1`) |
| A two-line player card sizes its type for two lines | `web/host/src/round/screens.ts` | `round-screens.test.mjs` "over a replay, every line of a player's card is whole" |
| Sideways, the round banner sits above the players' tray | `layout-short.css` | `c07-landscape-short.test.mjs` (now checks the tray) |
| Upright, a long banner folds | `layout-short.css` | `c03-states.test.mjs` "the idle cue is whole…" (new state opener `&idle=1`) |
| A seat given another car leaves no name, number or paint on the old one | `web/host/src/main.ts` | `drop-in-numbers.test.mjs`, now through the next round's countdown |

Loop 1 (ev2 to ev4) found them; loop 2 (ev5 on the fixed build) showed 4 and 6 to 8 gone in a real room and one stick
of one phone still dead at GO (the left thumb of the 667x375 phone lands on the Rematch button), which the stacked
buttons answer; that last step is held by the state test and stills (`after-vote-phones.jpg`), not by a third evening.

## What the seams did

- **Driving help Some against the thumb** (ev4, 5 samples a second of what each thumb asked beside what the sim applied): steering differed from the stick by 0.07 to 0.11 of its travel on Some and 0.10 on Off; the sim steered against a thumb in 1 to 4 samples of about 1,000 a race, at jumps. Nothing at the fork, after a hit, or at the launch. With Some a regular holding full throttle was braked 8 to 10 % of the race and unpowered another 11 to 14 %; on Off 0 % and 5 % (spin-outs and wrecks).
- **Launch:** left stick back through the countdown, forward on GO: "Perfect", 10 m/s 0.3 s after GO. Thumbs resting through GO with nothing over the zones: throttle applied within 0.3 s.
- **A hit:** the sticks are taken for 1.0 to 1.6 s by an item hit and 1.1 s by a wreck, then come back to the same held thumb.
- **Numbers:** a mid-race joiner is #11 beside six bots (#5 to #10) and four seats; nobody is renumbered; a closed tab came back to seat 3 in 4 ms with its number and points.
- **Idle phone:** cue at 15 s, then the autopilot; the tile says Autopilot; it is on the next grid without a Ready, and drives at once when picked up.
- **Derby:** the TV's card says how to win at the countdown; the phones say it once the round runs.

## The held-stick journey that is red in CI (c02-held-thumb, runs 30860 and 30862)

On a build with ea3b1cf7, with real touches: a sideways phone (667x375) with its thumbs down since before GO, right
thumb alone to the rim at GO, got steer −1 from the first sample 0.2 s later, in both evenings (ev4 on the preview,
ev5 on the local build), and both sideways phones steered through every race at the rim. On the software host (ev6)
both sideways phones drove from GO and nothing was dead; my loop ran once every 1.5 s there (the TV page's main thread
is that busy), so that run cannot time anything and the rim probe took no sample. What I can say of the two failures:
the upright one in 30860 read the car on the autopilot at 28 m/s (the 15 s idle rule had taken it while the thumbs
were at rest), and 30862's "item is still held: null" is an item used while the journey's own autopilot held the car:
both are the journey racing the page on a slow host. The sideways one in 30860 (right thumb at the rim, the sim
applied nothing for 10 s, autopilot off, speed 0.02) I did not reproduce; a room paused for a performance stall
(br-42ht) would read exactly so, unverified. The one way I found for a held thumb to be dead after GO is defect 1.

## Not covered

- A phone in a hand, a person's thumb, Wi-Fi, sound, haptics, a camera scanning the QR, a TV across a room, WebKit.
- The Host page opened plain as a household does: every room here was `host?room&test=live&seed=27` (the test surface
  gives the cars' poses; it skips the clip recorder).
- Two tiles: every race had four to six.
- A third evening on the fixed build after the vote's buttons were stacked.
- Whether the players' pace against the bots is what people would do: the scripted regular finished behind every
  Normal bot, the scripted newcomer mostly ran out of time.
