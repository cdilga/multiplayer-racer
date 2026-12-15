// br-654o.3.6.2 journey: a held stick measures from where its thumb landed on the glass, whatever the page lays out
// round it. A real host on a generated track and a real phone through the Join page, with CDP touches on the sticks
// (the stick's own pointer handlers, curve, wire and WebRTC are all in the path); the host's test surface says what the
// sim applied. Both thumbs go down once Ready is pressed and are held through the countdown and GO; the left one drives and slides back to
// where it landed. On the way the page moves the stick zones under the thumbs twice: by itself, when the car picks up
// an item and the phone's strip grows a row for its chip (47 px on a 915x412 phone, which read as 0.86 of the throttle
// with the thumb at rest, every build up to 16 Dec 2026), and once more because the journey makes the strip taller, so
// the hold does not depend on how today's strip is laid out. Each time: no throttle, no brake, no steer, no item fired,
// and the drawn knob is under the thumb. Sideways and upright.
//   node --test web/tests/journeys/c02-held-thumb.test.mjs
//
// A touch dispatched by CDP in desktop Chromium is not a phone: no digitiser, no touch radius, no palm, no phone browser.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';
import { confirmInitialVehicle } from './lib/vehicle.mjs';

const BASE = '/p/heldthumb/';
const CAPTURE = process.env.JJ_CAPTURE_DIR;
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'heldthumb'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
  if (CAPTURE) mkdirSync(CAPTURE, { recursive: true });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const wait = (page, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });
/** A still of the phone with a green ring where each thumb is (a touch draws nothing by itself). */
async function shot(phone, thumbs, name) {
  if (!CAPTURE) return;
  await phone.evaluate((pts) => {
    for (const p of pts) {
      const ring = document.createElement('i');
      ring.dataset.thumbRing = '';
      ring.style.cssText = `position:fixed;left:${p.x - 22}px;top:${p.y - 22}px;width:40px;height:40px;border:2px solid #39ff14;border-radius:50%;z-index:99;pointer-events:none`;
      document.body.append(ring);
    }
  }, thumbs.pts);
  await phone.screenshot({ path: `${CAPTURE}/${name}.png` });
  await phone.evaluate(() => document.querySelectorAll('[data-thumb-ring]').forEach((r) => r.remove()));
}

/** Two thumbs on one touchscreen. CDP starts a touch sequence with every finger at once, so both land together. */
class Thumbs {
  constructor(cdp) {
    this.cdp = cdp;
    this.pts = [];
  }
  send(type) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: this.pts.map((p, id) => ({ x: p.x, y: p.y, id })) });
  }
  async land(left, right) {
    this.pts = [{ ...left }, { ...right }];
    this.home = [{ ...left }, { ...right }];
    await this.send('touchStart');
  }
  /** Slide to an offset from where each thumb landed (left: px up; right: px to the right), a few px at a time. */
  async slide(leftUp, rightX, steps = 8) {
    const from = [this.pts[0].y, this.pts[1].x];
    const to = [this.home[0].y - leftUp, this.home[1].x + rightX];
    for (let i = 1; i <= steps; i++) {
      this.pts = [{ x: this.home[0].x, y: from[0] + ((to[0] - from[0]) * i) / steps }, { x: from[1] + ((to[1] - from[1]) * i) / steps, y: this.home[1].y }];
      await this.send('touchMove');
      await sleep(16);
    }
  }
  /** Both thumbs back where they landed, by way of a pixel of wobble: a thumb at rest still sends moves, and each move
   *  is read against wherever the stick now measures from. */
  async rest() {
    await this.slide(1, 1, 1);
    await this.slide(0, 0, 1);
  }
  async lift() {
    this.pts = [];
    await this.send('touchEnd');
  }
}

/** The phone's own account of its sticks, and where each zone and its drawn knob are on the glass. */
const look = (phone) => phone.evaluate(() => {
  const s = window.__jjController.inspect();
  const zone = (sel) => {
    const z = document.querySelector(sel);
    const r = z.getBoundingClientRect();
    const mid = (el) => { const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const base = z.querySelector('.base');
    return { x: r.x, y: r.y, w: r.width, h: r.height, base: base.offsetWidth, art: { base: mid(base), knob: mid(z.querySelector('.knob')) } };
  };
  return { sticks: s.sticks, item: s.inventory.front, actions: s.stats.actions, roomPhase: s.roomPhase, drive: zone('.zone.drive'), action: zone('.zone.action') };
});

/** What the sim applied to the phone's car on its newest tick. */
const applied = (host) => host.evaluate(async () => {
  const o = await window.__jjTest.observe();
  const seat = o.host.seats.find((s) => s.car !== null);
  const c = o.cars.find((x) => x.car === seat.car);
  return { car: c.car, throttle: c.input.throttle, brake: c.input.brake, steer: c.input.steer, autopilot: !!c.autopilot, speed: c.speed };
});

const pilot = (host, car, on) => host.evaluate(([car, on]) => window.__jjTest.command({ cmd: 'autopilot', car, on }), [car, on]);

/** Waits for the sim to apply input from the phone that `ok` accepts, then for it still to hold a moment later. With
 *  `car`, the host's autopilot has that car and lets go for the length of this check: it keeps the car on the road
 *  between checks. (Left to itself for the half minute this journey takes on SwiftShader, the car ended up at rest
 *  with no throttle applied to it while the thumb was at the rim, in 2 runs of 3.) */
async function sim(host, ok, what, car = null) {
  if (car !== null) await pilot(host, car, false);
  try {
    const mine = (a) => !a.autopilot && ok(a);
    const t0 = Date.now();
    let a = await applied(host);
    while (!mine(a) && Date.now() - t0 < 10_000) {
      await sleep(50);
      a = await applied(host);
    }
    assert.ok(mine(a), `${what}: the sim applied ${JSON.stringify(a)}`);
    await sleep(300);
    a = await applied(host);
    assert.ok(mine(a), `${what}, 0.3 s later: the sim applied ${JSON.stringify(a)}`);
    return a;
  } finally {
    if (car !== null) await pilot(host, car, true);
  }
}
const nothing = (a) => a.throttle === 0 && a.brake === 0 && a.steer === 0;

/** Both thumbs are where they landed: the phone reads both sticks at centre, the sim gets nothing, and each stick is
 *  drawn at rest under its thumb, base and knob (within 4 px: the zone's 2 px border sits between the touch and the art,
 *  2.8 px on the diagonal; before the fix the base was drawn 47 px below the thumb once the item chip was up, with its
 *  knob pushed most of the way to the rim). */
async function atRest(host, phone, thumbs, what, car = null) {
  const v = await look(phone);
  for (const [name, i] of [['drive', 0], ['action', 1]]) {
    const s = v.sticks[name];
    assert.ok(s.x === 0 && s.y === 0 && s.touch === true, `${what}: the ${name} stick with its thumb where it landed reads ${JSON.stringify(s)}`);
    for (const part of ['base', 'knob']) {
      const d = Math.hypot(v[name].art[part].x - thumbs.home[i].x, v[name].art[part].y - thumbs.home[i].y);
      assert.ok(d <= 4, `${what}: the ${name} stick's ${part} is drawn ${d.toFixed(1)} px from its thumb (${JSON.stringify(v[name].art[part])}, thumb ${JSON.stringify(thumbs.home[i])})`);
    }
  }
  await sim(host, nothing, what, car);
  return v;
}

async function heldThumb(t, w, h) {
  const tag = `${w}x${h}`;
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await host.goto(`${server.origin}${BASE}host?room&test=live&seed=2&laps=9`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 90_000);
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: w, height: h } });
  const phone = await ctx.newPage();
  await phone.goto(await host.evaluate(() => window.__jjNet.joinUrl()));
  await wait(phone, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await phone.locator('#name').fill('Thumbs');
  await phone.getByRole('button', { name: 'Join the race' }).click();
  await wait(phone, () => window.__jjController.inspect().phase === 'playing');
  await confirmInitialVehicle(phone);
  if (h > w) await phone.getByRole('button', { name: 'Play upright anyway' }).click();
  await phone.getByRole('button', { name: 'Skip tutorial' }).click();
  // The journey reads the raw stick: Driving help off, as Settings sets it.
  await phone.evaluate(() => window.__jjController.setAssist('off'));
  await phone.getByRole('button', { name: /^Ready/ }).click();

  // (1) Ready, then both thumbs down in the middle of each zone, and held there through the Lobby's end, the
  // countdown and GO. (Landing them once the countdown is seen lost the race with GO on a busy machine: the countdown
  // is 3 s and a loaded browser can take that long to answer.)
  const thumbs = new Thumbs(await ctx.newCDPSession(phone));
  const landedIn = await look(phone);
  const mid = (z) => ({ x: Math.round(z.x + z.w / 2), y: Math.round(z.y + z.h * 0.58) });
  await thumbs.land(mid(landedIn.drive), mid(landedIn.action));
  await wait(phone, () => window.__jjController.inspect().sticks.drive.touch && window.__jjController.inspect().sticks.action.touch);
  assert.notEqual((await look(phone)).roomPhase, 'Racing', 'the thumbs went down before GO');
  for (const t0 = Date.now(); ; ) {
    if (await host.evaluate(() => window.__jjRoom.view().phase === 'Running')) break;
    assert.ok(Date.now() - t0 < 120_000, 'the race never started');
    const skip = phone.locator('[data-act=skip-flyover]').first();
    if ((await skip.count()) && (await skip.isVisible())) await skip.click().catch(() => {});
    await sleep(50);
  }
  await host.evaluate(async () => {
    const deadline = performance.now() + 60_000;
    let first = null;
    while (performance.now() < deadline) {
      const s = await window.__jjTest.status();
      first ??= s.tick;
      if (s.pauseMask === 0 && s.countdownMs === 0 && s.tick > first && window.__jjRoom.view().phase === 'Running') return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`the race never ran: ${JSON.stringify(await window.__jjTest.status())}`);
  });
  await thumbs.rest();
  const afterGo = await atRest(host, phone, thumbs, `${tag}: thumbs held through GO`);
  t.diagnostic(`${tag}: from Ready to GO the drive zone moved ${afterGo.drive.y - landedIn.drive.y} px down the glass under the held thumb`);

  // (2) On the grid: the left thumb past the rim drives and the right one steers; back where they landed, nothing.
  const full = Math.ceil(landedIn.drive.base / 2) + 6;
  await thumbs.slide(full, 0);
  await sim(host, (a) => a.throttle === 1 && a.brake === 0, `${tag}: the left thumb past the rim`);
  await thumbs.slide(0, 0);
  await atRest(host, phone, thumbs, `${tag}: the left thumb back where it landed`);
  await thumbs.slide(0, full);
  await sim(host, (a) => a.throttle === 0 && a.brake === 0 && Math.abs(a.steer) === 1, `${tag}: the right thumb past the rim`);
  await thumbs.slide(0, 0);
  await atRest(host, phone, thumbs, `${tag}: the right thumb back where it landed`);

  // (3) The car picks up an item with both thumbs still down (the host's autopilot steers it to a box; the left thumb
  // holds the throttle, as a player's does). The chip joins the strip above the sticks, and the zones give it room.
  await thumbs.slide(full, 0);
  const car = (await applied(host)).car;
  await pilot(host, car, true);
  await wait(phone, () => window.__jjController.inspect().inventory.front, undefined, 120_000);
  await pilot(host, car, false);
  await wait(phone, () => document.querySelector('[data-hud=item]:not([hidden])'));
  const held = await look(phone);
  await thumbs.slide(0, 0);
  await thumbs.rest();
  const withChip = await atRest(host, phone, thumbs, `${tag}: thumbs back where they landed with the item chip up`);
  t.diagnostic(`${tag}: the item chip moved the drive zone ${withChip.drive.y - afterGo.drive.y} px down the glass under the held thumb`);
  // The right thumb did not move, so nothing was flicked: the item is still held and no action went to the host.
  assert.equal(withChip.item, held.item, `${tag}: the item is still held`);
  assert.equal(withChip.actions, held.actions, `${tag}: no action was sent`);
  await shot(phone, thumbs, `${tag}-thumbs-at-rest-item-chip-up`);
  // From here the autopilot keeps the car on the road and lets go only while the sim is asked what the phone sent. It
  // uses the item when it likes, which takes the chip's row away under the thumbs again: one more move of the zones.
  await pilot(host, car, true);

  // (4) Whatever the page lays out: the journey itself makes the strip 40 px taller under the held thumbs, and takes
  // it away again. The thumbs have not moved, so the sticks have not; the rim is still a throw away from the thumb.
  for (const [pad, what] of [['40px', 'taller'], ['', 'back']]) {
    const moved = await phone.evaluate((pad) => {
      const top = () => document.querySelector('.zone.drive').getBoundingClientRect().y;
      const before = top();
      document.querySelector('.screen.play .strip').style.paddingBottom = pad;
      return top() - before;
    }, pad);
    // 40 px sideways; 28 px upright, where the strip's own padding was part of its height.
    assert.ok(Math.abs(moved) >= 20, `${tag}: the strip made ${what} moved the drive zone (${moved} px)`);
    await thumbs.rest();
    await atRest(host, phone, thumbs, `${tag}: the strip made ${what} under the held thumbs`, car);
    await thumbs.slide(full, 0);
    await sim(host, (a) => a.throttle === 1 && a.brake === 0, `${tag}: the left thumb past the rim, strip ${what}`, car);
    assert.equal((await look(phone)).sticks.drive.y, -1, `${tag}: the left stick at its rim, strip ${what}`);
    await thumbs.slide(0, full);
    const right = (await look(phone)).sticks;
    assert.ok(right.action.x === 1 && right.action.y === 0 && right.drive.x === 0 && right.drive.y === 0, `${tag}: the right thumb past the rim, strip ${what}: ${JSON.stringify(right)}`);
    await thumbs.slide(0, 0);
    await atRest(host, phone, thumbs, `${tag}: both thumbs back, strip ${what}`, car);
  }

  // (5) Off the glass and down again mid-race, in the middle of the zones as they are now: centre again.
  await thumbs.lift();
  await wait(phone, () => !window.__jjController.inspect().sticks.drive.touch && !window.__jjController.inspect().sticks.action.touch);
  const again = await look(phone);
  await thumbs.land(mid(again.drive), mid(again.action));
  await thumbs.rest();
  await atRest(host, phone, thumbs, `${tag}: thumbs lifted and put down again`, car);
  await thumbs.slide(full, 0);
  await sim(host, (a) => a.throttle === 1 && a.brake === 0, `${tag}: the left thumb past the rim after landing again`, car);
  await thumbs.slide(0, 0);
  await atRest(host, phone, thumbs, `${tag}: the left thumb back where it landed again`, car);
  await thumbs.lift();
}

test('sideways: thumbs held through GO and back where they landed send nothing, with the item chip up and the strip resized under them', { timeout: 360_000 }, (t) => heldThumb(t, 915, 412));
test('upright: thumbs held through GO and back where they landed send nothing, with the item chip up and the strip resized under them', { timeout: 360_000 }, (t) => heldThumb(t, 412, 915));
