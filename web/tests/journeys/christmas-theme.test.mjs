// br-jfcl AC2/AC3: the Christmas theme on the real pages. Under automation every page stays plain unless asked; with
// `?theme=christmas` the landing, the host's screens (TV 1920x1080 and a 1366x768 laptop) and the phone controller
// (412x915 portrait, 915x412 landscape) wear it with 0 page errors, and every control sits exactly where it sat without
// it (the theme is presentation only). A real join carries the choice from the Join page to the controller (tab memory).
//   node --test web/tests/journeys/christmas-theme.test.mjs     (JJ_CAPTURE_DIR=<dir> saves the self-review stills)
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs, closeContextsAfterEach } from './lib/chromium.mjs';

const BASE = '/p/xmas/';
const CAPTURE = process.env.JJ_CAPTURE_DIR;
const TV = [1920, 1080];
const LAPTOP = [1366, 768];
const PORTRAIT = [412, 915];
const LANDSCAPE = [915, 412];
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'xmas'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
  if (CAPTURE) mkdirSync(CAPTURE, { recursive: true });
});
after(async () => {
  await browser?.close();
  await server?.close();
});
closeContextsAfterEach(() => browser);

const url = (path) => `${server.origin}${BASE}${path}`;
const withTheme = (path) => {
  const [p, hash = ''] = path.split('#');
  return url(`${p}${p.includes('?') ? '&' : '?'}theme=christmas${hash ? `#${hash}` : ''}`);
};
const shot = (page, name) => CAPTURE && page.screenshot({ path: `${CAPTURE}/${name}.png` });

async function open(target, [width, height], phone = false) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(target);
  return { page, errors };
}

/** Every control and touch area a press can land on, as boxes (CSS px): what the theme must leave alone. */
const controls = (page) =>
  page.evaluate(() => {
    const sel = 'button, a[href], input, select, textarea, [role=button], [data-act], [data-box], .base, .knob';
    return [...document.querySelectorAll(sel)]
      .map((e) => ({ e, b: e.getBoundingClientRect() }))
      // The render chip is a readout whose text (build, resolution) changes on its own; it takes no press.
      .filter(({ e, b }) => b.width > 0 && b.height > 0 && !e.closest('.jj-render-chip'))
      .map(({ e, b }) => `${e.tagName.toLowerCase()}.${e.getAttribute('data-act') ?? e.getAttribute('data-box') ?? ''} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 24)}" ${[b.x, b.y, b.width, b.height].map((v) => v.toFixed(1)).join(',')}`);
  });

const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme ?? null);
const themed = (page) => page.waitForFunction(() => document.documentElement.dataset.theme === 'christmas', null, { timeout: 15_000 });

/** Opens `path` plain and themed at `size`, waits for `ready` on both, checks the theme and that no control moved. */
async function pair(path, size, ready, name, { phone = false, settle = 600 } = {}) {
  const plain = await open(url(path), size, phone);
  await ready(plain.page);
  await plain.page.waitForTimeout(settle);
  const festive = await open(withTheme(path), size, phone);
  await ready(festive.page);
  await themed(festive.page);
  await festive.page.waitForTimeout(settle);
  assert.equal(await theme(plain.page), null, `${name}: plain under automation`);
  const [a, b] = [await controls(plain.page), await controls(festive.page)];
  assert.ok(a.length > 0, `${name}: has controls`);
  assert.deepEqual(b, a, `${name}: every control where it was without the theme`);
  await shot(festive.page, `${name}-christmas`);
  if (CAPTURE) await shot(plain.page, `${name}-plain`);
  assert.deepEqual(plain.errors, [], `${name}: plain page errors`);
  assert.deepEqual(festive.errors, [], `${name}: themed page errors`);
  await plain.page.context().close();
  return festive;
}

const landingReady = (page) => page.getByRole('button', { name: 'Join a room' }).waitFor();
const fixtureReady = (page) => page.waitForFunction(() => document.documentElement.dataset.jjHost === 'fixture' && document.querySelector('.jj-round .jj-foot'), null, { timeout: 60_000 });
const stateReady = (page) => page.waitForFunction(() => document.querySelector('#app')?.childElementCount > 0, null, { timeout: 30_000 });

test('landing: plain under automation, themed when asked, nothing a press lands on moves', async () => {
  for (const [w, h] of [PORTRAIT, LANDSCAPE, LAPTOP, TV]) {
    const { page } = await pair('', [w, h], landingReady, `landing-${w}x${h}`, { phone: w < 1000 });
    await page.context().close();
  }
});

test('host screens from fixtures: lobby, Host menu, race HUD and results on the TV and a laptop', async () => {
  for (const size of [TV, LAPTOP]) {
    const tag = `${size[0]}x${size[1]}`;
    for (const spec of ['lobby-8', 'race-8', 'results-32']) {
      const { page } = await pair(`host/?roundfixture=${spec}`, size, fixtureReady, `host-${tag}-${spec}`, { settle: 1500 });
      if (spec === 'lobby-8') {
        await page.getByRole('button', { name: 'Host menu', exact: true }).click();
        await page.locator('.jj-menu:not([hidden])').waitFor();
        await page.waitForTimeout(400);
        await shot(page, `host-${tag}-menu-christmas`);
      }
      await page.context().close();
    }
  }
});

test('phone controller states: join card, lobby and racing, portrait and landscape', async () => {
  for (const size of [PORTRAIT, LANDSCAPE]) {
    const tag = `${size[0]}x${size[1]}`;
    for (const [state, name] of [['ready-to-join', 'join'], ['playing&round=lobby&name=Davo&seat=1', 'lobby'], ['playing&round=racing&lap=2&name=Davo&seat=1', 'race']]) {
      const { page } = await pair(`j/ABCD#state=${state}`, size, stateReady, `phone-${tag}-${name}`, { phone: true });
      await page.context().close();
    }
  }
});

test('a real room: the host keeps the theme, and a phone carries it from the Join page to its controller', async () => {
  const tv = await open(url('host?room&test=live&theme=christmas'), LAPTOP);
  await tv.page.waitForFunction(() => window.__jjNet?.code() && window.__jjRoom?.view()?.phase === 'Lobby', null, { timeout: 90_000 });
  await themed(tv.page);
  const code = await tv.page.evaluate(() => window.__jjNet.code());

  const phone = await open(url('?theme=christmas'), LANDSCAPE, true);
  await themed(phone.page);
  await phone.page.locator('#code').fill(code);
  await phone.page.getByRole('button', { name: 'Join a room' }).click();
  await phone.page.waitForURL((u) => u.pathname.endsWith(`/j/${code}`) && !u.search.includes('theme'));
  await phone.page.waitForFunction(() => window.__jjController?.inspect().phase === 'ready-to-join', null, { timeout: 60_000 });
  assert.equal(await theme(phone.page), 'christmas', 'the controller page, opened with no query, keeps the tab\'s choice');
  await phone.page.locator('#name').fill('Davo');
  await phone.page.getByRole('button', { name: 'Join the race' }).click();
  await phone.page.waitForFunction(() => window.__jjController.inspect().phase === 'playing', null, { timeout: 60_000 });
  const use = phone.page.getByRole('button', { name: 'Use this vehicle' });
  if (await use.isVisible().catch(() => false)) await use.click();
  await phone.page.getByRole('button', { name: /^Ready/ }).waitFor({ timeout: 30_000 });
  await tv.page.waitForFunction(() => window.__jjRoom.view().seats.length === 1, null, { timeout: 30_000 });
  await tv.page.waitForTimeout(500);
  await shot(tv.page, 'live-1366x768-lobby-christmas');
  await shot(phone.page, 'live-915x412-joined-christmas');
  assert.equal(await theme(tv.page), 'christmas');
  assert.deepEqual(tv.errors, [], 'host page errors');
  assert.deepEqual(phone.errors, [], 'phone page errors');
});
