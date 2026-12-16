// br-654o.2.14, br-654o.2.13 capture (not a test): one race the bots win, with a phone that is driven and a phone
// nobody touches, for stills of what each screen says. A real host page (TV, 1920x1080), one lap of the greybox, three
// Normal bots from the Host menu (it adds a bot on Easy since br-654o.2.14.1; each is set to Normal), two phones through the Join page: Davo (915x412) and Shazza
// (412x915). The sim is held and stepped, so every still is of a known second.
//
// - Shazza's phone is never touched after Ready: the host's idle rule gives her car to the autopilot at 18 s.
// - Davo is a player who is slow: his car is driven from GO by the test surface's autopilot, which stands for his
//   driving, and is put back on its grid slot three times (10 s, 22 s, 34 s), as a player who keeps leaving the road.
//   The bots are home before him, and so is Shazza's untouched car.
//
// Stills (TV, Davo's phone, Shazza's phone) at: the bots home; Shazza's car home; Davo home; the results.
// `summary.json` has the room view's clock and each phone's words at each still, and the results rows.
//
//   JJ_CAPTURE_DIR=<dir> node web/tests/journeys/clock-capture.mjs
//   JJ_CHROMIUM_GPU=1 for the RTX; default SwiftShader. Not a phone and not a person: nobody touches either page.
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs } from './lib/chromium.mjs';
import { confirmInitialVehicle } from './lib/vehicle.mjs';

const OUT = process.env.JJ_CAPTURE_DIR;
if (!OUT) throw new Error('JJ_CAPTURE_DIR=<dir> says where the stills go');
mkdirSync(OUT, { recursive: true });
const BASE = '/p/clock/';
const HZ = 120;
const server = await serve(build('./', 'clock'), BASE, { JJ_STUN_URLS: '' });
const browser = await chromium.launch({ args: chromiumArgs });
const wait = (page, fn, arg, ms = 90_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });
const summary = { stills: [] };

try {
  const host = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await host.goto(`${server.origin}${BASE}host?room&test=live&laps=1&map=greybox-loop`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 180_000);
  const join = await host.evaluate(() => window.__jjNet.joinUrl());

  const phones = {};
  for (const [name, w, h] of [['Davo', 915, 412], ['Shazza', 412, 915]]) {
    const ctx = await browser.newContext({ hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    await page.goto(join);
    await wait(page, () => window.__jjController?.inspect().phase === 'ready-to-join');
    await page.locator('#name').fill(name);
    await page.getByRole('button', { name: 'Join the race' }).click();
    await wait(page, () => window.__jjController.inspect().phase === 'playing');
    await confirmInitialVehicle(page);
    if (h > w) await page.getByRole('button', { name: 'Play upright anyway' }).click();
    await page.getByRole('button', { name: 'Skip tutorial' }).click();
    phones[name] = { page };
  }
  // Three bots, set to Normal (the race this capture is of: the bots home first).
  await host.getByRole('button', { name: 'Host menu', exact: true }).click();
  await host.getByRole('button', { name: 'Bots', exact: true }).click();
  for (let n = 1; n <= 3; n++) {
    await host.getByRole('button', { name: 'Add a bot', exact: true }).click();
    await wait(host, (n) => window.__jjRoom.view().botList?.length === n, n);
  }
  for (const b of await host.evaluate(() => window.__jjRoom.view().botList)) {
    if (b.skill === 1) continue;
    await host.locator(`[data-bots] [data-act=bot-skill][data-id="${b.id}"]`).click();
    await wait(host, (id) => window.__jjRoom.view().botList.find((x) => x.id === id)?.skill === 1, b.id);
  }
  summary.bots = await host.evaluate(() => window.__jjRoom.view().botList.map((b) => ({ id: b.id, skill: b.skill })));
  await host.keyboard.press('Escape');
  await host.keyboard.press('Escape');
  for (const p of Object.values(phones)) await p.page.getByRole('button', { name: /^Ready/ }).click();
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 180_000);
  await host.evaluate(() => window.__jjTest.hold(true));

  const view = () => host.evaluate(() => window.__jjRoom.view());
  const step = (s) => host.evaluate((n) => window.__jjTest.step(n), Math.round(s * HZ));
  const go = (await host.evaluate(() => window.__jjTest.observe())).tick;
  const secs = async () => ((await host.evaluate(() => window.__jjTest.observe())).tick - go) / HZ;
  const seat = async (name) => (await view()).seats.find((s) => s.name === name);
  /** What a phone says: the strip's gap line, the round banner and the end card. */
  const says = (page) => page.evaluate(() => {
    const t = (sel) => { const e = document.querySelector(sel); return e && !e.hidden ? e.textContent.trim() : ''; };
    const card = document.querySelector('[data-end-card]');
    return { gap: t('[data-hud=gap]'), lap: t('[data-hud=lap]'), banner: t('[data-round-banner]'), card: card ? [...card.querySelectorAll('[data-ec]')].filter((e) => !e.hidden).map((e) => e.textContent.trim()).join(' | ') : '' };
  });
  const tiles = () => host.evaluate(() => [...document.querySelectorAll('.hud-tile[data-seat]')].filter((b) => !b.hidden).map((b) => [...b.querySelectorAll('.hud-status .chip, [data-finished]:not([hidden])')].map((c) => c.textContent.trim()).filter(Boolean).join(' · ')));
  const still = async (name) => {
    // The sim is held; give the pages a moment to draw what the last step said.
    await sleep(700);
    const v = await view();
    const row = { name, atS: Math.round((await secs()) * 10) / 10, phase: v.phase, raceEndsInMs: v.raceEndsInMs ?? null, raceWaitsForPlayer: v.raceWaitsForPlayer ?? null, tiles: await tiles(), phones: {} };
    await host.screenshot({ path: `${OUT}/${name}-tv.png`, timeout: 120_000 });
    for (const [who, p] of Object.entries(phones)) {
      row.phones[who] = await says(p.page);
      await p.page.screenshot({ path: `${OUT}/${name}-phone-${who.toLowerCase()}.png` });
    }
    summary.stills.push(row);
    console.log(JSON.stringify(row));
  };
  // Davo drives from GO (the test surface's autopilot stands for his driving), and is put back on his grid slot at
  // 10 s, 22 s and 34 s, as a player who keeps going off and being put back: the bots are home before him, and so is
  // Shazza's untouched car.
  const davo = (await seat('Davo')).car;
  await host.evaluate((car) => window.__jjTest.command({ cmd: 'autopilot', car, on: true }), davo);
  const grid = await host.evaluate(async (car) => {
    const c = (await window.__jjTest.observe()).cars.find((x) => x.car === car);
    return { x: c.position[0], y: c.position[1] + 0.05, z: c.position[2], headingDeg: c.headingDeg };
  }, davo);
  const back = () => host.evaluate(([car, pose]) => window.__jjTest.command({ cmd: 'place', car, pose, linvel: [0, 0, 0] }), [davo, grid]);
  await step(10);
  await back();
  await step(12);
  await back();
  await step(12);
  await back();
  summary.davoPutBackAtS = [10, 22, 34];

  // The bots home: a second after the last of them.
  const botsHome = () => host.evaluate(async () => {
    const bots = window.__jjRoom.view().botCars.map((c) => c.car);
    const o = await window.__jjTest.observe();
    return bots.every((car) => o.cars.find((c) => c.car === car)?.race.finishedAt != null);
  });
  for (let k = 0; k < 120 && !(await botsHome()); k++) await step(1);
  await step(1);
  await still('1-bots-home');
  // Shazza's untouched car home.
  for (let k = 0; k < 120 && !(await seat('Shazza'))?.finished && (await view()).phase === 'Running'; k++) await step(1);
  await step(1);
  await still('2-untouched-car-home');
  // Davo home (or the clock closes on him: the build before this change counted from the first bot).
  for (let k = 0; k < 150 && !(await seat('Davo'))?.finished && (await view()).phase === 'Running'; k++) await step(1);
  await step(0.5);
  await still('3-player-home');
  for (let k = 0; k < 150 && !['Intermission'].includes((await view()).phase); k++) await step(0.5);
  await step(1);
  await still('4-results');
  const v = await view();
  summary.results = v.results;
  summary.botResults = v.botResults;
  summary.standings = v.standings;
  summary.build = await host.evaluate(() => document.querySelector('meta[name=jj-build]')?.content ?? null);
  writeFileSync(`${OUT}/summary.json`, `${JSON.stringify(summary, null, 2)}\n`);
} finally {
  await browser.close();
  await server.close();
}
