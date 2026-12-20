import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  assignPicks,
  comingUp,
  findCurrent,
  nextCandidate,
  normalizeQuals,
  ourSchedule,
  teamKey,
  teamNumber,
  watchList,
} from '../public/js/schedule.js';

const US = 'frc5687';

/** Build a TBA-style match. Teams are numbers; `played` adds a score and start time. */
function tbaMatch(number, red, blue, { played = false, winner = 'red', level = 'qm' } = {}) {
  const keys = (teams) => teams.map((t) => `frc${t}`);
  return {
    key: `2027test_${level}${number}`,
    comp_level: level,
    match_number: number,
    alliances: {
      red: { team_keys: keys(red), score: played ? 100 : -1 },
      blue: { team_keys: keys(blue), score: played ? 80 : -1 },
    },
    winning_alliance: played ? winner : '',
    time: 1000 + number * 480,
    predicted_time: played ? null : 1060 + number * 480,
    actual_time: played ? 1030 + number * 480 : null,
  };
}

// A small event. We (5687) play in Q2, Q4 and Q6.
//   Q1: 1 2 3     vs 4 5 6
//   Q2: 5687 7 8  vs 1 9 10
//   Q3: 2 4 11    vs 3 5 12
//   Q4: 5687 2 13 vs 4 14 15
//   Q5: 3 16 17   vs 5 18 19
//   Q6: 3 20 21   vs 5687 5 22
function sampleEvent(playedThrough = 0) {
  const rows = [
    [1, [1, 2, 3], [4, 5, 6]],
    [2, [5687, 7, 8], [1, 9, 10]],
    [3, [2, 4, 11], [3, 5, 12]],
    [4, [5687, 2, 13], [4, 14, 15]],
    [5, [3, 16, 17], [5, 18, 19]],
    [6, [3, 20, 21], [5687, 5, 22]],
  ];
  return rows.map(([n, red, blue]) => tbaMatch(n, red, blue, { played: n <= playedThrough }));
}

const teams = (entries) => entries.map((e) => teamNumber(e.team));

test('team key helpers convert both ways', () => {
  assert.equal(teamNumber('frc5687'), '5687');
  assert.equal(teamKey(5687), 'frc5687');
  assert.equal(teamKey(' 5687 '), 'frc5687');
  assert.equal(teamKey('frc5687'), 'frc5687');
});

test('normalizeQuals keeps only qualification matches, in play order', () => {
  const raw = [
    tbaMatch(3, [1, 2, 3], [4, 5, 6]),
    tbaMatch(1, [7, 8, 9], [10, 11, 12], { level: 'sf' }),
    tbaMatch(1, [1, 2, 3], [4, 5, 6], { played: true }),
    tbaMatch(2, [1, 2, 3], [4, 5, 6]),
  ];
  const quals = normalizeQuals(raw);
  assert.deepEqual(quals.map((m) => m.number), [1, 2, 3]);
  assert.deepEqual(quals.map((m) => m.index), [0, 1, 2]);
  assert.deepEqual(quals.map((m) => m.played), [true, false, false]);
  assert.equal(quals[1].time, 1060 + 2 * 480, 'prefers the predicted time');
  assert.deepEqual(normalizeQuals(undefined), []);
});

test('a 0-0 result still counts as played', () => {
  const match = tbaMatch(1, [1, 2, 3], [4, 5, 6]);
  match.alliances.red.score = 0;
  match.alliances.blue.score = 0;
  assert.equal(normalizeQuals([match])[0].played, true);
});

test('findCurrent: no schedule posted', () => {
  assert.deepEqual(findCurrent([]), { status: 'no_schedule', index: -1 });
});

test('findCurrent: event not started points at the first match', () => {
  assert.deepEqual(findCurrent(normalizeQuals(sampleEvent(0))), { status: 'not_started', index: 0 });
});

test('findCurrent: the match after the latest posted result', () => {
  assert.deepEqual(findCurrent(normalizeQuals(sampleEvent(3))), { status: 'in_progress', index: 3 });
});

test('findCurrent: a missing result earlier in the day does not hold it back', () => {
  const raw = sampleEvent(4);
  raw[1] = tbaMatch(2, [5687, 7, 8], [1, 9, 10]); // Q2 result never posted
  assert.deepEqual(findCurrent(normalizeQuals(raw)), { status: 'in_progress', index: 4 });
});

test('findCurrent: all matches played', () => {
  assert.deepEqual(findCurrent(normalizeQuals(sampleEvent(6))), { status: 'complete', index: 5 });
});

test('watchList sorts teams into future partners and future opponents', () => {
  const quals = normalizeQuals(sampleEvent());
  const list = watchList(quals, 0, US); // Q1

  assert.equal(list.match.number, 1);
  assert.equal(list.us, null);
  // Team 2 partners us in Q4; team 5 partners us in Q6.
  assert.deepEqual(teams(list.friends), ['2', '5']);
  // Team 1 opposes us in Q2 (last look); 4 in Q4; 3 in Q6.
  assert.deepEqual(teams(list.foes), ['1', '4', '3']);
  // Team 6 never meets us, so it is on neither list.
  assert.ok(![...list.friends, ...list.foes].some((e) => e.team === 'frc6'));
});

test('watchList reports where to find the robot now and when it meets us', () => {
  const quals = normalizeQuals(sampleEvent());
  const { friends, foes } = watchList(quals, 0, US);

  const two = friends.find((e) => e.team === 'frc2');
  assert.equal(two.side, 'red');
  assert.equal(two.station, 2);
  assert.equal(two.match.number, 4);
  assert.equal(two.matchesAway, 3);
  assert.deepEqual(two.laterLooks, [3]);
  assert.equal(two.lastLook, false);

  const one = foes.find((e) => e.team === 'frc1');
  assert.equal(one.side, 'red');
  assert.equal(one.station, 1);
  assert.equal(one.match.number, 2);
  assert.deepEqual(one.laterLooks, []);
  assert.equal(one.lastLook, true);
});

test('watchList ranks a last look ahead of a sooner match', () => {
  // Now Q1. Team 1 meets us sooner (Q3) but plays again in Q2.
  // Team 2 meets us later (Q4) and does not play in between: last look.
  const quals = normalizeQuals([
    tbaMatch(1, [1, 2, 3], [4, 5, 6]),
    tbaMatch(2, [1, 7, 8], [9, 10, 11]),
    tbaMatch(3, [5687, 1, 12], [13, 14, 15]),
    tbaMatch(4, [5687, 2, 16], [17, 18, 19]),
  ]);
  const { friends } = watchList(quals, 0, US);
  assert.deepEqual(teams(friends), ['2', '1']);
  assert.equal(friends[0].lastLook, true);
  assert.equal(friends[1].lastLook, false);
});

test('watchList ignores matches that are already over', () => {
  const quals = normalizeQuals(sampleEvent());
  // At Q5, team 3 opposes us in Q6. Team 5 partners us in Q6.
  const list = watchList(quals, 4, US);
  assert.deepEqual(teams(list.friends), ['5']);
  assert.deepEqual(teams(list.foes), ['3']);
  // At the last match nothing is left to prepare for.
  const last = watchList(quals, 5, US);
  assert.deepEqual(last.friends, []);
  assert.deepEqual(last.foes, []);
});

test('watchList still works when we are in the match', () => {
  const quals = normalizeQuals(sampleEvent());
  const list = watchList(quals, 3, US); // Q4: 5687 2 13 vs 4 14 15
  assert.deepEqual(list.us, { side: 'red', station: 1 });
  assert.ok(![...list.friends, ...list.foes].some((e) => e.team === US));
});

test('a team can be both a future partner and a future opponent', () => {
  const quals = normalizeQuals([
    tbaMatch(1, [1, 2, 3], [4, 5, 6]),
    tbaMatch(2, [5687, 1, 7], [8, 9, 10]),
    tbaMatch(3, [5687, 11, 12], [1, 13, 14]),
  ]);
  const { friends, foes } = watchList(quals, 0, US);
  assert.deepEqual(teams(friends), ['1']);
  assert.deepEqual(teams(foes), ['1']);
  assert.equal(friends[0].lastLook, true);
  assert.equal(foes[0].lastLook, false, 'Q2 is another look before Q3');
  assert.deepEqual(foes[0].laterLooks, [2]);
});

test('watchList returns null for a match that does not exist', () => {
  assert.equal(watchList(normalizeQuals(sampleEvent()), 99, US), null);
});

test('assignPicks takes the top of each list', () => {
  const quals = normalizeQuals(sampleEvent());
  const { friends, foes } = watchList(quals, 0, US);
  const picks = assignPicks(friends, foes);
  assert.equal(teamNumber(picks.friend.team), '2');
  assert.equal(teamNumber(picks.foe.team), '1');
  assert.equal(picks.shared, false);
});

test('assignPicks handles empty lists', () => {
  assert.deepEqual(assignPicks([], []), { friend: null, foe: null, shared: false });
});

test('assignPicks keeps the scouts off the same robot when there is a choice', () => {
  // Team 1 tops both lists; team 2 is another future opponent.
  const quals = normalizeQuals([
    tbaMatch(1, [1, 2, 3], [4, 5, 6]),
    tbaMatch(2, [5687, 1, 7], [8, 9, 10]),
    tbaMatch(3, [5687, 11, 12], [1, 2, 14]),
  ]);
  const { friends, foes } = watchList(quals, 0, US);
  assert.deepEqual(teams(friends), ['1']);
  assert.deepEqual(teams(foes), ['2', '1']); // team 2: last look before Q3
  const picks = assignPicks(friends, foes);
  assert.equal(teamNumber(picks.friend.team), '1');
  assert.equal(teamNumber(picks.foe.team), '2');
  assert.equal(picks.shared, false);
});

test('assignPicks moves the scout with the weaker claim', () => {
  const entry = (team, matchIndex, lastLook) => ({
    team,
    side: 'red',
    station: 1,
    match: { index: matchIndex },
    lastLook,
  });
  // Team A: last look as a partner, not a last look as an opponent.
  const friends = [entry('frcA', 5, true), entry('frcB', 9, false)];
  const foes = [entry('frcA', 7, false), entry('frcC', 8, false)];
  const picks = assignPicks(friends, foes);
  assert.equal(picks.friend.team, 'frcA');
  assert.equal(picks.foe.team, 'frcC');
});

test('assignPicks flags a shared robot when nobody else is relevant', () => {
  const quals = normalizeQuals([
    tbaMatch(1, [1, 2, 3], [4, 5, 6]),
    tbaMatch(2, [5687, 1, 7], [8, 9, 10]),
    tbaMatch(3, [5687, 11, 12], [1, 13, 14]),
  ]);
  const { friends, foes } = watchList(quals, 0, US);
  const picks = assignPicks(friends, foes);
  assert.equal(picks.friend.team, 'frc1');
  assert.equal(picks.foe.team, 'frc1');
  assert.equal(picks.shared, true);
});

test('nextCandidate finds the next match with somebody to watch', () => {
  const quals = normalizeQuals(sampleEvent());
  // After Q4 the next future partner on the field is team 5 in Q5.
  const next = nextCandidate(quals, 3, US, 'friends');
  assert.equal(next.match.number, 5);
  assert.equal(teamNumber(next.entry.team), '5');
  assert.equal(nextCandidate(quals, 4, US, 'friends'), null);
});

test('comingUp lists picks for the following matches', () => {
  const quals = normalizeQuals(sampleEvent());
  const rows = comingUp(quals, 0, US, 3);
  assert.deepEqual(rows.map((r) => r.match.number), [2, 3, 4]);
  assert.deepEqual(rows[0].us, { side: 'red', station: 1 });
  assert.equal(rows[1].us, null);
  // Q3: 2 4 11 vs 3 5 12. Team 2 partners us in Q4, team 4 opposes us in Q4.
  assert.equal(teamNumber(rows[1].friend.team), '2');
  assert.equal(teamNumber(rows[1].foe.team), '4');
  assert.equal(comingUp(quals, 4, US, 3).length, 1, 'stops at the end of the schedule');
});

test('ourSchedule lists our matches with partners, opponents and results', () => {
  const quals = normalizeQuals(sampleEvent(2)); // Q1 and Q2 played, red won
  const rows = ourSchedule(quals, US);
  assert.deepEqual(rows.map((r) => r.match.number), [2, 4, 6]);

  assert.equal(rows[0].side, 'red');
  assert.deepEqual(rows[0].partners, ['frc7', 'frc8']);
  assert.deepEqual(rows[0].opponents, ['frc1', 'frc9', 'frc10']);
  assert.equal(rows[0].result, 'Win');
  assert.equal(rows[0].ourScore, 100);
  assert.equal(rows[0].theirScore, 80);

  assert.equal(rows[2].side, 'blue');
  assert.deepEqual(rows[2].partners, ['frc5', 'frc22']);
  assert.equal(rows[2].result, null);
});

test('ourSchedule reports losses and ties', () => {
  const loss = normalizeQuals([tbaMatch(1, [5687, 1, 2], [3, 4, 5], { played: true, winner: 'blue' })]);
  assert.equal(ourSchedule(loss, US)[0].result, 'Loss');
  const tie = normalizeQuals([tbaMatch(1, [5687, 1, 2], [3, 4, 5], { played: true, winner: '' })]);
  assert.equal(ourSchedule(tie, US)[0].result, 'Tie');
});
