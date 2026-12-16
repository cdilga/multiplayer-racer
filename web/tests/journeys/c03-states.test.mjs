// P1-C03: every §11 controller state, drawn from the URL-fragment opener (`#state=…`, R90) with no network, with its
// wording and its next action. The causes that lead to each state on a live room are `c03-resume.test.mjs`.
//   node --test web/tests/journeys/c03-states.test.mjs
// Wording follows R112 (room, never game). `JJ_CAPTURE_DIR` saves every state at three phone sizes for the self-review.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { build, serve } from '../../landing/tests/lib/site.mjs';
import { chromiumArgs } from './lib/chromium.mjs';

const BASE = '/p/c03states/';
const CAPTURE = process.env.JJ_CAPTURE_DIR;
let browser;
let server;

before(async () => {
  server = await serve(build('./', 'c03states'), BASE, { JJ_STUN_URLS: '' });
  browser = await chromium.launch({ args: chromiumArgs });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

/** state: [fragment, wording that must show, the next action's button (or null), words that must NOT appear] */
const STATES = {
  finding: ['finding', /Finding room ABCD/i, 'Cancel'],
  'no-such-room': ['no-such-room', /No room with code ABCD/i, 'Edit the code'],
  'room-ended': ['room-ended', /That room has ended/i, 'Join another room'],
  'preview-expired': ['preview-expired', /This test build has expired/i, 'Open the preview index'],
  connecting: ['connecting', /Connecting/i, null],
  'finding-relay': ['finding-relay', /Finding a relay/i, null],
  'no-route': ['no-route', /Can[’']t reach the host from this network/i, 'Retry'],
  'ready-to-join': ['ready-to-join&name=Davo', /You[’']re in ABCD/i, 'Join the race'],
  joining: ['joining', /Joining/i, null],
  reconnecting: ['reconnecting&seat=12', /Reconnecting as #12/i, null],
  'host-gone': ['host-gone', /The host seems to have gone/i, 'Enter a new code'],
  'host-paused': ['host-paused&seat=12', /Paused by the host/i, null],
  'another-tab': ['another-tab', /Playing in another tab/i, 'Use this one'],
  'update-needed': ['update-needed', /Updating/i, null],
  playing: ['playing&seat=12', /#12/i, 'Ready'],
};
const SIZES = { 'phone-landscape-844x390': [844, 390], 'phone-portrait-390x844': [390, 844], 'phone-small-375x667': [375, 667], 'phone-short-640x300': [640, 300] };

async function open(state, [width, height]) {
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await page.goto(`${server.origin}${BASE}j/ABCD#state=${STATES[state]?.[0] ?? state}`);
  await page.waitForFunction(() => document.documentElement.dataset.jjController === 'ready', undefined, { timeout: 30_000 });
  await page.waitForTimeout(200);
  return { page, errors };
}

for (const [state, [, wording, action]] of Object.entries(STATES)) {
  test(`§11 ${state}: its wording${action ? ` and its action "${action}"` : ''}, never "game", nothing off the edge`, { timeout: 60_000 }, async () => {
    for (const [label, size] of Object.entries(SIZES)) {
      const { page, errors } = await open(state, size);
      const text = await page.evaluate(() => document.body.textContent);
      assert.match(text, wording, `${state}: ${label}`);
      assert.doesNotMatch(text, /\bgame\b/i, `${state}: R112 says room, never game`);
      if (action) assert.ok((await page.getByRole('button', { name: action }).count()) >= 1, `${state}: has "${action}"`);
      if (action) {
        // Short screens (a phone with its browser bars showing): the action is reachable, by scrolling the card if it must.
        const b = page.getByRole('button', { name: action }).first();
        await b.scrollIntoViewIfNeeded();
        const r = await b.boundingBox();
        assert.ok(r && r.y >= 0 && r.y + r.height <= size[1] + 1 && r.x >= 0 && r.x + r.width <= size[0] + 1, `${state} ${label}: "${action}" is off the screen (${JSON.stringify(r)})`);
      }
      const fit = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, vover: document.documentElement.scrollHeight - innerHeight }));
      assert.ok(fit.over <= 1 && fit.vover <= 1, `${state} ${label}: the page scrolls (${JSON.stringify(fit)})`);
      assert.deepEqual(errors, [], `${state}: no errors or failed requests`);
      if (CAPTURE) {
        const { mkdirSync } = await import('node:fs');
        mkdirSync(CAPTURE, { recursive: true });
        await page.screenshot({ path: `${CAPTURE}/c03-state-${state}-${label}.png` });
      }
      await page.context().close();
    }
  });
}

test('the next actions do what they say', { timeout: 60_000 }, async () => {
  // Try another code / Enter a new code / Join another room go back to the landing page (the join card there).
  for (const [state, button] of [['no-such-room', 'Edit the code'], ['host-gone', 'Enter a new code'], ['room-ended', 'Join another room']]) {
    const { page } = await open(state, SIZES['phone-landscape-844x390']);
    await page.getByRole('button', { name: button }).click();
    await page.waitForURL(`${server.origin}${BASE}`);
    await page.context().close();
  }
  // Scan again goes back to the landing page already scanning (its scanner opens by itself).
  {
    const { page } = await open('no-such-room', SIZES['phone-landscape-844x390']);
    await page.getByRole('button', { name: 'Scan again' }).click();
    await page.waitForURL(`${server.origin}${BASE}?scan=1`);
    await page.context().close();
  }
  // Use this one takes the seat back in this tab (it starts connecting).
  const { page } = await open('another-tab', SIZES['phone-landscape-844x390']);
  await page.getByRole('button', { name: 'Use this one' }).click();
  await page.waitForFunction(() => window.__jjController.inspect().phase !== 'another-tab', undefined, { timeout: 10_000 });
  await page.context().close();
});

test('host paused is a card with the wording for each reason, and no fresh touch reaches a stick while the host is away', { timeout: 60_000 }, async () => {
  // Council review 2026-11-15: every PauseReason the HUD carries has its card, not only a hidden host tab.
  // Council round 3 (finding 9): the card lies OVER the driving screen (the sticks stay in the page, so a thumb held through
  // the pause keeps its stick), and it takes every fresh touch. A Fault ends the race, so it replaces the screen.
  for (const [pause, title, over] of [['Host', 'Paused by the host', true], ['HostHidden', 'Paused by the host', true], ['RenderLost', 'The TV is getting its picture back', true], ['Fault', 'The TV hit a snag', false]]) {
    const { page } = await open(`host-paused&round=racing&pause=${pause}`, SIZES['phone-landscape-844x390']);
    const r = await page.evaluate(() => {
      const card = document.querySelector('[data-state=host-paused]');
      const zones = [...document.querySelectorAll('.zone')];
      // What a fresh thumb would land on at each stick's centre and on the tools.
      const hits = [...zones, ...document.querySelectorAll('[data-act=recover], [data-act=settings]')].map((z) => {
        const b = z.getBoundingClientRect();
        return card?.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) ?? false;
      });
      return { title: card?.querySelector('h1')?.textContent, over: card?.dataset.overlay === 'paused', zones: zones.length, covered: hits.every(Boolean) };
    });
    assert.equal(r.title, title, pause);
    assert.equal(r.over, over, `${pause}: ${over ? 'a card over the driving screen' : 'a card in place of it'}`);
    assert.equal(r.zones > 0, over, `${pause}: the sticks ${over ? 'stay in the page' : 'are gone'}`);
    assert.ok(r.covered, `${pause}: no fresh touch reaches a stick or a tool (${JSON.stringify(r)})`);
    await page.context().close();
  }
});

// br-654o.5: between rounds the vote panel lies over the stick zones on the smaller phones. It took every touch, so a
// thumb put back on its stick while the vote was up never reached the stick: held through the countdown, the car sat
// dead after GO until the thumb was lifted and pressed again (a whole evening on v02-ea3b1cf7: 12 s on a 667x375 phone,
// 15 s and the idle cue on a 375x667 one). Only the panel's buttons take a touch now.
test('between rounds a thumb put down on the vote panel over a stick starts that stick; the vote buttons still vote', { timeout: 90_000 }, async () => {
  for (const [label, size] of Object.entries({ 'phone-small-375x667': [375, 667], 'phone-sideways-667x375': [667, 375], 'phone-sideways-915x412': [915, 412], 'phone-portrait-390x844': [390, 844], 'phone-portrait-412x915': [412, 915] })) {
    const { page, errors } = await open('playing&seat=3&round=results&vote=1', size);
    await page.waitForFunction(() => document.querySelectorAll('[data-vote-panel] [data-vote]').length === 3, undefined, { timeout: 10_000 });
    // A thumb goes back to the middle of its stick: no vote button is there on any phone, and sideways no button
    // touches a stick's base at all (in a row they lay on both sticks of a 667x375 phone: the thumb voted instead).
    const onSticks = await page.evaluate(() => {
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const buttons = [...document.querySelectorAll('[data-vote-panel] button')].map((b) => ({ name: b.dataset.vote, r: b.getBoundingClientRect() }));
      return [...document.querySelectorAll('.zone .base')].map((base) => {
        const r = base.getBoundingClientRect();
        const mid = { left: r.left + r.width / 2 - 1, right: r.left + r.width / 2 + 1, top: r.top + r.height / 2 - 1, bottom: r.top + r.height / 2 + 1 };
        return { stick: base.closest('.zone').classList.contains('drive') ? 'drive' : 'steer', overMiddle: buttons.filter((b) => hit(b.r, mid)).map((b) => b.name), overBase: buttons.filter((b) => hit(b.r, r)).map((b) => b.name) };
      });
    });
    assert.equal(onSticks.length, 2, `${label}: both sticks are drawn under the vote`);
    for (const s of onSticks) {
      assert.deepEqual(s.overMiddle, [], `${label}: a vote button lies on the middle of the ${s.stick} stick`);
      if (size[0] > size[1]) assert.deepEqual(s.overBase, [], `${label}: a vote button lies on the ${s.stick} stick`);
    }
    // A point of each stick zone that the panel covers and no button does (none on a phone big enough to keep them apart).
    const spots = await page.evaluate(() => {
      const panel = document.querySelector('[data-vote-panel]');
      const out = {};
      for (const [name, sel] of [['drive', '.zone.drive'], ['action', '.zone.action']]) {
        const z = document.querySelector(sel).getBoundingClientRect();
        for (let y = z.top + 6; y < z.bottom - 6 && !out[name]; y += 6) {
          for (let x = z.left + 6; x < z.right - 6; x += 6) {
            const stack = document.elementsFromPoint(x, y);
            const p = panel.getBoundingClientRect();
            const inPanel = x > p.left + 4 && x < p.right - 4 && y > p.top + 4 && y < p.bottom - 4;
            if (inPanel && !stack.some((e) => e.closest('button'))) { out[name] = { x, y }; break; }
          }
        }
      }
      return out;
    });
    // Upright the panel still lies over part of both zones; sideways, stacked, it stands between them.
    if (size[0] < size[1]) assert.ok(spots.drive || spots.action, `${label}: the vote panel covers part of a stick zone here (the case this test is for): ${JSON.stringify(spots)}`);
    const cdp = await page.context().newCDPSession(page);
    for (const [name, at] of Object.entries(spots)) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: Math.round(at.x), y: Math.round(at.y), id: 0 }] });
      await page.waitForTimeout(80);
      const touched = await page.evaluate((n) => window.__jjController.inspect().sticks[n].touch, name);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      assert.equal(touched, true, `${label}: a thumb on the vote panel over the ${name} stick (${JSON.stringify(at)}) reaches the stick`);
    }
    await page.locator('[data-vote-panel] [data-vote=new]').tap();
    await page.waitForFunction(() => document.querySelector('[data-vote=new]')?.getAttribute('aria-pressed') === 'true', undefined, { timeout: 5_000 });
    assert.deepEqual(errors, [], `${label}: no errors or failed requests`);
    await page.context().close();
  }
});

// br-654o.5: the line an idle player has to read ("Still there? Steer to keep your car: 9") was one unbroken 440 px line
// on an upright phone: its first and last words were off the screen (seen on a 412x915 phone left on the couch).
test('the idle cue is whole on an upright phone', { timeout: 60_000 }, async () => {
  for (const [label, size] of Object.entries({ 'phone-small-375x667': [375, 667], 'phone-portrait-390x844': [390, 844], 'phone-portrait-412x915': [412, 915], 'phone-landscape-667x375': [667, 375] })) {
    const { page, errors } = await open('playing&seat=2&round=racing&idle=1', size);
    await page.waitForFunction(() => /Still there/.test(document.querySelector('[data-round-banner]')?.textContent ?? ''), undefined, { timeout: 10_000 });
    const box = await page.evaluate(() => {
      const b = document.querySelector('[data-round-banner]');
      const range = document.createRange();
      range.selectNodeContents(b);
      const t = range.getBoundingClientRect();
      const r = b.getBoundingClientRect();
      return { text: b.textContent, words: [t.left, t.right], banner: [r.left, r.right], view: innerWidth };
    });
    assert.ok(box.words[0] >= 0 && box.words[1] <= box.view && box.banner[0] >= 0 && box.banner[1] <= box.view, `${label}: the idle cue is cut by the screen: ${JSON.stringify(box)}`);
    assert.match(box.text, /Steer to keep your car/, `${label}`);
    assert.deepEqual(errors, [], `${label}: no errors or failed requests`);
    await page.context().close();
  }
});

const PHONES = { 'phone-small-375x667': [375, 667], 'phone-portrait-412x915': [412, 915], 'phone-landscape-667x375': [667, 375], 'phone-landscape-915x412': [915, 412] };
/** Whether every word of `selector` is inside the screen and inside its own box (nothing cut, nothing clipped). */
const wholeWords = (page, selector) => page.evaluate((selector) => {
  const e = document.querySelector(selector);
  if (!e || e.hidden) return null;
  const range = document.createRange();
  range.selectNodeContents(e);
  const t = range.getBoundingClientRect();
  return { text: e.textContent, whole: t.left >= 0 && t.right <= innerWidth + 0.5 && t.top >= 0 && t.bottom <= innerHeight + 0.5 && e.scrollWidth <= e.clientWidth + 1, words: [Math.round(t.left), Math.round(t.right)], view: innerWidth };
}, selector);

// br-654o.2.14: bots are home and no player is. The phone used to count "Race ends in N s" from the first bot and most
// first-evening players read OUT OF TIME; now no clock runs until a player finishes, and the phone says so.
test('with bots home and no player, the phone says no clock is running, whole on every phone', { timeout: 90_000 }, async () => {
  for (const [label, size] of Object.entries(PHONES)) {
    const { page, errors } = await open('playing&seat=2&round=racing&waits=1', size);
    await page.waitForFunction(() => document.querySelector('[data-hud=gap]')?.hasAttribute('data-waits'), undefined, { timeout: 10_000 });
    const line = await wholeWords(page, '[data-hud=gap]');
    // Sideways under 800 px wide the strip has the tools beside this line: the short form.
    assert.equal(line.text, size[0] > size[1] && size[0] < 800 ? 'No clock yet' : 'No clock until a player finishes', label);
    assert.ok(line.whole, `${label}: the line is cut: ${JSON.stringify(line)}`);
    // It lies over nothing: every tool beside or under it is whole on the screen and clear of the words (the first
    // wording ran under the Identify button on a 667x375 phone and pushed Leave off the strip).
    const tools = await page.evaluate(() => {
      const g = document.querySelector('[data-hud=gap]');
      const range = document.createRange();
      range.selectNodeContents(g);
      const t = range.getBoundingClientRect();
      return [...document.querySelectorAll('[data-box=tools] .btn')].filter((b) => !b.hidden && b.offsetWidth > 0).map((b) => {
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { act: b.dataset.act, on: r.left >= 0 && r.right <= innerWidth + 0.5, hit: !!top && (top === b || b.contains(top)), under: r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top };
      });
    });
    assert.ok(tools.length >= 6, `${label}: the tools are there: ${JSON.stringify(tools)}`);
    for (const b of tools) assert.ok(b.on && b.hit && !b.under, `${label}: the ${b.act} button is whole and clear of the line: ${JSON.stringify(b)}`);
    assert.equal(await page.evaluate(() => document.querySelector('[data-hud=gap]').hasAttribute('data-ending')), false, `${label}: it is not the countdown's look`);
    if (process.env.JJ_CAPTURE_DIR) await page.screenshot({ path: `${process.env.JJ_CAPTURE_DIR}/phone-no-clock-${label}.png` });
    assert.deepEqual(errors, [], `${label}: no errors or failed requests`);
    await page.context().close();
    // Once a player is home the same line counts down, as before.
    const counting = await open('playing&seat=2&round=racing&ends=62', size);
    await counting.page.waitForFunction(() => document.querySelector('[data-hud=gap]')?.hasAttribute('data-ending'), undefined, { timeout: 10_000 });
    assert.match((await wholeWords(counting.page, '[data-hud=gap]')).text, /^Race ends in 6\d s$/, label);
    await counting.page.context().close();
  }
});

// br-654o.2.13: a phone nobody touched. Its car came home on the host's autopilot ahead of a player who drove, took 23
// points and an award (the evening of 16 Dec 2026). Now it scores nothing, and its own card says why and what to do,
// across the line and on the results, in place of a cheer or OUT OF TIME.
test('a phone nobody touched is told the autopilot drove and what to do, across the line and on the results', { timeout: 120_000 }, async () => {
  const card = (page) => page.evaluate(() => {
    const c = document.querySelector('[data-end-card]');
    const say = (k) => { const e = c?.querySelector(`[data-ec="${k}"]`); return e && !e.hidden ? e.textContent : ''; };
    const r = c?.getBoundingClientRect();
    return c && { state: c.dataset.state, auto: c.hasAttribute('data-autopilot'), head: say('head'), place: say('place'), time: say('time'), points: say('points'), award: say('award'), detail: say('award-detail'),
      inside: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5,
      cut: [...c.querySelectorAll('[data-ec]')].filter((e) => !e.hidden && e.scrollWidth > e.clientWidth + 1).map((e) => e.dataset.ec) };
  });
  for (const [label, size] of Object.entries(PHONES)) {
    // Across the line: the place and the time as the TV tile says them, under what happened.
    const fin = await open('playing&seat=2&round=racing&lap=4&place=4&autopilot=1', size);
    await fin.page.waitForFunction(() => document.querySelector('[data-end-card][data-state=finished]'), undefined, { timeout: 10_000 });
    const f = await card(fin.page);
    assert.deepEqual([f.auto, f.head, f.place, f.time], [true, 'Autopilot drove this one', '4th', '3:24.6'], `${label}: ${JSON.stringify(f)}`);
    assert.deepEqual([f.award, f.detail], ['No points this round', 'Push a stick to take over'], `${label}: why, and what to do`);
    assert.ok(f.inside && f.cut.length === 0, `${label}: the finish card is whole: ${JSON.stringify(f)}`);
    if (process.env.JJ_CAPTURE_DIR) await fin.page.screenshot({ path: `${process.env.JJ_CAPTURE_DIR}/phone-autopilot-finished-${label}.png` });
    assert.deepEqual(fin.errors, [], label);
    await fin.page.context().close();
    // The results: no points row, no award; the same words.
    const res = await open('playing&seat=2&round=results&place=4&autopilot=1', size);
    await res.page.waitForFunction(() => document.querySelector('[data-end-card][data-state=results]'), undefined, { timeout: 10_000 });
    const r = await card(res.page);
    assert.deepEqual([r.auto, r.head, r.place, r.points], [true, 'Autopilot drove this one', '4th', ''], `${label}: ${JSON.stringify(r)}`);
    assert.deepEqual([r.award, r.detail], ['No points this round', 'Push a stick to take over'], label);
    assert.ok(r.inside && r.cut.length === 0, `${label}: the results card is whole: ${JSON.stringify(r)}`);
    if (process.env.JJ_CAPTURE_DIR) await res.page.screenshot({ path: `${process.env.JJ_CAPTURE_DIR}/phone-autopilot-results-${label}.png` });
    assert.deepEqual(res.errors, [], label);
    await res.page.context().close();
    // A seat that was driven is cheered as before.
    const mine = await open('playing&seat=2&round=results&place=4', size);
    await mine.page.waitForFunction(() => document.querySelector('[data-end-card][data-state=results]'), undefined, { timeout: 10_000 });
    const m = await card(mine.page);
    assert.deepEqual([m.auto, m.head, m.points, m.award], [false, 'Top player!', '+30', 'Biggest air'], `${label}: ${JSON.stringify(m)}`);
    await mine.page.context().close();
  }
});

