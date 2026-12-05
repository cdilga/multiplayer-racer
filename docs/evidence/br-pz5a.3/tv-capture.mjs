// br-pz5a.3 self-review stills of the TV: a real room (jj-server, the derby arena for easy staging) with two synthetic
// controllers (the host's own test input: local WebRTC can't connect on the Mac, docs/learnings/emulators.md). A thong
// thrown by Davo at Shazza, a pie splatted by Shazza and driven through by Davo: the TV's callouts, bursts and pieces.
//   JJ_CAPTURE_DIR=<dir> [JJ_DIST=web/dist-test/weapons] [JJ_CHROMIUM_GPU=native] node docs/evidence/br-pz5a.3/tv-capture.mjs
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
const REPO = new URL('../../..', import.meta.url).pathname.replace(/\/$/, '');
const { chromium } = await import(`${REPO}/node_modules/playwright/index.mjs`);
const { build, serve } = await import(`${REPO}/web/landing/tests/lib/site.mjs`);
const { chromiumArgs } = await import(`${REPO}/web/tests/journeys/lib/chromium.mjs`);

const BASE = '/p/weapons/';
const out = process.env.JJ_CAPTURE_DIR;
mkdirSync(out, { recursive: true });
const server = await serve(process.env.JJ_DIST ?? build('./', 'weapons'), BASE, { JJ_STUN_URLS: '' });
const base = `${server.origin}${BASE}`;
const browser = await chromium.launch({ args: chromiumArgs, channel: process.env.JJ_CHROMIUM_CHANNEL || undefined });
const wait = (page, fn, arg, ms = 120_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });
const shot = async (page, name) => {
  if (!page) return;
  await page.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 72 });
  console.log(`captured ${name}.jpg`);
};
const errors = [];
try {
  const host = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  host.on('pageerror', (e) => errors.push(`host: ${e.message}`));
  host.on('response', (r) => { if (r.status() >= 400) console.log(`host HTTP ${r.status()} ${r.url()}`); });
  host.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('host console:', m.text().slice(0, 300)); });
  await host.goto(`${base}host?room&test=live&mode=derby&derbyMs=240000`);
  await wait(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby');
  const joinUrl = await host.evaluate(() => window.__jjNet.joinUrl());
  const frames = (list) => host.evaluate(async (list) => {
    for (const [endpoint, frame] of list) window.__jjTest.input({ type: 'controller', endpoint, frame });
    await window.__jjTest.step(1);
  }, list);
  await frames([['s1', { hello: true }], ['s1', { claim: 'Davo' }], ['s2', { hello: true }], ['s2', { claim: 'Shazza' }]]);
  await wait(host, () => window.__jjRoom.view().seats.length === 2);
  await frames([['s1', { ready: true }], ['s2', { ready: true }]]);
  // No phones in this run (see the header): their stills come from phone-capture.mjs.
  const wide = null, tall = null;
  await wait(host, () => window.__jjRoom.view().phase === 'Running', undefined, 180_000);
  await host.evaluate(() => window.__jjTest.hold(true));
  const step = (ticks) => host.evaluate(async (ticks) => {
    await window.__jjTest.step(ticks);
    window.__jjRender.frame();
  }, ticks);
  const settle = async (ms = 500) => {
    for (let t = 0; t < ms; t += 50) {
      await host.evaluate(() => document.documentElement.classList.contains('peek') || window.__jjRender.frame());
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const carOf = (name) => host.evaluate((name) => window.__jjRoom.view().seats.find((s) => s.name === name)?.car, name);
  const [davo, shazza] = [await carOf('Davo'), await carOf('Shazza')];
  await host.addStyleTag({ content: 'html.peek body * { visibility: hidden !important; } html.peek canvas { visibility: visible !important; }' });
  const peek = async (name, eye, target, fov = 40) => {
    await host.evaluate(({ eye, target, fov }) => {
      document.documentElement.classList.add('peek');
      window.__jjRender.peek(eye, target, fov);
    }, { eye, target, fov });
    await settle(300);
    await shot(host, name);
    await host.evaluate(() => {
      document.documentElement.classList.remove('peek');
      window.__jjRender.frame();
    });
  };
  await step(400);
  await host.evaluate(() => window.__jjOverview?.set('grid'));
  await step(4);
  await settle(600);
  // Empty both queues (the derby hands each car an item), then give Davo a thong and Shazza a pie.
  const clear = (car) => host.evaluate(async (car) => {
    for (let k = 0; k < 3; k++) { await window.__jjTest.command({ cmd: 'utility', car, forward: false }); await window.__jjTest.step(30); }
  }, car);
  await clear(davo);
  await clear(shazza);
  await step(240);
  const give = (car, item) => host.evaluate(({ car, item }) => window.__jjTest.command({ cmd: 'pickupItem', car, item }), { car, item });
  console.log('give', JSON.stringify(await give(davo, 'thong')), JSON.stringify(await give(shazza, 'pie')));
  await step(6);
  await settle(1200);
  await shot(wide, 'phone-915x412-thong-held');
  await shot(tall, 'phone-412x915-pie-held');
  // Stage: Shazza 22 m ahead of Davo, a little off his line, both stopped, on the flat floor.
  await host.evaluate(async ({ a, b }) => {
    const s = window.__jjTest;
    await s.command({ cmd: 'place', car: a, pose: { x: -12, y: 0.3, z: 0, headingDeg: 90 }, linvel: [0, 0, 0] });
    await s.command({ cmd: 'place', car: b, pose: { x: 10, y: 0.3, z: 4, headingDeg: 0 }, linvel: [0, 0, 0] });
    await s.command({ cmd: 'autopilot', on: false });
  }, { a: davo, b: shazza });
  await step(30);
  console.log('thong', JSON.stringify(await host.evaluate((car) => window.__jjTest.command({ cmd: 'utility', car, forward: true }), davo)));
  await step(14);
  await settle(500);
  await shot(host, 'tv-1920x1080-thong-thrown');
  await shot(wide, 'phone-915x412-thong-used');
  const fl = await host.evaluate(async () => (await window.__jjTest.observe()).items?.thongs?.at(-1) ?? null);
  console.log('flight', JSON.stringify(fl && { p: fl.position, target: fl.target, hit: fl.hit }));
  if (fl?.position) await peek('thong-in-flight', [fl.position[0] - 3, fl.position[1] + 2.5, fl.position[2] + 5], fl.position, 40);
  for (let k = 0; k < 40; k++) {
    await step(4);
    const hit = await host.evaluate(async () => (await window.__jjTest.observe()).items?.thongs?.at(-1)?.hit ?? null);
    if (hit) { console.log('hit', JSON.stringify(hit)); break; }
  }
  await step(6);
  await settle(700);
  await shot(host, 'tv-1920x1080-thong-hit');
  await shot(wide, 'phone-915x412-thong-landed');
  await shot(tall, 'phone-412x915-thonged');
  await host.evaluate(() => window.__jjOverview?.set('overview'));
  await step(4);
  await settle(700);
  await shot(host, 'tv-1920x1080-overview-after-thong');
  await host.evaluate(() => window.__jjOverview?.set('grid'));
  // Shazza splats her pie behind her; Davo comes through it at 16 m/s.
  await step(240);
  await host.evaluate(async ({ a, b }) => {
    const s = window.__jjTest;
    await s.command({ cmd: 'place', car: b, pose: { x: 10, y: 0.3, z: 0, headingDeg: 90 }, linvel: [0, 0, 0] });
    await s.command({ cmd: 'place', car: a, pose: { x: -20, y: 0.3, z: 0, headingDeg: 90 }, linvel: [0, 0, 0] });
  }, { a: davo, b: shazza });
  await step(30);
  console.log('pie', JSON.stringify(await host.evaluate((car) => window.__jjTest.command({ cmd: 'utility', car, forward: false }), shazza)));
  await step(10);
  await settle(500);
  await shot(host, 'tv-1920x1080-pie-thrown');
  await shot(tall, 'phone-412x915-pie-used');
  await step(60);
  const pie = await host.evaluate(async () => (await window.__jjTest.observe()).items?.pies?.at(-1) ?? null);
  console.log('pie at', JSON.stringify(pie?.position));
  if (pie?.position) await peek('pie-puddle', [pie.position[0] - 7, pie.position[1] + 5, pie.position[2] + 7], pie.position, 45);
  await host.evaluate(async ({ a, b, p }) => {
    const s = window.__jjTest;
    await s.command({ cmd: 'autopilot', on: false });
    await s.command({ cmd: 'place', car: b, pose: { x: 24, y: 0.3, z: 0, headingDeg: 90 }, linvel: [0, 0, 0] });
    await s.command({ cmd: 'place', car: a, pose: { x: p[0] - 5, y: p[1] + 0.4, z: p[2], headingDeg: 90 }, linvel: [12, 0, 0] });
  }, { a: davo, b: shazza, p: pie?.position ?? [0, 0, 0] });
  for (let k = 0; k < 30; k++) {
    await step(4);
    const hits = await host.evaluate(async () => (await window.__jjTest.observe()).items?.pies?.at(-1)?.hits?.length ?? 0);
    if (hits) break;
  }
  console.log('pie hits', JSON.stringify(await host.evaluate(async () => (await window.__jjTest.observe()).items?.pies?.map((p) => p.hits))), JSON.stringify(await host.evaluate(async (car) => (await window.__jjTest.observe()).cars.find((c) => c.car === car)?.position, davo)));
  await step(10);
  await settle(500);
  await shot(host, 'tv-1920x1080-pie-spin');
  await shot(wide, 'phone-915x412-pied');
  await shot(tall, 'phone-412x915-pie-landed');
  console.log('callouts', JSON.stringify(await host.evaluate(() => window.__jjRender?.inspect?.()?.callouts ?? null)));
} finally {
  console.log('errors', JSON.stringify(errors));
  await browser.close();
  await server.close();
}
