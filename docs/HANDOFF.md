# Handoff: br-guz1, the Controllers page's rows hold still (AmberValley, 2026-12-17)

Branch `main`. Fix **baf6fc47**, self-review fix **034d5468**, handed off `batch_pending` with
`scripts/beads/close.sh` (handoff sha 034d5468). Not promoted.

## The cause, measured (eris, SwiftShader, `taskset -c 0-2`, Chromium and WebKit)

1. **Hover-dependent layout.** The floating drawer's race fold (`web/host/index.html`, `drawer.css`: in Countdown and
   Running the bar, helper and keyboard options show only on `:hover`/`:focus-within`; in Finalising and Intermission
   the rows too) out-specified the Controllers panel's overrides. On Host menu → Controllers in a paused race, Leave sat
   at y 313 with the pointer off the drawer and at y 406 with it on (1366x768). The first async redraw
   (`loadDownloads().then(render)`) and the 500 ms redraw moved nothing.
2. **Centred panel over the caption space.** After fix 1, one run in 10 moved Leave 27 px at 1.6 s. The menu centres its
   panel and reserves the announcer caption in its bottom padding (`--jj-caption-space`, 38 + 16 px), so a caption
   ending shifted the panel by half. Probe: 242 → 215 → 242 as the space went 0 → 54 → 0, both engines.

## What changed

- Fold rules carry `:not([data-controllers-panel] > *)` (index.html and drawer.css); the dead `ul` reset is gone.
- `drawer.ts`: rows straight after the head and bar; no-pad line, more-pads hint, helper and keyboard options below.
- `round.css`: `.mn-panel[data-controllers-view] { align-self: start; }`, so the page hangs from the menu's top.
- `owner-lobby-settings`: the re-press retry is gone. It reads Leave's box every frame for 2 s from the page's first
  draw while the pointer leaves the drawer and comes back onto Leave (the failure message lists the panel's top/height
  and the rows at each change), then presses once and asserts `down:leave`.
- Trap and numbers in `docs/learnings/ci.md` (end of "Three journeys that turned main red").

## Checked

- The new check against the old code: fails in both engines (Leave 366 → 272 as the pointer left).
- owner-lobby-settings with the full fix: **10 of 10, Chromium and WebKit**, `taskset -c 0-2`, eris load 6 to 12.
- Neighbours once each on cores 3-5: c12-1-input-helper 3/3, c14-controls 7/7, c12-many-controllers 8 pass with
  only the Firefox case failing (needs Xvfb; known), jn5-churn skipped by its own gate. `tsc --noEmit` clean.
- Visual self-review: `docs/evidence/br-guz1/self-review.md`. 24 stills (Chromium 1920x1080 and 1366x768, WebKit
  1366x768; theme none and christmas; Lobby and paused race; pointer off and on Leave), all looked at, and Leave's y was
  the same off and on in all 12 pairs. `live-check.mjs` passed on `host?room` at both sizes and both themes.

## Open

- **br-eujr** (P3, filed): the helper's note and label are 12 px beside couch-size text on Controllers (pre-existing).
- Not captured: Finalising/Intermission stills (same scoped rules cover them), real TV/laptop hardware, Firefox.
- The menu's other pages are still centred; only Controllers updates in place while open, so only it moves.

## Tree

Uncommitted and not mine, left alone: `docs/evidence/P1-A04*`, `docs/evidence/P1-V02/*`,
`docs/evidence/P1-M-presets/workspace-matrix.txt`. Nothing left running. The eris scratch copy is in eris's Trash (`~/.local/share/Trash/files/guz1-20261217`, about 200 MB; the Bash guard refuses `rm -rf` there).
