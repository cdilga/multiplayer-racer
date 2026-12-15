#!/usr/bin/env node
// Drop in and play, timed (br-654o.4): a newcomer opens the join link (the QR's target) at a chosen moment of a real
// room and does the least a person could do to drive. A real host page on a TV (`B/host?room&test=live`), bots from the
// Host menu, one resident phone so a round can run, then the newcomer on a fresh phone-sized page with nothing stored.
// The clock starts as the link is opened and stops when the sim applies the newcomer's own thumb to their own car (a CDP
// touch on the drive stick: the stick's handlers, the wire and WebRTC are all in the path). Every screen the newcomer
// meets is counted, stilled and written down with its words, and the TV is stilled as they arrive.
//
//   JJ_CAPTURE_DIR=<dir> node web/tests/journeys/drop-in-capture.mjs
//   JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/   a published preview instead of a local build
//   JJ_DROPIN_CASES=lobby,race,derby,lastlap,results,vote,loop   which ways in (loop: the round loop, untouched)
//   JJ_DROPIN_SIZES=375x667,412x915,915x412                 the newcomer's screen
//   JJ_DROPIN_BOTS=3 JJ_DROPIN_TV=1920x1080 JJ_DROPIN_TURN=1 (a portrait newcomer turns the phone instead of tapping)
//   JJ_DROPIN_STILL_IN=1 (a still of the phone as the newcomer lands, before the thumb goes down)
//
// A desktop Chromium at a phone's size is not a phone, and every page here is in one browser on one machine: no camera
// scan, no phone radio, no TURN. What the numbers leave out is said in docs/evidence/br-654o.4/README.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { chromiumArgs, webglRenderer } from './lib/chromium.mjs';

const OUT = process.env.JJ_CAPTURE_DIR ?? 'drop-in';
const CASES = (process.env.JJ_DROPIN_CASES ?? 'lobby,race,derby,lastlap,results,vote,loop').split(',');
const SIZES = (process.env.JJ_DROPIN_SIZES ?? '375x667,412x915,915x412').split(',').map((s) => s.split('x').map(Number));
const BOTS = Number(process.env.JJ_DROPIN_BOTS ?? 3);
const TV = (process.env.JJ_DROPIN_TV ?? '1920x1080').split('x').map(Number);
const TURN = process.env.JJ_DROPIN_TURN === '1';
/** JJ_DROPIN_STILL_IN=1: still the phone as the newcomer lands, before the thumb goes down (it costs the run ~0.5 s). */
const STILL_IN = process.env.JJ_DROPIN_STILL_IN === '1';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const r1 = (ms) => Math.round(ms / 100) / 10;

let server = null;
let base = process.env.JJ_BASE_URL ? `${process.env.JJ_BASE_URL.replace(/\/$/, '')}/` : null;
if (!base) {
  const { build, serve } = await import('../../landing/tests/lib/site.mjs');
  server = await serve(process.env.JJ_DIST ?? build('./', 'drop-in'), '/p/drop-in/', { JJ_STUN_URLS: '' });
  base = `${server.origin}/p/drop-in/`;
}
const browser = await chromium.launch({ args: chromiumArgs });
const renderer = await webglRenderer(browser);
const summary = { base, renderer, browser: `Playwright Chromium ${browser.version()}`, tv: TV.join('x'), bots: BOTS, runs: [], loop: null, errors: [] };
const save = () => writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
log(`# base ${base}; renderer ${renderer.name} (${renderer.hardware ? 'hardware' : 'software'})`);

const until = (page, fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 });
const shot = (page, name) => page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 60 }).catch(() => {});

/** A room on the TV with bots and one resident phone (Davo, sideways), brought to the moment the newcomer walks in. */
async function room(kind) {
  const ctx = await browser.newContext({ viewport: { width: TV[0], height: TV[1] } });
  const host = await ctx.newPage();
  host.on('pageerror', (e) => summary.errors.push(`host: ${e.message}`));
  const query = kind === 'derby' ? '&mode=derby&derbyMs=120000' : kind === 'lastlap' || kind === 'loop' ? '&laps=1' : '&laps=3';
  await host.goto(`${base}host?room&test=live&seed=3${query}`);
  await until(host, () => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, 120_000);
  if (BOTS > 0) {
    await host.getByRole('button', { name: 'Host menu', exact: true }).click();
    await host.getByRole('button', { name: 'Bots', exact: true }).click();
    for (let n = 1; n <= BOTS; n++) {
      await host.getByRole('button', { name: 'Add a bot', exact: true }).click();
      await until(host, (n) => window.__jjRoom.view().botList?.length === n, n);
    }
    await host.getByRole('button', { name: 'Back', exact: true }).click();
    await host.getByRole('button', { name: 'Close', exact: true }).click();
  }
  const joinUrl = await host.evaluate(() => window.__jjNet.joinUrl());
  const dctx = await browser.newContext({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true });
  const davo = await dctx.newPage();
  await davo.goto(joinUrl);
  await until(davo, () => window.__jjController?.inspect().phase === 'ready-to-join');
  await davo.locator('#name').fill('Davo');
  await davo.locator('form.join-card button[type=submit]').click();
  await until(davo, () => window.__jjController.inspect().phase === 'playing');
  for (let k = 0; k < 40; k++) {
    const acted = await davo.evaluate(() => {
      const tap = (sel) => {
        const e = document.querySelector(sel);
        if (!e || e.hidden || !e.getClientRects().length) return false;
        e.click();
        return true;
      };
      return tap('[data-overlay=cars] [data-act=car-done]') || tap('[data-act=skip]') || tap('[data-act=upright]');
    });
    if (!acted && (await davo.evaluate(() => document.querySelector('[data-act=ready]')?.disabled === false))) break;
    await sleep(150);
  }
  const start = async () => {
    await davo.locator('[data-act=ready]').click();
    await until(host, () => window.__jjRoom.view().phase === 'Running', undefined, 180_000);
    // Davo's car drives itself (the bots drive themselves anyway); the newcomer's car is never handed over.
    const car = await host.evaluate(() => window.__jjRoom.view().seats.find((s) => s.name === 'Davo')?.car);
    return car;
  };
  const drive = (car) => host.evaluate((car) => window.__jjTest.command({ cmd: 'autopilot', car, on: true }), car).catch(() => {});
  let davoCar = null;
  const keep = setInterval(() => {
    if (davoCar !== null) void drive(davoCar);
    void davo.evaluate(() => window.__jjController.setSticks({ x: 0, y: -1, touch: true }, { x: 0, y: 0, touch: false })).catch(() => {});
  }, 1500);
  const close = async () => {
    clearInterval(keep);
    await dctx.close().catch(() => {});
    await ctx.close().catch(() => {});
  };
  if (kind === 'lobby') return { host, davo, joinUrl, close, ready: () => davo.locator('[data-act=ready]').click() };
  davoCar = await start();
  await drive(davoCar);
  if (kind === 'race' || kind === 'derby') await sleep(8000);
  if (kind === 'lastlap') {
    // One lap: the newcomer walks in once the leader is past the middle of it.
    await until(host, async () => {
      const o = await window.__jjTest.observe();
      const len = window.__jjPrepare?.mapInfo?.()?.lengthM ?? 0;
      const far = Math.max(...o.cars.map((c) => c.race?.progress_m ?? c.race?.progressM ?? 0));
      return len > 0 ? far > len * 0.55 : o.tick > 120 * 40;
    }, undefined, 240_000).catch(() => {});
  }
  if (kind === 'results' || kind === 'vote') {
    await sleep(6000);
    await host.evaluate(() => window.__jjTest.command({ cmd: 'finishRace' }));
    await until(host, () => window.__jjRoom.view().phase === 'Intermission' && !!window.__jjRoom.view().results, undefined, 60_000);
    if (kind === 'vote') await until(davo, () => window.__jjController.inspect().roomPhase && document.querySelector('[data-vote-panel]')?.dataset.mode === 'vote', undefined, 60_000);
    else await sleep(1500);
  }
  return { host, davo, joinUrl, close, ready: null };
}

/** What the newcomer's phone shows, in words: the state, anything over the sticks, and each line a player reads. */
const phoneSays = (page) => page.evaluate(() => {
  const vis = (e) => !!e && !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const text = (sel) => {
    const e = document.querySelector(sel);
    return vis(e) ? e.innerText.replace(/\s+/g, ' ').trim().slice(0, 200) : null;
  };
  const c = window.__jjController?.inspect();
  const zone = document.querySelector('.zone.drive');
  let over = null;
  if (vis(zone)) {
    const r = zone.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height * 0.58);
    if (top && !zone.contains(top)) over = (top.closest('[data-overlay],[data-vote-panel],[data-end-card],.coach,.panel,.sheet') ?? top).className?.toString().slice(0, 60) || top.tagName;
  }
  const q = (sel) => vis(document.querySelector(sel));
  const need = q('form.join-card') ? 'join' : q('[data-overlay=cars] [data-act=car-done]') ? 'car' : null;
  const ready = document.querySelector('[data-act=ready]');
  let readyOpen = false;
  if (vis(ready) && !ready.disabled) {
    const r = ready.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    readyOpen = !!top && ready.contains(top);
  }
  const overKind = !over ? null : q('[data-overlay=rotate]') && /rotate/.test(over) ? 'rotate' : window.__jjTutorial?.inspect()?.open ? 'tutorial' : 'other';
  return {
    readyOpen,
    overKind,
    phase: c?.phase ?? null,
    roomPhase: c?.roomPhase ?? null,
    seat: c?.you?.number ?? null,
    need,
    over,
    sticks: vis(zone),
    readyShown: vis(ready) && !ready.disabled,
    isReady: c?.ready ?? false,
    card: text('.card-screen .state-card h1'),
    cardLine: text('.card-screen .state-card p'),
    banner: text('[data-round-banner]'),
    end: text('[data-end-card]'),
    vote: text('[data-vote-panel]'),
    practice: text('[data-practice-bar]'),
    rotate: text('[data-overlay=rotate]'),
    name: document.querySelector('#name')?.value ?? c?.name ?? null,
  };
});

const tvSays = (host, name) => host.evaluate((name) => {
  const v = window.__jjRoom.view();
  const seat = v.seats.find((s) => s.name === name) ?? null;
  // Where on the TV the name is drawn, as the nearest block that carries it.
  const where = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!name || !n.nodeValue.includes(name)) continue;
    const e = n.parentElement;
    if (!e.getClientRects().length) continue;
    const r = e.getBoundingClientRect();
    where.push({ cls: (e.closest('[class]')?.className?.toString() ?? '').slice(0, 50), text: e.innerText.replace(/\s+/g, ' ').slice(0, 80), px: Math.round(r.height) });
  }
  // The biggest join code on the TV now: its side in CSS px and how many px each module gets (its quiet zone included).
  let qr = null;
  for (const img of document.querySelectorAll('img[src^="data:image/svg+xml"]')) {
    const r = img.getBoundingClientRect();
    if (r.width < 8 || Math.abs(r.width - r.height) > 2 || getComputedStyle(img).visibility === 'hidden') continue;
    const box = /viewBox(?:=|%3D)(?:"|%22|')0(?: |%20)0(?: |%20)(\d+)/.exec(img.src);
    const modules = box ? Number(box[1]) : null;
    if (!qr || r.width > qr.px) qr = { px: Math.round(r.width), modules, perModule: modules ? Math.round((r.width / modules) * 10) / 10 : null, docked: !!img.closest('.foot-qr') };
  }
  return { phase: v.phase, seats: v.seats.length, tiles: document.querySelectorAll('.hud-tile').length, qr, seat: seat && { car: seat.car, number: seat.number, autopilot: !!seat.autopilot, prompt: seat.prompt?.step ?? null, late: seat.late ?? null }, where };
}, name).catch(() => null);

/** The newcomer: the least a person can do. Join with the name offered, take the car offered, put away what covers the
 *  sticks, and push the left stick up. Ready is pressed only in the Lobby, where nothing moves without it. */
async function newcomer(kind, w, h, r) {
  const id = `${kind}-${w}x${h}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => summary.errors.push(`${id}: ${e.message}`));
  const cdp = await ctx.newCDPSession(page);
  const run = { id, kind, size: `${w}x${h}`, taps: 0, steps: [], marks: {}, tv: {}, said: [] };
  const t0 = Date.now();
  const at = () => r1(Date.now() - t0);
  const mark = (k) => { run.marks[k] ??= at(); };
  let n = 0;
  const step = async (what, says) => {
    const name = `${id}-${String(++n).padStart(2, '0')}-${what}`;
    run.steps.push({ at: at(), what, still: `${name}.jpg`, phase: says.phase, roomPhase: says.roomPhase, words: says.card ?? says.rotate ?? says.end ?? says.vote ?? says.banner ?? null, line: says.cardLine ?? null });
    await shot(page, name);
  };
  let thumb = false;
  const thumbDown = async () => {
    const z = await page.evaluate(() => {
      const r = document.querySelector('.zone.drive')?.getBoundingClientRect();
      return r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height * 0.58) } : null;
    });
    if (!z) return;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: z.x, y: z.y, id: 0 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: z.x, y: z.y - 70, id: 0 }] });
    thumb = true;
  };
  const thumbUp = async () => {
    if (!thumb) return;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).catch(() => {});
    thumb = false;
  };
  const tap = async (sel) => {
    await thumbUp();
    await page.locator(sel).first().click({ timeout: 5000 });
    run.taps++;
  };
  await page.goto(r.joinUrl);
  mark('loaded');
  let name = null;
  let lastSaid = '';
  let drivingAt = null;
  let tvArrival = false;
  const limit = kind === 'results' || kind === 'vote' || kind === 'lastlap' ? 150_000 : 90_000;
  let readied = false;
  while (Date.now() - t0 < limit) {
    const says = await phoneSays(page).catch(() => null);
    if (!says) { await sleep(100); continue; }
    if (says.phase === 'ready-to-join') mark('joinCard');
    if (says.phase === 'playing') mark('seated');
    if (says.sticks && !says.need && !says.over) mark('sticksFree');
    else if (thumb && says.over) await thumbUp();
    name ??= says.name;
    // What the phone told them, each new line once.
    const line = JSON.stringify([says.phase, says.roomPhase, says.need, says.card, says.banner, says.end, says.vote, says.practice, says.over]);
    if (line !== lastSaid) {
      lastSaid = line;
      run.said.push({ at: at(), phase: says.phase, roomPhase: says.roomPhase, need: says.need, card: says.card, line: says.cardLine, banner: says.banner, end: says.end, vote: says.vote, practice: says.practice, over: says.over });
    }
    if (says.phase === 'playing' && !tvArrival) {
      tvArrival = true;
      // The TV as they arrive, and a second later (a callout needs a frame or two).
      void (async () => {
        if (STILL_IN && says.over) { await sleep(350); await shot(page, `${id}-phone-in`); }
        run.tv.arrive = await tvSays(r.host, name);
        await shot(r.host, `${id}-tv-arrive`);
        await sleep(1200);
        run.tv.arrive1s = await tvSays(r.host, name);
        await shot(r.host, `${id}-tv-arrive-1s`);
      })();
    }
    const racing = says.roomPhase === 'Racing' || says.roomPhase === 'Countdown';
    if (says.need === 'join') {
      await step('join-card', says);
      await tap('form.join-card button[type=submit]');
      mark('tappedJoin');
    } else if (says.need === 'car') {
      await step('car-picker', says);
      await tap('[data-overlay=cars] [data-act=car-done]');
    } else if (says.phase === 'playing' && says.roomPhase === 'Lobby' && says.readyOpen && !says.isReady && !readied) {
      // Nothing moves in a Lobby without Ready, and it can be pressed past the coaching card and the turn-sideways card.
      await step('lobby-ready', says);
      await tap('[data-act=ready]');
      readied = true;
      mark('tappedReady');
      // The room was waiting for them: the resident readies the moment they do.
      if (r.ready) await r.ready().catch(() => {});
    } else if (says.phase === 'playing' && says.sticks && says.over && racing) {
      // Something covers the sticks while the car is on the road: the newcomer has to deal with it to drive.
      await step(says.overKind === 'rotate' ? 'turn-sideways' : says.overKind === 'tutorial' ? 'tutorial' : 'covered-sticks', says);
      if (says.overKind === 'rotate' && TURN) {
        await thumbUp();
        await page.setViewportSize({ width: h, height: w });
        run.turned = true;
      } else if (says.overKind === 'rotate') await tap('[data-overlay=rotate] [data-act=upright]');
      else if (says.overKind === 'tutorial') await tap('[data-act=skip]');
      else { run.stuck = says.over; await sleep(400); }
    } else if (says.phase === 'playing' && says.sticks && !says.over && !thumb) {
      if (STILL_IN && !run.stilledIn) {
        run.stilledIn = true;
        await sleep(350);
        await shot(page, `${id}-phone-in`);
      }
      await thumbDown();
    }
    if (says.phase === 'playing' && name) {
      const o = await r.host.evaluate(async (name) => {
        const v = window.__jjRoom.view();
        const s = v.seats.find((x) => x.name === name);
        if (!s || s.car === null || s.car === undefined) return { phase: v.phase };
        const c = (await window.__jjTest.observe()).cars.find((k) => k.car === s.car);
        return c ? { phase: v.phase, throttle: c.input.throttle, speed: c.speed, held: c.race?.held ?? false, protected: c.race?.protected ?? false, late: c.race?.late ?? false, auto: !!s.autopilot } : { phase: v.phase };
      }, name).catch(() => null);
      if (o?.throttle !== undefined) mark('carOnTrack');
      if (o?.phase === 'Running' && o.throttle > 0.5 && !o.held && !o.auto) {
        mark('driving');
        if (drivingAt === null) {
          drivingAt = Date.now();
          run.atDriving = o;
          await shot(page, `${id}-phone-driving`);
          await shot(r.host, `${id}-tv-driving`);
          run.tv.driving = await tvSays(r.host, name);
        }
      }
    }
    if (drivingAt !== null && Date.now() - drivingAt > 3500) break;
    await sleep(120);
  }
  run.name = name;
  run.seconds = run.marks.driving ?? null;
  run.final = await phoneSays(page).catch(() => null);
  if (run.seconds === null) {
    await shot(page, `${id}-phone-never-drove`);
    await shot(r.host, `${id}-tv-never-drove`);
    run.tv.never = await tvSays(r.host, name);
  } else {
    await shot(page, `${id}-phone-after-3s`);
    await shot(r.host, `${id}-tv-after-3s`);
    run.tv.after = await tvSays(r.host, name);
    run.moved = await r.host.evaluate(async (name) => {
      const s = window.__jjRoom.view().seats.find((x) => x.name === name);
      const c = (await window.__jjTest.observe()).cars.find((k) => k.car === s?.car);
      return c ? { speed: c.speed, late: c.race?.late ?? null, protected: c.race?.protected ?? null } : null;
    }, name).catch(() => null);
  }
  await thumbUp();
  await ctx.close();
  summary.runs.push(run);
  save();
  log(`${id}: ${run.seconds ?? 'never'} s, ${run.taps} taps; ${run.steps.map((s) => `${s.at} ${s.what}`).join(' > ')}; marks ${JSON.stringify(run.marks)}`);
}

/** The round loop with nobody touching anything: a one-lap race driven by autopilots, then the results, the vote, the
 *  flyover, the countdown and the next green light. The resident phone presses nothing after the first Ready. */
async function loop() {
  const r = await room('loop');
  const t0 = Date.now();
  const marks = {};
  const said = [];
  let last = '';
  let round0 = null;
  while (Date.now() - t0 < 420_000) {
    const v = await r.host.evaluate(() => {
      const v = window.__jjRoom.view();
      return { phase: v.phase, round: v.round, finished: v.seats.filter((s) => s.finished).length, results: !!v.results, tv: (document.querySelector('[data-screen=results], .results, [data-screen]')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 160) };
    }).catch(() => null);
    const p = await phoneSays(r.davo).catch(() => null);
    if (!v || !p) { await sleep(200); continue; }
    round0 ??= v.round;
    const at = r1(Date.now() - t0);
    const once = (k, ok) => { if (ok && marks[k] === undefined) { marks[k] = at; void shot(r.host, `loop-tv-${k}`); void shot(r.davo, `loop-phone-${k}`); } };
    once('firstFinish', v.finished > 0 || v.results);
    once('results', v.phase === 'Intermission' && v.results);
    once('voteOpen', !!p.vote && /Next track\?/.test(p.vote));
    once('voteDecided', marks.voteOpen !== undefined && !!p.vote && /^Next:/.test(p.vote));
    once('flyover', !!p.vote && /watch the TV/.test(p.vote));
    once('countdown', marks.results !== undefined && v.phase === 'Countdown');
    once('greenLight', marks.results !== undefined && v.phase === 'Running');
    const line = JSON.stringify([v.phase, p.banner, p.end, p.vote]);
    if (line !== last) {
      last = line;
      said.push({ at, tvPhase: v.phase, banner: p.banner, end: p.end, vote: p.vote });
    }
    if (marks.greenLight !== undefined) break;
    await sleep(200);
  }
  const seats = await r.host.evaluate(() => window.__jjRoom.view().seats.map((s) => ({ name: s.name, car: s.car, ready: s.ready ?? null })));
  summary.loop = { marks, said, seats, lastFinishToGreen: marks.greenLight !== undefined && marks.results !== undefined ? r1((marks.greenLight - marks.results) * 1000) : null };
  save();
  log(`loop: ${JSON.stringify(marks)}; results to green ${summary.loop.lastFinishToGreen} s`);
  await r.close();
}

try {
  for (const kind of CASES) {
    if (kind === 'loop') { await loop(); continue; }
    for (const [w, h] of SIZES) {
      let r = null;
      try {
        r = await room(kind);
        await newcomer(kind, w, h, r);
      } catch (e) {
        summary.errors.push(`${kind}-${w}x${h}: ${String(e.message).split('\n')[0]}`);
        log(`${kind}-${w}x${h}: FAILED ${String(e.message).split('\n')[0]}`);
      }
      await r?.close();
      for (const c of browser.contexts()) await c.close().catch(() => {});
    }
  }
} finally {
  save();
  await browser.close();
  await server?.close();
  log(`drop-in-capture: ${summary.runs.length} runs, ${summary.errors.length} errors, in ${OUT}`);
}
