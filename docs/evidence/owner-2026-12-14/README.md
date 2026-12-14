# Owner direction 2026-12-14 ("incredibly fun"): what changed and how to try it

Builds: https://jammers-index.dilger.dev/ lists every preview; the newest at the top is the one to play.

## Weapon balance (br-654o.1)

Measured with bot packs (8 bots, 20 tracks), not yet played by a person. Looked at in a real room on eris (a TV page and
three phone pages, br-654o.1.2): the box, the draws and the held-item words were seen and fixed; **no weapon has yet been
seen landing** (`docs/evidence/br-654o.1.2/self-review.md`). `docs/evidence/br-654o.1/README.md` has the numbers.

| What you will notice | What the build does now | Try it |
|---|---|---|
| Item boxes in a race are mystery boxes ("?") | What a box gives depends on where you are: the leader gets things to drop behind or a shield (esky, pie, sanga, boomerang); the back of the pack gets the catch-up items (tinnie, thong, magpie, bunger). The leader never gets a magpie | Race with bots; sit in last for a lap, then lead for a lap, and watch what you draw |
| Last place gets back into it | A magpie from the back flies at 70 m/s to whoever is winning and spins them (it used to be slower than the cars and landed 1 time in 4; now 2 in 3). In bot packs the last car's gap to the leader went from 31 s to 23 s and lead changes from 3.0 to 3.9 a race | Be last, grab boxes until you draw a magpie, flick |
| The tinnie is a proper turbo | 6 seconds, stronger, and it follows your throttle, so you can lift for a corner. It was 2.5 seconds and worth no more than a sanga | Draw one near the back; hold the throttle down a straight |
| The pie no longer decides the race | A pie's puddle spun nearly two cars for 4.7 s each and lasted 20 s. It lasts 6 s and the spin is about a third | Drop one in a pack; the car behind wobbles and keeps racing |
| Getting hit is one hit, not a pile-on | For 3 seconds after a weapon hits you, no other weapon can. One hit in five used to land within 3 s of the last on the same car. Your car is ringed with blue-white sparks while it lasts, the callout over it says SHIELDED FOR 3 S and your phone says so (built, not yet seen in a room) | Get hit in a pack: the next thing thrown at you goes to someone else |
| Every hit slows you | A boomerang, magpie or bunger from behind used to push its target forward. Now it always knocks you back and off line | Throw a boomerang at the car ahead: it comes back to you |
| The esky slows whoever hits it | The car that hits it loses 40 % of its speed and is nudged off line; before, it shoved the box aside and lost nothing. Still the weakest item (see gaps) | Drop one in front of a car on a straight |
| The bunger lands | Bigger blast, and the lob aims up and down hills | Lob one at a car up a rise |
| The phone and TV say what you drew and what it does | Phone: the draw toast has a second line ("homes on the car ahead · slaps it"); TV: the same line under the item's name on your tile. Seen at 375x667, 412x915, 915x412 and 1920x1080: the TV line was 13 px and cut off, the landscape toast covered the chip and the box's "?" was cut by its tape; all three fixed and seen again (2bbbb49a) | Drive through a box and read the toast |
| The roo bar is a derby item | It did nothing in a race (nobody rams) | Derby mode |

Known gaps (br-654o.1.1, br-654o.1.2): a magpie hit costs about 4 s, more than the 3 s meant; the esky is still worth
little (0.2 s a use: it may not spin a car, by the 2026-10-24 rule that items never set a car spinning); the fastest
bot wins 8 of 20 (10 meant). Not yet seen in a room (br-654o.1.2.1): any weapon being used and landing, the shield's
ring and words, the tinnie on the pedal.
