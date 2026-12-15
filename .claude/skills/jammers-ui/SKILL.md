---
name: jammers-ui
description: Operate Joystick Jammers 0.2's real UI the way players do - the host on a TV or laptop, phones joining through the Join page in portrait and landscape - on a live preview or a local build, reading state from the pages' own surfaces (window.__jjNet, __jjRoom, __jjController, __jjTest) and capturing each state (lobby, join, joined, ready, race, results) at real device sizes. Use when a bead changes the host screens, the controller, the join flow or anything a player sees and needs it exercised end to end, when you need screenshots of real game states (not mocks) for a self-review, or when checking a preview by hand before a playtest.
---

# Jammers UI (the real pages, at real sizes)

The pages are the product: `B/host` (the TV), `B/j/<CODE>` and `B/c` (the phone controller), `B/` (landing). Drive them
in Playwright with the pages' own state surfaces instead of guessing from pixels. Sizes that matter (owner's devices,
`docs/process/visual-self-review.md`): TV 1920x1080, laptop 1366x768, phone portrait 412x915 and landscape 915x412,
small phone 375x667. The UI states the screens must handle are the tokens and states in `art/ui/` (accepted set
`art/ui/accepted/2026-10-07/`) and the controller states in `web/controller/src/app/` (`ready-to-join`, `joining`,
`playing`, plus host phases `Lobby`, `Preparing`, `Countdown`, `Running`, `Intermission`).

**Distilled from** steps repeated in two closed beads: **P1-C01** (landing, Host and Join pages served by jj-server and
opened at phone and TV sizes) and **P1-R07** (host HUD, lobby and results driven through a real room at TV, laptop and
phone sizes). The journeys (`web/tests/journeys/`, JN1/JN3) and the public smoke (`web/tests/smoke/smoke-flow.mjs`) are
the tested callers; copy their waits, not their assertions.

## Worked example: a UI tour on the live preview (eris, about 30 s)

```bash
scripts/remote/eris.sh --run ui-demo 'node .claude/skills/jammers-ui/ui-tour.mjs https://jammers-preview.dilger.dev/p/v02-eceaeeb8/ $JJ_RUN_DIR/tour'
scp 'eris:Work/runs/ui-demo/tour/*.png' <a scratch dir>/    # then Read them
```

`ui-tour.mjs` (beside this file) opens the host at 1920x1080 with `?room&test=live`, waits for `__jjNet.code()` and
the Lobby, joins Davo on a 412x915 phone and Shazza on a 915x412 phone through the real Join form, readies both and waits
for `Running`. Stated result: eleven `captured …png` lines (`tv-1920x1080-lobby-empty`, `phone-412x915-join`, `phone-412x915-picker`,
`phone-412x915-joined`, `phone-915x412-join`, `phone-915x412-picker`, `phone-915x412-joined`, `tv-1920x1080-lobby-two`, `tv-1920x1080-race`,
`phone-412x915-race`, `phone-915x412-race`) and `ui-tour: PASS`. The race capture shows two tiles (#1 Davo red, #2
Shazza blue, "1st Lap 1/3"), the footer with the room code and QR; the portrait phone shows its HUD with "Turn
sideways" over the sticks (portrait is the fallback, landscape the intended grip); the landscape "joined" capture shows
the first-run tutorial card ("STEP 1 OF 7 / STEER") over the sticks, which is the controller's real first state.

Previews retire (Latest and the three newest stay); if the page 410s, change the preview id to a live one (the index at https://jammers-preview.dilger.dev/ lists them). For a
local build, serve it with `web/landing/tests/lib/site.mjs` (`build` + `serve`) and pass that base.

Notes for the run: `eris.sh` syncs eris's clean clone to your **pushed** HEAD (uncommitted Mac changes never reach it;
it may print `RU_SYNC=skipped (runs in progress …)`, which is fine). The single quotes keep `$JJ_RUN_DIR` for eris
(`~/Work/runs/<id>`); make the scratch dir before `scp`ing into it.

## Stills of a live room, taken when things happen (br-654o.1.2.1)

`web/tests/journeys/live-room-capture.mjs` plays whole rounds in real time (a TV at 1920x1080, bots from the Host menu,
three phones through the Join page) and stills each fact as the room's own surfaces report it: a draw, `used:<item>`,
`hit:<item>`, `refused` (the 3 s shield), the host's race calls (`call:final-lap`, `call:up`, `call:down`, `call:lead`,
br-654o.2: made after its hold-off, so they are the moments a callout is on screen), a lap, a missed gate, a finish, the
results, a derby hit, a car nearing a fork, bridge, jump or loop. For each still it pauses the sim and the host page's
clock (Playwright's page clock), so a slow software-WebGL screenshot still shows the moment and its callouts. It writes
`captures.jsonl` (what each still shows, with the tile's and the phone's words), `events.jsonl` and `summary.json`
(which items were used and which landed). Choose tracks with `jj procgen --seed N --mix` (it names a seed's features;
a room's first track is its session seed plus 1). eris.sh needs a pushed HEAD; for unpushed work copy eris's clone to a
run dir, lay the changed files over it and build there (`docs/learnings/ui.md`, "live-room capture").

```bash
JJ_CAPTURE_DIR=$JJ_RUN_DIR/shots JJ_LIVE_ROUNDS=race:3,race:28,race:27,derby:3 node web/tests/journeys/live-room-capture.mjs
JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/ JJ_CAPTURE_DIR=… node web/tests/journeys/live-room-capture.mjs   # a published preview
```

## A whole evening on one room (br-654o.5)

`web/tests/journeys/evening-capture.mjs` plays race, race, derby on one host page as a household would: bots from the Host
menu, phones through the landing page's code card and the join link (915x412, 412x915, 375x667, 667x375, then late
joiners at 390x844 and 844x390), driven by CDP touches on the sticks with small closed loops (a regular, a newcomer, a
slow one that leaves the road), with a vote, Driving help Off from Settings, an idle phone, a closed tab that scans again
and Derby picked on the results screen. It writes stills, every text box on every screen (`captures.jsonl`), what each
thumb asked beside what the sim applied (`drive.jsonl`) and the rounds' times (`summary.json`). About 13 minutes on the RTX.
Use it to find faults between features, then look at the stills it names; it is not a test.

```bash
JJ_CHROMIUM_GPU=1 JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/ JJ_CAPTURE_DIR=$JJ_RUN_DIR/evening node web/tests/journeys/evening-capture.mjs
JJ_EVENING_ROUNDS=1 JJ_EVENING_BOTS=2 …    # one race, a light grid (a software-rendered host)
```

## Rules

- Browsers run on eris (or CI), not the Mac.
- Close every browser context you open in a multi-step script: a live host keeps rendering and starves the next one
  (`docs/learnings/ci.md`, run 1547).
- Read state from the surfaces; a screenshot is for a person to look at, not for asserting.

## Traps

`docs/learnings/ui.md`.

## Controller buttons must look finished (owner, 2026-10-16, R130)

The owner flagged the phone control buttons' visual look as needing a fix. Any bead that adds, moves or restyles a
controller control (sticks, the R130 Buttons layout, its per-player button choice, the drawer) captures the controller at
915x412 and 412x915 in `playing`, with every button state it can show (idle, pressed, disabled/cooldown), **looks at each
still**, and compares against the accepted set (`art/ui/accepted/2026-10-07/`). Hit targets at least 48 CSS px, labels
legible at arm's length, nothing overlapping the sticks or the HUD. Until the buttons-visual bead (P1-C-buttons-look)
closes, no Buttons-layout work closes without that capture in its self-review.
