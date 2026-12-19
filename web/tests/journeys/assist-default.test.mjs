// br-654o.3.2.1.1: what a new phone's Driving help starts on, and that a changed default reaches a phone that stored
// the old one. Plain data, no browser:
//   node --test web/tests/journeys/assist-default.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULTS, sanitise } from '../../controller/src/app/prefs-data.ts';

const feel = JSON.parse(readFileSync(new URL('../../../assets/profiles/feel.json', import.meta.url), 'utf8'));

test('a new phone starts on the level `jj feel` drives the reference bend with', () => {
  // `jj feel --check` holds the first fast bend of a real track for every roster vehicle at `road.newcomer`: if the
  // phone's default moves and this does not, the fixture is measuring a level nobody starts on.
  assert.equal(DEFAULTS.assist, feel.road.newcomer);
  assert.equal(DEFAULTS.assist, 'off', 'owner playtest 2026-12-19 (br-2zch): no help brakes or steers a new phone\'s car');
  assert.deepEqual([sanitise({}).assist, sanitise({}).assistChosen], ['off', false]);
});

test('a stored Off that nobody picked follows the default; a picked level is kept', () => {
  // Before `assistChosen` existed every phone that saved any setting stored `assist: 'off'` (the default then).
  assert.deepEqual([sanitise({ v: 1, assist: 'off' }).assist, sanitise({ v: 1, assist: 'off' }).assistChosen], ['off', false]);
  // A phone that took the old Some default without picking it follows the new default.
  assert.deepEqual([sanitise({ v: 1, assist: 'some', assistChosen: false }).assist], ['off']);
  // Some or Lots could only have been picked by hand.
  assert.deepEqual([sanitise({ v: 1, assist: 'lots' }).assist, sanitise({ v: 1, assist: 'lots' }).assistChosen], ['lots', true]);
  // An experienced player's Off, picked in Settings, stays Off.
  assert.deepEqual([sanitise({ v: 1, assist: 'off', assistChosen: true }).assist, sanitise({ v: 1, assist: 'off', assistChosen: true }).assistChosen], ['off', true]);
  // A reset writes the defaults back: not a choice.
  assert.equal(sanitise({ ...DEFAULTS }).assistChosen, false);
});

test('steering follows the Direct default until the player picks a response (br-4l4n)', () => {
  assert.deepEqual([DEFAULTS.steering, sanitise({}).steering, sanitise({}).steeringChosen], ['direct', 'direct', false]);
  // A stored Gentle from when it was the default follows the new default; a picked one is kept.
  assert.equal(sanitise({ v: 1, steering: 'gentle' }).steering, 'direct');
  assert.equal(sanitise({ v: 1, steering: 'gentle', steeringChosen: true }).steering, 'gentle');
  assert.equal(sanitise({ ...DEFAULTS }).steeringChosen, false);
});
