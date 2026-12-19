# br-vv1m self-review: the phone tutorial card (owner playtest 2026-12-19)

Build b96a42fd (layout) and 12e73f6f (Identify restored), Playwright Chromium on eris; the c06-tutorial and
portrait-coach journeys' own captures. Emulated phones, not devices.

| Still | Looked at | Seen |
|---|---|---|
| `phone-tutorial-step1.png` (844x390 landscape) | yes | Card between the sticks; both stick bases visible; the Steer stick glows yellow with its tag lit; Right/Left goals are rings, not buttons. |
| `phone-tutorial-step3-launch.png` (844x390) | yes | The longest step's card stays clear of the left stick base; the Drive stick glows. |
| `chromium-375-landscape-coach.jpg` (812x375) | yes | Same on a small phone; Drive and Steer tags readable. |
| `chromium-412-portrait-coach.jpg` (412x915) | yes | Portrait unchanged: the card sits over the toolbar (taps now pass through it); sticks and the glowing Steer stick below it. |

Fixed during review: the goal chips still drew the brush chip frame; their mask and fill are dropped while not done.
Behaviour: Settings opens with the card up (closes it); the race starts with everyone Ready after End with no host
press (jn3-edges 4/4 with fresh wasm, eris). Not captured: the Identify button back on the step card (12e73f6f) at
375 wide; c06-identify-menu 4/4 passes with it. Production smoke PASS on v02-12e73f6f.
