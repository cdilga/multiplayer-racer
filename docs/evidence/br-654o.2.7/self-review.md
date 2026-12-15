# Self-review: race results on the TV (br-654o.2.7)

DustyGrove, 2026-12-15. This bead and br-654o.2.2 (the phone) are one moment on two screens, reviewed together: the
stills, what each was checked for, the defects found and fixed, what remains and what was not covered are in
`docs/evidence/br-654o.2.2/self-review.md`.

## Looked at (the TV's stills, all in `docs/evidence/br-654o.2.2/`)

- `before-results-tv-gpu.jpg`: before, a live room on the RTX 2080 Super; and `docs/evidence/br-654o.1.2.1/results-tv.jpg`,
  the same screen on a software host with the panel empty.
- `after-results-tv-0s.jpg`, `after-results-tv-12s.jpg`: a live room as the results appear and 6 s of game time later.
  The two lie over each other exactly.
- `after-tv-board-3-players-9-bots-1920x1080.jpg`, `after-tv-board-1-player-9-bots-1920x1080.jpg`,
  `after-tv-board-12-players-long-names-1920x1080.jpg`, `after-tv-board-30-players-1920x1080.jpg`,
  `after-tv-board-12-players-laptop-1366x768.jpg`: the host's round fixture, no replay.
- `after-derby-results-tv.jpg`: a derby's results in a live room.

## Defects found and fixed

Items 1, 2, 3, 6, 7, 8 and 9 of the shared file.

## Remaining defects

br-654o.2.11 (one player among bots with no replay leaves the panel half empty) and br-654o.2.12 (hosts under 900 px
high still refit when the caption goes; the award's number is small on a laptop with twelve players).

## Not covered

No real TV. No software host's live room after the change. Twelve and thirty players in a fixture only.
