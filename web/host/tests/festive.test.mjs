// br-jfcl AC1: the Christmas theme's rule. On from 1 December to 10 January by the device's local calendar, every year;
// `?theme=` overrides it and the tab remembers the choice; a browser under automation stays plain unless asked.
//   node --test web/host/tests/festive.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { christmas, christmasOn, inChristmasWindow, themeChoice } from '../../shared/src/festive.ts';

const tab = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), map: m };
};
// Local-time dates (the Date constructor with parts is local), so the rule is checked on the device's own calendar.
const at = (y, mo, d, h = 12, mi = 0, s = 0, ms = 0) => new Date(y, mo - 1, d, h, mi, s, ms);
const on = (now, extra = {}) => christmasOn({ now, search: '', store: tab(), automated: false, ...extra });

test('the window: 1 December to 10 January inclusive, every year', () => {
  for (const year of [2026, 2027, 2031]) {
    assert.equal(on(at(year, 11, 30)), false, `30 Nov ${year}`);
    for (const [mo, d] of [[12, 1], [12, 25], [12, 31], [1, 1], [1, 10]]) assert.equal(on(at(year, mo, d)), true, `${d}/${mo}/${year}`);
    assert.equal(on(at(year, 1, 11)), false, `11 Jan ${year}`);
    assert.equal(on(at(year, 6, 15)), false, `mid-year ${year}`);
  }
});

test('local time across midnight: on at 1 Dec 00:00, off at 11 Jan 00:00', () => {
  assert.equal(inChristmasWindow(at(2026, 11, 30, 23, 59, 59, 999)), false);
  assert.equal(inChristmasWindow(at(2026, 12, 1, 0, 0, 0, 0)), true);
  assert.equal(inChristmasWindow(at(2027, 1, 10, 23, 59, 59, 999)), true);
  assert.equal(inChristmasWindow(at(2027, 1, 11, 0, 0, 0, 0)), false);
  // The same instant is 10 Jan in one zone and 11 Jan in another; the rule follows the local calendar it is given.
  const lateTenth = { getMonth: () => 0, getDate: () => 10 };
  const earlyEleventh = { getMonth: () => 0, getDate: () => 11 };
  assert.equal(inChristmasWindow(lateTenth), true);
  assert.equal(inChristmasWindow(earlyEleventh), false);
});

test('query overrides: christmas forces it on, none forces it off, auto uses the date', () => {
  const july = at(2027, 7, 1);
  const xmas = at(2026, 12, 25);
  assert.equal(on(july, { search: '?theme=christmas' }), true);
  assert.equal(on(xmas, { search: '?theme=none' }), false);
  assert.equal(on(july, { search: '?theme=auto' }), false);
  assert.equal(on(xmas, { search: '?theme=auto' }), true);
  // An unknown value is ignored: the date rule decides.
  assert.equal(on(xmas, { search: '?theme=disco' }), true);
  assert.equal(on(july, { search: '?room&theme=christmas&test=live' }), true);
});

test('the tab remembers the choice (Join to Controller, the host across its screens)', () => {
  const store = tab();
  const july = at(2027, 7, 1);
  assert.equal(christmasOn({ now: july, search: '?theme=christmas', store, automated: false }), true);
  assert.equal(store.map.get('jj.theme'), 'christmas');
  assert.equal(christmasOn({ now: july, search: '', store, automated: false }), true, 'the next page, no query');
  assert.equal(christmasOn({ now: at(2026, 12, 25), search: '?theme=none', store, automated: false }), false);
  assert.equal(christmasOn({ now: at(2026, 12, 25), search: '', store, automated: false }), false, 'none is kept too');
  assert.equal(themeChoice('', store), 'none');
});

test('storage that throws or is missing never stops the rule', () => {
  const broken = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceeded'); } };
  assert.equal(christmasOn({ now: at(2026, 12, 25), search: '', store: broken, automated: false }), true);
  assert.equal(christmasOn({ now: at(2027, 7, 1), search: '?theme=christmas', store: broken, automated: false }), true);
  assert.equal(christmasOn({ now: at(2026, 12, 25), search: '', store: null, automated: false }), true);
});

test('automation stays plain in December unless a query or the tab asks', () => {
  const xmas = at(2026, 12, 25);
  assert.equal(christmasOn({ now: xmas, search: '', store: tab(), automated: true }), false);
  assert.equal(christmasOn({ now: xmas, search: '?theme=christmas', store: tab(), automated: true }), true);
  assert.equal(christmasOn({ now: xmas, search: '?theme=auto', store: tab(), automated: true }), true);
  assert.equal(christmasOn({ now: at(2027, 7, 1), search: '?theme=auto', store: tab(), automated: true }), false);
  const store = tab();
  store.setItem('jj.theme', 'christmas');
  assert.equal(christmasOn({ now: at(2027, 7, 1), search: '', store, automated: true }), true, 'the tab asked earlier');
});

test('christmas() loads the styles before it marks <html>, and does nothing while off', async () => {
  const doc = { documentElement: { dataset: {} } };
  const order = [];
  const styles = async () => { order.push(`styles:${doc.documentElement.dataset.theme ?? '-'}`); };
  assert.equal(await christmas({ doc, styles, now: at(2027, 7, 1), search: '', store: tab(), automated: false }), false);
  assert.deepEqual(order, []);
  assert.equal(doc.documentElement.dataset.theme, undefined);
  assert.equal(await christmas({ doc, styles, now: at(2026, 12, 1, 0, 0), search: '', store: tab(), automated: false }), true);
  assert.deepEqual(order, ['styles:-']);
  assert.equal(doc.documentElement.dataset.theme, 'christmas');
  await assert.rejects(christmas({ doc: { documentElement: { dataset: {} } }, styles: () => Promise.reject(new Error('404')), search: '?theme=christmas', store: tab() }));
});
