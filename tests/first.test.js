import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  authHeader,
  splitEventKey,
  toTbaEvents,
  toTbaMatches,
  toTbaTeams,
  venueTimeToUnix,
} from '../public/js/first.js';
import { findCurrent, normalizeQuals } from '../public/js/schedule.js';
import { askWithBackup } from '../public/js/source.js';

const stations = (numbers) =>
  numbers.map((teamNumber, i) => ({
    teamNumber,
    station: `${i < 3 ? 'Red' : 'Blue'}${(i % 3) + 1}`,
    surrogate: false,
  }));

const schedule = {
  Schedule: [
    { matchNumber: 1, startTime: '2026-03-06T09:00:00', teams: stations([1, 2, 3, 4, 5, 6]) },
    // Stations out of order on purpose.
    { matchNumber: 2, startTime: '2026-03-06T09:08:00', teams: stations([7, 8, 9, 10, 11, 12]).reverse() },
  ],
};
const results = {
  Matches: [
    {
      matchNumber: 1,
      actualStartTime: '2026-03-06T09:01:35.9',
      scoreRedFinal: 85,
      scoreBlueFinal: 72,
      teams: stations([1, 2, 3, 4, 5, 6]),
    },
  ],
};

test('sign-in header is HTTP Basic with username:key', () => {
  assert.equal(authHeader({ username: 'user', key: 'pass' }), 'Basic dXNlcjpwYXNz');
});

test('event keys split into season and FIRST event code', () => {
  assert.deepEqual(splitEventKey('2027mepin'), { season: '2027', code: 'MEPIN' });
  assert.throws(() => splitEventKey('demo'));
});

test('venue clock time is read in the event time zone', () => {
  // 09:00 Eastern Standard Time (UTC-5) is 14:00 UTC.
  assert.equal(venueTimeToUnix('2026-03-06T09:00:00', 'Eastern Standard Time'), Date.UTC(2026, 2, 6, 14) / 1000);
  // Daylight saving: 09:00 Eastern on 20 March is 13:00 UTC.
  assert.equal(venueTimeToUnix('2026-03-20T09:00:00', 'Eastern Standard Time'), Date.UTC(2026, 2, 20, 13) / 1000);
  // Arizona never changes its clocks.
  assert.equal(venueTimeToUnix('2026-03-20T09:00:00', 'US Mountain Standard Time'), Date.UTC(2026, 2, 20, 16) / 1000);
  assert.equal(venueTimeToUnix(null, 'Eastern Standard Time'), null);
});

test('an unknown time zone falls back to the device clock', () => {
  const expected = Math.floor(new Date(2026, 2, 6, 9, 0, 0).getTime() / 1000);
  assert.equal(venueTimeToUnix('2026-03-06T09:00:00', 'Somewhere Standard Time'), expected);
  assert.equal(venueTimeToUnix('2026-03-06T09:00:00', undefined), expected);
});

test('events are converted to the TBA shape', () => {
  const events = toTbaEvents(
    {
      Events: [
        {
          code: 'MEPIN',
          name: 'NE District Pine Tree Event',
          timezone: 'Eastern Standard Time',
          dateStart: '2026-03-26T00:00:00',
          dateEnd: '2026-03-28T23:59:59',
        },
      ],
    },
    2026,
  );
  assert.deepEqual(events, [
    {
      key: '2026mepin',
      name: 'NE District Pine Tree Event',
      start_date: '2026-03-26',
      end_date: '2026-03-28',
      timezone: 'Eastern Standard Time',
    },
  ]);
  assert.deepEqual(toTbaEvents({}, 2026), []);
});

test('schedule and results merge into matches the page understands', () => {
  const matches = toTbaMatches(schedule, results, '2026mepin', 'Eastern Standard Time');
  const quals = normalizeQuals(matches);

  assert.equal(quals.length, 2);
  assert.deepEqual(quals[0].red, ['frc1', 'frc2', 'frc3']);
  assert.deepEqual(quals[0].blue, ['frc4', 'frc5', 'frc6']);
  assert.equal(quals[0].redScore, 85);
  assert.equal(quals[0].winner, 'red');
  assert.equal(quals[0].played, true);
  assert.equal(quals[0].key, '2026mepin_qm1');

  // Driver-station order is restored even when FIRST lists teams out of order.
  assert.deepEqual(quals[1].red, ['frc7', 'frc8', 'frc9']);
  assert.deepEqual(quals[1].blue, ['frc10', 'frc11', 'frc12']);
  assert.equal(quals[1].played, false);
  assert.equal(quals[1].time, Date.UTC(2026, 2, 6, 14, 8) / 1000);

  // Match 1 has a result, so match 2 is the one running.
  assert.deepEqual(findCurrent(quals), { status: 'in_progress', index: 1 });
});

test('a schedule with no results yet has not started', () => {
  const quals = normalizeQuals(toTbaMatches(schedule, { Matches: [] }, '2026mepin'));
  assert.equal(findCurrent(quals).status, 'not_started');
});

test('teams are converted to the TBA shape', () => {
  assert.deepEqual(toTbaTeams({ teams: [{ teamNumber: 5687, nameShort: 'The Outliers' }] }), [
    { key: 'frc5687', nickname: 'The Outliers' },
  ]);
});

test('FIRST is asked first and TBA is not touched when it answers', async () => {
  let tbaAsked = false;
  const answer = await askWithBackup({
    first: { username: 'u', key: 'k' },
    tbaKey: 'tba',
    askFirst: async () => 'from first',
    askTba: async () => {
      tbaAsked = true;
      return 'from tba';
    },
  });
  assert.deepEqual(answer, { value: 'from first', source: 'first', firstError: null });
  assert.equal(tbaAsked, false);
});

test('TBA answers when FIRST fails, and the reason is kept', async () => {
  const answer = await askWithBackup({
    first: { username: 'u', key: 'k' },
    tbaKey: 'tba',
    askFirst: async () => {
      throw new Error('FIRST is down.');
    },
    askTba: async (key) => `from tba with ${key}`,
  });
  assert.deepEqual(answer, { value: 'from tba with tba', source: 'tba', firstError: 'FIRST is down.' });
});

test('with no TBA key, a FIRST failure is reported as it is', async () => {
  await assert.rejects(
    askWithBackup({
      first: { username: 'u', key: 'k' },
      tbaKey: '',
      askFirst: async () => {
        throw new Error('FIRST is down.');
      },
      askTba: async () => 'never',
    }),
    /FIRST is down/,
  );
});

test('with no FIRST sign-in, TBA is the only source', async () => {
  const answer = await askWithBackup({
    first: null,
    tbaKey: 'tba',
    askFirst: async () => 'never',
    askTba: async () => 'from tba',
  });
  assert.deepEqual(answer, { value: 'from tba', source: 'tba', firstError: null });
});
