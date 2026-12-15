# Drop in and play, timed (br-654o.4), CoralMarsh, 2026-12-15

Owner, 14 Dec 2026: "everyone drops in ... and good UX". Someone walks into the room mid-game, scans the code on the TV
and is driving before they have sat down. This is every way in, walked through the real Join page and the real host
before anything was changed, and again after.

## How it was measured

`web/tests/journeys/drop-in-capture.mjs`: a host page at 1920x1080 (`host?room&test=live`), three bots from the Host
menu, one resident phone so a round can run, then a newcomer on a fresh phone-sized page with nothing stored. The
newcomer does the least a person could: Join with the name offered, take the car offered, press Ready only in the Lobby,
put away only what covers the sticks while their car is on the road, push the left stick up. The clock starts as the
join link (the QR's target) is opened and stops when the sim applies that thumb to that seat's own car (a CDP touch on
the stick: its handlers, the wire and WebRTC are in the path).

- **Before:** the published preview `v02-a22455b0`, opened from eris over its public address.
- **After:** this branch built and served on eris (`jj-server`, loopback). Its seconds leave out the tunnel's page load
  (about 0.6 s in the before rows); the taps and screens compare directly. Not yet timed on a published preview.
- Both: Playwright Chromium on eris's RTX 2080 Super, every page in one browser on one machine. **Not a phone, not
  Wi-Fi, not TURN, not a person:** the script taps the instant a screen appears. A person reads each screen first, so
  the number of screens is the cost that matters; at about 2.5 s a screen (an assumption, not a measurement) a Lobby join
  was about 12 s of screens before and about 7 s after, a mid-race join on an upright phone about 5 s before and 2.5 s
  after.

## Every way in: seconds / taps (screens met)

| Way in | Phone | Before | After | TV as they arrive (after) |
|---|---|---|---|---|
| Lobby | 375x667 | 5.8 / 5 (join, car, turn sideways, tutorial, Ready) | 4.8 / 3 (join, car, Ready) | their card in the Lobby (not stilled: the round had begun before the TV was photographed) |
| Lobby | 412x915 | 6.1 / 5 (join, car, turn sideways, tutorial, Ready) | 4.7 / 3 (join, car, Ready) | their card in the Lobby (not stilled: the round had begun before the TV was photographed) |
| Lobby | 915x412 | 5.9 / 4 (join, car, tutorial, Ready) | 4.8 / 3 (join, car, Ready) | their card in the Lobby (not stilled: the round had begun before the TV was photographed) |
| Mid-race | 375x667 | 1.7 / 2 (join, turn sideways) | 0.4 / 1 (join) | own tile, "#2 NAME IS IN! dropping in at the back" |
| Mid-race | 412x915 | 1.3 / 2 (join, turn sideways) | 0.4 / 1 (join) | the same |
| Mid-race | 915x412 | 1.0 / 1 (join) | 0.4 / 1 (join) | the same |
| Mid-derby | 375x667 | 1.4 / 2 (join, turn sideways) | 0.4 / 1 (join) | top of the overview, "... dropping into the bowl" |
| Mid-derby | 412x915 | 1.3 / 2 (join, turn sideways) | 0.4 / 1 (join) | the same |
| Mid-derby | 915x412 | 1.2 / 1 (join) | 0.4 / 1 (join) | the same |
| Last lap | 375x667 | 1.4 / 2 (join, turn sideways) | 0.4 / 1 (join) | own tile, as mid-race |
| Last lap | 412x915 | 1.4 / 2 (join, turn sideways) | 0.5 / 1 (join) | the same |
| Last lap | 915x412 | not run (the room's setup timed out once) | 0.5 / 1 (join) | the same |
| Results | 375x667 | 32.4 / 2 (join, turn sideways at the countdown) | 32.4 / 1 (join) | top of the results, "... racing from the next round" |
| Results | 412x915 | 32.4 / 2 | 32.4 / 1 (join) | the same |
| Results | 915x412 | 32.2 / 1 (join) | 32.5 / 1 (join) | the same |
| Vote | 375x667 | 24.0 / 2 | 24.1 / 1 (join) | the same |
| Vote | 412x915 | 24.0 / 2 | 24.1 / 1 (join) | the same |
| Vote | 915x412 | 24.2 / 1 (join) | 24.1 / 1 (join) | the same |

The Lobby rows include the round's start (the resident readies the moment the newcomer does): Ready was pressed at
1.7 to 1.8 s before and 0.6 to 0.7 s after; the rest is the map and the countdown. Before, the script skipped the
tutorial to reach Ready; on an upright phone that was forced (the coaching card sat over Ready), sideways it was not.

**Against the target (20 s, a stated small number of taps, nothing typed):** met for the Lobby, a race, a derby and the
last lap, with one tap (three in a Lobby: Join, Use this vehicle, Ready) and nothing typed. **Not met for a join on the
results (32 s) or the vote (24 s):** the newcomer is in the next round having pressed nothing, and waits for the room
(br-654o.4.3 carries the decision and the fix).

## Where the seconds and the screens went (before)

1. **An upright newcomer in a running race or derby met "Turn sideways" over both sticks with their car already on the
   road** (`before-race-412x915-turn-sideways.jpg`): a second screen, or turning a phone that may be rotation-locked.
2. **In an upright Lobby the coaching card sat over the toolbar's Ready** (`before-lobby-412x915-tutorial-over-ready.jpg`)
   while the line in the middle said "Tap Ready when you are" and was not a button: five screens to get going.
3. **The phone said nothing to a mid-race newcomer:** no word that they were in, where, or what to push.
4. **The TV did not say who:** a new tile appeared with the car's number flashed over it, and a caption in
   small type read "another driver's joined in" (`before-race-412x915-tv-arrive-1s.jpg`).
5. **On the results a newcomer read "Round complete"** and then "tap READY to go again": neither is theirs, and nobody
   has to tap Ready (the round starts by itself with everyone in it).
6. **A derby showed no join code at all** (`before-derby-915x412-tv-after-3s.jpg`): the footer's code only docked for a race's grid.

## What changed

| Change | Why it saves time or removes a dead end |
|---|---|
| While a round runs, "Turn sideways" is one line under the sticks and takes no touches (it is still the card in the Lobby; R101 still asks). | One screen fewer for every upright newcomer: the sticks work the moment they are seated. |
| A newcomer who joins a running round reads "You're in, at the back! Left stick up to go · right stick steers" (a derby: "You're in the derby! Left stick up to go · ram for points"), in their own controls' words, until their first push of a stick or 12 s. | They know they are in, where, and the one thing to do, without looking for their tile first. |
| On the results: "You're in!" with "Vote for the next track here in N s"; in the vote "You're in the next round · pick its track"; after it "... you're in the next round, nothing to press". | A newcomer between rounds is told in one line what is happening and that nothing is needed. |
| The results' next line for everyone is "it starts by itself · READY skips the wait" (was "tap READY to go again"). | Nobody is told a tap is needed when it is not. |
| In the Lobby the line "Tap Ready when you are" is Ready. | It looked like a button; on an upright phone it is now the Ready a thumb can reach past the coaching card (R110). |
| The TV calls who walked in: "#2 MACCA IS IN!" in their colour with what happens to them, over their own new tile in a race, at the top of the screen in a derby, the countdown, the results and the vote (4.5 s; any number at once). | The room sees who arrived and the newcomer finds their tile by their own name. |
| A round with no grid cell for the join code docks it in the footer (a derby's overview, a race watched in Overview, the countdown). | The TV carries a code at every moment. It is the small docked one (46 px, 1.3 px a module at 1080p): br-654o.4.1. |

## Back, reload, lock and resume, a dropped link, a second join

| What the player does | What happens | Held by |
|---|---|---|
| Back, then forward (or the link again) | The same seat and number, no Join card, nobody added to the room | `drop-in.test.mjs` (new) |
| Closes the tab and scans again | The same seat, no Join card | `drop-in.test.mjs` (new) |
| Reload | The same seat within about 10 s, mid-race too | `c03-resume`, `jn6b-reload-mid-race` |
| Screen locked or the page hidden 30 s with the network cut | The autopilot holds the car; the same seat within 3 s of coming back | `c03-resume`, `g03-android-background` (emulator lane) |
| The connection drops | Autopilot within about 2 s, the room never pauses, the car comes back with no press | `jn6-jn7`, `c13-one-join` |
| The link opened in a second tab | The newer tab plays; the older says "Playing in another tab" with "Use this one" | `c03-resume` |
| Removed by the host | "The host removed you", Join again is a new player | `g07-join-again` |
| Leave (two taps) | "That room has ended": wrong words and no way back but the code (br-654o.4.5) | not fixed |

Not run this session for a seat that itself joined mid-round: lock and resume, and a dropped link (br-654o.4.4).

## The round loop, untouched

One resident phone that pressed Ready once to start round 1 and nothing after, three bots, a one-lap race, preview
`v02-a22455b0`: the first finisher at 91.9 s, the results 22.7 s later (the finish window; every car was in), the vote
opened 9.7 s after the results, closed 14.9 s later, the flyover took 6.2 s, the countdown 3.1 s. **Results to the next
green light: 33.9 s; first finisher to green: 56.6 s.** The phone that never pressed Ready was on the next grid, and so
were both newcomers in the journey. Every room here started on everyone's Ready; the host's one-press Start was read
in the code and the Lobby's hint, not exercised (br-654o.4.4).

## What a real phone adds that this could not measure

- **The scan.** Pointing a camera at the TV and the browser opening: seconds, and only where the code is big enough.
  In the Lobby it is; in a race with no spare tile, a derby, the results and the vote it is 46 px (about 29 mm on a
  55-inch TV), which no phone reads from a couch (br-654o.4.1). Until then the way in mid-round is the big card (a press
  on the host's footer code, which pauses the race) or typing the address and the four letters.
- **The page over the tunnel on Wi-Fi or mobile data, cold.** From eris the join card was up 0.7 to 0.9 s after the
  link was opened; a phone's first visit downloads and compiles the controller bundle and its WASM.
- **WebRTC through STUN or TURN.** On loopback the Join card (the link is up by then) showed 0.2 s after the link was
  opened; a relayed path takes longer.
- **Full screen and the wake lock,** asked for on the Join tap, and iOS Safari, which has neither in a tab.
- **A person:** reading each screen, and a thumb finding the stick.

## Also seen, not fixed here

- A newcomer's arrival renumbers the bots mid-round (the resident's tile said "BOOMERANGED BY #2" a second after the
  newcomer became #2; a derby shows two "#3 Bot"): br-654o.4.2.
- The derby header's rule line is clipped at 1080p: br-654o.4.5.
- br-6pjn (C06, a mid-race newcomer's prompts): passed once here with these changes; not looped, not reproduced.
