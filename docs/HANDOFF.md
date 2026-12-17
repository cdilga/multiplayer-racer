# Handoff: the Christmas theme (br-jfcl), worker GreenOx, 2026-12-17

Owner, 17 Dec 2026: "a Christmas theme that automatically stops Jan 10th, from Dec 1 to Jan 10". Shipped on `main`
at 1b8a49165, handed off with `scripts/beads/close.sh` (batch_pending). **Not promoted**: the manager promotes after CI
is green. CI's previous handoff (br-ra58, br-cjko.2, prod `v02-19d6da98`) is in git history (6fa0efae).

## What works and how it was checked

- `web/shared/src/festive.ts`: on from 1 Dec 00:00 to 10 Jan 23:59 by the device's local calendar, every year.
  `?theme=christmas|none|auto` overrides it and the tab keeps the choice (sessionStorage `jj.theme`, every access in
  try/catch). `navigator.webdriver` stays plain unless a query or the tab asked. `christmas()` loads the stylesheet
  first, then sets `data-theme="christmas"` on <html>.
- The landing, host and controller entries load it through a guarded dynamic import (`.catch(() => undefined)`), so a
  missing or failing theme never stops a page.
- `web/shared/src/festive.css` (+ `festive/bunting.svg`, `hat.svg`, `sun.svg`, self-hosted): pseudo-elements only,
  no pointer events, out of flow. Landing: bunting, a hat on the wordmark, "Merry Chrissy!" with the sun in a Santa
  hat and sunnies by the car. Host: bunting in the lobby/results/Host menu top margin, red and green paper dots,
  "Merry Chrissy, ya legends!" in the bottom margin, candy-cane footer edge, hat on the footer wordmark; race tiles
  untouched. Phone: candy-cane header edge, a hat on the seat number, a hat on the join icon, greeting above the join
  card on tall screens. No copy a control depends on changed; no in-world 3D touch.
- AC1: `web/host/tests/festive.test.mjs` 7/7 (Mac, pure node).
- AC2: `web/tests/journeys/christmas-theme.test.mjs` 4/4 on eris (SwiftShader, `taskset -c 0-5`): landing at 4 sizes,
  host fixtures lobby/Host menu/race/results at 1920x1080 and 1366x768, phone join/lobby/race at 412x915 and 915x412,
  a live room where a phone goes landing `?theme=christmas` → `/j/CODE` (no query) and keeps the theme. 0 page errors.
  Each page is opened plain and themed and every control's box must match (render chip excluded: its text changes).
- AC3: on eris, landing suite (bundle check), round-screens, c02-controller, bots-lplates, festive: 97/97. `tsc
  --noEmit` in `web/` clean on the Mac.
- AC4: live-check `--fullscreen` 20/20 at 4 sizes; every still looked at; 6 defects fixed over 3 loops.
  `docs/evidence/br-jfcl/self-review.md` and 20 stills committed.

## What is left

- At the next bead boundary: `scripts/beads/close.sh br-jfcl --finalize --commit 1b8a49165` with the recorded tests
  once CI containing it is green (CI runs every browser suite for web/ changes; the new journey is in the SwiftShader
  journeys lane).
- Not verified: a real phone, Safari/WebKit, a real TV. The theme turns itself on for people in December with no flag,
  so the owner sees it on the next preview and on prod once promoted.
- Off from 11 Jan 2027 with no redeploy; the code can stay for next December. Delete it only if the owner asks.

## State

- Commits: 1b8a49165 (the theme, tests, evidence, `docs/learnings/ui.md` note), then this handoff.
- Uncommitted and not mine, left alone: `docs/evidence/P1-A04*`, `docs/evidence/P1-V02/*`,
  `docs/evidence/P1-M-presets/workspace-matrix.txt`.
- eris: run dir `~/Work/runs/greenox-xmas` (an overlay copy of the clone, about 2.3 GB, logs, stills). Nothing runs.
  Safe to remove.
