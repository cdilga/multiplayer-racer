# Self-review br-654o.1.2.1 (weapons seen in use and landing, from real rooms)

Builds: the working tree at aa162c3f, bdb32e2b and the commit after it (unpushed while the rooms ran), built on eris
(jj-server, the WASM host, a Vite build) and played by `web/tests/journeys/live-room-capture.mjs`: a TV page at
1920x1080, nine bots added from the Host menu, three phones through the real Join page over WebRTC (Davo 915x412,
Shazza 412x915, Kev 375x667). Rooms: races on track seeds 4 (a fork), 28 (jumps, loops, a fork, creek dips), 29 (a
bridge and a jump), two laps, and a derby. The rooms ran in real time; the script paused the sim and the page clock only
while a still was taken. Browser: Playwright Chromium on SwiftShader with touch contexts. Not a phone, not Safari, not the
owner's TV. The phones' cars were driven by the sim's autopilot and fired their items through the test surface about
1.4 s after drawing them; the bots played by themselves. eris load: 2.0 before the full run, 12 after it (a CI browser
slot ran beside it; `summary-full.json`).

SwiftShader draws the **plain look** with particle effects off (`render/backend.ts`), so the full run's stills have no
sparks, flames or rings in them. One short race was run again with `&look=on` to see those.

## Looked at

Weapons (tiles are one player's TV tile at the TV's own pixels):
- `hit-pie-tile.jpg`, `hit-pie-phone-915x412.jpg`: Davo pied. "PIED BY #5 / SHIELDED FOR 3 S" over each car hit, "PIED
  #..!" over the thrower, the puddle on the road; the phone says "PIED! shielded for 3 s". Readable.
- `used-boomerang-tile.jpg`, `hit-boomerang-thrower-tile.jpg`: Kev throws ("BOOMERANG!") and lands it ("BOOMERANGED #9!"
  over his car, the red one over the car hit cut by the tile's edge).
- `refused-victim-tile.jpg`: a boomerang reaching Shazza inside her shield; she still reads "BOOMERANGED BY #4 / SHIELDED
  FOR 3 S".
- `callouts-pile-tile.jpg`, `callouts-stacked-tinnie-tile.jpg`: four callouts on top of each other in a pack; the
  tinnie's own callout hidden behind a hit's.
- `tv-prompt-over-callouts.jpg`, `overtake-prompt-tile.jpg`: the first-drive card over the callouts.
- `tv-swoop-back-on-road.jpg` (whole TV): "SWOOP!" over two cars letting magpies go, "BACK ON THE ROAD · Back in 1 s".
- `drawn-tinnie-phone-412x915.jpg`: the draw toast and chip upright.
- `tinnie-plain-look-tile.jpg`: a tinnie on in the plain look: nothing to see on the tile.
- With the look on: `shield-ring-too-big-look-on-tile.jpg` (my first, too large ring hiding the cars),
  `shield-ring-look-on-tv.jpg` (the ring round a car just thonged, seen from three tiles), `sanga-look-on-tile.jpg`
  ("TANKED UP!"), and at the committed size `shield-ring-final-look-on-tile.jpg` (Shazza's bunger has blasted the car
  ahead: pale blue bubbles ring it, the car still visible, "TAKEDOWN! BOOST" over her own) and
  `thonged-into-cliff-look-on-tile.jpg` (Davo thonged off the road: the callout reads, the ring is not clear, and the
  camera is against a cliff wall).
- Derby: `derby-start-tv.jpg` ("#1 BLASTED #4!" in the overview), `derby-results-tv.jpg`.

The race as a whole: `race-countdown-tv.jpg`, `race-countdown-phone-412x915.jpg`, `race-start-tv.jpg`,
`fork-20m-tile.jpg`, `fork-5m-tile.jpg`, `bridge-tile.jpg`, `jump-tile.jpg`, `missed-gate-tile.jpg`, `wrecked-tile.jpg`,
`final-lap-tile.jpg`, `finish-tv.jpg`, `finish-phone-915x412.jpg`, `results-tv.jpg`, `results-12s-tv.jpg`,
`results-phone-915x412.jpg`.

## The eight race items: seen used, seen landing

"Picture" is a still I looked at; "words" were read off the phone page at the moment (`captures.jsonl` on eris).

| Item | Used | Landed |
|---|---|---|
| Boomerang | picture (TV "BOOMERANG!"), words ("BOOMERANG! BOOMERANG AWAY") | picture (TV, thrower and victim), words ("BOOMERANGED 'EM!", "BOOMERANGED! shielded for 3 s") |
| Thong | words ("THWACK! THONG AWAY") | picture (TV "THONGED #3!", "THONGED BY #7"), words ("THONGED 'EM!", "THONGED! shielded for 3 s") |
| Servo pie | words; the puddle in a picture | picture (TV and phone), words ("PIED 'EM!") |
| Magpie | picture (TV "SWOOP!"), words ("SWOOP! MAGPIE AWAY") | picture (small, "SWOOPED BY #12" over a car ahead in `fork-20m-tile.jpg`), words ("SWOOPED! shielded for 3 s") |
| Bunger | words ("BUNGER! BUNGER AWAY"); no TV picture looked at | picture in the derby ("#1 BLASTED #4!"), words in races ("BLASTED! shielded for 3 s"); no race TV picture looked at |
| Esky | picture (phone "ESKY DROP! ESKY AWAY"; the box on the road) | picture (TV "ESKIED #1!" in `fork-5m-tile.jpg`), words ("ESKIED 'EM!", "ESKIED! shielded for 3 s") |
| Tinnie | words ("PSSST!", and the phone's chip counting "PSSST! 4.2S" down) | does not hit. On the TV nothing lasting was seen: see Not covered |
| Sanga | picture (TV "TANKED UP!"), words | does not hit |

Counts for the whole room (bots included) are in `summary-full.json`: in the two-lap race on seed 28, pie 34 used and 35
hits, thong 32 and 17, esky 30 and 22, boomerang 23 and 7, bunger 15 and 4, magpie 13 and 1, tinnie 29, sanga 36, and 10
hits refused by the shield. Roo bar: used 41 times in the derby (phone "ROO BAR!").

## Defects found and fixed

1. **A hit the shield refused said nothing and could not be subscribed to.** The sim's item ledger now records it (once
   per use and car, not hashed), the host sends `ItemShielded`, and the TV pops "NO HIT · #n SHIELDED" over the thrower
   (host test `a_weapon_use_and_its_hit_reach_the_tv_and_both_phones` flings a second thong at a shielded car). A
   boomerang's way back through the car it just hit is not counted. The event reached the TV 17 times in one race.
   **The NO HIT callout itself is not in any still I looked at**: no refusal of one of our phones' throws was stilled.
2. **The shield's ring.** Unseen until the look was switched on, where the first, enlarged version hid the cars
   (`shield-ring-too-big-look-on-tile.jpg`). It is now between the original and that, and was seen at that size once
   (`shield-ring-final-look-on-tile.jpg`): it reads as a ring of bubbles round the car hit. On a second car in the same
   run it was not clear. Software rendering with `&look=on`, not a GPU.
3. **The capture.** A held clock was the last worker's trap; a free-running room on SwiftShader had the opposite one
   (stills seconds late, callouts gone). The script pauses the sim in the page at the fact and the page clock from node.

## Remaining defects (each a bead)

- br-654o.1.2.2: the first-drive card covers hit callouts, the player's own included.
- br-654o.1.2.3: callouts pile up over a pack and are cut at a tile's edge.
- br-654o.1.2.4: derby header line clipped; cars start stacked with nameplates over each other.
- br-654o.2.1 to br-654o.2.7: the race-clarity defects (start, phone at finish and results, fork, final lap, places and
  gap, missed gate, results on the TV).

## Not covered

- **The tinnie on the TV with the look on**, and the original (smaller) shield ring: not seen. The plain look shows
  nothing for a tinnie; whether a GPU host's blue exhaust reads is unjudged.
- **"NO HIT" over the thrower**: tested, not seen in a picture.
- A race TV picture of a bunger being lobbed (its blast's aftermath is in `shield-ring-final-look-on-tile.jpg`).
- A car thonged off the road with the camera left facing a cliff (`thonged-into-cliff-look-on-tile.jpg`): seen once, not
  filed.
- The bridge-and-jump track (seed 29): the host handed the three phone cars back to the phones 13 s in (fresh input
  after a dropout), they held full throttle with nobody steering and never finished a lap, so that round's stills are of
  wrecks. The script now asks for the autopilot on every tick; the round was not run again. Its jump was not stilled.
- On seed 4 none of the three phone cars finished two laps in 423 s of race time (all three reached the last lap). Not
  investigated.
- 1366x768, WebKit, a full-screen toggle, real hardware, a GPU. Derby hits on the phones' derby HUD were not looked at.
