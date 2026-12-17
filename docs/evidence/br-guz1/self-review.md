# Self-review br-guz1: Host menu → Controllers holds its rows still

Build: the working tree on top of 39f286c8 (this bead's change), served by `jj-server` from a Vite build on eris
(Linux, Playwright Chromium with SwiftShader and Playwright WebKit; WebKit is not Safari). Capture script: a Playwright
walk of the real host UI (Host menu → Controllers → Add Keys A, then a real race paused from the footer), at each
size and theme, with the pointer moved off the drawer and then onto Leave. `live-check.mjs` ran over `host?room` at
1920x1080 and 1366x768 with `?theme=none` and `?theme=christmas`: pass (no 4xx, errors, overflow or blank canvas).

## Looked at

24 stills (contact sheet in the session scratch; the six committed here are a sample), each pair pointer off / on Leave:

| Engine | Size | Theme | Lobby: Leave y off / on | Paused race: Leave y off / on |
|---|---|---|---|---|
| Chromium | 1920x1080 | none | 230 / 230 | 230 / 230 |
| Chromium | 1920x1080 | christmas | 230 / 230 | 230 / 230 |
| Chromium | 1366x768 | none | 167 / 167 | 167 / 167 |
| Chromium | 1366x768 | christmas | 167 / 167 | 167 / 167 |
| WebKit | 1366x768 | none | 167 / 167 | 167 / 167 |
| WebKit | 1366x768 | christmas | 167 / 167 | 167 / 167 |

Each still checked for: the rows directly under the bar; the no-pad line, helper block and "Add another keyboard" below
them; Control mappings and Back at the panel's foot; the panel clear of the Christmas bunting and the footer; nothing
clipped, overlapping or blank; only Leave's hover colour differs between the pair.

- `chromium-1920x1080-none-paused-race-pointer-off.jpg` and
  `chromium-1920x1080-none-paused-race-pointer-on-leave.jpg`: the TV in a paused race, identical but for
  Leave's saffron hover.
- `chromium-1920x1080-christmas-lobby-pointer-on-leave.jpg`: TV, Christmas theme, Lobby behind the menu.
- `chromium-1366x768-christmas-paused-race-pointer-on-leave.jpg`, `webkit-1366x768-christmas-paused-race-pointer-off.jpg`,
  `webkit-1366x768-none-lobby-pointer-off.jpg`: laptop, both engines and both themes.

## Defects found and fixed

- Pass 1 (before the fix, measured): in a paused race the floating drawer's race fold reached this page. With the
  pointer off the drawer the bar, the helper and the keyboard options were hidden and Leave sat at y 313 (1366x768);
  with the pointer on it they showed and Leave sat at y 406. Fixed by scoping the fold rules to the floating drawer.
- Pass 2: the helper, no-pad and more-pads blocks sat above the rows and change height (a pad arriving, the helper
  pairing). Moved below the rows.
- Pass 3: the menu centres its panel above the announcer caption's reserved space, so a caption ending moved Leave
  27 px (seen once in 10 journey runs; probe: 242 → 215 → 242 as the space went 0 → 54 → 0). The Controllers panel
  now hangs from the top of the menu. The stills above are after this pass; the panel now starts near the top, under
  the bunting, which reads fine at both sizes.

## Remaining defects

- Pre-existing, not from this change: the helper block's note ("The Linux (x64) build isn't on this server yet.") is
  12 px against couch-size body text on the TV, and its "Input helper" label is small. Filed as br-eujr (P3).

## Not covered

- Real TV and real laptop hardware; phone-size hosts (the bead names TV and laptop).
- Finalising and Intermission phases, where the old fold also hid the rows themselves: the same scoped rules cover
  them, but no still was taken there.
- Firefox (eris has no Xvfb outside the CI image).
