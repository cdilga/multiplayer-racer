# br-654o.1.3 a weapon's spin-out is a weapon hit, not a takedown

OliveHarbor, 2026-12-15. Decision (CloudyMarsh, 2026-12-15; the owner may overrule): a takedown is a car-to-car hit, or
debris a car threw, that wrecks or spins the other car (P1-FL19, R134). A weapon's scripted spin-out is that weapon's
hit and no takedown; a weapon hit that wrecks the car still is one.

## Takedowns a race: before the balance change, with it, after this fix

`jj balance` (this bead's counters), bot packs on bank seeds 0 to 19 with items, the same 20 tracks and seeds each
time, release builds on eris. "Before" is 04b53540 and "with it" is b4b5039e, each built in a scratch clone with only
this bead's `crates/jj-tools/src/balance.rs` copied in (the counters read sim API both commits have); "after" is the
committed fix (cfee7a3a's code, built by RCH). Reports: `before-8.json`, `at-8.json`, `after-8.json` and the `-12` three.

| 8 cars, a race (all cars) | Before (04b53540) | With it (b4b5039e) | After the fix |
|---|---|---|---|
| Weapon hits | 68.6 | 73.4 | 73.4 |
| **Takedowns** | **25.7** | **50.9** | **10.5** |
| a spin just after the attacker's weapon hit that car | 15.0 | 35.1 | 0.3 |
| a spin after a ram | 4.4 | 8.8 | 3.2 |
| a wreck within 10 s of the attacker's weapon hit | 3.3 | 3.9 | 4.0 |
| a wreck after a ram | 3.1 | 3.1 | 3.1 |
| Takedowns a car | 3.2 | 6.4 | 1.3 |
| Most and fewest in one race | 51, 14 | 81, 30 | 18, 4 |

| 12 cars, a race (all cars) | Before | With it | After the fix |
|---|---|---|---|
| Weapon hits | 116.2 | 115.8 | 115.8 |
| **Takedowns** | **48.1** | **95.3** | **24.6** |
| a spin just after the attacker's weapon hit | 24.4 | 59.7 | 0.5 |
| a spin after a ram | 9.9 | 18.7 | 7.0 |
| a wreck within 10 s of the attacker's weapon hit | 6.1 | 8.2 | 8.2 |
| a wreck after a ram | 7.8 | 8.8 | 9.0 |
| Takedowns a car | 4.0 | 7.9 | 2.0 |

What the tables say:

- **It was already wrong before the balance change.** A weapon's hit has been in the damage log as an episode from its
  thrower's car since br-bhkz.3, so a hit that turned the car 75 degrees was a Spin takedown: 15 of the 26 a race at
  04b53540 (the magpie's old 5 rad/s kick turned a car 106 degrees). b4b5039e made four weapons turn the car right
  round every time, and the count doubled.
- **A ram was being paid for a weapon's work too.** "A spin after a ram" doubled at b4b5039e (4.4 to 8.8) with no
  more ramming. Read from the ledger's code, not traced hit by hit: a car that ran into a spun-out car at 5 m/s or
  more (it has just lost up to 0.6 of its speed) opened a hit of its own, and the rest of the scripted turn paid it.
  It is 3.2 now, below 04b53540's 4.4, because some of those followed the old yaw kicks the same way.
- The 0.3 to 0.5 left in the weapon row are rams by a car whose weapon had hit the same car inside the window: the
  counter's label, not a weapon's spin.
- Wrecks are unchanged by design: a weapon hit that takes a wheel, or after which the car flips or leaves the course
  within 10 s with nobody else hitting it, is its thrower's takedown. That is 4 of the 10.5.

## Boost from takedowns: not measurable with bots

The report's "boost meters takedowns paid" is 0.0 in all six runs: **the autopilot never spends boost**, so every
bot's meter is full when its takedown pays and the payment adds nothing. A takedown offers a full meter
(`takedown.json` `boost` 1); offered a race in an 8-car pack: 25.7, 50.9, 10.5. What a person gets from one is at most
a refill they would have had in 5 s anyway (the meter recharges by itself at 0.2 a second), so the snowball the bead
feared is bounded by that, but 51 offers a race was a full meter every few seconds for whoever was throwing. Not
measured with people or a boosting bot.

## The pack after the fix (boost supply)

Because bots do not spend boost, the fix changes no bot's driving: every pack row is the same number as BeigeEagle's
after table (`docs/evidence/br-654o.1.1/README.md`), from a fresh run (`after-8.json`, `after-8.md`):

| Pack, 20 races, 8 cars | BeigeEagle's after | After this fix | Envelope |
|---|---|---|---|
| Lead changes per race | 4.7 | 4.7 | at least 3.5 |
| Last car's gap to the leader, median | 20.4 s | 20.4 s | at most 25 |
| Last car's worst gap, median race | 33.5 s | 33.5 s | at most 42 |
| Car last at one third passes someone after | 17 of 20 | **17 of 20** | at least 0.9 |
| Fastest bot wins | 6 of 20 | **6 of 20** | at least 0.5 |
| Bunger lands when used in range | 0.45 | **0.45** | at least 0.5 |

`jj balance --check` exits 1 on the same three rows as before (br-654o.1.1.1's, not chased here). `jj balance --bank`
exits 0 (`after-bank.json`): every row inside its band, lead changes 4.75, last gap 22.0 s. No band was touched.

## What the thrower gets for a landed hit

Feedback, and nothing in the race: the phone's toast and buzz ("SWOOPED 'EM!"), the TV's callout over both cars, and
one count toward the results' "Most hits". The victim loses 0.9 to 2.2 s. A takedown fills the boost meter and is
called on the TV and the phone. So a hit is noticed and is smaller than a takedown, but it pays the thrower nothing
they can drive with: br-654o.1.3.1 proposes a part-meter per landed hit for the owner to decide. Not built.

## A live room after the fix (eris, cfee7a3a, fresh WASM)

`web/tests/journeys/live-room-capture.mjs`, the rooms BeigeEagle ran at b4b5039e: a TV, nine bots and three phones'
cars on the autopilot, Chromium with SwiftShader (not a GPU, not a device), two races in real time, 0 page errors.
Not a playtest.

| Race | Live time | Weapon hits (12 cars) | Refused by the shield | Takedowns, at b4b5039e | Takedowns, now | Wrecks |
|---|---|---|---|---|---|---|
| Session seed 3 (track seed 4) | 218 s | 122 | 19 | 80 | **19** | 1 |
| Session seed 28 (track seed 29) | 187 s | 101 | 22 | 79 | **24** | 6 |

- 43 takedowns over the two races: 10 by the three phones' cars, 33 by the nine bots. At most 7 came with a wreck;
  the rest are spins after a ram. Who rammed whom was not traced hit by hit, and 18 ram spins in the first race is
  more than `jj balance`'s 12-car packs show (7 a race on other tracks).
- A weapon hit, on its thrower's tile: `live-weapon-hit-thrower-tile.jpg`, "SWOOPED #3!" and nothing else; the
  thrower's phone toasts "SWOOPED 'EM!" and the victim's "SWOOPED! shielded for 3 s". No takedown call on either.
- A takedown: the phone's banner reads "TAKEDOWN! BOOST" (`captures.jsonl`, race3-017). On the TV tile at that moment
  (`live-takedown-tile.jpg`) the place call "INTO THE LEAD! PASSED #2" covers the takedown's call: only the end of
  its BOOST badge shows. Two calls on one tile at once is the overlap BeigeEagle saw; not this bead's and not fixed.
- The results (`live-results-tv.jpg`): Best comeback (up 9 places), Magnet for trouble (hit 10 times), Photo finish;
  the first race gave "Most hits 21" to a car in a room that made 19 takedowns in all. "Most hits" counts weapon hits
  landed (`items().hits()`) and "Most takedowns" the takedown events (`awards.rs`): two different numbers again. At
  b4b5039e most hits were also takedowns. No still of a "Most takedowns" award: neither race gave one to a phone.

## What holds it

- `crates/jj-sim/tests/takedown.rs` on the real sim: `a_weapons_spin_out_pays_no_takedown` (a magpie spins a parked
  car out at over 5 rad/s: one weapon hit, no takedown, the thrower's emptied meter only recharges),
  `a_weapon_hit_that_wrecks_the_car_is_still_a_takedown` (the peck takes a wheel: one Wreck takedown, meter full), and
  the existing `a_ram_that_spins_or_wrecks_the_other_car_fills_the_attackers_boost` (rear quarter, T-bone, wheel off).
  Run against b4b5039e's sim both new tests fail (`no takedown: [Takedown { tick: 594, attacker: 1, victim: 0, how:
  Spin }]`; the wreck case paid twice, a spin and then the wreck).
- `crates/jj-sim/src/takedown.rs` unit test `a_weapons_spin_is_no_takedown_and_its_wreck_still_is`: a weapon's episode
  opens no spin and does not take over a ram's open hit; no heading while spun out means no credit for anyone.
- The rule's words: `assets/profiles/takedown.json` `what`.

## Checked

`cargo test --release` through RCH on eris, all green: jj-sim (46 binaries), jj-fixture, jj-session, jj-contracts,
jj-tools (the scenario bank, `balance_cli`, finish), jj-wasm-host with and without `--features testing`. clippy
`-D warnings` on jj-sim, jj-tools and jj-wasm-host. No fixture or golden re-blessed. jj-procgen's bank: 3 pass and the
bot playtest fails on seed 27, as it does at 04b53540 and before (br-o8wh). Not run: the workspace matrix, WASM parity,
WebKit, a GPU host, a person.
