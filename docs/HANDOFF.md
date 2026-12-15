# Handoff: high-speed understeer (br-654o.3.6), CoralBasin, 2026-12-16

Branch `main`. One task, one worker session. **The handling change did not land: the game steers as it did at
7068e0b9.** The record is `docs/evidence/br-654o.3.6/README.md`; read it before anything else. Everything was the
native sim on eris (release). No browser, no phone, no person, no preview.

## What landed

- `jj feel --carry` (`crates/jj-tools/src/feel.rs`): the fastest entry speed at which a hand a quarter of a second
  late carries a 25, 50 and 100 m bend on a 12 m road without braking: flat, with a lift, with the entry slide. Off by
  default (180 more runs a vehicle), so the default table and `feel_cli` are as they were.
- `fullStickS` for the scripted thumb (`feel.rs`, `feel/road.rs`): absent in `assets/profiles/feel.json`, so the thumb
  drives exactly as before. Set to 0.3 it scales the thumb's stick to the turn the car has.
- `docs/evidence/br-654o.3.6/before/` (today's table with the carry rows) and `candidate/` (the car that was tried).
- `docs/learnings/sim.md`: seven traps and facts about measuring steering at speed.

Checked: `jj feel --check` exit 0 on the tree as committed; `cargo clippy -p jj-tools --all-targets -D warnings`
clean; `cargo test --release -p jj-tools` (see the final message for its result).

## What was tried and why it is not in

`yaw_max_deg_s` up and `downforce_mps` down for every vehicle (the Cruz 130 / 70 to 155 / 40), and the bots' bend
speed growing with the same downforce. For the car it does what the bead asks: the Cruz turns 127 deg/s at top speed
(75), on a 23 m radius (39), half a thumb turns 49 deg/s (29), a 25 m bend is flat at top speed (42 m/s). Normal bots
lap 6 % quicker and `jj finish` stays at 132 to 210 s.

It moved 12 fixtures. Four are faults a player would meet: the R138 entry slide builds slower (speed-grip holds the
tail), Driving help Some loses the Tradie in the over-driven corner, the AU Hawk's sill touches the road at 25 to
35 m/s, and derby bots crash-landed 4 jumps of 17. The README lists all 12 with what each said.

## What is left (all of br-654o.3.6; nothing was split, because nothing of its acceptance is met)

1. A turn-at-speed rule that does not also hold a slide's tail. First things to try are in the README's last section:
   keep the slide's grip out of the extra downforce, and leave the turn under 35 m/s alone.
2. The bot plan by itself is the smaller, separable step (`SpeedPlan::cap`, 10 lines, in the README).
3. A hand that turns in on time on `jj feel --road`: the scripted first-time thumb cannot see this change
   (55 of 175 bend passes off the road before, 57 with the candidate), so acceptance item 2 has no instrument yet.
4. The carry rows' slide script is erratic: whether the slide is still the fast way round is not known.
5. Driving help: Lots left the road on 5 of 175 passes today and 12 with the candidate.
6. Everything in a browser: the controller page's half thumb, the three bends, the self-review, the owner's rows.

## State

- br-654o.3.6: open again, unassigned, with a note pointing here. No child beads.
- Uncommitted and not mine, left as found: `AGENTS.md`, `docs/evidence/P1-A04*`, `P1-V02/*`,
  `P1-M-presets/workspace-matrix.txt`.
- CI: run 30801 on 7068e0b9 was waiting when I started; I did not wait for it or for my own push.
- eris: `~/Work/runs/coralbasin` (see the final message for what is left there). RCH's synced tree on eris holds the
  committed handling again. Nothing of mine is running.
