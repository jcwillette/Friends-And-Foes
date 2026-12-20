import { test } from 'node:test';
import assert from 'node:assert/strict';

import { demoTeams, demoXp, DEMO_EVENT_KEY } from '../public/js/demo.js';
import { formatXp, isXpFile, ordinal, teamXp, toXpFile } from '../public/js/xp.js';

// The shape of match13's /v1/events/{eventKey}/teams, trimmed to what is used.
const ANSWER = {
  eventKey: '2026necmp',
  teams: [
    { teamNumber: 172, xAuto: 17.8121, xTele: 67.9509, xEnd: 1.3353, xpStart: 80.1, xpEnd: 87.0984 },
    { teamNumber: 131, xAuto: 24.0979, xTele: 114.6747, xEnd: 0.0001, xpStart: 138.7727, xpEnd: 138.7727 },
    { teamNumber: 190, xAuto: 33.0738, xTele: 140.2, xEnd: 0.2155, xpStart: 176.44, xpEnd: null },
    { teamNumber: 178, xAuto: null, xTele: null, xEnd: null, xpStart: 87.1, xpEnd: 87.1 },
    { teamNumber: 9990, xAuto: null, xTele: null, xEnd: null, xpStart: null, xpEnd: null },
  ],
};

test('toXpFile keeps the current rating, rounded, keyed by team number', () => {
  const file = toXpFile('2026necmp', ANSWER, new Date('2026-04-10T15:00:00Z'));
  assert.equal(file.eventKey, '2026necmp');
  assert.equal(file.fetchedAt, '2026-04-10T15:00:00.000Z');
  assert.deepEqual(file.teams['131'], { xp: 138.8, auto: 24.1, teleop: 114.7, endgame: 0, rank: 2 });
  // xpEnd wins over xpStart; xpStart is used when the event has not moved the rating.
  assert.equal(file.teams['172'].xp, 87.1);
  assert.equal(file.teams['190'].xp, 176.4);
});

test('toXpFile ranks by xP, shares a place on ties and leaves out unrated teams', () => {
  const file = toXpFile('2026necmp', ANSWER);
  assert.equal(file.teamCount, 4);
  assert.equal(file.teams['190'].rank, 1);
  assert.equal(file.teams['131'].rank, 2);
  assert.equal(file.teams['172'].rank, 3);
  assert.equal(file.teams['178'].rank, 3);
  assert.equal(file.teams['9990'], undefined);
  assert.equal(file.teams['178'].auto, null);
});

test('toXpFile copes with an empty or missing answer', () => {
  assert.equal(toXpFile('2027mepin', null).teamCount, 0);
  assert.deepEqual(toXpFile('2027mepin', { teams: [] }).teams, {});
});

test('teamXp finds a team by key or number and tolerates bad files', () => {
  const file = toXpFile('2026necmp', ANSWER);
  assert.equal(teamXp(file, 'frc131').xp, 138.8);
  assert.equal(teamXp(file, '131').xp, 138.8);
  assert.equal(teamXp(file, 'frc9990'), null);
  assert.equal(teamXp(null, 'frc131'), null);
  assert.equal(teamXp({ teams: 'nope' }, 'frc131'), null);
  assert.equal(isXpFile({ teams: {} }), true);
  assert.equal(isXpFile([]), false);
});

test('ordinal and formatXp', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 40, 101, 111].map(ordinal), [
    '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '40th', '101st', '111th',
  ]);
  assert.equal(formatXp(87), '87.0');
  assert.equal(formatXp(138.8), '138.8');
});

test('demo event has a rating for every team, the same every time', () => {
  const file = demoXp('5687');
  assert.equal(file.eventKey, DEMO_EVENT_KEY);
  assert.equal(file.teamCount, 30);
  assert.ok(teamXp(file, 'frc5687'));
  for (const team of demoTeams('5687')) assert.ok(teamXp(file, team.key), team.key);
  assert.deepEqual(demoXp('5687'), file);
});
