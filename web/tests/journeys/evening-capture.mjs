// br-654o.5: a whole evening on one room, played as a household would and looked at. One TV (1920x1080), bots added
// from the Host menu, and phones that come through the real pages: two type the TV's code into the landing page's join
// card, the rest open the join link the QR carries. Three rounds on the one host page: a race, a race on the next
// track, a derby. Nothing is staged, stepped or paused: the room runs in real time and the stills are taken as it goes.
//
// The phones are driven by touches on their sticks (CDP touch events, as steer-thumb-capture.mjs does), never by values
// put past the page. Each thumb is a small closed loop on the car's pose, read from the host's test surface
// (`?test=live`): it steers at a point ahead on the road, lifts for a bend that looks like too much (the regular) or
// never lifts (the newcomer), flicks the right stick to use what it holds, and presses the phone's own Recover when it
// has been stuck for five seconds.
//
//   round 1  A 915x412 regular (launches on GO, takes the fork's branch), B 412x915 newcomer (thumbs resting through GO,
//            the tutorial left up), C 375x667 slow and off the road once (it should run out of time), D 667x375 regular
//   between  A and D vote, A turns Driving help Off in Settings, nobody taps Ready
//   round 2  B is put down and not touched, C leaves and opens the join link again, E 390x844 walks in mid-race with one
//            tap, the host picks Derby for the next round from the Host menu
//   between  nobody touches anything (the round loop's own time)
//   round 3  a derby: everyone rams, B is picked up again, F 844x390 walks in typing A's name
//
// What it writes to JJ_CAPTURE_DIR: `NNN-<label>-tv.jpg` and `NNN-<label>-<phone>.jpg` for each still, `captures.jsonl`
// (for each still: the room's view, each phone's `__jjController.inspect()`, every piece of text on each screen with
// its box, and what a script can tell is wrong with a box: cut by its container, partly off the screen, over another
// piece of text, over a stick zone), `timeline.jsonl` (every fact and everything a phone did, timed), `drive.jsonl`
// (five times a second for each phone's car: what the thumb asked for and what the sim applied, so help that works
// against the thumb shows) and `summary.json` (the rounds' times, results, flags counted, page errors).
//
//   JJ_BASE_URL=https://jammers-preview.dilger.dev/p/<id>/ JJ_CAPTURE_DIR=<dir> node web/tests/journeys/evening-capture.mjs
//   JJ_EVENING_SEED=27   the session seed (round 1's track is that plus 1: 28 has a fork, jumps and loops)
//   JJ_EVENING_BOTS=6    JJ_EVENING_ROUNDS=3 (1 or 2 stop early)   JJ_EVENING_HOST_QUERY='&look=on'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { chromiumArgs, webglRenderer } from './lib/chromium.mjs';

const OUT = process.env.JJ_CAPTURE_DIR;
if (!OUT) throw new Error('set JJ_CAPTURE_DIR to where the stills go');
mkdirSync(OUT, { recursive: true });
let server = null;
let base = process.env.JJ_BASE_URL ? `${process.env.JJ_BASE_URL.replace(/\/$/, '')}/` : null;
if (!base) {
  const { build, serve } = await import('../../landing/tests/lib/site.mjs');
  server = await serve(process.env.JJ_DIST ?? build('./', 'evening'), '/p/evening/', { JJ_STUN_URLS: '' });
  base = `${server.origin}/p/evening/`;
}
const SEED = Number(process.env.JJ_EVENING_SEED ?? 27);
const BOTS = Number(process.env.JJ_EVENING_BOTS ?? 6);
const ROUNDS = Number(process.env.JJ_EVENING_ROUNDS ?? 3);
const THROW = 0.42; // web/shared/src/stick.json throwShare
const DROPPED = new Set(['esky', 'pie']);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const T0 = Date.now();
const at = () => +((Date.now() - T0) / 1000).toFixed(2);
const record = (file, row) => appendFileSync(join(OUT, file), `${JSON.stringify(row)}\n`);
const note = (kind, d = {}) => { record('timeline.jsonl', { t: at(), kind, ...d }); if (!/^(ItemUsed|Landed|Episode|Part|ItemDrawn|thumbs-down|flick|tap$)/.test(kind)) console.log(`${at().toFixed(1).padStart(7)} ${kind} ${JSON.stringify(d).slice(0, 200)}`); };

const browser = await chromium.launch({ args: chromiumArgs });
const renderer = await webglRenderer(browser);
const summary = { base, seed: SEED, bots: BOTS, renderer, browser: `Playwright Chromium ${browser.version()}`, version: null, phones: {}, rounds: [], tally: {}, flags: {}, errors: [] };
const save = () => writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
try { summary.version = await (await fetch(`${base}version`)).json(); } catch { /* a local build's server may not have it */ }
console.log(`# ${base} ${JSON.stringify(summary.version)}; ${renderer.name} (${renderer.hardware ? 'hardware' : 'software'})`);

// ---- what a screen says, with boxes, and what is wrong with a box that a script can tell ---------------------------
function say() {
  const vw = innerWidth, vh = innerHeight;
  const name = (e) => {
    let s = e.tagName.toLowerCase();
    for (const a of e.attributes) if (a.name.startsWith('data-') && a.name !== 'data-ico') s += `[${a.name}${a.value ? `=${a.value.slice(0, 18)}` : ''}]`;
    if (e.classList.length) s += `.${[...e.classList].slice(0, 2).join('.')}`;
    return s;
  };
  const tiles = [...document.querySelectorAll('.hud-tile')];
  const zones = [...document.querySelectorAll('.zone')].filter((z) => z.getClientRects().length);
  const blocks = [];
  const by = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.replace(/\s+/g, ' ').trim();
    const e = n.parentElement;
    if (!text || !e || /^(SCRIPT|STYLE|NOSCRIPT|TITLE)$/.test(e.tagName)) continue;
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    let b = by.get(e);
    if (!b) { b = { e, text: '', x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }; by.set(e, b); blocks.push(b); }
    b.text += (b.text ? ' ' : '') + text;
    Object.assign(b, { x0: Math.min(b.x0, r.left), y0: Math.min(b.y0, r.top), x1: Math.max(b.x1, r.right), y1: Math.max(b.y1, r.bottom) });
  }
  const shown = blocks.filter((b) => b.x1 > 0 && b.y1 > 0 && b.x0 < vw && b.y0 < vh);
  const meet = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const area = (b) => (b.x1 - b.x0) * (b.y1 - b.y0);
  const out = shown.slice(0, 140).map((b, i) => {
    const flags = [];
    if (b.x0 < -2 || b.y0 < -2 || b.x1 > vw + 2 || b.y1 > vh + 2) flags.push('off-screen');
    for (let p = b.e; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const r = p.getBoundingClientRect();
      const scrolls = /auto|scroll/.test(cs.overflowY) || /auto|scroll/.test(cs.overflowX);
      if (!scrolls && (b.x0 < r.left - 2 || b.x1 > r.right + 2 || b.y0 < r.top - 2 || b.y1 > r.bottom + 2)) { flags.push(`cut-by:${name(p)}`); break; }
    }
    for (let j = 0; j < shown.length && j < 140; j++) {
      const o = shown[j];
      if (j === i || o.e.contains(b.e) || b.e.contains(o.e)) continue;
      if (meet(b, o) > 0.3 * Math.min(area(b), area(o)) && j > i) flags.push(`over-text:${j}`);
    }
    for (const z of zones) {
      if (z.contains(b.e)) continue;
      const r = z.getBoundingClientRect();
      if (meet(b, { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }) > 0.5 * area(b)) flags.push(`over-zone:${z.classList.contains('drive') ? 'drive' : 'steer'}`);
    }
    const tile = tiles.findIndex((t) => t.contains(b.e));
    return { i, text: b.text.slice(0, 90), el: name(b.e), box: [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0].map(Math.round), px: Math.round(parseFloat(getComputedStyle(b.e).fontSize)), ...(tile >= 0 ? { tile } : {}), ...(flags.length ? { flags } : {}) };
  });
  const zoneBoxes = zones.map((z) => {
    const r = z.getBoundingClientRect();
    // What a thumb in the middle of the zone would land on, if not the zone.
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.58);
    return { stick: z.classList.contains('drive') ? 'drive' : 'steer', box: [r.left, r.top, r.width, r.height].map(Math.round), ...(top && !z.contains(top) ? { under: name(top) } : {}) };
  });
  return { view: [vw, vh], blocks: out, zones: zoneBoxes, tiles: tiles.map((t) => { const r = t.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }) };
}

// ---- two thumbs on one touchscreen -----------------------------------------------------------------------------------
class Thumbs {
  constructor(cdp) { this.cdp = cdp; this.pts = []; this.down = false; }
  send(type) { return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: this.pts.map((p, id) => ({ x: Math.round(p.x), y: Math.round(p.y), id })) }); }
  async land(left, right, R) {
    this.home = [{ ...left }, { ...right }];
    this.pts = [{ ...left }, { ...right }];
    this.R = R;
    await this.send('touchStart');
    this.down = true;
  }
  /** Shares of the throw: left stick up, right stick right and up. */
  async set(ly, rx, ry) {
    const full = this.R + 4;
    const l = { x: this.home[0].x, y: Math.round(this.home[0].y - ly * full) };
    const r = { x: Math.round(this.home[1].x + rx * full), y: Math.round(this.home[1].y - ry * full) };
    if (l.y === this.pts[0].y && r.x === this.pts[1].x && r.y === this.pts[1].y) return;
    this.pts = [l, r];
    await this.send('touchMove');
  }
  async lift() {
    if (!this.down) return;
    this.pts = [];
    this.down = false;
    await this.send('touchEnd');
  }
}

const stickBoxes = (page) => page.evaluate(() => {
  const box = (sel) => {
    const z = document.querySelector(sel);
    if (!z || !z.getClientRects().length) return null;
    const r = z.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, base: z.querySelector('.base')?.offsetWidth ?? 130 };
  };
  return { drive: box('.zone.drive'), action: box('.zone.action') };
}).catch(() => ({ drive: null, action: null }));

// ---- the room ----------------------------------------------------------------------------------------------------------
const hostCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const host = await hostCtx.newPage();
host.on('pageerror', (e) => summary.errors.push(`tv: ${e.message.slice(0, 240)}`));
host.on('console', (m) => { if (m.type() === 'error') summary.errors.push(`tv console: ${m.text().slice(0, 240)}`); });
const badUrls = new Map();
const watchResponses = (page, who) => page.on('response', (r) => { if (r.status() >= 400) { const k = `${who} ${r.status()} ${r.url().replace(/\?.*$/, '').slice(-90)}`; badUrls.set(k, (badUrls.get(k) ?? 0) + 1); } });
watchResponses(host, 'tv');
const phones = [];
let S = { phase: null, round: 0, mode: null, cars: new Map(), seats: [], go: false, tick: 0, between: null, hasResults: false };
let done = false;
let seq = 0;
let shots = Promise.resolve();
let roundNow = null;
const limits = new Map();
const take = (key, n) => { const k = `${roundNow?.n ?? 0}:${key}`; const c = limits.get(k) ?? 0; if (c >= n) return false; limits.set(k, c + 1); return true; };

/** A still of the TV and of `who`, with what each says. Queued, not waited for: the room and the thumbs go on. */
function snap(label, who = phones.filter((p) => p.joined), tv = true) {
  const id = `${String(++seq).padStart(3, '0')}-${label.replace(/[^a-z0-9+-]+/gi, '_')}`;
  const t = at();
  shots = shots.then(async () => {
    const row = { id, t, shotAt: at(), phones: {} };
    const jobs = who.filter((p) => p.page && !p.page.isClosed()).map(async (p) => {
      await p.page.screenshot({ path: join(OUT, `${id}-${p.tag}.jpg`), type: 'jpeg', quality: 60, scale: 'css' });
      const ctl = await p.page.evaluate(() => {
        const i = window.__jjController?.inspect();
        if (!i) return null;
        const { link: _l, inputProfile: _p, stats: _s, persisted: _q, latency: _y, ...rest } = i;
        return { ...rest, raceCalls: (i.raceCalls ?? []).slice(-3), tutorial: window.__jjTutorial?.inspect?.() ?? null };
      }).catch(() => null);
      row.phones[p.tag] = { size: `${p.w}x${p.h}`, mode: p.mode, ctl, ...(await p.page.evaluate(say).catch((e) => ({ failed: String(e.message).slice(0, 120) }))) };
    });
    if (tv) {
      jobs.push(host.screenshot({ path: join(OUT, `${id}-tv.jpg`), type: 'jpeg', quality: 62 }));
      jobs.push((async () => {
        row.tv = await host.evaluate(say);
        row.room = await host.evaluate(() => {
          const v = window.__jjRoom.view();
          const { seats, results, botResults, ...rest } = v;
          return { ...rest, seats, results: results ?? null, botResults: botResults ?? null, guides: window.__jjRender?.guides?.() ?? null };
        });
      })());
    }
    await Promise.all(jobs);
    for (const [k, v] of [['tv', row.tv], ...Object.entries(row.phones)]) {
      for (const b of v?.blocks ?? []) for (const f of b.flags ?? []) { const key = `${k === 'tv' ? 'tv' : 'phone'}:${f.replace(/:\d+$/, '')}`; summary.flags[key] = (summary.flags[key] ?? 0) + 1; }
    }
    record('captures.jsonl', row);
  }).catch((e) => note('snap-failed', { id, why: String(e.message).slice(0, 160) }));
  return id;
}
const later = (ms, label, who, tv) => setTimeout(() => { if (!done) snap(label, who, tv); }, ms);

/** A tap as a thumb makes it: the sticks are let go first (one touchscreen), and the pump puts them back. */
async function tap(p, sel, why) {
  const loc = typeof sel === 'string' ? p.page.locator(sel).first() : sel;
  try {
    if (!(await loc.isVisible())) { note('tap-not-visible', { phone: p.tag, sel: String(sel).slice(0, 60), why }); return false; }
    p.tapping = true;
    await p.thumbs?.lift();
    await loc.tap({ timeout: 4000 });
    note('tap', { phone: p.tag, sel: String(sel).slice(0, 60), why });
    return true;
  } catch (e) {
    note('tap-failed', { phone: p.tag, sel: String(sel).slice(0, 60), why, error: String(e.message).split('\n')[0].slice(0, 140) });
    return false;
  } finally {
    p.tapping = false;
  }
}

async function newPhone(tag, w, h, style) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => summary.errors.push(`${tag}: ${e.message.slice(0, 240)}`));
  watchResponses(page, tag);
  const p = { tag, w, h, ctx, page, cdp: await ctx.newCDPSession(page), thumbs: null, mode: 'off', style, joined: false, name: null, seat: null, car: null, pur: null, tapping: false, stuckSince: 0, heldSince: 0, held: null, flick: null, lastRecover: 0 };
  p.thumbs = new Thumbs(p.cdp);
  phones.push(p);
  return p;
}

/** Through the pages a person uses. `how`: 'code' types the TV's code into the landing page's join card; 'link' opens
 *  what the QR carries. `typed`: a name typed over the one filled in. `tutorial`: 'skip' or 'leave'. */
async function joinRoom(p, how, { typed = null, tutorial = 'skip', stills = true } = {}) {
  const code = await host.evaluate(() => window.__jjNet.code());
  const link = await host.evaluate(() => window.__jjNet.joinUrl());
  if (how === 'code') {
    await p.page.goto(base);
    await p.page.locator('#code').waitFor({ timeout: 30_000 });
    if (stills) snap(`join-${p.tag}-landing`, [p], false);
    await p.page.locator('#code').fill(code);
    await p.page.locator('#code').press('Enter');
  } else await p.page.goto(link);
  await p.page.waitForFunction(() => ['ready-to-join', 'playing'].includes(window.__jjController?.inspect().phase), undefined, { timeout: 60_000 });
  const t = Date.now();
  const resumed = await p.page.evaluate(() => window.__jjController.inspect().phase === 'playing');
  if (!resumed) {
    if (typed) await p.page.locator('#name').fill(typed);
    p.name = await p.page.locator('#name').inputValue().catch(() => null);
    if (stills) snap(`join-${p.tag}-card`, [p], false);
    await p.page.locator('form.join-card button[type=submit]').tap();
    await p.page.waitForFunction(() => window.__jjController.inspect().phase === 'playing', undefined, { timeout: 60_000 });
  }
  p.joined = true;
  p.seat = await p.page.evaluate(() => window.__jjController.inspect().you?.seat ?? null);
  note('joined', { phone: p.tag, name: p.name, how, resumed, seat: p.seat, ms: Date.now() - t, roomPhase: S.phase });
  snap(`joined-${p.tag}`, [p], true);
  // What the phone asks next (a car, the tutorial, to be turned): answered as a person would, each still taken first.
  for (let i = 0; i < 6; i++) {
    await sleep(700);
    const asks = await p.page.evaluate(() => {
      const v = (s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
      return { car: v('[data-overlay=cars] [data-act=car-done]'), skip: v('[data-act=skip]'), upright: v('[data-act=upright]') };
    });
    if (asks.car) { if (stills) snap(`join-${p.tag}-car`, [p], false); await sleep(300); await tap(p, '[data-overlay=cars] [data-act=car-done]', 'the car it was given'); continue; }
    if (asks.upright) { if (stills) snap(`join-${p.tag}-upright`, [p], false); await sleep(300); await tap(p, '[data-act=upright]', 'play upright'); continue; }
    if (asks.skip && tutorial === 'skip') { if (stills) snap(`join-${p.tag}-tutorial`, [p], false); await sleep(300); await tap(p, '[data-act=skip]', 'skip the tutorial'); continue; }
    break;
  }
  p.assist = await p.page.evaluate(() => window.__jjController.inspect().assist).catch(() => null);
  summary.phones[p.tag] = { size: `${p.w}x${p.h}`, name: p.name, how, seat: p.seat, assist: p.assist, style: p.style };
}

// ---- the road, and a thumb that follows it ---------------------------------------------------------------------------
function course(route) {
  const src = [...route, route[0]];
  const pts = [];
  for (let i = 0; i + 1 < src.length; i++) {
    const [ax, az] = src[i], [bx, bz] = src[i + 1];
    const k = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az)));
    for (let j = 0; j < k; j++) pts.push([ax + ((bx - ax) * j) / k, az + ((bz - az) * j) / k]);
  }
  const n = pts.length;
  const hd = (i) => { const a = ((i % n) + n) % n, b = (a + 1) % n; return Math.atan2(pts[b][0] - pts[a][0], pts[b][1] - pts[a][1]); };
  const bend = (i) => wrap(hd(i + 8) - hd(i - 8)) / 16;
  return { pts, n, hd, bend };
}
let road = null; // { main, branch (the road with the first fork's branch as a straight line between its ends), features, forks }
async function readRoad() {
  const info = await host.evaluate(() => ({ map: window.__jjPrepare?.mapInfo?.() ?? null, cur: window.__jjPrepare?.current?.() ?? null, forks: window.__jjRender?.forkGuides?.() ?? [] }));
  if (!info.map?.route?.length) { road = null; return null; }
  const route = info.map.route;
  let branch = null;
  const f = info.forks[0];
  if (f && f.to > f.from) branch = course([...route.slice(0, f.from + 1), ...route.slice(f.to)]);
  road = { main: course(route), branch, features: info.map.features, forks: info.forks, cur: info.cur };
  return { track: info.cur, metres: road.main.n, features: Object.entries(road.features.reduce((a, f) => ({ ...a, [f.kind]: (a[f.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', '), forks: info.forks.map((f) => ({ onRight: f.onRight, cut: f.cut, surface: f.surface, branchM: r2(f.branchM), roadM: r2(f.roadM), shorter: f.shorter })) };
}

/** What the thumbs of `p` want now: [left up, right right, right up], each a share of the throw. */
function wants(p, c, now) {
  if (p.mode === 'rest' || !c) return [0, 0, 0];
  if (p.mode === 'preload') return [-1, 0, 0];
  if (p.mode === 'probe') return [0, 1, 0]; // the right thumb at the rim, the left at rest: what does the sim get?
  const [x, z, heading, v] = [c[1], c[2], (c[4] * Math.PI) / 180, c[5]];
  let aim = 0, ly = p.style.throttle ?? 1;
  if (p.mode === 'wide') return [1, p.wide ?? 1, 0];
  if (p.mode === 'derby') {
    // Ram: the nearest car that is not this one, flat out; back off a stopped nose for a moment.
    let best = null, bd = Infinity;
    for (const o of S.cars.values()) { if (o[0] === c[0]) continue; const d = Math.hypot(o[1] - x, o[2] - z); if (d < bd) { bd = d; best = o; } }
    if (!best) return [1, 0, 0];
    aim = wrap(Math.atan2(best[1] - x, best[2] - z) - heading);
    return [1, clamp(-deg(aim) / 25, -1, 1), 0];
  }
  // 'race'
  const rd = p.style.fork && road?.branch ? road.branch : road?.main;
  if (!rd || !S.go) return [0, 0, 0];
  const { pts, n } = rd;
  const q = (p.pur ??= { idx: -1, lane0: null, gone: 0, hand: 0, seeing: [], last: now });
  let bestD = Infinity, bi = q.idx;
  if (q.idx >= 0) for (let k = -8; k <= 90; k++) { const i = (q.idx + k + n) % n; const d = (pts[i][0] - x) ** 2 + (pts[i][1] - z) ** 2; if (d < bestD) { bestD = d; bi = i; } }
  if (q.idx < 0 || bestD > 900) for (let i = 0; i < n; i++) { const d = (pts[i][0] - x) ** 2 + (pts[i][1] - z) ** 2; if (d < bestD) { bestD = d; bi = i; } }
  if (q.idx >= 0) q.gone += ((bi - q.idx + n + n / 2) % n) - n / 2;
  q.idx = bi;
  const lineH = rd.hd(bi);
  const off = (x - pts[bi][0]) * Math.cos(lineH) - (z - pts[bi][1]) * Math.sin(lineH);
  q.lane0 ??= off;
  const lane = q.lane0 * Math.exp(-Math.max(0, q.gone) / 150);
  const ai = (bi + Math.round(Math.max(0.6 * v, 10))) % n;
  const aimH = rd.hd(ai);
  aim = wrap(Math.atan2(pts[ai][0] + lane * Math.cos(aimH) - x, pts[ai][1] - lane * Math.sin(aimH) - z) - heading);
  q.off = off;
  // A reaction time late, through a hand that takes time to move (jj feel's first-time thumb, without the tremor).
  q.seeing.push([now, aim]);
  while (q.seeing.length > 1 && q.seeing[1][0] <= now - p.style.reactionMs) q.seeing.shift();
  const seen = q.seeing[0][0] <= now - p.style.reactionMs ? q.seeing[0][1] : 0;
  const dt = Math.min(0.05, (now - q.last) / 1000);
  q.last = now;
  const want = clamp(deg(seen) / 25, -1, 1);
  q.hand += clamp((want - q.hand) * Math.min(dt / 0.09, 1), -12 * dt, 12 * dt);
  if (p.style.lifts) {
    // The regular: off the power when the tightest road in sight needs less speed than the car has, the brake when it is well over.
    let tight = 0;
    for (let k = 4; k <= Math.max(30, v * 2.4); k += 3) tight = Math.max(tight, Math.abs(rd.bend(bi + k)));
    const vt = tight > 1e-4 ? Math.sqrt(9 / tight) : 99;
    if (v > vt + 7) ly = -0.9; else if (v > vt) ly = 0;
  } else if (v > 12 && Math.abs(deg(seen)) > (q.lifted ? 7 : 14)) { q.lifted = true; ly = 0; } else q.lifted = false; // the newcomer lifts only when the road swings away at speed
  return [ly, clamp(-q.hand, -1, 1), 0];
}

const driveRows = new Map();
async function steer(p, now) {
  if (p.tapping || !p.joined || p.page.isClosed()) return;
  if (p.mode === 'off') { if (p.thumbs.down) await p.thumbs.lift(); return; }
  if (!p.thumbs.down) {
    if (now < (p.landAfter ?? 0)) return;
    const b = await stickBoxes(p.page);
    if (!b.drive || !b.action) { p.landAfter = now + 300; return; }
    const mid = (zn) => ({ x: zn.x + zn.w / 2, y: zn.y + zn.h * 0.58 });
    await p.thumbs.land(mid(b.drive), mid(b.action), b.action.base * THROW);
    note('thumbs-down', { phone: p.tag, mode: p.mode, drive: [Math.round(b.drive.x), Math.round(b.drive.y), Math.round(b.drive.w), Math.round(b.drive.h)], steer: [Math.round(b.action.x), Math.round(b.action.y), Math.round(b.action.w), Math.round(b.action.h)] });
  }
  const c = p.car === null ? null : S.cars.get(p.car);
  let [ly, rx, ry] = wants(p, c, now);
  const racing = (p.mode === 'race' || p.mode === 'derby' || p.mode === 'probe' || p.mode === 'wide') && S.phase === 'Running' && S.go && c;
  if (racing) {
    // What it holds is used a moment after it arrives: a flick of the right stick (up to throw, down to drop).
    const seat = S.seats.find((s) => s.seat === p.seat);
    const item = seat?.inventory?.front ?? null;
    if (item !== p.held) { p.held = item; p.heldSince = now; if (item && take(`drawn:${p.tag}`, 3)) { later(250, `r${roundNow?.n}-drew-${item}-${p.tag}`, [p], false); later(1100, `r${roundNow?.n}-holds-${item}-${p.tag}`, [p], true); } }
    if (item && p.style.fires && !p.flick && now - p.heldSince > 1600) { p.flick = { t0: now, dir: DROPPED.has(item) ? -1 : 1, item }; note('flick', { phone: p.tag, item, dir: p.flick.dir }); }
    if (p.flick) { const e = now - p.flick.t0; if (e < 110) ry = p.flick.dir; else if (e > 700) { p.flick = null; p.heldSince = now; } }
    // Stuck for five seconds with the stick held: the phone's own Recover.
    if (ly > 0.4 && c[5] < 1.5) p.stuckSince ||= now; else p.stuckSince = 0;
    if (p.stuckSince && now - p.stuckSince > 5000 && now - p.lastRecover > 9000) {
      p.lastRecover = now; p.stuckSince = 0; p.pur = null;
      snap(`r${roundNow?.n}-stuck-${p.tag}`, [p], true);
      void tap(p, '[data-act=recover]', 'stuck for 5 s');
      return;
    }
  }
  await p.thumbs.set(ly, rx, ry);
  // A thumb that is down and moving while the phone's own stick says it has no touch: the touch began on something
  // else. Noted, and after three seconds answered as a person would: lift and press again.
  if (racing && p.mode !== 'probe' && now - (p.deadCheck ?? 0) > 1500) {
    p.deadCheck = now;
    const st = await p.page.evaluate(() => window.__jjController.inspect().sticks).catch(() => null);
    if (st && (!st.drive.touch || !st.action.touch)) {
      p.dead = (p.dead ?? 0) + 1;
      if (p.dead === 1) { note('dead-thumbs', { phone: p.tag, size: `${p.w}x${p.h}`, sticks: st, sinceGo: r2(at() - (roundNow?.t.go ?? at())) }); snap(`r${roundNow?.n}-dead-thumbs-${p.tag}`, [p], true); }
      if (p.dead >= 3) { note('dead-thumbs-lifted', { phone: p.tag, sinceGo: r2(at() - (roundNow?.t.go ?? at())) }); p.dead = 0; await p.thumbs.lift(); return; }
    } else p.dead = 0;
  }
  if (racing && now - (driveRows.get(p.tag) ?? 0) > 200) {
    driveRows.set(p.tag, now);
    let near = null;
    for (const f of road?.features ?? []) { const d = Math.hypot(f.x - c[1], f.z - c[2]); if (d < 70 && (!near || d < near[1])) near = [f.kind, Math.round(d)]; }
    record('drive.jsonl', { t: at(), r: roundNow?.n, p: p.tag, mode: p.mode, thumb: [r2(ly), r2(rx)], sim: [r2(c[11]), r2(c[12]), r2(c[13])], v: r2(c[5]), off: r2(p.pur?.off), lat: r2(c[7]), auto: c[10], near });
  }
}

/** Runs on the TV page: the cars' poses as fast as the test surface gives them, and each fact once. */
function watch() {
  const ev = (window.__ev = { last: { tick: 0, cars: [], cd: null }, facts: [], phase: null, go: false, guides: new Set() });
  const seen = new WeakSet();
  void (async () => {
    for (;;) {
      try {
        const o = await window.__jjTest.observe();
        const s = await window.__jjTest.status();
        ev.last = { tick: o.tick, cd: s.countdownMs, pause: s.pauseMask, cars: o.cars.map((c) => [c.car, c.position[0], c.position[2], c.position[1], c.headingDeg, c.speed, c.upY, c.progress?.lateralM ?? null, c.progress?.distanceM ?? null, c.progress?.fraction ?? null, c.autopilot ? 1 : 0, c.input?.steer ?? null, c.input?.throttle ?? null, c.input?.brake ?? null]) };
      } catch { /* between maps */ }
      await new Promise((r) => setTimeout(r, 20));
    }
  })();
  setInterval(() => {
    const v = window.__jjRoom?.view();
    if (!v) return;
    if (v.phase !== ev.phase) { ev.phase = v.phase; ev.go = false; ev.facts.push({ kind: `phase:${v.phase}`, round: v.round, mode: v.mode, laps: v.laps }); }
    if (v.phase === 'Running' && !ev.go && ev.last.cd === 0 && ev.last.pause === 0) { ev.go = true; ev.facts.push({ kind: 'go', round: v.round }); }
    for (const e of window.__jjRoom.events()) {
      if (seen.has(e)) continue;
      seen.add(e);
      const [name] = Object.keys(e.event);
      ev.facts.push({ kind: name, ...e.event[name] });
    }
    const up = new Set();
    const follow = window.__jjRender?.follow?.() ?? [];
    for (const g of window.__jjRender?.guides?.() ?? []) {
      const key = `${g.tile}:${g.kind}`;
      up.add(key);
      if (!ev.guides.has(key)) ev.facts.push({ kind: `guide:${g.kind}`, tile: g.tile, car: follow[g.tile - 1] ?? null, says: g.text });
    }
    ev.guides = up;
  }, 80);
  ev.take = () => {
    const v = window.__jjRoom.view();
    return { ...ev.last, phase: v.phase, round: v.round, mode: v.mode, go: ev.go, seats: v.seats, between: v.between ?? null, hasResults: !!v.results, facts: ev.facts.splice(0) };
  };
}

const ours = (...cars) => phones.filter((p) => p.joined && p.car !== null && cars.includes(p.car));
function onFact(f) {
  const { kind } = f;
  summary.tally[kind] = (summary.tally[kind] ?? 0) + 1;
  const r = roundNow?.n ?? 0;
  if (kind.startsWith('phase:')) {
    note(kind, f);
    snap(`r${r}-${kind.slice(6)}`);
    if (kind === 'phase:Countdown') for (const ms of [1500, 3500]) later(ms, `r${r}-countdown+${ms / 1000}s`);
    if (kind === 'phase:Intermission') for (const s of [2, 6, 11, 16, 22, 28, 34, 40]) later(s * 1000, `r${r}-after+${s}s`);
    return;
  }
  if (kind === 'go') { note('go', f); snap(`r${r}-go`); later(1500, `r${r}-go+1.5s`); later(5000, `r${r}-go+5s`); return; }
  const who = f.seat !== undefined && f.seat !== null ? phones.filter((p) => p.seat === f.seat) : ours(f.car, f.by, f.victim, f.attacker, f.other);
  note(kind, { ...f, ours: who.map((p) => p.tag).join('') });
  const each = { ItemHit: 4, ItemShielded: 2, ItemUsed: 4, MissedGate: 2, BackOnCourse: 2, Takedown: 3, Wrecked: 2, FinalLap: 2, PlaceChanged: 4, IdleCue: 2, StartLaunch: 4, 'guide:fork': 3, 'guide:gate': 2, Finished: 6, Respawned: 2, Reset: 2 };
  const n = each[kind] ?? (kind.startsWith('guide:') ? 2 : /Landed|Collision|Contact|Input|Tick/.test(kind) ? 0 : 1);
  if (who.length && n && take(`${kind}${kind === 'ItemHit' || kind === 'ItemUsed' ? `:${f.item}` : ''}`, kind === 'ItemHit' || kind === 'ItemUsed' ? 1 : n)) {
    snap(`r${r}-${kind}${f.item ? `-${f.item}` : ''}`, who, true);
    if (/ItemHit|MissedGate|Takedown|PlaceChanged|guide:/.test(kind)) later(1200, `r${r}-${kind}+1.2s`, who, true);
  }
}

async function pump() {
  let lastSeats = 0;
  while (!done) {
    const t = performance.now();
    let st = null;
    try { st = await host.evaluate(() => window.__ev.take()); } catch { await sleep(60); continue; }
    S = { ...st, cars: new Map(st.cars.map((c) => [c[0], c])) };
    if (t - lastSeats > 500) {
      lastSeats = t;
      for (const p of phones) {
        if (!p.joined || p.seat === null) continue;
        const s = st.seats.find((x) => x.seat === p.seat);
        if (s && (p.car !== s.car || p.number !== s.number || p.shown !== s.name)) { Object.assign(p, { car: s.car, number: s.number ?? null, shown: s.name }); note('seated', { phone: p.tag, seat: s.seat, car: s.car, number: s.number ?? null, name: s.name }); }
      }
    }
    for (const f of st.facts) try { onFact(f); } catch (e) { note('fact-failed', { why: String(e.message).slice(0, 120) }); }
    await Promise.all(phones.map((p) => steer(p, t).catch(() => {})));
    await sleep(Math.max(0, 28 - (performance.now() - t)));
  }
}
const when = async (what, fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(100); }
  note('gave-up-waiting', { what, s: ms / 1000 });
  snap(`gave-up-${what}`);
  return false;
};

/** One round from wherever the room is to `afterS` seconds of its results. `scene(t0)` is what the people do in it. */
async function playRound(n, kind, scene, afterS) {
  roundNow = { n, kind, t: {} };
  summary.rounds.push(roundNow);
  for (const p of phones) Object.assign(p, { pur: null, held: null, flick: null, stuckSince: 0 });
  if (!(await when(`r${n}-countdown`, () => S.phase === 'Countdown' || S.phase === 'Running', 240_000))) return false;
  roundNow.t.countdown = at();
  await sleep(400);
  roundNow.track = await readRoad();
  note('track', { round: n, ...roundNow.track });
  if (!(await when(`r${n}-go`, () => S.phase === 'Running' && S.go, 120_000))) return false;
  roundNow.t.go = at();
  roundNow.view = { mode: S.mode, round: S.round };
  const ticker = setInterval(() => snap(`r${n}-t+${Math.round(at() - roundNow.t.go)}s`), kind === 'derby' ? 14_000 : 24_000);
  const people = scene(Date.now()).catch((e) => note('scene-failed', { round: n, why: String(e.stack ?? e).slice(0, 300) }));
  const over = await when(`r${n}-results`, () => S.phase === 'Intermission' || S.phase === 'Lobby', 600_000);
  clearInterval(ticker);
  roundNow.t.results = at();
  roundNow.raceSeconds = r2(roundNow.t.results - roundNow.t.go);
  await people;
  const fin = await host.evaluate(() => { const v = window.__jjRoom.view(); return { results: v.results ?? null, bots: v.botResults ?? null, between: v.between ?? null, seats: v.seats.map((s) => ({ seat: s.seat, name: s.name, number: s.number ?? null, car: s.car, position: s.position, finished: s.finished, laps: s.laps, points: s.points ?? null, connected: s.connected ?? null })) }; });
  Object.assign(roundNow, fin);
  for (const p of phones) roundNow[`phone:${p.tag}`] = p.page.isClosed() ? null : await p.page.evaluate(() => { const i = window.__jjController.inspect(); return { results: i.results, finish: i.finish, hud: i.hud, takedowns: i.takedowns }; }).catch(() => null);
  save();
  await sleep(afterS * 1000);
  return over;
}

// ---- the evening ---------------------------------------------------------------------------------------------------------
let failed = null;
try {
  await host.goto(`${base}host?room&test=live&seed=${SEED}${process.env.JJ_EVENING_HOST_QUERY ?? ''}`);
  await host.waitForFunction(() => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', undefined, { timeout: 120_000 });
  await host.evaluate(watch);
  void pump();
  await sleep(1500);
  snap('lobby-empty', [], true);
  await host.getByRole('button', { name: 'Host menu', exact: true }).click();
  await sleep(400);
  snap('host-menu', [], true);
  await host.getByRole('button', { name: 'Bots', exact: true }).click();
  for (let n = 1; n <= BOTS; n++) {
    await host.getByRole('button', { name: 'Add a bot', exact: true }).click();
    await host.waitForFunction((n) => window.__jjRoom.view().botList?.length === n, n, { timeout: 20_000 });
  }
  snap('host-menu-bots', [], true);
  await host.getByRole('button', { name: 'Back', exact: true }).click();
  await host.getByRole('button', { name: 'Close', exact: true }).click();

  const A = await newPhone('A', 915, 412, { lifts: true, fires: true, fork: true, reactionMs: 120, throttle: 1 });
  const B = await newPhone('B', 412, 915, { lifts: false, fires: true, reactionMs: 220, throttle: 1 });
  const C = await newPhone('C', 375, 667, { lifts: false, fires: false, reactionMs: 220, throttle: 0.55 });
  const D = await newPhone('D', 667, 375, { lifts: true, fires: true, reactionMs: 140, throttle: 1 });
  await joinRoom(A, 'code');
  await joinRoom(B, 'code', { tutorial: 'leave' });
  snap('lobby-two');
  await joinRoom(C, 'link');
  await joinRoom(D, 'link');
  await sleep(800);
  snap('lobby-four');
  // Ready: the button where it shows; the upright newcomer taps the yellow line, which is a button since br-654o.4.
  for (const p of [A, C, D, B]) {
    const line = p.page.getByText(/Tap Ready/i).first();
    const ok = (p === B && (await tap(p, line, 'the yellow Ready line'))) || (await tap(p, '[data-act=ready]', 'Ready'));
    if (!ok) await tap(p, line, 'the yellow Ready line');
    await sleep(500);
    snap(`ready-${p.tag}`, [p], p === B);
  }

  // Round 1: a race.
  A.mode = 'preload'; B.mode = 'rest'; D.mode = 'rest'; C.mode = 'off';
  const race = (list) => { for (const p of list) { p.mode = 'race'; p.pur = null; } };
  await playRound(1, 'race', async (t0) => {
    race([A, B]);
    D.mode = 'probe'; // a sideways phone, thumbs down since before GO: the right thumb alone to the rim
    await sleep(1500);
    race([C, D]); // C is a late thumb
    await sleep(38_000);
    // C leaves the road on purpose: the stick held over for four seconds, then back to the road.
    C.mode = 'wide'; C.wide = 1; note('excursion', { phone: 'C' });
    later(2500, 'r1-C-off-road', [C], true);
    await sleep(7000);
    race([C]);
    later(1500, 'r1-C-after-off-road', [C], true);
    // And the wrong way for twelve seconds a little later (going nowhere gets you put back).
    await sleep(25_000);
    if (S.phase === 'Running') { C.mode = 'wide'; C.wide = -1; later(6000, 'r1-C-circling', [C], true); await sleep(13_000); later(500, 'r1-C-after-circling', [C], true); race([C]); }
    void t0;
  }, 3);
  // Between rounds 1 and 2: thumbs off; A and D vote; A turns Driving help Off; nobody taps Ready.
  for (const p of phones) p.mode = 'off';
  if (ROUNDS >= 2) {
    await when('vote-open', () => S.between?.voteOpen || S.phase !== 'Intermission', 40_000);
    await sleep(600);
    await tap(A, '[data-vote=new]', 'vote New track');
    await tap(D, '[data-vote=new]', 'vote New track');
    snap('r1-voted', [A, D], true);
    await sleep(800);
    if (await tap(A, '[data-act=settings]', 'Settings')) {
      await sleep(500);
      snap('r1-A-settings', [A], false);
      await tap(A, '[data-set=assist][data-v=off]', 'Driving help Off');
      await sleep(300);
      snap('r1-A-settings-help-off', [A], false);
      if (!(await tap(A, '[data-act=save]', 'save settings'))) await tap(A, '[data-act=back]', 'close settings');
      await sleep(400);
      snap('r1-A-settings-closed', [A], false);
    }
    A.style = { ...A.style, fork: false };
    note('assist', { A: await A.page.evaluate(() => window.__jjController.inspect().assist) });

    // Round 2: B is not touched; C leaves and comes back; E walks in; the host picks Derby for the next round.
    A.mode = 'rest'; D.mode = 'rest'; C.mode = 'rest'; C.style = { ...C.style, throttle: 1 };
    let E = null;
    await playRound(2, 'race', async () => {
      race([A, C, D]);
      await sleep(22_000);
      // C is gone without a word: the tab closed mid-race (ev3 of 16 Dec used the Leave button instead: a new seat,
      // "Jules #12", no points carried).
      C.mode = 'off';
      await sleep(300);
      await C.thumbs.lift();
      await C.page.goto('about:blank');
      C.joined = false;
      note('gone', { phone: 'C', seat: C.seat });
      later(1500, 'r2-C-gone+1.5s', [], true);
      later(6000, 'r2-C-gone+6s', [], true);
      await sleep(9000);
      E = await newPhone('E', 390, 844, { lifts: false, fires: true, reactionMs: 220, throttle: 1 });
      await joinRoom(E, 'link', { tutorial: 'leave' });
      later(1500, 'r2-E-in+1.5s', [E], true);
      later(4000, 'r2-E-in+4s', [E], true);
      await sleep(2500);
      race([E]);
      await sleep(8000);
      // C scans the code again.
      await joinRoom(C, 'link');
      later(1500, 'r2-C-back+1.5s', [C], true);
      race([C]);
    }, 5);
    for (const p of phones) p.mode = 'off';
    // The host picks Derby for the next round on the TV's results screen (mid-race the TV offers Pause, not the menu).
    if (ROUNDS >= 3) {
      const derby = host.locator('[data-screen=results]').getByRole('button', { name: 'Derby', exact: true }).first();
      await derby.click({ timeout: 8000 }).then(() => note('host-picked-derby', {}), (e) => note('derby-pick-failed', { why: String(e.message).split('\n')[0] }));
      await sleep(500);
      snap('r2-derby-picked', [], true);
    }

    // Round 3: the derby, after a wait nobody touches.
    if (ROUNDS >= 3) {
      const all = phones.filter((p) => p.joined);
      await sleep(9000); // the thumbs go back on the glass part way through the wait, as they did after round 1
      for (const p of all) p.mode = 'rest';
      await playRound(3, 'derby', async () => {
        for (const p of all) p.mode = 'derby';
        await sleep(18_000);
        const F = await newPhone('F', 844, 390, { fires: true, reactionMs: 200 });
        await joinRoom(F, 'link', { typed: A.shown ?? A.name, tutorial: 'leave' });
        later(1500, 'r3-F-in+1.5s', [F], true);
        await sleep(2500);
        F.mode = 'derby';
      }, 24);
    }
  }
  await sleep(2000);
} catch (e) {
  failed = e;
  summary.error = String(e?.stack ?? e).slice(0, 1200);
  snap('failed');
}
done = true;
await shots;
for (const p of phones) await p.thumbs.lift().catch(() => {});
summary.badResponses = Object.fromEntries(badUrls);
save();
await browser.close();
await server?.close();
console.log(failed ? `evening-capture: FAIL ${String(failed?.message ?? failed).split('\n')[0]}` : `evening-capture: PASS, ${seq} stills in ${OUT}`);
process.exit(failed ? 1 : 0);
