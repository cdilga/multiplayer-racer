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
  const chip = !!document.querySelector('[data-hud=item]:not([hidden])');
  return { sticks: s.sticks, item: s.inventory.front, chip, actions: s.stats.actions, roomPhase: s.roomPhase, drive: zone('.zone.drive'), action: zone('.zone.action') };
});

/** What the sim applied to the phone's car on its newest tick, with what the host says of the room (paused, or in the
 *  3 s countdown out of a pause: every source reads neutral then, whatever the thumbs do) and of the seat (taken by the
 *  autopilot because it went quiet, and how long since it last moved a stick). */
const applied = (host) => host.evaluate(async () => {
  const o = await window.__jjTest.observe();
  const seat = o.host.seats.find((s) => s.car !== null);
  const c = o.cars.find((x) => x.car === seat.car);
  return {
    car: c.car, throttle: c.input.throttle, brake: c.input.brake, steer: c.input.steer, autopilot: !!c.autopilot, speed: c.speed,
    tick: o.tick, paused: o.host.pauseMask !== 0 || o.host.countdownMs > 0, pauseMask: o.host.pauseMask,
    // A car that has just respawned waits at its anchor (R125) and gets no controls, whoever is driving.
    respawning: c.race.held, wrecks: c.race.wrecks, recoveries: c.race.recoveries,
    seat: { taken: seat.inputDropped, idleForMs: seat.idleForMs, inputAgeMs: seat.inputAgeMs, inputSeq: seat.inputSeq, menuOpen: seat.menuOpen },
  };
});

const pilot = (host, car, on) => host.evaluate(([car, on]) => window.__jjTest.command({ cmd: 'autopilot', car, on }), [car, on]);

/** The pauses this journey met, for its output: a slow host pauses its own room ("performance-stall", when the sim's
 *  worker goes half a second without a turn) and counts 3 s back in. Nothing is read from the sim meanwhile. */
const PAUSE_NAMES = { 1: 'manual', 2: 'host-hidden', 4: 'renderer-unavailable', 8: 'performance-stall', 16: 'fault' };
const pauseNames = (mask) => Object.entries(PAUSE_NAMES).filter(([bit]) => mask & Number(bit)).map(([, n]) => n).join('+') || 'counting back in';
const TICK_HZ = 120;

/** The host still drives the car with the phone's last sample this long (`HOLD_MS`); after it the car gets nothing
 *  whatever the thumbs do, and 2 s without a sample hands the car to the autopilot (`DROPOUT_MS`). */
const HOLD_MS = 1000;

/** Waits for the sim to apply input from the phone that `ok` accepts, then for it still to hold a moment later. Only what
 *  the sim applies from the phone while the room runs is read:
 *  - a paused room (and its count back in) is waited out and said in the test's output, and the check starts again once
 *    it runs: a pause neutralises every source, so what was applied across one says nothing of the stick;
 *  - a car that has just respawned waits a second at its anchor and gets no controls from anyone (R125), so what was
 *    applied then says nothing of the stick either: the hold is waited out and said in the output. This journey's car
 *    sits or creeps under 3 m/s between checks. Until br-kbxc a car that slow for 6 s was put back on its anchor the
 *    moment its driver pressed to go (`race.json` `recover.autoAfterS`), here the thumb reaching the rim: with the
 *    checks six seconds apart (a loaded CI slot), one reading had the throttle and the one 0.3 s later a fresh sample,
 *    a stick pushed 9 ms before and no controls at all (CI run 30940). The race now counts only the ticks its driver
 *    presses, so that no longer happens; a real wreck (a wall, a fall) can still respawn the car, so the wait stays;
 *  - a sample older than the host holds one (a phone page that got no turn for a second on a loaded machine) is not the
 *    stick's word either: the next one is waited for;
 *  - a car the host's own rules gave to the autopilot (nothing heard from the phone for 2 s, or no stick moved for
 *    18 s) comes back when a stick is pushed. A check with a thumb at the rim is that push. A check with the thumbs at
 *    rest cannot be: it passes `takeBack`, which pushes the left stick as the phone's banner asks and puts it home.
 *  The 10 s allowed is time the room ran. With `car`, the journey's own autopilot has that car and lets go for the
 *  length of this check: it keeps the car on the road between checks. */
async function sim(host, t, ok, what, { car = null, takeBack = null } = {}) {
  if (car !== null) await pilot(host, car, false);
  try {
    const fresh = (a) => a.seat.inputAgeMs !== null && a.seat.inputAgeMs <= HOLD_MS;
    const mine = (a) => !a.paused && !a.respawning && !a.autopilot && fresh(a) && ok(a);
    const say = (a) => JSON.stringify(a);
    let a;
    let ran = 0;
    let at = Date.now();
    let pausedFor = null;
    let respawnFor = null;
    let taken = 0;
    /** One reading; `ran` counts the time the room ran between readings. Returns whether a pause was met since the last. */
    const read = async () => {
      const before = a;
      a = await applied(host);
      const now = Date.now();
      // Fewer than a third of the ticks the wall clock asked for: the room stood still in between (a pause that came
      // and went between two readings, or a worker that got no turn, which the next reading will call a stall).
      const stood = !!before && !before.paused && !a.paused && now - at >= 250 && (a.tick - before.tick) / TICK_HZ < (now - at) / 3000;
      if (a.paused) pausedFor ??= { since: now, why: pauseNames(a.pauseMask) };
      else {
        if (pausedFor) t.diagnostic(`${what}: the room was paused (${pausedFor.why}) for ${((now - pausedFor.since) / 1000).toFixed(1)} s or more; waited it out`);
        else if (stood) t.diagnostic(`${what}: the room stood still between two readings (${a.tick - before.tick} ticks in ${now - at} ms); read again`);
        pausedFor = null;
        // The respawn's hold is not time the car could have been driven.
        if (a.respawning) respawnFor ??= { since: now, wrecks: a.wrecks, recoveries: a.recoveries };
        else if (respawnFor) {
          t.diagnostic(`${what}: the race had put the car back on its anchor (recoveries ${respawnFor.recoveries}, wrecks ${respawnFor.wrecks}) and it waited there ${((now - respawnFor.since) / 1000).toFixed(1)} s or more with no controls from anyone; waited it out`);
          respawnFor = null;
        }
        if (!stood && !a.respawning) ran += now - at;
      }
      at = now;
      return a.paused || stood || a.respawning;
    };
    for (let again = 0; ; again++) {
      const wall = Date.now();
      await read();
      while (!mine(a) && ran < 10_000 && Date.now() - wall < 90_000) {
        if (!a.paused && a.autopilot && a.seat.taken && takeBack && taken < 4) {
          taken++;
          t.diagnostic(`${what}: the host had given the car to its autopilot (it last heard from the phone ${a.seat.inputAgeMs} ms before, no stick had moved for ${a.seat.idleForMs} ms); pushed the left stick to take it back`);
          await takeBack();
          at = Date.now();
        } else await sleep(50);
        await read();
      }
      assert.ok(mine(a), `${what}: the sim applied ${say(a)}`);
      await sleep(300);
      const met = await read();
      if ((met || !fresh(a) || (a.autopilot && a.seat.taken && takeBack)) && again < 8) continue;
      assert.ok(mine(a), `${what}, 0.3 s later: the sim applied ${say(a)}`);
      return a;
    }
  } finally {
    if (car !== null) await pilot(host, car, true);
  }
}

/** The host's rules gave the car to the autopilot: the left thumb goes to the rim until the host hands the car back,
 *  then home again. The thumb never leaves the glass, so the stick still measures from where it landed. */
async function takeBack(host, thumbs) {
  await thumbs.slide(thumbs.full, 0);
  for (const t0 = Date.now(); Date.now() - t0 < 30_000; ) {
    const a = await applied(host);
    if (!a.paused && !a.seat.taken) break;
    await sleep(100);
  }
  await thumbs.slide(0, 0);
  await thumbs.rest();
}
const nothing = (a) => a.throttle === 0 && a.brake === 0 && a.steer === 0;

/** Both thumbs are where they landed: the phone reads both sticks at centre, the sim gets nothing, and each stick is
 *  drawn at rest under its thumb, base and knob (within 4 px: the zone's 2 px border sits between the touch and the art,
 *  2.8 px on the diagonal; before the fix the base was drawn 47 px below the thumb once the item chip was up, with its
 *  knob pushed most of the way to the rim). */
async function atRest(host, t, phone, thumbs, what, car = null) {
  // What is drawn is read once the page has had a frame to draw it. A zone that moves under a held thumb (here the
  // item chip's row going when the journey's autopilot uses the item) has its base redrawn by the zone's
  // ResizeObserver, which runs with the next frame, before anything is painted; a measurement taken between the
  // layout change and that frame forces the layout and sees the base where it was (28.3 px off upright, 1 run in 10 on
  // two threads). Art still off after 5 s of frames is the fault this journey is for.
  const off = (v) => Math.max(...[['drive', 0], ['action', 1]].flatMap(([name, i]) => ['base', 'knob'].map((part) => Math.hypot(v[name].art[part].x - thumbs.home[i].x, v[name].art[part].y - thumbs.home[i].y))));
  let v = await look(phone);
  for (const t0 = Date.now(); off(v) > 4 && Date.now() - t0 < 5000; ) {
    await phone.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
    v = await look(phone);
  }
  for (const [name, i] of [['drive', 0], ['action', 1]]) {
    const s = v.sticks[name];
    assert.ok(s.x === 0 && s.y === 0 && s.touch === true, `${what}: the ${name} stick with its thumb where it landed reads ${JSON.stringify(s)}`);
    for (const part of ['base', 'knob']) {
      const d = Math.hypot(v[name].art[part].x - thumbs.home[i].x, v[name].art[part].y - thumbs.home[i].y);
      assert.ok(d <= 4, `${what}: the ${name} stick's ${part} is drawn ${d.toFixed(1)} px from its thumb (${JSON.stringify(v[name].art[part])}, thumb ${JSON.stringify(thumbs.home[i])})`);
    }
  }
  await sim(host, t, nothing, what, { car, takeBack: () => takeBack(host, thumbs) });
  return v;
}

async function heldThumb(t, w, h) {
  const tag = `${w}x${h}`;
  // The TV page is small and, once the race runs, stops drawing: this journey reads the sticks, not the picture. The
  // phone's page and the host's share one browser here, and a software-drawn 1280x720 TV on a busy CI slot took a
  // second and more a frame: the phone's samples then reached the sim over a second apart, so the car got nothing with
  // the thumb at the rim (CI run 30860), and after two seconds the host gave the car to its autopilot (the same run,
  // upright). A real phone is its own device (docs/learnings/ci.md, "Stale controller input on a loaded journey").
  const host = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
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
  // A throw past the rim, in px: what a thumb slides to give the whole stick.
  const full = (thumbs.full = Math.ceil(landedIn.drive.base / 2) + 6);
  await wait(phone, () => window.__jjController.inspect().sticks.drive.touch && window.__jjController.inspect().sticks.action.touch);
  assert.notEqual((await look(phone)).roomPhase, 'Racing', 'the thumbs went down before GO');
  // A slow host can pause its own room as the round starts (br-42ht: "performance-stall", then a 3 s count back in);
  // the journey waits for a room that runs and says in its output what it saw on the way.
  const startPauses = new Set();
  for (const t0 = Date.now(); ; ) {
    const now = await host.evaluate(async () => ({ running: window.__jjRoom.view().phase === 'Running', mask: (await window.__jjTest.status()).pauseMask }));
    if (now.mask) startPauses.add(pauseNames(now.mask));
    if (now.running) break;
    assert.ok(Date.now() - t0 < 120_000, 'the race never started');
    const skip = phone.locator('[data-act=skip-flyover]').first();
    if ((await skip.count()) && (await skip.isVisible())) await skip.click().catch(() => {});
    await sleep(50);
  }
  const waited = await host.evaluate(async () => {
    const t0 = performance.now();
    const deadline = t0 + 60_000;
    let first = null;
    let mask = 0;
    while (performance.now() < deadline) {
      const s = await window.__jjTest.status();
      first ??= s.tick;
      mask |= s.pauseMask;
      if (s.pauseMask === 0 && s.countdownMs === 0 && s.tick > first && window.__jjRoom.view().phase === 'Running') return { mask, ms: performance.now() - t0 };
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`the race never ran: ${JSON.stringify(await window.__jjTest.status())}`);
  });
  await host.evaluate(() => window.__jjRender.hold());
  if (waited.mask) startPauses.add(pauseNames(waited.mask));
  if (startPauses.size) t.diagnostic(`${tag}: the room paused itself as the round started (${[...startPauses].join(', ')}); waited ${(waited.ms / 1000).toFixed(1)} s after GO for it to run`);
  await thumbs.rest();
  const afterGo = await atRest(host, t, phone, thumbs, `${tag}: thumbs held through GO`);
  t.diagnostic(`${tag}: from Ready to GO the drive zone moved ${afterGo.drive.y - landedIn.drive.y} px down the glass under the held thumb`);

  // (2) The car gets an item with both thumbs still down and at rest, before it has left the grid. The chip joins the
  // strip above the sticks, and the zones give it room: 47 px under the thumbs on a 915x412 phone, which read as 0.86
  // of the throttle before the fix, and 30 px on a 412x915 one. The journey hands the item over itself, the call a box
  // makes (`pickupItem`), while the car's queue is still empty. (It used to drive first and then have the host's
  // autopilot find a box with the left thumb on the throttle. The grid's own boxes had filled the queue on the launch,
  // so the chip was already up and nothing moved under the thumbs here; the autopilot then used the item when it
  // liked, sometimes before the thumbs were read: CI run 30862's "the item is still held: null".)
  const car = (await applied(host)).car;
  // On a loaded machine the host can have given the car to its autopilot before the journey took it back (above), and
  // the autopilot will have driven it through the grid's boxes. Then the queue is used up first, as a flick of the
  // right stick uses it (the test surface's `utility`), so the chip's row goes and comes back under the held thumbs.
  for (const t0 = Date.now(); (await look(phone)).item || (await look(phone)).chip; ) {
    assert.ok(Date.now() - t0 < 30_000, `${tag}: the car's item queue was used up: ${JSON.stringify((await look(phone)).item)}`);
    if (Date.now() - t0 < 100) t.diagnostic(`${tag}: the car already held an item (the host's autopilot had driven it through a box); used up before the pickup`);
    await host.evaluate((car) => window.__jjTest.command({ cmd: 'utility', car, forward: true }), car);
    await sleep(400);
  }
  const before = await look(phone);
  const got = await host.evaluate((car) => window.__jjTest.command({ cmd: 'pickupItem', car, item: 'tinnie' }), car);
  assert.ok(got.accepted, `${tag}: the car took the item: ${JSON.stringify(got)}`);
  await wait(phone, () => window.__jjController.inspect().inventory.front && document.querySelector('[data-hud=item]:not([hidden])'));
  const held = await look(phone);
  await thumbs.rest();
  const withChip = await atRest(host, t, phone, thumbs, `${tag}: thumbs where they landed with the item chip up`);
  assert.ok(withChip.chip, `${tag}: the item chip is up while the thumbs are read`);
  const chipMoved = withChip.drive.y - before.drive.y;
  assert.ok(chipMoved >= 20, `${tag}: the item chip moved the drive zone under the held thumb (${chipMoved} px)`);
  t.diagnostic(`${tag}: the item chip moved the drive zone ${chipMoved} px down the glass under the held thumb`);
  // Neither thumb moved, so nothing was flicked: the item is still held and no action went to the host. (Nothing else
  // can use it: the journey's autopilot does not have the car.)
  assert.equal(withChip.item, held.item, `${tag}: the item is still held`);
  assert.equal(withChip.actions, held.actions, `${tag}: no action was sent`);
  await shot(phone, thumbs, `${tag}-thumbs-at-rest-item-chip-up`);

  // (3) With the chip up: the left thumb past the rim drives and the right one steers; back where they landed, nothing.
  await thumbs.slide(full, 0);
  await sim(host, t, (a) => a.throttle === 1 && a.brake === 0, `${tag}: the left thumb past the rim`);
  await thumbs.slide(0, 0);
  await atRest(host, t, phone, thumbs, `${tag}: the left thumb back where it landed`);
  await thumbs.slide(0, full);
  await sim(host, t, (a) => a.throttle === 0 && a.brake === 0 && Math.abs(a.steer) === 1, `${tag}: the right thumb past the rim`);
  await thumbs.slide(0, 0);
  await atRest(host, t, phone, thumbs, `${tag}: the right thumb back where it landed`);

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
    await atRest(host, t, phone, thumbs, `${tag}: the strip made ${what} under the held thumbs`, car);
    await thumbs.slide(full, 0);
    await sim(host, t, (a) => a.throttle === 1 && a.brake === 0, `${tag}: the left thumb past the rim, strip ${what}`, { car });
    assert.equal((await look(phone)).sticks.drive.y, -1, `${tag}: the left stick at its rim, strip ${what}`);
    await thumbs.slide(0, full);
    const right = (await look(phone)).sticks;
    assert.ok(right.action.x === 1 && right.action.y === 0 && right.drive.x === 0 && right.drive.y === 0, `${tag}: the right thumb past the rim, strip ${what}: ${JSON.stringify(right)}`);
    await thumbs.slide(0, 0);
    await atRest(host, t, phone, thumbs, `${tag}: both thumbs back, strip ${what}`, car);
  }

  // (5) Off the glass and down again mid-race, in the middle of the zones as they are now: centre again.
  await thumbs.lift();
  await wait(phone, () => !window.__jjController.inspect().sticks.drive.touch && !window.__jjController.inspect().sticks.action.touch);
  const again = await look(phone);
  await thumbs.land(mid(again.drive), mid(again.action));
  await thumbs.rest();
  await atRest(host, t, phone, thumbs, `${tag}: thumbs lifted and put down again`, car);
  await thumbs.slide(full, 0);
  await sim(host, t, (a) => a.throttle === 1 && a.brake === 0, `${tag}: the left thumb past the rim after landing again`, { car });
  await thumbs.slide(0, 0);
  await atRest(host, t, phone, thumbs, `${tag}: the left thumb back where it landed again`, car);
  await thumbs.lift();
}

test('sideways: thumbs held through GO and back where they landed send nothing, with the item chip up and the strip resized under them', { timeout: 360_000 }, (t) => heldThumb(t, 915, 412));
test('upright: thumbs held through GO and back where they landed send nothing, with the item chip up and the strip resized under them', { timeout: 360_000 }, (t) => heldThumb(t, 412, 915));
