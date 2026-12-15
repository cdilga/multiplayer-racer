import { confirmInitialVehicle } from './lib/vehicle.mjs';
// P1-C02, the wire half: what the sticks put on the wire arrives at the host as DRIVE/ACTION semantics (jj-input), read
// from the sim's applied input for that seat's car. Real host in free drive, real phone page, WebRTC: run on eris.
//   node --test web/tests/journeys/c02-wire.test.mjs
// DRIVE: up = throttle, down = brake/reverse, left/right = steer (the sim turns a push to the right into negative steer).
// ACTION: the right stick steers and flicks; the two sticks never leak into each other. Identify goes out from the tools row.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';

const BASE = '/p/c02wire/';
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'c02wire'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const wait = (page, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });

test('R116: the left stick drives and launches, the right stick steers: each independent of the other', { timeout: 240_000 }, async () => {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  if (process.env.JJ_C02_CPU_RATE) await (await host.context().newCDPSession(host)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.JJ_C02_CPU_RATE) });
  await host.goto(`${server.origin}${BASE}host?drive&test=live`);
  await wait(host, () => window.__jjNet?.code() && window.__jjTest, undefined, 60_000);
  const joinUrl = await host.evaluate(() => window.__jjNet.joinUrl());
  const page = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } })).newPage();
  await page.goto(joinUrl);
  await wait(page, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await page.getByRole('button', { name: 'Join the race' }).click();
  await wait(page, () => window.__jjController.inspect().phase === 'playing');
  await confirmInitialVehicle(page);
  await wait(page, () => window.__jjTutorial.inspect()?.open === true);
  await confirmInitialVehicle(page);
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  const endpoint = (await page.evaluate(() => window.__jjController.inspect())).link.endpointId;
  const seen = () =>
    host.evaluate(async (ep) => {
      const o = await window.__jjTest.observe();
      const seat = o.host.seats.find((s) => s.endpoint === ep);
      const car = o.cars.find((c) => c.car === seat?.car);
      return { tick: o.tick, ...car?.input, action: car?.action, autopilot: car?.autopilot != null, physical: { speed: car?.speed, forwardSpeed: car?.forwardSpeed, wheels: car?.wheels, position: car?.position } };
    }, endpoint);
  const set = (drive, action) => page.evaluate(([d, a]) => window.__jjController.setSticks({ ...d, touch: d.x !== 0 || d.y !== 0 }, { ...a, touch: a.x !== 0 || a.y !== 0 }), [drive, action]);
  const until = async (what, ok, ms = 25_000) => {
    let s;
    for (const t0 = Date.now(); ; await host.waitForTimeout(150)) {
      s = await seen();
      if (!s.autopilot && ok(s)) return s;
      if (Date.now() - t0 >= ms && process.env.JJ_C02_DIAGNOSTICS) console.log('C02 failure controller:', JSON.stringify(await page.evaluate(() => window.__jjController.inspect())));
      assert.ok(Date.now() - t0 < ms, `${what}: the host saw ${JSON.stringify(s)}`);
    }
  };
  const still = { x: 0, y: 0 };

  // The raw stick: Driving help Off (a new phone starts on Some, which pulls a centred stick toward the road's line).
  await page.evaluate(() => window.__jjController.setAssist('off'));
  // Which sign the sim gives a push to the right: the RIGHT stick steers (R116).
  await set(still, { x: 1, y: 0 });
  const right = Math.sign((await until('steer right', (s) => Math.abs(s.steer) > 0.8)).steer);
  await set(still, { x: -1, y: 0 });
  await until('steer left', (s) => Math.sign(s.steer) === -right && Math.abs(s.steer) > 0.8);
  // The left stick's x is not steering.
  await set({ x: 0.4, y: -0.9 }, still);
  const lean = await until('throttle', (s) => s.throttle > 0.7);
  assert.ok(Math.abs(lean.steer) < 0.1, `a thumb lean on the left stick does not steer: ${JSON.stringify(lean)}`);
  // LEFT up: throttle, nothing else (no boost at the rim: the boost is the launch).
  await set({ x: 0, y: -1 }, still);
  const up = await until('throttle', (s) => s.throttle > 0.8);
  assert.ok(Math.abs(up.steer) < 0.1 && up.brake < 0.1 && !up.action.boosting, `up is throttle only: ${JSON.stringify(up)}`);
  // LEFT down: brake or reverse, no throttle.
  await set({ x: 0, y: 1 }, still);
  const down = await until('brake', (s) => s.brake > 0.5 || s.throttle < -0.5);
  assert.ok(!(down.throttle > 0.1), `down is not throttle: ${JSON.stringify(down)}`);
  // Neutral inside the detector's release window preserves the previous brake preload. Wait for the
  // actual reset, then stop any reverse from the preceding brake check before a single fresh launch.
  await set(still, still);
  await wait(page, () => !window.__jjController.inspect().launch.preloading);
  await set({ x: 0, y: 0.85 }, still); // full brake at the detent, outside the preload zone
  await until('grounded launch setup', (s) => Math.abs(s.physical.forwardSpeed) < 0.2 && s.physical.wheels.filter((w) => w.contact).length >= 3);
  await set(still, still);
  await set({ x: 0, y: 1 }, still);
  await host.waitForTimeout(500);
  // The launch is the boost (R116): the brake held a moment, then the stick snapped to full forward: the front lifts (a wheelie).
  // Full throttle and full lock together come with it, on different sticks.
  const snap = await page.evaluate(() => {
    const before = window.__jjController.inspect();
    window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 1, y: 0, touch: true });
    return { before, after: window.__jjController.inspect() };
  });
  assert.ok(snap.after.launch.lastDetectedAction.preloadMs >= 350 && snap.after.launch.lastDetectedAction.preloadMs < 900, `a fresh pull stays in the launch window: ${JSON.stringify(snap.after.launch)}`);
  if (process.env.JJ_C02_DIAGNOSTICS) console.log('C02 snap:', JSON.stringify(snap));
  await until('the launch', (s) => s.action.wheelie === true, 15_000);
  const both = await until('throttle and lock', (s) => s.throttle > 0.8 && Math.abs(s.steer) > 0.8);
  assert.ok(!both.action.boosting, `full throttle with full lock is not a boost: ${JSON.stringify(both)}`);
  // LEFT sideways (R128: no drift input): nothing at all, no throttle, no brake, no steer, no boost.
  await set({ x: 1, y: 0 }, still);
  await host.waitForTimeout(600);
  const side = await until('sideways is nothing', (s) => s.throttle < 0.05 && s.brake < 0.05 && Math.abs(s.steer) < 0.05);
  assert.ok(!side.action.boosting, `a sideways push is no boost: ${JSON.stringify(side)}`);
  await set(still, still);
  await until('neutral', (s) => Math.abs(s.steer) < 0.05 && s.throttle < 0.05 && s.brake < 0.05);
});
