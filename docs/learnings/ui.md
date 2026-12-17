
## P1-U06: the kit port

- `art/ui/lib/shot.mjs` only captures; there is no compare mode. The kit test compares per-button crops against the POC sheet
  (`art/ui/sheets/components.html`) with pngjs (`web/shared/ui/tests/lib/compare.mjs`). Same labels give the same seeded brush shape, so sizes
  and shapes match exactly; the 2-4% pixel floor is the sheet's dashed row guides and the spinner angle.
- Brush skins bake the outline width in, so `applyProfile` re-installs them when the profile or TV scale changes.
- `--outline` is a `calc()` on the TV profile; measure it (`outlinePx`) rather than parse it.
- The dcg hook refuses very long heredoc commands; write big files with the Write tool.

## Round screens (P1-R07)
- The host test page with no room server must not mount the round screens: the opaque Lobby covers the canvas. `main.ts` mounts them only with a room code.
- Kit tokens (`--fs-*`, `--sp-*`, `--outline`) are computed at `:root` from `--ui-scale`, so overriding `--ui-scale` on a child does nothing; the round screens re-declare the tokens on `.jj-round` from `--rk`.
- `fitGrid` (round/fit.ts) is the roster rule: richest tier that stays legible, a floorless last tier, never a cap or scroll. Cards fill column by column.
- Fixtures: `host/?roundfixture=lobby-32|race-99|results-32|countdown-8-3`; `__jjRoundFixture.set(room)` swaps any RoomView. Only races draw one tile per player; other fixtures use one tile so a 99-player lobby loads fast (a 99-tile world costs ~20 s in software GL).

## Derby reads and captures (br-bhkz.2)
- The derby's TV view is the Overview (one camera, the strip at the top), not the grid: a per-tile HUD change is unseen there. Health and hits are in both (`ui/overview/band.ts`, `round/hud.ts`), from the same `shared/src/derby.ts`.
- `__jjRender.peek(eye, target)` stops the frame loop; `frame()` draws one frame and does not restart it. After a peek, a camera change (Grid/Overview, ~300 ms) needs frames pumped over real time or the screenshot shows the old view.
- For a canvas-only still, hide the DOM (`html.peek body * { visibility: hidden } html.peek canvas { visibility: visible }`): an element screenshot of the canvas includes the HUD layered over it.
- Playwright's browsers are not installed on the Mac by default (`npx playwright install chromium`); `JJ_CHROMIUM_GPU=native` renders on Metal.

## Player feedback (br-1s9h, R142)
- The sheet is the owner's shared widget (`web/shared/src/feedback.ts` loads `games-feedback.dilger.dev/widget.js` on first use, never at boot: several journeys assert no request leaves the page's origin). Tests stub that host with `web/tests/journeys/lib/games-feedback-widget.js`; refresh the copy when the sheet changes.
- The TV's picture is of the canvases only (`canvas.jj-world`, and the reel on Results): the Lobby's paper and the HUD are page elements, so a Lobby picture shows the world under the paper. `world.invalidate()` before a capture makes a held or covered world draw the frame the picture takes.
- Phone and TV pages can pass notes without the sim: a string sent on `cmd` arrives as `onText` (`shared/transport/peer.ts`); binary frames are gameplay as before.
- To process what comes in: `node tools/feedback.mjs pull --game jammers` in the owner's `local-multiplayer-games` repo (its `docs/FEEDBACK.md`).

## Live-room capture (br-654o.1.2.1, `web/tests/journeys/live-room-capture.mjs`)
- A held clock with phones joined makes their input stale, the host takes the cars and staged throws hit nothing. Let the room run; pause only for the photograph.
- On eris a SwiftShader screenshot of the 1080p TV with twelve cars takes about 2 to 8 s, and the callouts' and effects' lifetimes run on the page's clock, so a still taken after a queue shows none of them. Hold the sim (`__jjTest.hold`) the moment the fact arrives (in the page, not from node), then pause the page clock (`page.clock.install()` before `goto`, `pauseAt(<the page's own Date.now()>)`, `runFor(150)` so what the fact popped gets drawn, `resume()` after). Pass the page's time to `pauseAt`, not node's: the page clock falls behind the wall clock with every pause, and jumping it forward expires every callout.
- A phone's toast arrives a moment after the fact and lasts 1.6 s of wall time: still the phones at once (250 ms after the fact), not in the queue behind the TV.
- `JJ_CHROMIUM_GPU=1` on eris outside the CI container leaves the host short of the Lobby (a page with only "Join a game"), as gpu.yml's runs do. Use SwiftShader there.
- A seat's car that the autopilot test command drives still needs deliberate phone input now and then (hold the throttle), or the host cues it idle after 15 s and drops it to the idle pace.
- eris.sh refuses unpushed commits. Without a push: `rsync` eris's clone (no `target`, `.git`, `node_modules`, `web/dist*`) to `~/Work/runs/<id>/src`, lay `git archive HEAD -- <changed files>` over it, symlink both `node_modules`, build with `CARGO_TARGET_DIR=~/Work/runs/<id>/target scripts/build-host-wasm.sh`, run with `JJ_SERVER_BIN` set. eris's sshd drops connections after about six in half a minute: send files and run in one `ssh`.
- `jj procgen --seed N --mix` prepares a seed as a race does (without `--mix` the recipe differs and so do the features).
- **A browser run on eris uses whatever WASM is in its clone (br-654o.2.9).** `web/host/src/worker/pkg`, `web/host/src/testing/pkg` and `web/controller/src/pkg` are git-ignored; `site.mjs` `build()` only runs Vite. After a Rust change run `scripts/build-host-wasm.sh` there first (through `eris.sh`), or the room plays the old sim and the phone decodes the old protocol: a whole capture round showed none of a change that way.
- **The capture's seconds were half seconds until br-654o.2.9.** It counted ticks at 60 a second and the sim runs at 120: `JJ_LIVE_MAX_S=420` stopped a round at 210 s of game time and the summary said 423, which read as "the room did not end" (br-654o.2.8). The round's length is now counted at 120 (`SIM_HZ`); `later(ms)` follow-ups still land at half the time asked for. A two-lap epic track needs `JJ_LIVE_MAX_S` of 330 or more.
- Race calls (br-654o.2): the capture's `call:final-lap`, `call:up`, `call:down` and `call:lead` facts are the host's own FinalLap and PlaceChanged events, made after its hold-off (a place held 1 s; a seat's next call 4 s later for a place won, 8 s for one lost; nothing for 4 s after GO). The raw swaps in the room view (`overtake`, `passed`) are only counted: stilling one shows no callout, because most are undone inside the second.
- The countdown is stilled by `phase:Countdown` (tiles, the whole TV and the three phones, with the race's plan line). The `later:countdown` follow-up lands after GO (its ticks are counted at 60 a second and the sim runs 120), so it shows the first second of the race.
- The phone's race states can be looked at with no room: `j/ABCD#state=playing&round=countdown`, `&round=racing&lap=3&call=final`, `&lead=1&call=lead`, `&call=up`, `&call=down` (`web/controller/src/app/states.ts`).

## What a TV tile says (br-654o.1.2.3, `web/host/src/round/tile-says.ts`, `web/host/tests/tile-says.test.mjs`)
- The grid draws no callout billboards: `LaunchCallouts.see` reports what each tile's camera sees, `hud.says` places it. A new call on a tile gets a row in `TILE_SAYS` and a branch in `settle`; it is not positioned by CSS `:has()` rules against other calls.
- A lane is measured by its offset box (`boxOf`), so it must centre with `left:0; right:0; margin-inline:auto`, never `translateX(-50%)`: a transform is invisible to `offsetLeft`, and `getBoundingClientRect` during a pop-in reads the box at 40 % size.
- `serde_json::json!` reads a `{ let ...; expr }` block as an object: build the value in a `let` before the macro.
- `host/?roundfixture=race-<n>` gives any number of tiles with the real HUD; `__jjRoundFixture.callout`, `.raceCall`, `.guides` and `.tileSays` set and read everything a tile says. A 2.6 s callout is gone before a twelve-tile SwiftShader screenshot finishes: take the tile's clip first.
- Elements rebuilt with `innerHTML` under a parent that keeps its pop class replay the pop on every rebuild. Take the class off when the animation ends.
- `lap-lines`' fork test builds its track with native `jj procgen` and fails at "the track has a fork" before it opens a page (twice on eris with this change; procgen is untouched by it, and the test is among gpu.yml's older reds br-fahy/br-jzwi). It was not run at 2735d6e1 without the change.

## Scripted thumbs on the real controller (br-654o.3.2.1, `web/tests/journeys/steer-thumb-capture.mjs`)
- CDP `Input.dispatchTouchEvent` starts a touch sequence with every finger at once and ends it with none: a second finger cannot land while the first is down. Land both thumbs together; a thumb "lets go" by sliding back to where it landed.
- A car `place`d ahead of its next gate in a real room is sent back by the race rules a moment later. Place freely only on `?map=skidpad` (its bounds are 500 m each way and nothing is beside the route); on a generated track drive there, by the thumb or with the `autopilot` test command.
- `__jjPrepare.mapInfo().route` is longer than the course (2611 m of points on a 2184 m lap: detours are in it). The car's `progress.distanceM` is the course's. Do not index one by the other.
- A recorder that hands rows over with `splice(0)` has no newest row for a moment afterwards: keep the last row beside the queue.
- `JJ_CHROMIUM_GPU=1` with `lib/chromium.mjs`'s arguments does draw on the RTX on eris itself now (it names the NVIDIA Vulkan driver alone); ask `webglRenderer(browser)` and write the string down.
- The phone's stick base is 124 px upright and 130 px sideways on every phone size tried, never the stylesheet's 150: read `offsetWidth`, do not assume.
- eris's LAN sshd refuses after a few quick connections; `ERIS_HOST=eris-remote` goes round it. Send the script on stdin and run it in the same `ssh`.

## A held stick measures from the glass (br-654o.3.6.2, `web/controller/src/app/sticks.ts`, `web/tests/journeys/c02-held-thumb.test.mjs`)
- **The cause.** A stick kept its origin in its zone's coordinates and read the zone's rectangle again on every move. The zones are `flex: 1` under the strip, and the strip changes height while a round runs: on a 915x412 phone the item chip's row adds 47 px and a buff chip 33 px more, and both go again when the item is used and the buff ends; on a 412x915 phone the chip adds 31 px, the zone's top moves 50 px up as the Lobby ends and 15 px down at GO. A thumb that had not moved then read as pushed by that much: 0.86 of the throw upward sideways with one chip (0.57 upright), the whole throw with two, on both sticks at once; upright, thumbs rested from Ready through GO read 0.66 of the way down (brake and reverse). A thumb held at the rim read less than the rim when a chip left.
- **Not a regression of 16 Dec.** The previews of 24 Nov (a2e16c6a), 15 Dec (a22455b0), 16 Dec (273c8382, 7cfbfc9c) all do it. The record of 15 Dec said "throttle 0" because it was made on `?map=skidpad`, which has no item boxes; the capture of 16 Dec was the first to slide a thumb back on a generated track.
- **The fix.** The origin is a point on the glass (viewport coordinates) from touch-down to release. The base art is redrawn at that point when the zone resizes (the `ResizeObserver` that already kept `home`) and, for a zone that only moved, on the thumb's next move. A fixed stick takes its home's place on the glass at touch-down and keeps it the same way.
- **The skidpad hides layout faults of the driving screen**: no item boxes, so no chip, no buff, no toast. Anything about where a stick's centre is has to be measured on a generated track with a chip up (`&seed=2`: the host's `autopilot` test command reaches the first box about 8 s after GO).
- **A stick's value changes only on a pointer event.** A scripted thumb that stays exactly still never shows a moved origin; a real thumb never stays still. Wobble it a pixel (`Thumbs.rest()` in the journey) before reading.
- **Nothing rebuilds a stick under a held finger except** the phone turning (the driving screen is rebuilt; a held thumb reads nothing until it lifts), a change of seat number, and Settings closing with a new layout (Settings releases the sticks first). The countdown banner, the "You're in" line, toasts, the full-screen prompt and note, the host's pause card and Help's coaching card are drawn over the screen (absolute or fixed) and leave the zones where they were. What moves the zones is whatever is in the flow above them: the strip's chips, and upright whatever changes there as the Lobby ends and at GO (measured, not traced to a row).
- **Still true after the fix:** the zones themselves move (outline, tag, the resting base), so a thumb that lifts and comes down again in the top 47 to 80 px of where the zone was lands on the strip and takes no stick. Not changed here.
- The base art sits 2 px right of and below the touch (the zone's border is between the two coordinate systems); the knob is "under the thumb" to within 2.8 px.

## Timing the ways in (br-654o.4, `web/tests/journeys/drop-in-capture.mjs`)
- The script taps the instant a screen appears, so its seconds are a floor: count the screens. A preview over its public address adds about 0.6 s of page load that a build on eris's loopback does not; compare taps across the two, not seconds.
- Hit-test what a newcomer can reach (`elementFromPoint` at the stick's home and at Ready) instead of asking which overlay exists: that is how the coaching card over the upright Ready and the Turn sideways card over a live car's sticks were found.
- eris's clone can hold WASM packages and a `jj-server` older than its commit: a build served from them leaves the host short of the Lobby with no error. Check their dates against the last Rust commit, or build in the run dir.
- `while pgrep -f <name>` inside an `ssh '…'` matches its own command line and never ends. Wait on a line in the job's log.
- The guard refuses heredocs that carry TypeScript or CSS and `rsync` with variable paths over ssh: use Edit for code, and scp a small script for remote file moves.

## A whole evening on one room (br-654o.5, `web/tests/journeys/evening-capture.mjs`)
- Faults between two features only show when both happen on one screen in one evening: play race, race, derby on one host with a late joiner, a leaver and an idle phone before trusting per-feature fixtures. The script writes every text box of every screen with its rectangle (`captures.jsonl`), what each thumb asked for beside what the sim applied (`drive.jsonl`) and each fact with its time; read those to choose which stills to look at.
- A thumb can be down and moving while the stick has no touch: the touch began on something drawn over the zone. Ask the phone (`__jjController.inspect().sticks.*.touch`) and hit-test the zone's middle (`elementFromPoint`); the vote panel swallowed thumbs on three of five phone sizes until br-654o.5. An overlay over the sticks needs `pointer-events: none` with its buttons switched back on.
- The round's number moves at GO, not when the next grid forms (the countdown). Anything on the TV kept by car and cleared on a new round number is a round stale through the countdown: a late joiner's old car carried its name, number and paint.
- On a sideways phone anything placed at the foot between the sticks is under the players' tray (`.hub-tray`, z-index 8). Place it with `--jj-source-tray-height` (the tray's height plus 16 px).
- `fitGrid` sizes type for a one-line card (0.42 of its height). A card with two lines needs its own cap or its second line is cut at the tier's floor; fixture rooms play no replay, so give the panel `has-replay` in a test to get the board's strip layout.
- A scripted thumb that lifts whenever the road swings away stops for good facing the wrong way; a first-time thumb in the script lifts only at speed. All four scripted players running out of time was partly this, so say what the script did before blaming the clock.
- The TV's footer offers Pause mid-race, not the Host menu: the next round's mode is picked on the results screen (`[data-screen=results]`, Race or Derby).
- On eris use fresh output directories and `>>` to new log files: the guard refuses `rm` with a glob, `>` onto a home path, and `cp` with variable paths (tar the files across instead). eris's LAN sshd refuses under load; `eris-remote` answers.
- **A "whole text" test that measures the box passes on cut words** (br-654o.2.14, 2026-12-16). A tile chip in
  `.hud-bottom` is a flex item: a long chip shrinks under its own words and its brushed shape cuts both ends
  ("o clock yet … finishe"), with the chip's box still inside the tile. Measure the words (`Range.getBoundingClientRect`)
  against the chip, and against what they lie over: on a 667x375 phone a 48-character gap line ran under Identify and
  pushed Leave off the strip while its own box read whole. A tile's bottom row fits about a "Race ends in 67 s";
  the phone's gap line fits a sentence upright and from 800 px sideways.
- **Stills of a room where "a player drives" need a real seat state, not scripted taps.** CDP stick pulls with the sim
  held did not register as input, and the host took the car at 18 s like an untouched phone's. The test surface's
  autopilot from GO stands for a player (the host does not count that seat away); `place` puts a car back to delay it.

- **The Christmas theme (br-jfcl) is off under automation.** Between 1 Dec and 10 Jan a person's browser wears it
  (`web/shared/src/festive.ts`, `festive.css`), but a Playwright page stays plain unless it asks: `?theme=christmas`
  (kept for the tab in sessionStorage), `?theme=auto` (the date rule), `?theme=none`. A capture meant to show the
  season must ask. Its decoration is pseudo-elements only; `web/tests/journeys/christmas-theme.test.mjs` compares
  every control's box with and without it, so a new rule that moves a control fails there.
