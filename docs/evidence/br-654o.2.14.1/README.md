# br-654o.2.14.1: bot levels that mean what they say, and a new bot starts on Easy

TurquoiseWolf, 2026-12-16. Decision (manager, CloudyMarsh, 16 Dec; the owner may overrule): a bot added from the Host
menu starts on Easy, and the three levels are spread so that a first evening races Easy, a player who knows the game
races Normal, and Hard is beaten only by someone who knows the track.

**Every number here is from scripted cars, not people.** `jj finish --thumbs` drives four seats with `jj feel`'s
scripted thumbs on Driving help Some (what a new phone starts on): two first-time thumbs and two comfortable ones. A
scripted thumb never brakes by itself, never uses an item, never learns a track and never steers round another car. It
is a floor, not a person. Times are game time over the 30 bank tracks (release build on eris), so the machine's load
changes how long a run took and not one figure (the first runs shared eris with CI at a load of 50 to 130; the last
were held to six threads). Reports: `before-*.md` and `after-*.md` here; `runs.txt` lists every run with its
command. The shipped data gives the same finish for every car on every track as the candidate it was chosen from.

## What a level is now (`assets/profiles/assist.json` `autopilot.botSkills`)

| Level | Pace (whole plan) | Bends (share of the plan's bend speed) | Boost | On the road |
|---|---|---|---|---|
| Easy | 0.8 | 0.66, each bot between 0.46 and 0.86 by its turn in the room | never | slow through the bends, brakes early, 34 m/s on a straight (a Cruz flat out does 51) |
| Normal | 0.9 | 0.75, between 0.64 and 0.86 | from a full meter | quicker everywhere, a 3 s burst on a clear straight about every 8 s it can |
| Hard | 1.0 (the plan itself) | 1.0, between 0.97 and 1.03 | from half a meter | the plan's line and speeds, boosts on about every straight |

Before: paces 0.8, 0.9 and 1.0, nothing else, and no bot ever boosted (its meter was always full).

- **Why Easy is slow in the bends and not slow everywhere.** A bot's pace scales its whole plan, the jumps' take-off
  speed with it. One car alone over the 30 tracks: no respawn at 0.8 of the plan, 2.6 a race at 0.7, 6.4 at 0.65, 10.8
  at 0.6: it falls short of the jumps. The 0.65 this bead first proposed would have wrecked every Easy bot six times
  a race. Bend speed is not part of a take-off, and a bot that brakes early for a corner is what a newcomer can see
  and copy.
- **Why the bots of one level differ (`spread`).** The two scripted thumbs finish 38 s apart; one pace cannot be
  company for both. The level's bots string out (slowest first on the grid), so wherever a player is in it there is a
  car near them.
- **Boost.** A bot boosts only where it could still brake for every bend and ramp ahead from 1.15 times its speed,
  checked every tick; a burst ends with the meter or the clear road. Alone it is worth 4.5 % (154 to 147 s). No bot
  wrecked for it (0.03 respawns a race alone, with it and without). A bot over its speed with nothing ahead to slow
  for now lifts instead of braking (it would have braked on the straight after a burst).
- **Catch-up is unchanged** and applies to bots and players alike. No player's car is touched by any of this.

## Where the scripted players finish, before and after

The room of 16 Dec (`jj finish --thumbs`: four thumbs, 3 Easy, 3 Normal, 2 Hard bots, 12 cars, catch-up and items on),
before at df082090 and after with the levels above:

| | First-time thumb, before | after | Comfortable thumb, before | after |
|---|---|---|---|---|
| Place of 12 (median) | 11th | 11th | 9th | 7th |
| Finish, s (median) | 227.4 | 236.1 | 204.0 | 208.4 |
| Finished inside the players' clock | 53 of 60 | 53 of 60 | 60 | 60 |
| Easy bots it finished ahead of | 6 % | **29 %** | 37 % | 71 % |
| Behind every Easy bot | 54 of 60 races | **25 of 60** | 30 | 4 |
| Normal bots it finished ahead of | 1 % | 4 % | 21 % | 29 % |
| Hard bots it finished ahead of | 1 % | 0 % | 17 % | 3 % |

Bots in that room: Easy 195, Normal 184, Hard 182 s before (13 s from Easy to Hard); 225, 199 and 167 s after (59 s).
A Hard bot was the first car home in 18 of 30 races before and in 30 of 30 after.

Rooms as a host would make them (four thumbs and six bots of one level, 10 cars; `after-easy.md`, `after-normal.md`,
`after-hard.md`). Before figures are the same rooms with eight bots (12 cars), so compare shares, not places:

| Six bots on | Bots finish, s (median) | First-time thumb | Comfortable thumb |
|---|---|---|---|
| Easy | 223 (205 before) | 9th of 10; ahead of 20 % of them (3 % before); behind every one in 27 of 60 races (52) | 3rd of 10; ahead of 72 % (34 %) |
| Normal | 193 (185) | 9th of 10; ahead of 4 % (2 %) | 6th of 10; ahead of 37 % (18 %); ahead of every one in 9 races, behind every one in 20 |
| Hard | 165 (175) | 10th of 10; ahead of 1 % (1 %) | 7th of 10; ahead of 8 % (15 %); behind every one in 45 of 60 |

**Against the targets.**

- The comfortable thumb races Normal bots mid-pack (6th of 10): met.
- A Hard bot beats the comfortable thumb in most races: met (ahead of it 92 % of the time, first home in 30 of 30).
- The first-time thumb ahead of at least a third of the Easy bots: **not met.** 29 % in the mixed room of 16 Dec and
  20 % among six Easy bots, from 6 % and 3 %. It is no longer last behind the whole grid in most races (behind every
  Easy bot in 25 to 27 of 60, from 52 to 54), but its median place did not move. Slowing Easy further does not get
  there: from bends at 0.72 (spread 0.22) to 0.66 (spread 0.3) the share went from 15 % to 20 %. What holds the thumb
  back is its own driving: 7 respawns a race (a bot: 2.7), and it drives into a slower car instead of round it. The
  rest of this target is br-654o.2.14.1.1, with the acceptance moved over as written.
- Both thumbs mid-pack among Easy at once: not possible with them 38 s apart; the comfortable thumb is near the front
  of an Easy room (3rd of 10), which is the cue to set the bots to Normal.

## The margins between levels

| Seconds a lap (median) | Easy | Normal | Hard | Easy to Normal | Normal to Hard |
|---|---|---|---|---|---|
| Before, four of each in one room (bots only) | 94.0 | 86.8 | 84.0 | 7.2 | 2.8 |
| After, the same room | 102.1 | 88.2 | 78.4 | 13.9 | 9.8 |
| Before, rooms of one level with four thumbs (eight bots) | 96.4 | 87.5 | 80.8 | 8.9 | 6.7 |
| After (six bots) | 103.8 | 87.8 | 75.0 | 16.0 | 12.8 |

## What made the levels so close before (step 1)

Paces 0.8, 0.9 and 1.0, medians over 30 tracks:

| | Easy | Normal | Hard | Easy to Hard |
|---|---|---|---|---|
| One car alone, no catch-up, no items | 186.3 | 168.1 | 154.2 | 32 s |
| Four of each in a room, no catch-up, no items | 199.6 | 190.0 | 175.1 | 24 s |
| the same with catch-up | 192.1 | 180.6 | 169.4 | 23 s |
| the same with items | 205.5 | 197.1 | 181.3 | 24 s |
| the same with both | 201.7 | 189.0 | 180.0 | 22 s |
| 3, 3 and 2 with four scripted thumbs, both | 195.3 | 184.4 | 182.4 | 13 s |

Traffic is what closes them up (a quicker car has more cars to pass and starts behind them); catch-up takes 2 s and
items under 1 s. Bots respawn 1.3 to 1.8 times a race with neither, 2.1 to 2.7 with items, 3.5 to 4.1 with scripted
thumbs in the room.

## Race length

| 30 tracks | First car home, s (min / median / max) | Round ends, s (median / max) |
|---|---|---|
| Before, the room of 16 Dec | 137 / 169 / 205 | 256 / 311 |
| After, the same room | 129 / 164 / 201 | 275 / 344 |
| After, four thumbs and six Easy bots | 130 / 193 / 257 | 251 / 333 |
| After, twelve Easy bots and nobody else | 166 / 214 / 281 | 269 / 340 |
| Before, twelve Easy bots and nobody else | 155 / 201 / 251 | 228 / 278 |

- With a player in the room the first car home is a player's or a quick bot's, inside `race.json`'s 120 to 240 s on
  28 of 30 tracks in the Easy room (257 s on the longest). Laps were left alone: R125's lap scaling follows the
  track's length, and the first finish a player sees did not leave the envelope by much.
- **Rounds end later.** In the room of 16 Dec the round's end moved from 256 to 275 s (median) and from 311 to 344 s
  (longest): once a player is home the others have the 80 to 90 s window, and the slowest Easy bots now use most of
  it. 13 of 360 cars were cut off by the clock (8 before); 6 of them are bots. A finished player waits on the
  slowest bots for up to the window. Whether a round should wait for a bot at all is the owner's to say (below).
- In a room of bots alone the first bot's finish starts the clock: in the mixed room of twelve bots 31 of 360 cars were
  cut off (0 before), all Easy and Normal bots, with nobody to mind.

## Balance pack rows (br-654o.1.1.1)

`jj balance` raced eight bots at paces 1.0 down to 0.76, which is what the levels were. It still does by default:
the item bands in `assets/items/balance.json` were chosen on a pack that races as one, and `jj balance --bank` (CI)
passes unchanged. `jj balance --levels` (new) races the host's own levels instead (3 Easy, 3 Normal, 2 Hard of
eight). On the bank's four tracks (`balance-levels-bank.md`):

| Pack row | Pace pack (15 Dec, 20 tracks) | The levels, four tracks | Envelope |
|---|---|---|---|
| The fastest bot wins | 6 of 20 | 4 of 4 (a Hard bot: 4 of 4) | at least half |
| Lead changes a race | 4.7 | 1.25 | at least 2.5 (bank) |
| Last car's gap to the leader, median | 20.4 s | 32.7 s | at most 27 s (bank) |
| Last car's worst gap, median race | 33.5 s | 54.4 s | at most 42 s (bank) |
| The car last at one third passes someone after | 17 of 20 | 3 of 4 | at least half (bank) |

So the lever br-654o.1.1.1 had not tried (the pace spread, and a fastest bot that boosts) does move "the fastest bot
wins": a Hard bot was first home in 29 of 30 mixed rooms of twelve and 30 of 30 with thumbs in the room. It costs
the pack: a room that mixes all three levels is three groups, not one, with a quarter of the lead changes. None of
br-654o.1.1.1's rows is closed by this: its 20-track run on the pace pack was not repeated, and which pack its
envelopes should be held on now (one level's spread, most likely) is that bead's to decide.

## The Host menu

Host menu, Bots: "Add a bot" adds an Easy bot. Under the page's first line: "A new bot starts on Easy: a first
evening's race. Press a bot's level to change it: Normal for players who know the game, Hard for players who know
the track." Each row says its level on its button and, beside the bot's name, what the level does: "slow in the
bends, never boosts", "quicker, boosts on a full meter", "flat out, boosts every straight". A level changed during a
round applies from the next round, as before.

## A real room (eris, 05304355, fresh WASM)

`web/tests/journeys/live-room-capture.mjs`, Chromium with SwiftShader (not a GPU, not a device), a TV at 1920x1080
and three phones through the Join page, track seed 29, one race each, in real time, 0 page errors. **The phones' cars
are driven by the sim's autopilot at full pace** (a Hard bot's line without its boost), not by a thumb and not by a
person: the capture has no scripted thumbs, so this shows the room and its boards, not where a newcomer finishes.

| Room | Where the three phones' cars finished | The bots | Race |
|---|---|---|---|
| Six Easy bots, as the Host menu adds them | 1st, 2nd, 3rd (2:31.8, 2:37.9, 2:44.2) | 4th to 9th, 3:17.2 to 3:46.5, strung out over 29 s | 223 s live |
| Six bots pressed to Normal | 1st, 5th, 8th (2:26.6, 2:54.2, 2:56.2) | 2nd, 3rd, 4th, 6th, 7th, 9th, 2:36.0 to 3:04.2 | 181 s live |

Stills looked at: `room-bots-page-easy.jpg` (the Bots page after six presses of Add a bot: every row Easy, "slow in
the bends, never boosts", the line under the heading; nothing clipped or overlapping at 1080p),
`room-bots-page-normal.jpg` (each pressed to Normal: "quicker, boosts on a full meter"), `room-results-six-easy.jpg`
and `room-results-six-normal.jpg` (the results boards above, bots marked BOT with no points). In the Easy room the
TV's tiles showed the three cars alone on the road at the finish: at a Hard bot's pace nobody races an Easy bot,
which is what the level is for.

Journeys at the same build: `bots-lplates` passes under SwiftShader and with `JJ_CHROMIUM_GPU=1` (the RTX);
`drop-in-numbers` passes (its three bots are Easy now); `web/host/tests/round-screens.test.mjs` passes 29 of 29 on a fresh Vite build (its first run here failed five
tests on the clone's stale `web/dist`, which that test reads and the journeys do not).

## Fixtures and journeys

| What | Protects | Result |
|---|---|---|
| jj-wasm-host `bots_pick_up_and_use_items_and_pass_so_skill_decides_the_order` | Hard ahead of Normal ahead of Easy on average, though Easy starts in front | passes unchanged |
| jj-sim `a_bots_level_sets_its_pace_and_whether_it_boosts_and_it_replays` (new) | each level 4 % or more slower than the next alone on the greybox; Easy never boosts, Hard does and never wrecks for it; the level replays from its journal | passes |
| jj-wasm-host `bots_are_addressed_by_id_and_laps_start_on_auto` | now also: a new bot starts on Easy, whatever the others are on | passes |
| jj-tools `finish_cli` (tracks 4 and 28, three phones put down or at full pace, nine bots) | every car home with no clock; the envelope; nothing stopped for good | passes unchanged |
| jj-tools `balance_cli` (`jj balance --bank`) | the item bands on the pace pack | passes unchanged; fails on `--levels` as the table above says |
| jj-procgen (bank, forks, arena, derby) and jj-sim's other test binaries (`bikes_laps` among them), jj-fixture, jj-session | softlocks, the fork split, the derby, bikes lapping, replays | pass unchanged |
| `web/tests/journeys/bots-lplates.test.mjs` | the Bots page | now asserts the Easy default and the level's words, and asks for its Normal bot |
| `clock-capture.mjs` (a capture, not a test) | a race the bots win | asks for Normal bots |
| `live-room-capture.mjs` | real-room stills | `JJ_LIVE_BOT_SKILL=1` or `2` sets the bots' level through the menu |

No fixture was re-blessed and no envelope changed. Contract: `jj-sim` journal `Setup::BotSkill { car, level, turn }`
appended (variant indices unchanged); the state hash gains bytes only for a bot with a level.

## Not done, not verified

- **People.** Nobody has raced these bots. The first-time thumb is a script that wrecks seven times a race.
- The first-time thumb's third of the Easy bots (br-654o.2.14.1.1).
- Behaviour beyond the bends and the boost: forks, jumps, items, slides, defending, mistakes (br-654o.2.14.1.2).
- The other vehicles: every figure is the Cruz.
- Derby: a derby bot hunts and has no speed plan; the levels change nothing there and no derby was measured.
- The idle autopilot (a phone put down) still drives at 0.7 of the whole plan, where a car alone respawns 2.6 times a
  race at the jumps. Not changed here.
