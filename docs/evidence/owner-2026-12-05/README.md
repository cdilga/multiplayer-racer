# Owner feedback 2026-12-05: what changed and how to try it

Builds: https://jammers-index.dilger.dev/ lists every preview; the newest at the top is the one to play. Each build's
automatic smoke (room, phone join, drive, HUD, a full round) is recorded on its commit.

| Ask | What the build does now | Try it |
|---|---|---|
| Camera keeps the car on screen when jumping | The chase camera follows the car's travel and pitch in the air and keeps it inside the frame (camera.json `air`, `keepIn`) | Any big jump or loop; the car stays in shot through the landing |
| Steering more fun, no high-speed understeer | Turn rate and grip grow with speed (`downforce_mps` per car), so a full stick still turns hard at top speed | Full lock at top speed on a straight |
| Two-wheelers competitive and drivable | Bikes get the full arcade handling block and lean on a level frame; they lap the bank seeds | Pick a bike and race the cars |
| More weapons, easier and clearer | Two new items: the Thong (a homing slap, THWACK!) and the Pie (a brown puddle that spins whoever drives over it, SPLAT!). Each use gets a callout on the TV and on the phone | Drive through item boxes; Buttons layout has Fire/Drop |
| More track variety, z, forks, multiple objects | Seed personalities change the whole feel per seed; crashable dynamic props; more height; forks and cuts that still count for the lap | New room per seed, or Tracks page |
| Better loops | Loops rebuilt and laid out from loops.json; the camera holds through the crown | Seeds with a loop set piece |
| A way to win derby without wrecking your car | Your nose is an armoured ram (you take 10% of a nose hit), side and rear hits score double, every hit you land patches 30% of its damage on your own car, walls barely hurt, and being wrecked costs 25 points. The countdown says the plan | Derby mode, ram nose-first into doors |
| Derby bots less stuck | Bots back off a wedge sooner (0.6 s) | Derby with bots |

Controller: the in-car view switch and the Sticks/Buttons switch are in the phone's settings; the default stays two sticks.

Known gaps (tracked): forks are still rarer than wanted per lap (being raised); no "−25 WRECKED" callout yet; track
preparation can take about 2 s on the slowest seed.
