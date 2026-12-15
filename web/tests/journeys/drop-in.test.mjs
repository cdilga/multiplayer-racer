// br-654o.4 journeys: dropping in (owner 2026-12-14: "everyone drops in"). A real host and real phones through the Join
// page. (1) A newcomer on an upright phone walks into a running race: one tap with the name offered, the sticks are not
// covered, the phone says "You're in" with the one thing to do, a touch on the left stick reaches their own car, and the
// TV calls them by name. Then Back and a second scan land them in the same seat. (2) One newcomer walks in on the last
// lap and one on the results: the first gets a row in the results, the second is told they are in the next round, and
// both race it having pressed nothing.
//   node --test web/tests/journeys/drop-in.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';
import { confirmInitialVehicle } from './lib/vehicle.mjs';

const BASE = '/p/dropin/';
const CAPTURE = process.env.JJ_CAPTURE_DIR;
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'dropin'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
  if (CAPTURE) mkdirSync(CAPTURE, { recursive: true });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const wait = (page, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });
const shot = (page, name) => CAPTURE && page.screenshot({ path: `${CAPTURE}/${name}.png` });

/** A room racing `laps` laps with one resident phone (Davo), whose car the autopilot drives. */
async function racingRoom(laps) {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=${laps}`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 60_000);
  const joinUrl = await host.evaluate(() => window.__jjNet.joinUrl());
  const davo = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } })).newPage();
  await davo.goto(joinUrl);
  await wait(davo, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await davo.locator('#name').fill('Davo');
  await davo.getByRole('button', { name: 'Join the race' }).click();
  await wait(davo, () => window.__jjController.inspect().phase === 'playing');
  await confirmInitialVehicle(davo);
  await davo.getByRole('button', { name: 'Skip tutorial' }).click();
  await davo.getByRole('button', { name: /^Ready/ }).click();
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 120_000);
  // Davo joined in the Lobby and started on the grid: the "You're in, at the back" line is not for him.
  assert.notEqual(await davo.evaluate(() => document.querySelector('[data-round-banner]')?.dataset.launch), 'dropin');
  const keep = setInterval(() => {
    void host.evaluate(() => window.__jjTest.command({ cmd: 'autopilot', car: window.__jjRoom.view().seats.find((s) => s.name === 'Davo')?.car, on: true })).catch(() => {});
    void davo.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false })).catch(() => {});
  }, 1000);
  return { host, davo, joinUrl, stop: () => clearInterval(keep) };
}

/** A newcomer with nothing stored: opens the join link and presses Join with the name the card offers. */
async function dropIn(joinUrl, width, height) {
  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width, height } });
  const page = await ctx.newPage();
  await page.goto(joinUrl);
  await wait(page, () => window.__jjController?.inspect().phase === 'ready-to-join');
  const name = await page.locator('#name').inputValue();
  assert.ok(name.trim().length > 0, 'the Join card offers a name: nothing has to be typed');
  await page.locator('form.join-card button[type=submit]').click();
  await wait(page, () => window.__jjController.inspect().phase === 'playing');
  return { ctx, page, name, number: await page.evaluate(() => window.__jjController.inspect().you.number) };
}

/** What the sim applies to the car of the seat called `name`. */
const carOf = (host, name) =>
  host.evaluate(async (name) => {
    const s = window.__jjRoom.view().seats.find((x) => x.name === name);
    if (!s || s.car === null) return null;
    const c = (await window.__jjTest.observe()).cars.find((k) => k.car === s.car);
    return c ? { throttle: c.input.throttle, late: c.race?.late ?? null, auto: !!s.autopilot } : null;
  }, name);

test('an upright newcomer drops into a race: one tap, free sticks, told what to do, called on the TV; Back and a second scan keep the seat', { timeout: 300_000 }, async () => {
  const { host, joinUrl, stop } = await racingRoom(3);
  try {
    const { ctx, page, name, number } = await dropIn(joinUrl, 412, 915);
    // The TV says who walked in, by name, over their own new tile.
    await wait(host, (name) => window.__jjArrivals.shown().some((a) => a.name === name && a.phase === 'Running'), name, 10_000);
    await wait(host, (name) => [...document.querySelectorAll('.jj-arrival')].some((e) => e.textContent.includes(`${name} is in!`) && e.dataset.where === 'tile'), name, 5_000);
    await shot(host, 'tv-arrival-race-1280x720');
    // The phone: "You're in" and the one thing to do; the turn-sideways nudge stays (R101) and covers nothing.
    await wait(page, () => document.querySelector('[data-round-banner]')?.dataset.launch === 'dropin');
    assert.match(await page.locator('[data-round-banner]').innerText(), /You’re in/);
    const look = await page.evaluate(() => {
      const zone = document.querySelector('.zone.drive');
      const r = zone.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height * 0.58);
      return { free: zone.contains(top), nudge: !!document.querySelector('[data-overlay=rotate]'), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height * 0.58) };
    });
    assert.equal(look.nudge, true, 'the turn-sideways nudge is still there');
    assert.equal(look.free, true, 'nothing covers the left stick while the car is on the road');
    await shot(page, 'phone-dropped-in-412x915');
    // A real touch on the left stick, pushed up: the newcomer's own car gets the throttle.
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: look.x, y: look.y, id: 0 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: look.x, y: look.y - 70, id: 0 }] });
    await wait(host, async (name) => {
      const s = window.__jjRoom.view().seats.find((x) => x.name === name);
      const c = s && s.car !== null ? (await window.__jjTest.observe()).cars.find((k) => k.car === s.car) : null;
      return !!c && c.input.throttle > 0.5 && !s.autopilot;
    }, name, 15_000);
    assert.equal((await carOf(host, name)).late, true, 'a late entrant (R63)');
    await wait(page, () => document.querySelector('[data-round-banner]')?.dataset.launch !== 'dropin', undefined, 5_000);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // Back, then forward again: the same seat, and nobody new in the room.
    await page.goto('about:blank');
    await page.goBack();
    await wait(page, () => window.__jjController?.inspect().phase === 'playing', undefined, 30_000);
    assert.equal(await page.evaluate(() => window.__jjController.inspect().you.number), number, 'Back and forward: the same seat');
    // The tab closed and the code scanned again: the same seat with no Join card to answer.
    await page.close();
    const again = await ctx.newPage();
    await again.goto(joinUrl);
    await wait(again, () => window.__jjController?.inspect().phase === 'playing', undefined, 30_000);
    assert.equal(await again.evaluate(() => window.__jjController.inspect().you.number), number, 'a second scan: the same seat');
    assert.equal(await host.evaluate(() => window.__jjRoom.view().seats.length), 2, 'no seat was added by coming back');
  } finally {
    stop();
  }
});

test('walking in on the last lap and on the results: a row in the results, told what happens, and both race the next round untouched', { timeout: 420_000 }, async () => {
  const { host, joinUrl, stop } = await racingRoom(1);
  try {
    // The last lap (the race has one): this newcomer drives, then the race ends under them.
    const lap = await dropIn(joinUrl, 844, 390);
    await lap.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false }));
    await wait(host, async (name) => {
      const s = window.__jjRoom.view().seats.find((x) => x.name === name);
      const c = s && s.car !== null ? (await window.__jjTest.observe()).cars.find((k) => k.car === s.car) : null;
      return !!c && c.input.throttle > 0.5;
    }, lap.name, 15_000);
    const round = await host.evaluate(() => window.__jjRoom.view().round);
    await host.evaluate(() => window.__jjTest.command({ cmd: 'finishRace' }));
    await wait(host, () => window.__jjRoom.view().phase === 'Intermission' && !!window.__jjRoom.view().results, undefined, 60_000);
    assert.ok((await host.evaluate(() => window.__jjRoom.view().results)).some((r) => r.number === lap.number), 'the last-lap newcomer has a row in the results');
    await wait(lap.page, () => !!document.querySelector('[data-end-card]'));
    assert.doesNotMatch(await lap.page.locator('[data-end-card]').innerText(), /You’re in!/i, 'they raced: their card is their result');
    assert.match(await lap.page.locator('[data-end-card]').innerText(), /starts by itself|Vote for the next track/i, 'and it says what happens next');
    // The results: this newcomer is told they are in, and presses nothing.
    const res = await dropIn(joinUrl, 412, 915);
    await wait(host, (name) => window.__jjArrivals.shown().some((a) => a.name === name && a.says === 'racing from the next round'), res.name, 10_000);
    await wait(res.page, () => /You’re in/i.test(document.querySelector('[data-end-card], [data-vote-result]')?.innerText ?? ''), undefined, 10_000);
    await shot(res.page, 'phone-walked-in-on-results-412x915');
    await shot(host, 'tv-arrival-results-1280x720');
    const t0 = Date.now();
    await wait(host, (round) => window.__jjRoom.view().phase === 'Running' && window.__jjRoom.view().round > round, round, 120_000);
    const waited = (Date.now() - t0) / 1000;
    const seats = await host.evaluate(() => window.__jjRoom.view().seats.map((s) => ({ name: s.name, car: s.car })));
    for (const n of [lap.name, res.name, 'Davo']) assert.ok(seats.find((s) => s.name === n)?.car != null, `${n} is on the grid of the next round without pressing Ready (${JSON.stringify(seats)})`);
    assert.ok(waited < 60, `the next round started by itself ${waited.toFixed(1)} s after the newcomer walked in on the results`);
    // Their thumb drives their own car in it.
    await res.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false }));
    await wait(host, async (name) => {
      const s = window.__jjRoom.view().seats.find((x) => x.name === name);
      const c = s && s.car !== null ? (await window.__jjTest.observe()).cars.find((k) => k.car === s.car) : null;
      return !!c && c.input.throttle > 0.5;
    }, res.name, 20_000);
  } finally {
    stop();
  }
});
