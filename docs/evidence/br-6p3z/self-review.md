# Self-review br-6p3z (CI repair, batches 30713, 30731, 30753), SilverBison, 2026-12-16

The repair changed three things a player sees on the phone, so they were looked at. Playwright Chromium on eris,
SwiftShader, a phone-sized page with touch emulation, the real host and Join page on loopback. **Not a phone, not a
person.** Causes and the run table: `docs/learnings/ci.md`, "Three red batches after the drop-in change".

## Looked at

| File | Viewport, state | What I checked |
|---|---|---|
| `before-915x412-prompt-under-tray.jpg` | 915x412, mid-race, full screen lost, HEAD 123b57bf | "Back to full screen" is not there: the players tray ("#1 You") is drawn over it; a sliver of its top edge shows above the tray |
| `after-915x412-prompt.jpg` | the same, with the fix | the prompt and its close button are whole, between the sticks, off both stick bases; the lone tray has stepped aside |
| `after-412x915-prompt-and-line.jpg` | 412x915, mid-race, full screen lost | the prompt at the foot, "Turn sideways" one line above it, neither on the other or on a stick base; no "Play upright anyway" |
| `after-412x915-youre-in.jpg` | 412x915, a newcomer seated mid-race | "You're in, at the back!" with the one thing to do, over the middle of the sticks; the sticks' homes are clear |
| `after-412x915-help-mid-race.jpg` | 412x915, mid-race, Help tapped | the coaching card opens at the top over the tools row, "Turn sideways" stays at the foot, the tray steps aside as it does for coaching |
| `after-tv-arrival-1280x720.jpg` | TV 1280x720, the newcomer's tile | "#2 SHEILA IS IN! dropping in at the back" over their own tile, inside it |
| the settings sheet over a lost full screen (not committed) | 915x412 | no prompt and no tray over the sheet |

## Defects found and fixed

- A lost full screen mid-race showed no prompt: the players tray sits in the same place, is drawn above it and takes no
  touches, so C02b's tap on "Back to full screen" passed while nobody could see the button. The lone tray now steps
  aside while the prompt is up (`fullscreen.css`), and C02b asserts nothing is drawn over the prompt, sideways and upright.
- Help did nothing on an upright phone mid-race (the turn-sideways line has no button to put it away, and Help waited
  for it to be put away). Help now answers while a round runs (`view.ts` `showTutorial`).
- The "You're in" line went by what the phone knew when Join was pressed (`session.ts`): see the learnings.

## Remaining defects

- A device carrying two or more players (a pad or keys on a phone or laptop) keeps its tray, and the tray still covers
  the full-screen prompt there. Not captured, not fixed: br-6p3z.1.
- A second player with a name already in the room is called "#2 Davo #2 is in!" on the TV (the room's display name
  already carries the number). Read from the code and the forced-name run's pass, not looked at: br-6p3z.1.

## Not covered

A real phone and iOS Safari; 375x667; the TV at 1080p or 4K; WebKit. The 915x412 and 412x915 states above only.
