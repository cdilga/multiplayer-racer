// br-654o.1.2: the weapon-balance build seen from a real room. A host on a TV (1920x1080), three phones through the real
// Join page (915x412, 412x915, 375x667) over WebRTC, a race on the generated track and then a derby. The clock is held
// and stepped, so every still is a chosen moment: the mystery box, a draw at the front and at the back, each race item
// held, used and landing, the 3 s hit shield, the tinnie. Prints one JSON line of facts per staged moment.
//   run from the repo root, after scripts/build-host-wasm.sh:   JJ_CAPTURE_DIR=<dir> node <this file> [race|derby|all]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
const REPO = process.cwd();
const { chromium } = await import(`${REPO}/node_modules/playwright/index.mjs`);
const { build, serve } = await import(`${REPO}/web/landing/tests/lib/site.mjs`);
const { chromiumArgs } = await import(`${REPO}/web/tests/journeys/lib/chromium.mjs`);

const which = process.argv[2] ?? 'all';
const out = process.env.JJ_CAPTURE_DIR;
mkdirSync(out, { recursive: true });
const BASE = '/p/seen/';
const server = await serve(process.env.JJ_DIST ?? build('./', 'seen'), BASE, { JJ_STUN_URLS: '' });
const browser = await chromium.launch({ args: chromiumArgs });
const say = (what, facts) => console.log(`${what} ${JSON.stringify(facts)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (page, name, clip) => {
  await page.screenshot({ path: join(out, `${name}.jpg`), type: 'jpeg', quality: 78, ...(clip ? { clip } : {}) });
};
const PHONES = [['Davo', 915, 412], ['Shazza', 412, 915], ['Kev', 375, 667]];
const errors = [];

async function room(query) {
  const host = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  host.on('pageerror', (e) => errors.push(`host: ${e.message}`));
  await host.goto(`${server.origin}${BASE}host?room&test=live${query}`);
  await host.waitForFunction(() => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, { timeout: 120_000 });
  const url = await host.evaluate(() => window.__jjNet.joinUrl());
  const phones = [];
  for (const [name, width, height] of PHONES) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(url);
    await page.waitForFunction(() => window.__jjController?.inspect().phase === 'ready-to-join', undefined, { timeout: 60_000 });
    await page.locator('#name').fill(name);
    await page.getByRole('button', { name: 'Join the race' }).click();
    await page.waitForFunction(() => window.__jjController.inspect().phase === 'playing', undefined, { timeout: 60_000 });
    await page.waitForFunction(() => document.querySelector('[data-overlay=cars]') || document.querySelector('[data-act=ready]')?.disabled === false, undefined, { timeout: 30_000 });
    const use = page.locator('[data-overlay=cars] [data-act=car-done]');
    if (await use.isVisible()) await use.click();
    const skip = page.getByRole('button', { name: 'Skip tutorial' });
    if (await skip.isVisible().catch(() => false)) await skip.click();
    phones.push({ name, page, size: `${width}x${height}` });
  }
  for (const p of phones) await p.page.getByRole('button', { name: /^Ready/ }).click();
  await host.waitForFunction(() => window.__jjRoom.view().phase === 'Running', undefined, { timeout: 180_000 });
  await host.evaluate(async () => {
    await window.__jjTest.hold(true);
    await window.__jjTest.step(480);
    window.__jjOverview?.set('grid');
    // A held clock makes every phone's input look stale to the host, which would hand the cars to the autopilot.
    await window.__jjTest.command({ cmd: 'autopilot', on: false });
  });
  for (const p of phones) p.car = await host.evaluate((n) => window.__jjRoom.view().seats.find((s) => s.name === n)?.car, p.name);
  await host.addStyleTag({ content: 'html.peek body * { visibility: hidden !important; } html.peek canvas { visibility: visible !important; }' });
  return { host, phones };
}

function tools(host, phones, tag) {
  const cmd = (c) => host.evaluate((c) => window.__jjTest.command(c), c);
  const seen = () => host.evaluate(() => window.__jjTest.observe());
  const step = (ticks) => host.evaluate(async (ticks) => {
    await window.__jjTest.step(ticks);
    window.__jjRender.frame();
  }, ticks);
  // Lets the pages catch up with the sim in real time (snapshots, WebRTC, the HUD's repaint), drawing as it goes.
  const settle = async (ms = 500) => {
    for (let t = 0; t < ms; t += 50) {
      await host.evaluate(() => document.documentElement.classList.contains('peek') || window.__jjRender.frame());
      await sleep(50);
    }
  };
  const tv = (name) => shot(host, `${tag}-tv-${name}`);
  /** The TV tile of one player, at the TV's own pixels (what that player reads across the room). */
  const tile = async (p, name) => {
    const box = await host.evaluate((n) => {
      const t = [...document.querySelectorAll('.hud-tile')].find((t) => t.textContent.includes(n));
      const r = t?.getBoundingClientRect();
      return r && { x: r.x, y: r.y, width: r.width, height: r.height };
    }, p.name);
    if (box) await shot(host, `${tag}-tile-${name}`, box);
  };
  const phone = (p, name) => shot(p.page, `${tag}-phone-${p.size}-${name}`);
  const peek = async (name, eye, target, fov = 40) => {
    await host.evaluate(({ eye, target, fov }) => {
      document.documentElement.classList.add('peek');
      window.__jjRender.peek(eye, target, fov);
    }, { eye, target, fov });
    await settle(300);
    await shot(host, `${tag}-peek-${name}`);
    await host.evaluate(() => {
      document.documentElement.classList.remove('peek');
      window.__jjRender.frame();
    });
  };
  const car = async (id) => (await seen()).cars.find((c) => c.car === id);
  const fwd = (deg) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
  const place = (id, at, headingDeg, speed = 0) => {
    const [fx, fz] = fwd(headingDeg);
    return cmd({ cmd: 'place', car: id, pose: { x: at[0], y: at[1] + 0.3, z: at[2], headingDeg }, linvel: [fx * speed, 0, fz * speed] });
  };
  const give = (p, item) => cmd({ cmd: 'pickupItem', car: p.car, item });
  /** The phone's own toast text and whether it fits its screen, read while it shows. */
  const toast = (p) => p.page.evaluate(() => {
    const t = document.querySelector('[data-hud=item-toast]');
    if (!t || t.hidden) return null;
    const r = t.getBoundingClientRect();
    const s = t.querySelector('small')?.getBoundingClientRect();
    return { text: t.textContent, tone: t.dataset.tone, left: Math.round(r.left), right: Math.round(r.right), smallLeft: s && Math.round(s.left), smallRight: s && Math.round(s.right), vw: innerWidth };
  });
  /** Waits (3 s) for the phone's toast of `tone`, stills the phone while it shows and gives its words. */
  const seeToast = async (p, tone, name) => {
    await p.page.waitForFunction((tone) => { const x = document.querySelector('[data-hud=item-toast]'); return x && !x.hidden && x.dataset.tone === tone; }, tone, { timeout: 3000, polling: 50 }).catch(() => {});
    const seen = await toast(p);
    await phone(p, name);
    return seen;
  };
  const queue = async (p) => (await seen()).items.queues.find((q) => q.car === p.car)?.queue;
  const chip = (p) => p.page.evaluate(() => {
    const c = document.querySelector('[data-hud=item]');
    if (!c || c.hidden) return null;
    const r = c.getBoundingClientRect();
    return { text: c.textContent, left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth };
  });
  const tileItem = (p) => host.evaluate((n) => {
    const t = [...document.querySelectorAll('.hud-tile')].find((t) => t.textContent.includes(n));
    const i = t?.querySelector('[data-hud-item]');
    if (!i || i.hidden) return null;
    const r = i.getBoundingClientRect(), b = t.getBoundingClientRect(), s = i.querySelector('small');
    return { text: i.textContent, compact: t.classList.contains('compact'), smallShown: !!s && getComputedStyle(s).display !== 'none', smallPx: s ? parseFloat(getComputedStyle(s).fontSize) : 0, insideTile: r.right <= b.right + 1 && r.left >= b.left - 1, width: Math.round(r.width), tileWidth: Math.round(b.width) };
  }, p.name);
  const events = async (from = 0) => (await seen()).items.events.slice(from);
  return { cmd, seen, step, settle, tv, tile, phone, peek, car, fwd, place, give, toast, seeToast, queue, chip, tileItem, events };
}

async function race() {
  const { host, phones } = await room('&laps=99');
  const t = tools(host, phones, 'race');
  const [davo, shazza, kev] = phones;
  const first = await t.seen();
  say('race.start', { tick: first.tick, items: Object.keys(first.items), stations: first.items.stations.length, station0: first.items.stations[0], cars: first.cars.map((c) => ({ car: c.car, p: c.position.map((v) => +v.toFixed(1)), h: Math.round(c.headingDeg), prog: Math.round(c.race.progressM) })), seats: phones.map((p) => [p.name, p.car]) });
  await t.settle(800);
  await t.tv('grid-start');
  for (const p of phones) await t.phone(p, 'driving');

  // ---- The mystery box: close, and on the road ahead of a car --------------------------------------------------------
  const grid = await t.car(davo.car);
  const stations = first.items.stations.map((s, i) => ({ i, p: s.position, d: Math.hypot(s.position[0] - grid.position[0], s.position[2] - grid.position[2]) })).sort((a, b) => a.d - b.d);
  const st = stations[0].p;
  await t.peek('box-close', [st[0] - 3.2, st[1] + 2.2, st[2] + 4.2], [st[0], st[1] + 0.8, st[2]], 40);
  // A car 16 m short of the box, facing it: what its tile shows of a box coming up.
  const toBox = (from) => (Math.atan2(st[0] - from[0], st[2] - from[2]) * 180) / Math.PI;
  const h0 = grid.headingDeg, [fx, fz] = t.fwd(h0);
  const short = [st[0] - fx * 16, st[1], st[2] - fz * 16];
  await t.place(davo.car, short, toBox(short));
  await t.step(40);
  await t.settle(700);
  await t.tile(davo, 'box-ahead');
  await t.tv('box-ahead');

  // ---- A draw at the front and a draw at the back --------------------------------------------------------------------
  // Davo is driven into the nearest box; Kev into another. Who is ahead is read from the sim's own standings.
  const draw = async (p, station, name) => {
    const from = (await t.events()).length;
    await t.place(p.car, station, h0);
    for (let k = 0; k < 20 && (await t.events(from)).length === 0; k++) await t.step(2);
    const got = (await t.events(from))[0] ?? null;
    await p.page.waitForFunction(() => { const x = document.querySelector('[data-hud=item-toast]'); return x && !x.hidden; }, undefined, { timeout: 5000 }).catch(() => {});
    const toast = await t.toast(p);
    await t.phone(p, `draw-${name}`);
    const now = await t.seen();
    say(`race.draw.${name}`, { who: p.name, got, toast, standings: now.cars.map((c) => [c.car, Math.round(c.race.progressM)]) });
    await t.settle(1900);
    say(`race.chip.${name}`, { chip: await t.chip(p), tile: await t.tileItem(p) });
    await t.phone(p, `chip-${name}`);
    await t.tile(p, `held-${name}`);
  };
  const far = stations.at(-1).p;
  await draw(davo, stations[0].p, 'a');
  await draw(kev, stations[Math.min(1, stations.length - 1)].p, 'b');
  await draw(shazza, far, 'c');
  await t.tv('three-holding');
  // JJ_CAPTURE_STOP=draws: only the box, the draws and the held chips (a quick look after a HUD or toast change).
  if (process.env.JJ_CAPTURE_STOP === 'draws') { for (const c of browser.contexts()) await c.close(); return; }
  // Use what was drawn (twice: a queue holds two), so the staged rounds below start empty-handed.
  for (const p of phones) for (let k = 0; k < 2; k++) { await t.cmd({ cmd: 'utility', car: p.car, forward: false }); await t.step(30); }
  await t.step(900);

  // ---- Each race item: held, used, landing ---------------------------------------------------------------------------
  // On the start straight: the target 22 m ahead of the thrower, the third car out of the way behind.
  const g = grid.position;
  const spot = (m, side = 0) => [g[0] + fx * m + fz * side, g[1], g[2] + fz * m - fx * side];
  const stage = async (thrower, target, other, gap = 22, speed = 0) => {
    await t.place(other.car, spot(-14, 5), h0);
    await t.place(thrower.car, spot(6), h0, speed);
    await t.place(target.car, spot(6 + gap), h0, speed);
    await t.step(30);
  };
  const facts = async (thrower, target, item, from) => {
    const ev = await t.events(from);
    return { item, events: ev.map((e) => (typeof e.kind === 'string' ? e.kind : Object.keys(e.kind)[0])), hit: ev.some((e) => typeof e.kind === 'object' && 'Hit' in e.kind) };
  };
  const WEAPONS = [
    // [item, forward?, thrower, target, other, how the hit comes about]
    ['thong', true, davo, shazza, kev, 'flies'],
    ['boomerang', true, shazza, kev, davo, 'flies'],
    ['magpie', true, kev, davo, shazza, 'flies'],
    ['bunger', true, davo, kev, shazza, 'flies'],
    ['pie', false, shazza, davo, kev, 'drive-in'],
    ['esky', false, kev, shazza, davo, 'drive-in'],
  ];
  for (const [item, forward, thrower, target, other, how] of WEAPONS) {
    const from = (await t.events()).length;
    if (how === 'flies') await stage(thrower, target, other);
    // A drop: the dropper sits ahead and the other car is sent into what it drops.
    else { await t.place(other.car, spot(-14, 5), h0); await t.place(thrower.car, spot(40), h0); await t.place(target.car, spot(6), h0); await t.step(30); }
    const before = await t.queue(thrower);
    const given = await t.give(thrower, item);
    await t.step(4);
    const gotToast = await t.seeToast(thrower, 'got', `${item}-got`);
    await t.settle(1800);
    const held = { before, chip: await t.chip(thrower), tile: await t.tileItem(thrower), gotToast };
    await t.phone(thrower, `${item}-held`);
    await t.tile(thrower, `${item}-held`);
    await t.cmd({ cmd: 'utility', car: thrower.car, forward });
    await t.step(how === 'flies' ? 12 : 20);
    await t.settle(200);
    await t.tv(`${item}-used`);
    const usedToast = await t.seeToast(thrower, 'used', `${item}-used`);
    if (how === 'drive-in') {
      const o = await t.seen();
      const lying = (o.items.pies ?? []).at(-1)?.position ?? (o.items.eskies ?? o.items.eskys ?? []).at(-1)?.position ?? spot(36);
      const [dx, dz] = [lying[0] - spot(6)[0], lying[2] - spot(6)[2]];
      const len = Math.hypot(dx, dz) || 1;
      const hd = (Math.atan2(dx, dz) * 180) / Math.PI;
      await t.place(target.car, [lying[0] - (dx / len) * 7, lying[1], lying[2] - (dz / len) * 7], hd, 14);
    }
    let hit = false;
    for (let k = 0; k < 90 && !hit; k++) { await t.step(4); hit = (await facts(thrower, target, item, from)).hit; }
    await t.step(8);
    await t.settle(250);
    await t.tv(`${item}-hit`);
    await t.tile(target, `${item}-ouch`);
    const [hitToast, ouchToast] = await Promise.all([t.seeToast(thrower, 'hit', `${item}-hit`), t.seeToast(target, 'ouch', `${item}-ouch`)]);
    const f = await facts(thrower, target, item, from);
    const victim = await t.car(target.car);
    say(`race.item.${item}`, { given, held, usedToast, ...f, hitToast, ouchToast, victim: { speed: +victim.speed.toFixed(1), yawRate: +victim.angvel[1].toFixed(2) } });
    if (item === 'thong') {
      // ---- The 3 s shield: a second weapon at the car just hit, well inside the three seconds ------------------------
      const again = (await t.events()).length;
      await t.give(kev, 'bunger');
      await t.place(kev.car, spot(6 + 22 - 14, 2), h0);
      await t.step(20);
      await t.cmd({ cmd: 'utility', car: kev.car, forward: true });
      await t.step(60);
      await t.settle(500);
      await t.tv('shield-second-weapon');
      await t.tile(target, 'shield');
      const o1 = await t.car(target.car);
      await t.peek('shield-close', [o1.position[0] - 5, o1.position[1] + 3, o1.position[2] + 6], o1.position, 40);
      for (let k = 0; k < 30; k++) await t.step(4);
      await t.settle(400);
      const f2 = await facts(kev, target, 'bunger', again);
      const o = await t.seen();
      say('race.shield', { ...f2, flagsOf: await host.evaluate((c) => window.__jjRender.inspect?.()?.flags?.[c] ?? null, target.car), callouts: await host.evaluate(() => window.__jjRender.inspect?.()?.callouts?.slice?.(-6) ?? null), tick: o.tick });
      await t.tv('shield-after-blast');
    }
    await t.step(900);
  }

  // ---- The buffs: sanga and tinnie (the tinnie follows the pedal) ----------------------------------------------------
  for (const [item, p, other, third] of [['sanga', shazza, davo, kev], ['tinnie', kev, shazza, davo]]) {
    await stage(p, other, third, 40);
    await t.give(p, item);
    await t.step(4);
    await t.settle(600);
    const held = { chip: await t.chip(p), tile: await t.tileItem(p), toast: await t.toast(p) };
    await t.phone(p, `${item}-held`);
    const before = (await t.car(p.car)).speed;
    // Coasting first (a tinnie adds nothing off the pedal), then two seconds on the pedal.
    await t.cmd({ cmd: 'utility', car: p.car, forward: true });
    await t.step(120);
    const coast = (await t.car(p.car)).speed;
    await p.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: 1, touch: true }, { x: 0, y: 0, touch: false }));
    await sleep(400);
    await t.step(240);
    await t.settle(500);
    const pedal = await t.car(p.car);
    say(`race.item.${item}`, { held, usedToast: await t.toast(p), speeds: { before: +before.toFixed(1), coast1s: +coast.toFixed(1), pedal2s: +pedal.speed.toFixed(1) }, throttle: pedal.input?.throttle, chipNow: await t.chip(p), tileNow: await t.tileItem(p) });
    await t.tv(`${item}-running`);
    await t.tile(p, `${item}-running`);
    await t.phone(p, `${item}-running`);
    await p.page.evaluate(() => window.__jjController.setSticks({ x: 0, y: 0, touch: false }, { x: 0, y: 0, touch: false }));
    await sleep(300);
    await t.step(900);
  }
  for (const c of browser.contexts()) await c.close();
}

async function derby() {
  const { host, phones } = await room('&mode=derby&derbyMs=240000');
  const t = tools(host, phones, 'derby');
  const [davo, shazza, kev] = phones;
  const first = await t.seen();
  say('derby.start', { tick: first.tick, stations: first.items.stations.length, station0: first.items.stations[0], queues: first.items.queues });
  await t.settle(800);
  await t.tv('grid-start');
  const st = first.items.stations[0]?.position;
  if (st) {
    await t.peek('box-close', [st[0] - 3.2, st[1] + 2.2, st[2] + 4.2], [st[0], st[1] + 0.8, st[2]], 40);
    const from = (await t.events()).length;
    await t.place(davo.car, st, 0);
    for (let k = 0; k < 20 && (await t.events(from)).length === 0; k++) await t.step(2);
    await davo.page.waitForFunction(() => { const x = document.querySelector('[data-hud=item-toast]'); return x && !x.hidden; }, undefined, { timeout: 5000 }).catch(() => {});
    say('derby.draw', { got: (await t.events(from))[0] ?? null, toast: await t.toast(davo) });
    await t.phone(davo, 'draw');
    await t.settle(1900);
    say('derby.chip', { chip: await t.chip(davo), tile: await t.tileItem(davo) });
    await t.phone(davo, 'chip');
    await t.tile(davo, 'held');
  }
  // A thong across the arena floor, then a roo bar held (the derby's own item).
  const from = (await t.events()).length;
  await t.place(shazza.car, [-12, 0, 0], 90);
  await t.place(kev.car, [10, 0, 3], 0);
  await t.step(30);
  say('derby.queues', { shazza: await t.queue(shazza), kev: await t.queue(kev) });
  say('derby.give', { thong: await t.give(shazza, 'thong'), rooBar: await t.give(kev, 'roo-bar') });
  await t.step(4);
  await t.settle(700);
  say('derby.held', { shazza: await t.chip(shazza), kev: await t.chip(kev), kevTile: await t.tileItem(kev) });
  await t.phone(kev, 'roo-bar-held');
  await t.cmd({ cmd: 'utility', car: shazza.car, forward: true });
  let hit = false;
  for (let k = 0; k < 60 && !hit; k++) { await t.step(4); hit = (await t.events(from)).some((e) => typeof e.kind === 'object' && 'Hit' in e.kind); }
  await t.step(8);
  await t.settle(500);
  say('derby.thong', { hit, ouch: await t.toast(kev), hitToast: await t.toast(shazza) });
  await t.tv('thong-hit');
  await t.phone(kev, 'thong-ouch');
  await t.step(60);
  await t.settle(400);
  await t.tv('shield');
  for (const c of browser.contexts()) await c.close();
}

try {
  if (which !== 'derby') await race();
  if (which !== 'race') await derby();
} catch (e) {
  say('FAILED', { message: String(e?.stack ?? e).slice(0, 900) });
  process.exitCode = 1;
} finally {
  say('errors', errors);
  await browser.close();
  await server.close();
}
