# br-9wre: JN4's stuck car (ProudPrairie, 2026-12-15)

The cause and the traps are in `docs/learnings/sim.md` ("Two autopilots nose to nose were never stuck").

| File | What |
|---|---|
| `native-before.txt` | JN4 stepped natively through the host at a787938a, one row for each tick (0 to 29) the journey could take the clock at: 11 of 30 end with cars 2 and 3 stuck. Period 30: ticks 30 to 59 repeat it. |
| `native-before-trace-tick-8.txt` | One of the stuck runs a second at a time, cars 2 and 3: position, forward speed, the autopilot's stuck count. |
| `eris-browser-before.txt` | The journey itself at a787938a, 12 runs in a row on eris (Chromium headless, SwiftShader, load 12 to 15 from other work): 2 failed. Each row has the tick the crashes were over at (from `browser-run.json`), so the tick the run took the clock at; every row equals `native-before.txt`'s row for that tick, 12 of 12. |
| `native-after.txt` | The same 30 native runs with the fix: none stuck. |
| `eris-browser-after.txt` | The journey with the fix, 20 runs in a row on eris: 20 passed, five of them on ticks that were stuck before (7, 7, 7, 9, 11), every row equal to `native-after.txt`'s for its tick. The box was not quiet (load 12 to 27: another project's Playwright suites in four containers). The outcome is decided by the tick alone, so load does not enter into it. |

How the rows were made:

- Native: `cargo test -p jj-wasm-host --features testing --lib jn4s_crashes -- --nocapture` (through RCH on eris). The
  "before" table is the same test with the autopilot's old line (`car.forward_speed.abs() < STUCK_SPEED`).
  `JJ_JN4_TRACE=8` prints one start a second at a time.
- Browser: `web/tests/journeys/jn4-crashes.test.mjs`, unchanged, looped with `JJ_EVIDENCE_DIR` set for each run, on
  eris (i5-12400, Linux 7.2.5, Playwright's Chromium 151.0.7922.34 headless on SwiftShader, software WebGL). "After"
  ran before the fix was pushed: the two host wasm packages and `jj` were built on eris from the working tree that RCH
  mirrors there, the packages put in the clone's git-ignored `pkg` directories for the runs and the old ones put back.

A row reads: car, metres from where the crashes left it, speed at the end, whether it was respawned (wrecked or
recovered). The journey passes a car that was respawned or moved 8 m.
