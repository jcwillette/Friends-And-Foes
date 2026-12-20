import { test } from 'node:test';
import assert from 'node:assert/strict';

import { demoEvent, demoMatches, demoTeams, DEMO_EVENT_KEY } from '../public/js/demo.js';
import { findCurrent, normalizeQuals, ourSchedule, watchList } from '../public/js/schedule.js';

const HOUR = 3_600_000;
const NOON = Date.UTC(2027, 2, 13, 12, 0, 0);

test('demo event runs today', () => {
  const event = demoEvent(new Date(2027, 2, 13, 9, 30));
  assert.equal(event.key, DEMO_EVENT_KEY);
  assert.equal(event.start_date, '2027-03-13');
  assert.equal(event.end_date, '2027-03-13');
});

test('demo event is in progress at any time of day', () => {
  for (let minutes = 0; minutes < 24 * 60; minutes += 1) {
    const quals = normalizeQuals(demoMatches('5687', NOON + minutes * 60_000));
    const current = findCurrent(quals);
    assert.equal(current.status, 'in_progress');
    assert.ok(current.index >= 10 && current.index < quals.length - 10, `index ${current.index}`);
  }
});

test('demo schedule is well formed and includes our team', () => {
  const quals = normalizeQuals(demoMatches('5687', NOON));
  assert.equal(quals.length, 60);
  for (const match of quals) {
    assert.equal(new Set([...match.red, ...match.blue]).size, 6);
  }
  assert.equal(ourSchedule(quals, 'frc5687').length, 12);
  // No team plays two matches in a row.
  for (let i = 1; i < quals.length; i += 1) {
    const before = [...quals[i - 1].red, ...quals[i - 1].blue];
    assert.ok(![...quals[i].red, ...quals[i].blue].some((t) => before.includes(t)), `Q${i + 1}`);
  }
});

test('demo schedule stays the same as time passes; only results are added', () => {
  const earlier = normalizeQuals(demoMatches('5687', NOON + 10 * 60_000));
  const later = normalizeQuals(demoMatches('5687', NOON + 40 * 60_000));
  assert.deepEqual(later.map((m) => [m.red, m.blue]), earlier.map((m) => [m.red, m.blue]));
  assert.equal(findCurrent(later).index - findCurrent(earlier).index, 4);
  for (const match of earlier.filter((m) => m.played)) {
    assert.equal(later[match.index].redScore, match.redScore);
    assert.equal(later[match.index].blueScore, match.blueScore);
  }
});

test('demo live match gives the scouts somebody to watch', () => {
  let withPicks = 0;
  for (let h = 0; h < 24; h += 1) {
    const quals = normalizeQuals(demoMatches('5687', NOON + h * HOUR));
    const list = watchList(quals, findCurrent(quals).index, 'frc5687');
    if (list.friends.length || list.foes.length) withPicks += 1;
  }
  assert.ok(withPicks >= 18, `${withPicks} of 24`);
});

test('demo teams avoid our own number', () => {
  assert.equal(demoTeams('5687').length, 29);
  const teams = demoTeams('9003');
  assert.equal(teams.length, 29);
  assert.ok(!teams.some((t) => t.key === 'frc9003'));
  assert.equal(ourSchedule(normalizeQuals(demoMatches('9003', NOON)), 'frc9003').length, 12);
});
