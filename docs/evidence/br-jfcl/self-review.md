# Self-review br-jfcl (the Christmas theme, 1 Dec to 10 Jan)

Captured 17 Dec 2026 on eris (Linux, headless Chromium, SwiftShader, `taskset -c 0-5`), from a Vite test build of this
change served by jj-server (`web/tests/journeys/christmas-theme.test.mjs` with `JJ_CAPTURE_DIR`, then
`node art/ui/lib/live-check.mjs --fullscreen` over the themed pages at 412x915, 915x412, 1366x768 and 1920x1080:
20 of 20 ok, then the after-resize stills). Playwright Chromium with phone emulation, not a phone; not WebKit.

## Looked at

- `landing-412x915-christmas.jpg`: bunting along the top, a hat on the wordmark's J, the greeting on the car's tail.
  Join panel and code field where they were (the journey compares every control's box with the plain page).
- `landing-915x412-christmas.jpg`: bunting behind the "On the big screen" tag (the tag paints over it, readable);
  the greeting is off here, as the landing hides its car at this height.
- `landing-1366x768-christmas.jpg`, `landing-1920x1080-christmas.jpg`: hat, bunting, greeting by the car; actions clear.
- `host-1920x1080-lobby-8-christmas.jpg`, `host-1366x768-lobby-8-christmas.jpg`, `live-1366x768-lobby-christmas.jpg`:
  bunting in the top margin, red and green dots on the paper, the greeting in the bottom margin under the roster,
  a candy-cane footer edge and a hat on the footer wordmark. Seat cards, QR, Start race and footer buttons unmoved.
- `host-1920x1080-menu-christmas.jpg`, `host-1366x768-menu-christmas.jpg`: the Host menu over the dimmed lobby with
  bunting along its top margin; every menu button readable and unmoved.
- `host-1920x1080-race-8-christmas.jpg`, `host-1366x768-race-8-christmas.jpg`: tiles untouched (in-race readability);
  only the footer's candy-cane edge and the hat on its wordmark.
- `host-1920x1080-results-32-christmas.jpg`, `host-1366x768-results-32-christmas.jpg`: bunting, greeting in the
  right-hand bottom corner under Return to lobby. Live-check also on 412x915 and 915x412 phone hosts (not committed):
  the greeting sits below the side column, clear of it.
- `phone-412x915-join-christmas.jpg`, `phone-915x412-join-christmas.jpg`: a hat on the join card's icon; on tall
  screens the "Merry Chrissy!" sticker above the card (none in landscape, where the card fills the height).
- `phone-412x915-lobby-christmas.jpg`, `phone-915x412-lobby-christmas.jpg`, `phone-412x915-race-christmas.jpg`,
  `phone-915x412-race-christmas.jpg`, `live-915x412-joined-christmas.jpg`: the header's saffron edge as a candy cane,
  a hat on the seat number's corner. Sticks, Ready, Identify and the tool buttons where they were.

## Defects found and fixed

1. Loop 1: the landing's bunting (on `body`) also hung across the phone controller's header, behind Identify and over
   the seat number. Scoped it to the landing page.
2. Loop 1: the phone's greeting sat right of centre and ran off the edge (a fixed element under a containing block
   the translate did not centre in). Centred with left/right 0 and auto margins.
3. Loop 1: the landing's greeting covered "ERS" of the wordmark on a portrait phone. Moved it to the car's corner and
   dropped it where the landing hides the car.
4. Loop 1: the hat on the phone's seat number was clipped by the top of the screen in portrait; moved down.
5. Loop 2: on a landscape phone the hat covered the number's "#". A smaller hat, higher, in landscape.
6. Loop 2: the results greeting overlapped the corner of the ink results panel. Moved to the free right-hand corner.
7. Loop 1 test fault, not a page fault: the host's render chip (build and resolution readout, no press) changes text
   on its own, so the control comparison now skips it.

## Remaining defects

None seen. The lobby greeting on a 412x915 phone host sits just under the side column's last hint line, close but
clear.

## Not covered

- A real phone, Safari or WebKit, a real TV: Chromium emulation only.
- The in-world 3D render is unthemed (not required; no cheap touch added).
- Off under automation is checked in the browser by the journey (each pair's plain page has no `data-theme`) and in
  the unit test; a real December visit without automation was not captured (the journey forces the theme).
