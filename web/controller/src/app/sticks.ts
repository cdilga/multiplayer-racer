// The two sticks (P1-C02), ported from the POC (art/ui/poc/phone/phone.js `stickZone`/`attachStick`): Pointer Events
// with one pointer per zone, so two thumbs drive two sticks independently; the base floats to where the thumb lands
// (kept inside the zone), the knob is clamped to the base's radius, release springs back to centre. Values are
// −1..1 with y down-positive, as the screen; the session flips y for the wire.
//
// A held stick measures from a place on the glass, not a place in its zone (br-654o.3.6.2). The page re-lays the zones
// out under held thumbs (in landscape the strip above them grows a row when an item chip or a buff chip shows and
// loses it when they go), and a thumb that has not moved must not read as a push because its zone did.
import { THROW_SHARE } from './prefs-data';
import type { Stick } from './session';

export type StickKind = 'drive' | 'action';

export function stickZone(kind: StickKind): HTMLElement {
  const z = document.createElement('div');
  z.className = `zone ${kind}`;
  z.dataset.box = `zone-${kind}`;
  z.setAttribute('aria-label', kind === 'drive' ? 'Drive stick: accelerate up, brake and reverse down; pull back then snap forward to launch' : 'Steer stick: steer left and right, flick up or down to fire forward or back');
  z.innerHTML = `<span class="tag display">${kind === 'drive' ? 'Drive' : 'Steer'}</span><div class="base"><div class="preload" style="--p:0%"></div><div class="knob"></div></div>`;
  return z;
}

export interface StickHandle {
  readonly value: Stick;
  /** Release the stick (pointercancel, page hidden, menu opened). */
  release(): void;
}

/** When the last stick-moving touch happened, on the shared clock (`performance.timeOrigin` + the event's own timeStamp,
 *  ms): the first stage of the thumb-to-screen latency (P1-FL17). */
export let stickEventAt = 0;
const stamp = (e: Event) => { stickEventAt = performance.timeOrigin + e.timeStamp; };
/** Moves are taken from `pointerrawupdate` too where the browser has it (Chromium, secure contexts): `pointermove` is held
 *  for the next animation frame, up to ~17 ms after the touch (P1-FL17). `pointermove` still counts (Safari, synthetic
 *  events); a move seen twice lands on the same point. */
const MOVES = 'onpointerrawupdate' in globalThis ? ['pointerrawupdate', 'pointermove'] : ['pointermove'];

export function attachStick(z: HTMLElement, onChange: (v: Stick) => void, fixed = false, vibrate: () => boolean = () => true): StickHandle {
  const base = z.querySelector<HTMLElement>('.base')!;
  const knob = z.querySelector<HTMLElement>('.knob')!;
  const value: Stick = { x: 0, y: 0, touch: false };
  let home = { x: 0, y: 0 };
  let pid: number | null = null;
  // Where the held touch measures from, in viewport coordinates: fixed from touch-down to release, whatever the page
  // does to the zone meanwhile.
  let origin = { x: 0, y: 0 };
  // Where the zone was when the base was last drawn for the held touch.
  let drawnAt = { x: 0, y: 0, w: 0, h: 0 };
  const R = () => base.offsetWidth * THROW_SHARE;
  const place = (x: number, y: number) => {
    base.style.left = `${x}px`;
    base.style.top = `${y}px`;
  };
  /** Draw the base where the held touch measures from, wherever the zone is now; only the art is kept inside the zone. */
  const follow = (r: DOMRect) => {
    const rad = R();
    drawnAt = { x: r.left, y: r.top, w: r.width, h: r.height };
    place(Math.min(Math.max(origin.x - r.left, rad + 8), r.width - rad - 8), Math.min(Math.max(origin.y - r.top, rad + 8), r.height - rad - 8));
  };
  const setHome = () => {
    const r = z.getBoundingClientRect();
    home = { x: r.width / 2, y: r.height * 0.58 };
    if (pid === null) place(home.x, home.y);
    else follow(r);
  };
  new ResizeObserver(setHome).observe(z);
  setHome();
  const move = (dx: number, dy: number) => {
    const r = R() || 1;
    const d = Math.hypot(dx, dy);
    const k = d > r ? r / d : 1;
    knob.style.transform = `translate(${dx * k}px, ${dy * k}px) scale(1.08)`;
    value.x = (dx * k) / r;
    value.y = (dy * k) / r;
    value.touch = true;
    onChange(value);
  };
  const release = () => {
    pid = null;
    z.classList.remove('active');
    knob.style.transform = '';
    value.x = 0;
    value.y = 0;
    value.touch = false;
    place(home.x, home.y);
    onChange(value);
  };
  z.addEventListener('pointerdown', (e) => {
    if (pid !== null || z.classList.contains('disabled')) return;
    e.preventDefault();
    pid = e.pointerId;
    try {
      z.setPointerCapture(e.pointerId);
    } catch {
      // Capture is a nicety; zone events still arrive.
    }
    const r = z.getBoundingClientRect();
    // A floating stick measures from where the thumb landed, so touching down reads neutral wherever it lands; only the
    // base art is kept inside the zone. (Measuring from the clamped base made a touch in the outer ~71 px of a 375 px
    // phone's zone brake or steer before the thumb moved: council review 2026-11-15.) A fixed stick measures from where
    // its home is on the glass at that moment.
    origin = fixed ? { x: r.left + home.x, y: r.top + home.y } : { x: e.clientX, y: e.clientY };
    follow(r);
    z.classList.add('active');
    if (vibrate()) navigator.vibrate?.(8);
    stamp(e);
    move(e.clientX - origin.x, e.clientY - origin.y);
  });
  const onMove = (ev: Event) => {
    const e = ev as PointerEvent;
    if (e.pointerId !== pid) return;
    stamp(e);
    // A zone that only moved (no resize, so no observer call) still gets its base redrawn under the thumb.
    const r = z.getBoundingClientRect();
    if (r.left !== drawnAt.x || r.top !== drawnAt.y || r.width !== drawnAt.w || r.height !== drawnAt.h) follow(r);
    move(e.clientX - origin.x, e.clientY - origin.y);
  };
  for (const type of MOVES) z.addEventListener(type, onMove);
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pid) return;
    stamp(e);
    release();
  };
  z.addEventListener('pointerup', end);
  z.addEventListener('pointercancel', end);
  // A page going hidden (screen lock, app switch) lets go of a held stick even when the browser sends no pointercancel,
  // so the session's held sample can't overwrite the hidden-page neutral (council review 2026-11-15). The thumb's next
  // touch takes it again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && pid !== null) release();
  });
  return { value, release };
}
