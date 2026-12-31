import { test } from 'node:test';
import assert from 'node:assert/strict';

import { demoEpa, demoTeams, DEMO_EVENT_KEY } from '../public/js/demo.js';
import { eventEpaUrl, fetchEventEpa, isEpaFile, teamEpa, toEpaFile } from '../public/js/epa.js';

// The shape of the mirror's /v3/team_events?event=..., trimmed to what is used.
const record = (team, total, parts = {}) => ({
  team,
  event: '2026necmp',
  epa: { total_points: total, breakdown: { total_points: total, ...parts } },
});
const ANSWER = [
  record(172, 87.0984, { auto_points: 17.8121, teleop_points: 67.9509, endgame_points: 1.3353 }),
  record(5687, 282.69, { auto_points: 60.04, teleop_points: 170.25, endgame_points: 52.4 }),
  record(131, 138.7727),
  record(178, 87.1),
  { team: 9990, event: '2026necmp', epa: { total_points: null, breakdown: {} } },
  { team: 9991, event: '2026necmp' },
];

test('toEpaFile keeps each rating, rounded, keyed by team number', () => {
  const file = toEpaFile('2026necmp', ANSWER, new Date('2026-04-10T15:00:00Z'));
  assert.equal(file.eventKey, '2026necmp');
  assert.equal(file.fetchedAt, '2026-04-10T15:00:00.000Z');
  assert.deepEqual(file.teams['5687'], { epa: 282.7, auto: 60, teleop: 170.3, endgame: 52.4, rank: 1 });
  assert.equal(file.teams['131'].auto, null);
});

test('toEpaFile ranks by EPA, shares a place on ties and leaves out unrated teams', () => {
  const file = toEpaFile('2026necmp', ANSWER);
  assert.equal(file.teamCount, 4);
  assert.equal(file.teams['131'].rank, 2);
  assert.equal(file.teams['172'].rank, 3);
  assert.equal(file.teams['178'].rank, 3);
  assert.equal(file.teams['9990'], undefined);
  assert.equal(file.teams['9991'], undefined);
});

test('toEpaFile reads the old answer shape, where total_points held a mean', () => {
  const old = [{ team: 190, event: '2025necmp', epa: { total_points: { mean: 76.44, sd: 4.1 }, breakdown: {} } }];
  assert.equal(toEpaFile('2025necmp', old).teams['190'].epa, 76.4);
});

test('toEpaFile ignores other events and copes with an empty or odd answer', () => {
  assert.equal(toEpaFile('2026vtbur', ANSWER).teamCount, 0);
  assert.equal(toEpaFile('2027marea', null).teamCount, 0);
  assert.equal(toEpaFile('2027marea', { detail: 'Not Found' }).teamCount, 0);
  assert.deepEqual(toEpaFile('2027marea', []).teams, {});
});

test('teamEpa finds a team by key or number and tolerates bad files', () => {
  const file = toEpaFile('2026necmp', ANSWER);
  assert.equal(teamEpa(file, 'frc131').epa, 138.8);
  assert.equal(teamEpa(file, '131').epa, 138.8);
  assert.equal(teamEpa(file, 'frc9990'), null);
  assert.equal(teamEpa(null, 'frc131'), null);
  assert.equal(isEpaFile({ teams: {} }), true);
  assert.equal(isEpaFile([]), false);
});

test('fetchEventEpa asks the mirror once for the whole event', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(String(url));
    return { ok: true, json: async () => ANSWER };
  });
  const file = await fetchEventEpa('2026necmp');
  assert.deepEqual(asked, ['https://api-statbotics.popcornpenguins.com/v3/team_events?event=2026necmp&limit=1000']);
  assert.equal(asked[0], eventEpaUrl('2026necmp'));
  assert.equal(file.teams['5687'].epa, 282.7);
});

test('fetchEventEpa gives null for a bad key, an error, no teams or no connection', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 429 }));
  assert.equal(await fetchEventEpa('demo'), null);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(await fetchEventEpa('2026necmp'), null);
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => [] }));
  assert.equal(await fetchEventEpa('2026necmp'), null);
  fetchMock.mock.mockImplementation(async () => {
    throw new TypeError('fetch failed');
  });
  assert.equal(await fetchEventEpa('2026necmp'), null);
});

test('demo event has an EPA for every team, the same every time', () => {
  const file = demoEpa('5687');
  assert.equal(file.eventKey, DEMO_EVENT_KEY);
  assert.equal(file.teamCount, 30);
  assert.ok(teamEpa(file, 'frc5687'));
  for (const team of demoTeams('5687')) assert.ok(teamEpa(file, team.key), team.key);
  assert.deepEqual(demoEpa('5687'), file);
});
