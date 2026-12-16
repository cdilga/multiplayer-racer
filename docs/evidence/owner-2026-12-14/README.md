# Owner direction 2026-12-14 ("incredibly fun"): what changed and how to try it

**Play the newest build at the top of https://jammers-index.dilger.dev/ .** Everything below is in `v02-ea3b1cf7`
(16 Dec) and later, except the first section (the clock and the untouched phone) and the five fixes of the
whole-evening playthrough, which are in the first preview at or after the commit that carries each.

## Bots you can race: Easy is easy, Hard is hard, a new bot starts on Easy (16 Dec, br-654o.2.14.1)

In the first preview at or after the commit that carries this section. The manager's decision of 16 Dec; yours to
overrule. Numbers, reports and what was not done: `docs/evidence/br-654o.2.14.1/README.md`.

**What changed.** The three bot levels were three paces 10 % apart, finished within 13 s of each other, and a
scripted first-evening player was behind every bot. Now:

- **Easy** is slow through the bends and brakes early, never boosts, and its bots differ (the slowest takes a bend at
  about half the speed of the quickest). It finishes about 60 s behind Hard.
- **Normal** is quicker everywhere and boosts when its meter is full.
- **Hard** drives the full line and boosts on about every straight. It was first home in every measured race.
- **Host menu, Bots, "Add a bot" adds an Easy bot.** The page says so, and each row says what its level does.

**How to try it.** Host menu, Bots, add six bots, race. Then press each bot's level to Hard (two presses) and race
again; Normal is one press.

**What to look for.** On Easy: cars around you from the first race, that you pass on the straights and that pass you
back when you run wide; you should not be last behind the whole grid, and should not be handed the win. On Hard:
you are beaten unless you know the track and use the slide and the boost. Whether Easy's slowest bots are slow
enough to be in the way rather than company (they crawl through a tight bend), and whether a finished player waits
too long for them (a round can run 80 to 90 s after the first player is home), are the two things the numbers
cannot say.

**Measured, with scripted thumbs, not people** (30 tracks; a scripted thumb never brakes by itself, uses no item,
learns no track and never steers round a car): the first-time thumb finished ahead of 29 % of the Easy bots in the
room of 16 Dec (6 % before) and behind every one of them in 25 of 60 races (54 before); the comfortable thumb is 6th
of 10 among six Normal bots and ahead of 8 % of Hard bots. The target of a third of the Easy bots was not reached
(br-654o.2.14.1.1): what holds the script back is its own seven wrecks a race.

## The race waits for players, and a phone nobody touched scores nothing (16 Dec, br-654o.2.14, br-654o.2.13)

In the first preview at or after the commit that carries this section. Both rules are the manager's decision of
16 Dec on the two worst finds of the evening below; either is yours to overrule. Record, numbers and stills:
`docs/evidence/br-654o.2.14/README.md`.

| What you see now | What it was | Try it |
|---|---|---|
| With bots home and you still racing, your tile says "No clock yet" and your phone "No clock until a player finishes". The clock (80 s for two laps, 90 s for three) starts when the first **player** crosses the line | The clock ran from the first car, a bot included: in four first races 2, 0, 1 and 1 of 4 scripted players finished and the rest read OUT OF TIME, one of them 0.8 s late | Host menu, Bots, add six. Race and let the bots win. Read your tile when the first bot finishes, then again when the first of you does |
| A phone left alone drives itself as before, and the TV marks it **Autopilot** on its tile, in the placings and on the players' board, with no points, no award and no place among the players. Its own phone says "Autopilot drove this one · No points this round · Push a stick to take over" | Its car finished 8th, took 23 points and MOST HITS ahead of a player who drove, and was TOP PLAYER in another race | Put one phone down before the countdown and leave it for the whole race. Read the results on the TV and on that phone. Pick it up in the next race: it drives at once and scores as anyone |
| The same in a derby: an untouched phone's car hunts on the autopilot and is placed by its points, marked Autopilot, with no round points | It took the round points of its rank | Next round, Derby, with one phone left on the couch |

How the line is drawn: a seat counts as driven unless the autopilot had its car for more than half the round. Put
the phone down for the last straight and you keep your race; pick it up for the last straight and you do not.

What the numbers say (30 tracks, scripted thumbs on the help a new phone starts with, not people): a first-time
thumb finishes 11th of 12 at the median, behind every Easy bot in 55 of 60 races and about 50 s behind the first
Normal bot. It is no longer counted out for that. Being last behind the whole grid on a first evening is still
there: br-654o.2.14.1 proposes that a bot added from the Host menu starts on Easy and that Easy slows down.

For you to decide: (1) the two rules above; (2) the race's hard limit, which only a room where no player ever
finishes can reach: 7.5 to 11 minutes on the bank tracks, shown on the clock for its last minute, left as it was;
(3) br-654o.2.14.1.

## One evening at the couch (16 Dec, br-654o.5)

A whole evening was played on `v02-ea3b1cf7` through its own pages: a TV at 1920x1080, six bots, phones at 915x412,
412x915, 375x667 and 667x375 joined from the code and the QR link, then a race, a race on the next track with a late
joiner, a leaver and a phone left on the couch, and a derby. Thumbs were scripted touches on the sticks in desktop
Chromium on an RTX 2080, not people and not phones. Stills, numbers and the full list: `docs/evidence/br-654o.5/self-review.md`.

Try it in this order (about 15 minutes, three or four phones):

1. **TV:** Host a room, Host menu, Bots, add six. **Phones:** type the code or scan, Join, take the car you are given, Ready.
2. **Race 1.** Before GO read your tile and your phone (laps, how to win, how to launch). Pull the left stick back and
   snap it forward on GO. Drive through the "?" boxes and flick the right stick up (or down for an esky or a pie).
   At the fork read the cue. Finish, or run out of time, and read your card.
3. **Between rounds** leave every phone alone except to vote. Put your thumbs back on the sticks while the vote is up
   and hold them through GO. Count the seconds from the results to the green light (34 s measured).
4. **Race 2.** Put one phone down before the countdown and leave it. Have someone scan the code mid-race and press Join.
   Close the tab on a third phone and scan again. One player: Settings, Driving help, Off.
5. On the results, TV: **Next round, Derby.** Read the TV's card at the countdown, then your phone during the round.

| Fixed by the playthrough (first preview after this page's commit) | What it was | Try it |
|---|---|---|
| Sticks work after GO when your thumbs went down during the vote | The vote panel lies over the sticks on every phone smaller than 915x412 and took the touch: thumbs held from the vote through the countdown did nothing after GO until lifted and pressed again. Four of five phones started the derby dead; in one race a phone sat 12 s, another 15 s and got the idle cue | Step 3, on the smallest phone |
| The results' player cards are whole | With two to four players over the replay, each card's second line (the award and "7th over the line · 3:47.8") was cut through the middle | The first results screen |
| A sideways phone shows "Tap Ready when you are", "Ready! Waiting for the others" and a derby's "Get ready: 3" | They were drawn under the "#1 You" box at the foot of the screen | Join with a phone held sideways and look between the sticks |
| "Still there? Steer to keep your car: 9" fits an upright phone | It ran off both edges | Step 4, the phone left alone, 15 s after GO |
| One car per nameplate at the next round's countdown | After a mid-race join, a bot wore the newcomer's number, name and paint until GO of the next round ("#11 Larrikin" twice on the derby's grid) | Step 4 then step 5: find the late joiner's car at the countdown |

**Known to be wrong (each a bead with acceptance):**

- A first-evening player finishes last behind every bot, at every level (br-654o.2.14.1; the two finds that stood
  here, an untouched phone scoring and OUT OF TIME behind the bots, are fixed: the section above).
- One pie at the first boxes hits five cars in the first five seconds; in a derby of 11 cars an item takes your
  sticks for a second or two about every nine seconds (br-654o.1.4).
- Derby: the header's score strip is cut at both ends with six players, the fifth and sixth have no score on the TV
  (br-654o.1.2.4.1); the rule line beside it is clipped and the cars start stacked (br-654o.1.2.4).
- The countdown's big digit covers tile 4's number; the announcer's caption lies over a tile's bottom corner; the
  tutorial's line on a tile is too small to read from a couch (br-654o.2.15).
- At a derby's countdown the phone says only "Get ready" (br-654o.2.16).
- A finished player waits for the clock (up to 30 s) and then 34 s between rounds (br-654o.4.3).
- A repeated name reads "#12 Tezza #12"; a player who pressed Leave leaves a gap in the placings and comes back as a
  stranger (br-654o.4.7). Closing the tab and scanning again keeps seat, number and points (seen: 4 ms).
- The stick zones still move when an item chip joins the strip (br-654o.3.6.3); the camera can face a cliff after a car
  leaves the road (br-654o.3.1); no code can be scanned from the couch mid-round (br-654o.4.1, your call on the layout).

**What held up:** the fork cue, the missed-gate guide, FINAL LAP and place calls, hit calls over the right car, the
finish card, the phone's card agreeing with the TV's row, car numbers through a mid-race join, a closed tab coming
back to its seat, the idle cue and the tile's Autopilot chip, the derby's how-to-win card on the TV and the car
diagram on the phone. Driving help Some did not steer against the thumb anywhere (fork, jump approach, after a hit,
the launch): it braked a regular who held full throttle for 8 to 10 % of a race.

The sections below are each change as its own session recorded it (some name older previews: all of it is in the
newest one).

## Weapon balance (br-654o.1)

Measured with bot packs (8 bots, 20 tracks), not yet played by a person. Looked at in a real room on eris (a TV page and
three phone pages, br-654o.1.2): the box, the draws and the held-item words were seen and fixed. Whole rounds were then
played live with nine bots and three phones (br-654o.1.2.1): every race item was seen used, and all six that hit were
seen landing, on the TV or in the phone's own words (`docs/evidence/br-654o.1.2.1/self-review.md` has the table and
what was not seen). `docs/evidence/br-654o.1/README.md` has the numbers.

| What you will notice | What the build does now | Try it |
|---|---|---|
| Item boxes in a race are mystery boxes ("?") | What a box gives depends on where you are: the leader gets things to drop behind or a shield (esky, pie, sanga, boomerang); the back of the pack gets the catch-up items (tinnie, thong, magpie, bunger). The leader never gets a magpie | Race with bots; sit in last for a lap, then lead for a lap, and watch what you draw |
| Last place gets back into it | A magpie from the back flies at 70 m/s to whoever is winning and spins them (it used to be slower than the cars and landed 1 time in 4; now 2 in 3). In bot packs the last car's gap to the leader went from 31 s to 23 s and lead changes from 3.0 to 3.9 a race | Be last, grab boxes until you draw a magpie, flick |
| The tinnie is a proper turbo | 6 seconds, stronger, and it follows your throttle, so you can lift for a corner. It was 2.5 seconds and worth no more than a sanga | Draw one near the back; hold the throttle down a straight |
| The pie no longer decides the race | A pie's puddle spun nearly two cars for 4.7 s each and lasted 20 s. It lasts 6 s and the spin is about a third | Drop one in a pack; the car behind wobbles and keeps racing |
| Getting hit is one hit, not a pile-on | For 3 seconds after a weapon hits you, no other weapon can. One hit in five used to land within 3 s of the last on the same car. The callout over your car says SHIELDED FOR 3 S and your phone says "shielded for 3 s" (both seen in a room). A ring of pale blue bubbles surrounds the car while it lasts (seen with the full look on a software renderer, not on a GPU). A weapon that reaches a shielded car pops NO HIT over whoever threw it (tested, not yet seen in a picture). Needs a preview newer than `v02-b87cb9a2` | Get hit in a pack: the next thing thrown at you goes to someone else |
| Every hit slows you | A boomerang, magpie or bunger from behind used to push its target forward. Now it always knocks you back and off line | Throw a boomerang at the car ahead: it comes back to you |
| The esky slows whoever hits it | The car that hits it loses 40 % of its speed and is nudged off line; before, it shoved the box aside and lost nothing. Still the weakest item (see gaps) | Drop one in front of a car on a straight |
| The bunger lands | Bigger blast, and the lob aims up and down hills | Lob one at a car up a rise |
| The phone and TV say what you drew and what it does | Phone: the draw toast has a second line ("homes on the car ahead · slaps it"); TV: the same line under the item's name on your tile. Seen at 375x667, 412x915, 915x412 and 1920x1080: the TV line was 13 px and cut off, the landscape toast covered the chip and the box's "?" was cut by its tape; all three fixed and seen again (2bbbb49a) | Drive through a box and read the toast |
| The roo bar is a derby item | It did nothing in a race (nobody rams) | Derby mode |

Known gaps (br-654o.1.1, br-654o.1.2): a magpie hit costs about 4 s, more than the 3 s meant; the esky is still worth
little (0.2 s a use: it may not spin a car, by the 2026-10-24 rule that items never set a car spinning); the fastest
bot wins 8 of 20 (10 meant). Seen in live rooms (br-654o.1.2.1) and still wrong: the first-drive card covers hit
callouts (br-654o.1.2.2), callouts pile up over a pack (br-654o.1.2.3), and a tinnie shows nothing lasting on the TV in
the plain look (not judged on a GPU). Over three live races with nine bots a magpie landed 28 times in 50 uses: 24 of
27 on one track, 4 of 23 on the other two (`docs/evidence/br-654o.1.2.1/summary-full.json`).

## Races say what is going on (br-654o.2.1, .2.4, .2.5)

**Needs a preview built from commit `c251978b` or later** (pushed 14 Dec in the evening); `v02-b87cb9a2` has none of it.
Seen in a real room on eris (a TV page at 1920x1080, nine bots, three phone pages at 915x412, 412x915 and 375x667;
Playwright Chromium on a software renderer, not a phone or a TV): `docs/evidence/br-654o.2.1/self-review.md`.

| What you will notice | What the build does now | Try it |
|---|---|---|
| The countdown tells you the race | Every TV tile and every phone says "2 laps · first over the line wins · +5 pts for finishing" while the lights count down (the laps are the race's own), and the phone says what to do at the lights: "Hold the left stick back · snap it forward on GO!" (the Buttons layout says "Hold Brake · let go on GO!") | Start a race and read your tile and your phone before GO |
| FINAL LAP | When your car starts its last lap your tile pops a big FINAL LAP!, your phone shows it and buzzes, and the lap counter on both turns yellow and reads "Final lap" for the rest of the race | Any race of two laps or more |
| A place won or lost is called | "UP TO 3RD! · PASSED #7" in green, "DOWN TO 4TH · #7 GOT PAST" in red, on your tile and your phone with a buzz. Taking the lead is the biggest: "INTO THE LEAD!" on the tile, "YOU'RE IN THE LEAD!" on the phone | Race in a pack of bots and pass one; let one pass you |
| It does not nag | A place is called once you have held it for a second (two cars swapping back and forth say nothing). After a call your next one waits four seconds if it is a place won and eight if it is a place lost, and then says where you ended up; taking the lead never waits. Nothing is called in the first four seconds after GO | Sit side by side with a bot through a few corners; drop through a pack and count the calls |
| You can see how close the next car is | Under your place on the tile and the phone: "12 m behind #5", or when you lead "8 m ahead of #3" | Chase a car down and watch the metres fall |

Known gaps: the numbers are car numbers (bots have no names yet); a race call sits at the top of your tile and can cover
a hit callout over cars far ahead for its two seconds; if you lose the place again inside those two seconds the call is
taken down, and if you gain another it is reworded. Not seen on a real phone, TV or GPU.

## Races end on time (br-654o.2.9, br-654o.2.8)

**Needs a preview built from the commit that carries this section or later**; no earlier preview has it.
Measured with `jj finish`: 12 cars (nine bots, three players' cars left to the autopilot) on 30 tracks, before and
after, in `docs/evidence/br-654o.2.9/`. Seen in a browser room on eris, not on a phone, a TV or a GPU, and not yet
played by a person: `docs/evidence/br-654o.2.9/self-review.md`.

| What you will notice | What the build does now | Try it |
|---|---|---|
| A race always ends | Once the first car finishes, bot or player, the round ends on a clock: 30 s plus 10 s a lap after the first player's finish, and never more than 30 s beyond that after the first car's (2 laps: 80 s at most). Before, a room whose players never finished ran to a 10-minute deadline: of 30 measured tracks one ran 573 s and 10 of 360 cars never finished (9 stuck for good); now the longest is 283 s, and the 4 cars that did not finish were still driving when the clock ran out | Start a race with bots, put your phone down, and watch the round end |
| You can see the end coming | From the first finish every unfinished TV tile shows "Race ends in 47 s", and every phone shows it under the lap ("Results in 47 s" once you have finished), in the final lap's yellow | Finish first and read your phone; or let a bot win and read your tile |
| A car no longer falls into the same gap for ever | A car that respawns three times in a row at the same spot is carried to the next gate instead of being put back a fourth time. (A phone left to the autopilot still comes to a long gap too slowly and falls in: it now loses about 25 s there instead of the rest of the race) | Put your phone down on a track with a long gap jump (track seeds 4, 19 and 20 were the bad ones) |
| Going nowhere gets you put back | Ten seconds of holding the throttle without getting any further round the lap (the wrong way, circling, past a gate you missed) puts your car back on the road at the last gate, facing the right way. A car nobody is driving is left where it is | Turn round and drive the wrong way for ten seconds |
| Bots never take your points | A player who does not finish is placed by how far they got, behind every finisher, and scores among the players only: the first player scores 25 even behind three bots (+5 only for finishing) | Let the bots beat you and read the results |

Known gaps: a car can still lose 20 to 30 s at a gap jump before it is carried, and a phone left to the autopilot
on such a track can be cut off by the clock (br-654o.2.9.1). The race length is
about 3 minutes to the first finish on every track length (150 to 227 s measured); the laps per track length are
unchanged.

## Steering and feel (br-654o.3, br-654o.3.2, br-654o.3.2.1, br-654o.3.2.1.1)

**Play it on the newest preview at the top of https://jammers-index.dilger.dev/** (the 15 Dec stick is in
`v02-a22455b0` and every later one; the 16 Dec change below, half a thumb turning the car at speed again, is in the
first preview at or after the br-654o.3.6 commit). On the 15 Dec page a scripted touch on the phone's steer stick
turned the car 29 deg/s at half a thumb flat out and 75 at the rim; from 16 Dec it is 52 and 75.

Three steps on the couch:
1. TV: open the preview, Host a game. Phone: scan the code, join, pick the Cruz Missile, hold the phone sideways, Ready.
2. On the first long straight hold the left stick forward and roll the right thumb slowly from the middle to the edge:
   the car should turn harder all the way out. Then wiggle the thumb a little round the middle: it should stay calm.
3. At the first proper bend, slow down first (let the left stick go, or pull it back), then steer. Then try the same
   bend flat out and see section "what it does not fix" below.
4. From 16 Dec (the first preview at or after 8a554d32 at the top of https://jammers-index.dilger.dev/): a phone starts
   on Driving help Some, so step 3's flat-out bend is braked for you. See "The first fast bend" below for the two
   things to try.

Now driven through the real phone page and the real host in a browser on eris (a scripted touch in desktop Chromium on
the RTX, not a phone and not a person): `docs/evidence/br-654o.3.2.1/README.md`, stills in its `self-review.md`.

**What the real pages showed.**
- The phone's stick does what the shared data says, pixel for pixel, and the sim gets it 7 ms later at the median
  (36 ms at worst 1 in 100; same machine, no Wi-Fi in that number).
- The stick's whole travel is 55 px with the phone sideways (52 upright), about 9 mm. The top half of the turn is the
  last 22 px. Reachable; coarse.
- At the pace the bots race, no bend on four generated tracks needed more than half the thumb (a hairpin: 69 %). Every
  bend is taken below 32 m/s, where half a thumb turns as hard as before or harder. So the flat-out cost in the table
  below is real but does not land on a bend at race pace, and nothing was changed for it.
- **What it does not fix:** a first-timer who arrives at a real fast bend flat out and only lifts still meets the
  outside rail, in the Cruz and the Postie. Before the change the same thumb left the road before the bend; now it
  gets to the bend and runs about 9 m wide. The thumb was already at the edge of the stick: it is speed, not the
  stick. Whether that should be answered by the car's turn at speed, by the track, or by teaching the brake is yours
  to feel (br-654o.3.2.1.1). **Answered on 16 Dec for a new phone, not for Off:** see the next two rows of the table
  and `docs/evidence/br-654o.3.2.1.1/README.md`.
- Throwing a slide and catching it worked the same before and after with a firm thumb. The difference is for the
  hesitant thumb: 31 degrees sideways and 8 wobbles before, 3 and 3 after, on open ground.

| What changed | How to try it |
|---|---|
| The steer stick works through its whole travel at every speed. Before, flat out, the first 35 to 50 % of it gave the whole turn and the rest did nothing. | Any vehicle, the longest straight, flat out or boosting. Roll the right thumb slowly from the middle to the rim: the car should turn harder all the way out, with no point where more thumb does nothing. Small corrections near the middle should feel calmer than they did. |
| **Half a thumb turns the car at speed again (16 Dec, br-654o.3.6).** From 15 Dec, flat out, half a thumb turned about 60 % as hard as it used to (the Cruz 29 deg/s, was 49): the push you reported on 5 Dec, sharper. Now the steer stick gets quicker through its middle as the speed rises: half a thumb is about 50 deg/s from 20 m/s to boost speed (the Cruz 52 at top speed, 50 under boost; a Tradie Ute or AU Hawk 37, was 21), three quarters is 63 (was 51), and the rim is the same 75. The first few millimetres round the middle are as calm as they were, and every bit of the stick still adds turn out to the rim. Under 25 m/s nothing changed. It is in the sim, so a pad or keyboard gets the same. The car's grip, the slides and the bots are as they were. | Host with `?seed=2` on the host's address, Settings, Driving help **Off**, Cruz Missile, Pig Catcher or Postie Bike. Hold the left stick up along the first straight (820 m). At the left-hand bend with the chevrons, **do not lift**: roll the right thumb to about half way as the chevrons arrive, hold it, and add a little if the car runs wide on the way out (there is a ramp 60 m after the bend to line up for). The car goes round at 41 to 48 m/s. Before, the same half thumb was a 95 m radius on a 51 m bend: you needed three quarters of the thumb and a lift 100 m out, and took it at 37. A scripted thumb through the real phone page did exactly that before; after, it took the bend flat at 48 m/s but did not add thumb on the way out and missed the ramp, so flat out is possible, not free. Then on any straight, flat out, rock the thumb between a quarter and a half: the car should answer like it does at 20 m/s. |
| The cost of that: at speed the middle of the stick is twice as sensitive as it was since 15 Dec (about what it was before 15 Dec), so a clumsy thumb in the middle of a fast bend wanders more. A scripted "comfortable thumb" (help Off, never past 70 % of the stick, lifts but never brakes) now takes more bends flat out (34 of 175 on four tracks, was 22) and carries fast bends 2 to 3 m/s quicker, but it also runs a wheel or more off the road more often (36 passes, was 26), because it stays on the throttle into bends it used to lift for. Hawk Dash and Lion President still need a lift for the reference bend from their 53 m/s; the Tradie Ute and AU Hawk turn least and still take it at 30 to 34 m/s. | If fast bends now feel twitchy instead of pushy, say so: the curve is three numbers in `assets/profiles/steer.json` (how much of the turn half a thumb gets, 0.70; where the calm middle ends, 0.08; the speed it is fully on, 46 m/s). If the Tradie Ute and AU Hawk still push, that is the car's own turn at speed (53 deg/s flat out against the Cruz's 75), which this change left alone (br-654o.3.6.1). |
| A first-time thumb takes a fast bend. Lifting off with the stick wound on no longer throws the car sideways, and a slide that is caught stays caught: before, a late countersteer swung the tail out the other way at about 180 deg/s, every vehicle swung 5 to 7 times after the bend and three of seven never got through. Scripted thumb now: through 6 of 6 on every vehicle, 2 to 4 swings. | Cruz Missile or Postie Bike, the first fast 90-degree bend after a straight, flat out. Do what a first-timer does: let go of the left stick when the bend looks like too much and wind the right stick on. It should run a little wide and straighten in a wobble or two. |
| The corner-entry slide is still there (R138) and is asked for on purpose. | The same bend: let go of the left stick (or pull it back to brake) and throw the right stick to the rim at the same moment. The tail steps out and holds while the stick is over; centring or steering against it ends it, and it does not flick the other way. A stick below about 85 % of its travel, or thrown more than a fifth of a second after the lift, grips instead. |
| The phone's steering response is quicker in the middle (Settings, Steering, Gentle: the default). | Nothing to set: it is the default for everyone, including phones that had Gentle saved. |
| **The first fast bend (16 Dec).** A phone now starts on Driving help Some. Held flat out, the car brakes itself for a bend it is too fast for (brake lamps on, from about 230 m out at top speed) and you steer round it. The scripted first-time thumb used to reach that bend at 48 m/s and end in the outside guard rail in every vehicle; now every vehicle arrives at 25 m/s, stays within 1.4 m of the middle of a 12 m road, and is level with a Normal bot through it. The help's bend speed went up as well (it used to brake to 19 m/s there, under a bot's pace). Your phone moves to Some by itself unless you had picked a level. | Host a game with `?seed=2` on the host's address (the first track is then track 3) or any track with a long straight. Join, pick any vehicle, hold the left stick up and do nothing else until the first bend, 820 m from the grid: the car slows, your tile on the TV has an L-plate, steer round. |
| Off is still the raw car, and it still fails that bend flat out. Nothing yet tells an Off player to slow (br-654o.3.2.1.1.1), and the rail there stops five of the seven vehicles dead (br-654o.3.2.1.1.2). | Phone menu, Settings, Driving help, Off. The same bend flat out: you meet the rail. Then lift or pull the left stick back about 200 m before it and steer: that is the bend as an experienced player takes it. Say whether Some feels like help or like a leash: its bend speed is one number (`assets/profiles/assist.json` `levels.some.speedSkill`, 1.2). |

Not changed here: bots (they drive exactly as before), top speeds, full-stick turn, turn-in time, weapon spins. Still
open from the first measurement: bikes land a jump 40 to 59 degrees off their line with the throttle held, and the Postie
into a guard rail at 20 degrees spins round and stops (br-654o.3.3); camera, sound and haptics for boost, slides,
landings and hits (br-654o.3.4).

## Drop in and play (br-654o.4)

Numbers, method and limits: `docs/evidence/br-654o.4/README.md`. Timed by a script in desktop Chromium on eris, not on
a phone. In the default build from the first preview after `d100a689`.

| What you will notice | What the build does now | Try it |
|---|---|---|
| Walking in on a race, you drive after one tap | Open the join link while a race runs and press Join (a name is filled in, a car is given): the sticks work at once, also on an upright phone. "Turn sideways" is a line under the sticks while a round runs, no longer a card over them. | Start a race with one phone. On a second phone held upright, open the join link and press Join. Push the left stick. |
| Your phone tells you that you are in | "You're in, at the back! Left stick up to go · right stick steers" over the sticks, until you push one. In a derby: "You're in the derby!" | The same join; read the yellow line before touching anything. |
| The TV says who walked in | "#2 MACCA IS IN! dropping in at the back" in your colour, over your own new tile; in a derby, on the countdown, the results and the vote it is at the top of the screen. | Watch the TV as the second phone joins; then join a third during the results. |
| Walking in between rounds, you are told to wait and do nothing | The phone says "You're in!" and counts down to the vote, then "you're in the next round, nothing to press". You are on the next grid without touching Ready. It takes 24 to 32 s: that is the room's own results and vote (br-654o.4.3). | Join while the results are up. Put the phone down until the countdown. |
| Nobody is told to tap Ready after a race | The results say "it starts by itself · READY skips the wait". Untouched, the next green light comes 34 s after the results. | Finish a race and leave every phone alone. |
| In the Lobby the yellow "Tap Ready when you are" is a button | A tap on it is Ready. On an upright phone the coaching card used to sit over the only Ready. | Join in the Lobby on an upright phone, choose the vehicle, tap the yellow line. |
| A derby has a join code on the TV | The footer's small code now shows in a derby and whenever no tile has room for the big one. It is too small to scan from the couch (br-654o.4.1 is the proper fix and needs your call on the layout). | Start a derby and look at the footer. |
| A tile says one thing in each place, and nothing covers anything (br-654o.1.2.3, 16 Dec) | What hit you or what your weapon did is over your own car, the largest words on the tile. Calls over other cars in your view are small tags that stack clear of each other and stay inside the tile. A place call sits under the name row and waits if the hit needs the room; the fork cue shrinks. Before: `docs/evidence/br-654o.1.2.3/before-hit-pie-tv.jpg`; after: `after-hit-boomerang-tv.jpg`, `after-fork-and-hit-tile.jpg`. | Race with bots and items on; watch a tile when a boomerang goes through the pack. |
| The first-drive card never covers a hit (br-654o.1.2.2) | The card steps down to its caption at the foot the moment the tile says anything else, and comes back in a quiet moment. | Join with a new phone, don't touch the sticks, get hit. |
| A car keeps its number all round (br-654o.4.2) | A newcomer mid-round renumbers nobody and takes the number above every car on the field (#11 with one player and nine bots). Bots take the lowest free numbers again next round; seat numbers are for good. | Race one player with bots, join a second phone mid-race, read the bots' numbers before and after. |

Not in this build: a code you can scan from the couch mid-round (br-654o.4.1); a shorter wait between rounds
(br-654o.4.3); the arrival call's place at the results (br-654o.1.2.3.1).
