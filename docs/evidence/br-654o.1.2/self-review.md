# Self-review br-654o.1.2 (the weapon-balance build seen from a real room)

Builds b87cb9a2 (round 1), fd910701 (round 2), 2bbbb49a (round 3), each built and served on eris (`jj-server`, Vite
build, the WASM host) and driven by `capture.mjs` beside this file: a host page at 1920x1080 and three phones joined
through the real Join page over WebRTC (915x412, 412x915, 375x667), a race on the generated track and a derby.
Browser: Playwright Chromium on SwiftShader, phone contexts with touch. Not a phone, not Safari, not the owner's TV.
eris load before each round: 0.25, 1.19, 1.46 (CI's two eris slots were waiting for their build in rounds 2 and 3).
The clock was held and stepped, which is why every tile shows "Autopilot": the host sees stale phone input.

## Looked at

- `box-before.jpg`, `box-after.jpg` (close camera, race): the mystery box. Checked: reads as a pickup, the "?" whole.
- `tv-tile-box-ahead.jpg` (Davo's tile, 952 px wide, three boxes 16 m ahead): they read as boxes with a red mark; the
  "?" itself is too small to read at that distance.
- `tv-1920x1080-three-holding-before.jpg` (whole TV, three tiles and the join card, each car holding a draw).
- `tv-tile-held-before.jpg`, `tv-tile-held-round2-cut.jpg`, `tv-tile-held-after-pie.jpg`,
  `tv-tile-held-after-thong.jpg` (a tile at the TV's own pixels): the held item's name and its "what it does" line.
- `phone-915x412-draw-before.jpg`, `phone-915x412-draw-after.jpg`, `phone-915x412-chip-before.jpg` (landscape): the
  draw toast with its second line, the chip.
- `phone-375x667-draw.jpg`, `phone-412x915-draw.jpg` (upright, under the "Turn sideways" card): the toast fits the
  width (measured: 68 to 307 of 375, 78 to 334 of 412), the chip keeps the name and the flick.
- `derby-box.jpg`: a derby box still shows what it holds (a bunger), as intended.
- Words read on the pages (`capture.log` on eris, runs gs1 to gs3): tinnie "long turbo · catch the pack", thong "homes
  on the car ahead · slaps it", pie "gravy puddle · spins whoever hits it", boomerang "knocks back the car ahead", magpie
  "flies to the leader · spins them", bunger "blows up the cars ahead", esky "drop it · the car behind slams into it",
  sanga "speed burst · hits bounce off you". Each was read off a phone or a TV tile, most off both.

## Defects found and fixed

1. TV tile: the "what it does" line sat beside the name at 13 px and ran out of the chip ("spins whoever hits i").
   Round 2 stacked it under the name, where the chip's brushed mask cut its lower half; round 3 gives the chip padding:
   two whole lines, 16.6 px, inside the chip (`round.css` `.hud-item:has(small)`, `hud.ts`).
2. Landscape phone: the draw toast lay over the item chip. It now sits under it (`controller.css` `.item-toast` top).
   The chip's own line was 11 px italic capitals; now 12 px body type.
3. The mystery box's "?" was cut in two by the packing tape on two faces: its print stands proud of the tape.
4. The 3 s hit shield had nothing to see (no snapshot data, no event when a hit is refused). Built, **not yet seen**:
   snapshot flags bit 12 (host test), a ring of blue-white sparks round the car, "SHIELDED FOR 3 S" under the victim's
   callout, "shielded for 3 s" under the victim's phone toast.

## Remaining defects

- No weapon was seen being used or landing, so the shield and every hit callout and toast are unseen: br-654o.1.2.1.
- The TV chip touches the tutorial prompt card above it (no text overlaps); a boxes' "?" is unreadable past about 15 m
  in a tile (the red panel still marks it). Both noted on br-654o.1.2.1.

## Not covered

- Each of the eight items in use and hitting, the shield, the tinnie on the pedal, the derby's hits: the capture's
  staging failed (a held clock hands seated cars to the autopilot, they drove off and took boxes). br-654o.1.2.1.
- 1366x768, WebKit, a full-screen toggle, real hardware.
