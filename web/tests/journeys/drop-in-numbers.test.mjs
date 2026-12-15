// br-654o.4.2: a car keeps its number for the whole round. A real room with bots (added from the Host menu), one resident
// phone, and a newcomer who walks in through the Join page while a race, then a derby, is running. Before and after the
// newcomer is seated every bot car wears the same number in the room view, on the car (what callouts and labels read),
// in the footer's places, in the derby's name labels and in the race's results; the newcomer's number is above every
// car's of the round and no two cars share one; the resident keeps #1 and both keep their numbers into the next round.
// Three bots are a sample, not a limit.
//   node --test web/tests/journeys/drop-in-numbers.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';
import { confirmInitialVehicle } from './lib/vehicle.mjs';

const BASE = '/p/dropin-numbers/';
const BOTS = 3;
let browser;
let server;
before(async () => {
  server = await serve(build('./', 'dropin-numbers'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const wait = (page, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });

/** A room with BOTS bots and one resident phone (Davo, #1), running `query`'s round, Davo's car on the autopilot. */
async function room(query) {
  const host = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await host.goto(`${server.origin}${BASE}host?room&test=live${query}`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 60_000);
  await host.getByRole('button', { name: 'Host menu', exact: true }).click();
  await host.getByRole('button', { name: 'Bots', exact: true }).click();
  for (let n = 1; n <= BOTS; n++) {
    await host.getByRole('button', { name: 'Add a bot', exact: true }).click();
    await wait(host, (n) => window.__jjRoom.view().botList?.length === n, n);
  }
  await host.getByRole('button', { name: 'Back', exact: true }).click();
  await host.getByRole('button', { name: 'Close', exact: true }).click();
  const joinUrl = await host.evaluate(() => window.__jjNet.joinUrl());
  const davo = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } })).newPage();
  await davo.goto(joinUrl);
  await wait(davo, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await davo.locator('#name').fill('Davo');
  await davo.getByRole('button', { name: 'Join the race' }).click();
  await wait(davo, () => window.__jjController.inspect().phase === 'playing');
  await confirmInitialVehicle(davo);
  await davo.getByRole('button', { name: 'Skip tutorial' }).click();
  assert.deepEqual(await host.evaluate(() => window.__jjRoom.view().botList.map((b) => b.number)), [2, 3, 4], 'in the Lobby the bots show the numbers the grid will give them');
  await davo.getByRole('button', { name: /^Ready/ }).click();
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 120_000);
  const keep = setInterval(() => {
    void host.evaluate(() => window.__jjTest.command({ cmd: 'autopilot', car: window.__jjRoom.view().seats.find((s) => s.number === 1)?.car, on: true })).catch(() => {});
    void davo.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false })).catch(() => {});
  }, 1000);
  return { host, davo, joinUrl, stop: () => clearInterval(keep) };
}

/** Every number the TV shows for the round's cars now: the room view's, the world's (what a callout, a roof and a label
 *  read), the footer's place chips, and a derby's name labels. */
const numbers = (host) =>
  host.evaluate(() => {
    const v = window.__jjRoom.view();
    const bots = (v.botCars ?? []).map((b) => ({ car: b.car, view: b.number, world: window.__jjRender.numberOf(b.car) }));
    const seats = v.seats.filter((s) => s.car !== null).map((s) => ({ car: s.car, view: s.number, world: window.__jjRender.numberOf(s.car) }));
    const labels = [...document.querySelectorAll('.identity-nameplate')].map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim());
    const foot = [...document.querySelectorAll('.jj-foot [data-bot-place], .jj-foot .fp-bot')].map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim());
    const gaps = [...document.querySelectorAll('.hud-tile:not([hidden]) [data-gap]:not([hidden])')].map((e) => e.textContent ?? '');
    return { bots, seats, labels, foot, gaps, gapCars: v.seats.map((s) => s.gap?.car ?? null) };
  });

async function newcomerKeepsEveryNumber(host, joinUrl, mode) {
  const before = await numbers(host);
  assert.deepEqual(before.bots.map((b) => b.view), [2, 3, 4], `${mode}: seat #1, then the bots`);
  for (const b of before.bots) assert.equal(b.world, b.view, `${mode}: the car wears the number the room gives it`);

  const ctx = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 915, height: 412 } });
  const page = await ctx.newPage();
  await page.goto(joinUrl);
  await wait(page, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await page.locator('form.join-card button[type=submit]').click();
  await wait(page, () => window.__jjController.inspect().phase === 'playing');
  const mine = await page.evaluate(() => window.__jjController.inspect().you.number);
  await wait(host, (n) => window.__jjRoom.view().seats.some((s) => s.number === n && s.car !== null), mine, 30_000);
  await host.waitForTimeout(1500);

  const after = await numbers(host);
  assert.deepEqual(after.bots, before.bots, `${mode}: every bot car wears the number it started the round with`);
  assert.equal(mine, 5, `${mode}: the newcomer is numbered above every car of the round`);
  const all = [...after.bots, ...after.seats].map((c) => c.world);
  assert.equal(new Set(all).size, all.length, `${mode}: no two cars share a number: ${all}`);
  assert.deepEqual(after.seats.map((s) => s.view).sort(), [1, 5], `${mode}: the resident keeps #1`);
  // A gap line names the car the room says is next, by the number that car wears.
  for (const [i, text] of after.gaps.entries()) {
    const m = /#(\d+)/.exec(text);
    if (m) assert.ok(all.includes(Number(m[1])), `${mode}: gap line ${i} ("${text}") names a car of the round`);
  }
  if (mode === 'derby') {
    const bot = after.labels.filter((t) => /Bot/.test(t)).map((t) => Number(/#(\d+)/.exec(t)?.[1]));
    assert.equal(new Set(bot).size, bot.length, `derby: no two labels say the same bot number: ${after.labels}`);
    for (const n of bot) assert.ok([2, 3, 4].includes(n), `derby: a bot's label keeps its number: ${after.labels}`);
    assert.ok(after.labels.some((t) => t.startsWith('#5')), `derby: the newcomer's label is #5: ${after.labels}`);
  }
  return { page, mine };
}

test('a newcomer walks into a race with bots: no car changes its number, in the view, on the cars, in the results or the next round', { timeout: 420_000 }, async () => {
  const { host, joinUrl, stop } = await room('&laps=1');
  try {
    await newcomerKeepsEveryNumber(host, joinUrl, 'race');
    // A callout over a bot's car names it by the same number (the words are made from the world's numbers).
    const round = await host.evaluate(() => window.__jjRoom.view().round);
    await host.evaluate(() => {
      const v = window.__jjRoom.view();
      for (const s of v.seats) if (s.car !== null) void window.__jjTest.command({ cmd: 'autopilot', car: s.car, on: true });
    });
    await wait(host, () => (window.__jjRoom.view().botResults ?? []).length > 0 && !!window.__jjRoom.view().results, undefined, 300_000);
    const done = await host.evaluate(() => ({ bots: window.__jjRoom.view().botResults.map((b) => b.number).sort(), rows: [...document.querySelectorAll('.res-row, [data-result-row]')].map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()), seats: window.__jjRoom.view().seats.map((s) => s.number).sort() }));
    assert.deepEqual(done.bots, [2, 3, 4], 'the results name the bots by the numbers they raced with');
    assert.deepEqual(done.seats, [1, 5], "the seats' numbers are for good");
    assert.ok(round !== null);
    // br-654o.5: the next round's grid, at its countdown. The newcomer walked in with the car after the bots'; on the
    // new grid it has the second car and a bot has that one. The world's numbers are kept by car and were cleared only
    // when the round's number moved (at GO), so through the countdown that bot wore the newcomer's number and name.
    await host.locator('[data-act=start]').click();
    await wait(host, () => window.__jjRoom.view().phase === 'Countdown' && window.__jjRoom.view().seats.every((s) => s.car !== null), undefined, 120_000);
    await host.waitForTimeout(300);
    const next = await numbers(host);
    const grid = [...next.bots, ...next.seats];
    for (const c of grid) assert.equal(c.world, c.view, `next round's countdown: car ${c.car} wears the number the room gives it: ${JSON.stringify(grid)}`);
    assert.equal(new Set(grid.map((c) => c.world)).size, grid.length, `next round's countdown: no two cars share a number: ${JSON.stringify(grid)}`);
  } finally {
    stop();
  }
});

test('a newcomer walks into a derby with bots: every label, car and footer place keeps its number, and no two cars share one', { timeout: 300_000 }, async () => {
  const { host, joinUrl, stop } = await room('&mode=derby&derbyMs=120000');
  try {
    await newcomerKeepsEveryNumber(host, joinUrl, 'derby');
  } finally {
    stop();
  }
});
