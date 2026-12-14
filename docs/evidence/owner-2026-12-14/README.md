# Owner direction 2026-12-14 ("incredibly fun"): what changed and how to try it

Builds: https://jammers-index.dilger.dev/ lists every preview; the newest at the top is the one to play.
**As of 16:00 on 14 Dec the newest preview is `v02-b87cb9a2`** (smoke passed: room, join-webrtc, input, resume, drive,
hud, round). It has the item change but not what came after it: the TV line and toast fixes (2bbbb49a), the shield's
ring and words (fd910701), or the "NO HIT" callout (br-654o.1.2.1). The image build for fd910701 died on a compiler
crash and the next two runs were cancelled by later pushes (`docs/learnings/ci.md`). Rows below that depend on those say so.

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
