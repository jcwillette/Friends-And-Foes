// A made-up event that is always part-way through its qualification matches,
// so the live screen can be seen and practised with when no real event is on.
// Nothing here touches the network. The output has the same shape as The Blue
// Alliance's /event/{event_key}/matches/simple, so the rest of the app treats
// it like any other event.

import { localDate } from './events.js';
import { teamKey } from './schedule.js';
import { toEpaFile } from './epa.js';
import { toXpFile } from './xp.js';

export const DEMO_EVENT_KEY = 'demo';
export const DEMO_EVENT_NAME = 'Demo event (made-up teams and matches)';

const TEAM_COUNT = 30; // including our own team
const ROUNDS = 12; // every team plays once per round
const PER_MATCH = 6;
const MATCH_COUNT = (TEAM_COUNT / PER_MATCH) * ROUNDS; // 60
const FIRST_FAKE_NUMBER = 9001; // above the range of real team numbers in use

const SLOT_MS = 7 * 60_000; // one match every 7 minutes
// The clock restarts every 3 hours, 2 hours into the event. That keeps the
// live match between Q18 and Q43 of 60 at any time of day.
const BLOCK_MS = 3 * 3_600_000;
const LEAD_MS = 2 * 3_600_000;

const NICKNAMES = [
  'Gear Grinders', 'Voltage Vipers', 'Rivet Rebels', 'Torque Titans', 'Circuit Owls',
  'Sprocket Squad', 'Iron Herons', 'Bolt Brigade', 'Servo Storm', 'Chain Reaction',
  'Lathe Legends', 'Pneumatic Puffins', 'Gusset Gang', 'Bearing Bears', 'Flux Foxes',
  'Weld Wolves', 'Shifter Sharks', 'Axle Aces', 'Pulley Pirates', 'Motor Moose',
  'Encoder Eagles', 'Swerve Sloths', 'Piston Penguins', 'Cam Coyotes', 'Belt Bandits',
  'Ratchet Ravens', 'Bumper Bison', 'Gyro Geckos', 'Winch Wizards',
];

/** Small repeatable random-number generator, so the schedule is the same on every device. */
function randomSource(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The made-up teams, as { key, nickname }. Our own team is not in the list. */
export function demoTeams(team) {
  const us = teamKey(team);
  const teams = [];
  for (let n = FIRST_FAKE_NUMBER; teams.length < TEAM_COUNT - 1; n += 1) {
    const key = teamKey(n);
    if (key !== us) teams.push({ key, nickname: NICKNAMES[teams.length] });
  }
  return teams;
}

/** Made-up match13 ratings for the demo teams, in the shape of a ratings file (see xp.js). */
export function demoXp(team) {
  const random = randomSource(13);
  const numbers = [String(team), ...demoTeams(team).map((t) => t.key.replace(/^frc/, ''))];
  const answer = {
    teams: numbers.map((teamNumber) => {
      const xAuto = 5 + random() * 25;
      const xTele = 15 + random() * 85;
      return { teamNumber, xAuto, xTele, xEnd: 0, xpEnd: xAuto + xTele };
    }),
  };
  return toXpFile(DEMO_EVENT_KEY, answer, new Date(0));
}

export function demoEvent(now = new Date()) {
  const today = localDate(now);
  return { key: DEMO_EVENT_KEY, name: DEMO_EVENT_NAME, start_date: today, end_date: today };
}

/** Who plays whom: MATCH_COUNT matches of six team keys, red first. Always the same for a team. */
function lineups(team) {
  const random = randomSource(5687);
  const all = [teamKey(team), ...demoTeams(team).map((t) => t.key)];
  const matches = [];
  let previous = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    let order = shuffled(all, random);
    // Nobody plays the last match of one round and the first of the next.
    while (order.slice(0, PER_MATCH).some((t) => previous.includes(t))) {
      order = shuffled(all, random);
    }
    for (let i = 0; i < order.length; i += PER_MATCH) matches.push(order.slice(i, i + PER_MATCH));
    previous = matches[matches.length - 1];
  }
  return matches;
}

/**
 * The demo event's qualification matches as of `nowMs`. Matches that would
 * have finished by now carry a score; the rest do not, so the app sees an
 * event in progress. One more match completes every 7 minutes.
 */
export function demoMatches(team, nowMs = Date.now()) {
  const start = Math.floor(nowMs / BLOCK_MS) * BLOCK_MS - LEAD_MS;
  const playedCount = Math.floor((nowMs - start) / SLOT_MS);
  const random = randomSource(2027);

  return lineups(team).map((teams, index) => {
    const time = Math.floor((start + index * SLOT_MS) / 1000);
    const played = index < playedCount;
    // Draw the scores even for unplayed matches so each match keeps its score as time passes.
    const redScore = 40 + Math.floor(random() * 110);
    const blueScore = 40 + Math.floor(random() * 110);
    let winner = '';
    if (played && redScore !== blueScore) winner = redScore > blueScore ? 'red' : 'blue';
    return {
      key: `${DEMO_EVENT_KEY}_qm${index + 1}`,
      comp_level: 'qm',
      match_number: index + 1,
      time,
      predicted_time: time,
      actual_time: played ? time : null,
      winning_alliance: winner,
      alliances: {
        red: { team_keys: teams.slice(0, 3), score: played ? redScore : -1 },
        blue: { team_keys: teams.slice(3), score: played ? blueScore : -1 },
      },
    };
  });
}

/**
 * Made-up Statbotics ratings for the demo teams, in the shape the page keeps
 * (see epa.js). They follow the made-up xP loosely, as the two real ratings do.
 */
export function demoEpa(team) {
  const random = randomSource(6238);
  const near = (value) => value * (0.85 + random() * 0.3);
  const answer = Object.entries(demoXp(team).teams).map(([number, xp]) => {
    const auto = near(xp.auto);
    const teleop = near(xp.teleop);
    const endgame = random() * 15;
    return {
      team: Number(number),
      event: DEMO_EVENT_KEY,
      epa: {
        total_points: auto + teleop + endgame,
        breakdown: { auto_points: auto, teleop_points: teleop, endgame_points: endgame },
      },
    };
  });
  return toEpaFile(DEMO_EVENT_KEY, answer, new Date(0));
}
