# Self-review: race results on the TV (br-654o.2.7)

DustyGrove, 2026-12-15. This bead and br-654o.2.2 (the phone) are one moment on two screens, reviewed together: every
still, what each was checked for, the defects found and fixed, what remains and what was not covered are in
`docs/evidence/br-654o.2.2/self-review.md`. Three of the TV's stills are copied here.

## Looked at

- `after-results-tv-0s.jpg`, `after-results-tv-12s.jpg`: a live room (TV 1920x1080, nine bots, three phones;
  Playwright Chromium on eris's RTX 2080 Super) as the results appear and 6 s of game time later. The players' board
  along the bottom of the replay, players' rows marked in the placings, Keep this track outlined; the two stills lie
  over each other exactly.
- `after-tv-board-3-players-9-bots-1920x1080.jpg`: the host's round fixture (SwiftShader), no replay: the board has the
  panel, three two-line cards, a long name, a player out of time.
- In the phone's folder, listed in its self-review: the before stills, the board with one, twelve and thirty players and
  on a laptop host, and a derby's results.

## Defects found and fixed

Items 1, 2, 3, 6, 7, 8 and 9 of the shared file.

## Remaining defects

br-654o.2.11 (one player among bots with no replay leaves the panel half empty) and br-654o.2.12 (hosts under 900 px
high still refit when the caption goes; the award's number is small on a laptop with twelve players).

## Not covered

No real TV. No software host's live room after the change. Twelve and thirty players in a fixture only.
