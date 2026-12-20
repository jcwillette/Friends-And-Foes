// Live check of the FIRST API sign-in: `npm run check:first`.
//
// Reads FIRST_API_USERNAME and FIRST_API_KEY from the environment, asks FIRST
// for a team's events and one event's schedule, results and team list, and
// prints a summary. It never prints the username or key.
//
// Optional: TEAM (default 5687) and SEASON (default: this year, then last).

import { FirstError, fetchEventMatches, fetchEventTeams, fetchTeamEvents } from '../public/js/first.js';
import { findCurrent, normalizeQuals } from '../public/js/schedule.js';

const credentials = {
  username: (process.env.FIRST_API_USERNAME ?? '').trim(),
  key: (process.env.FIRST_API_KEY ?? '').trim(),
};
const team = (process.env.TEAM ?? '5687').trim();

if (!credentials.username || !credentials.key) {
  console.log('SKIPPED: FIRST_API_USERNAME or FIRST_API_KEY is not set.');
  process.exit(process.env.REQUIRE_FIRST ? 1 : 0);
}

const thisYear = new Date().getFullYear();
const seasons = process.env.SEASON ? [Number(process.env.SEASON)] : [thisYear, thisYear - 1];

try {
  let events = [];
  let season;
  for (season of seasons) {
    events = await fetchTeamEvents(team, season, credentials);
    console.log(`Sign-in accepted. Season ${season}: FIRST lists ${events.length} event(s) for team ${team}.`);
    if (events.length) break;
  }
  if (!events.length) throw new FirstError(`No events found for team ${team}.`, 404);

  for (const e of events) console.log(`  ${e.key}  ${e.start_date} to ${e.end_date}  ${e.name}  [${e.timezone}]`);

  // The latest event that has started is the one most likely to have a schedule.
  const today = new Date().toISOString().slice(0, 10);
  const started = events.filter((e) => e.start_date <= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const event = started.at(-1) ?? events[0];

  const quals = normalizeQuals(await fetchEventMatches(event.key, credentials, event.timezone));
  const played = quals.filter((m) => m.played).length;
  console.log(`\n${event.name}: ${quals.length} qualification matches, ${played} with results.`);
  if (quals.length) {
    const show = (m) =>
      `  Q${m.number} at ${new Date(m.time * 1000).toISOString()}: red ${m.red.join(' ')} (${m.redScore}), blue ${m.blue.join(' ')} (${m.blueScore})`;
    console.log(show(quals[0]));
    console.log(show(quals.at(-1)));
    console.log(`  Current-match status: ${findCurrent(quals).status}`);
    const ours = quals.filter((m) => [...m.red, ...m.blue].includes(`frc${team}`)).length;
    console.log(`  Team ${team} plays in ${ours} of them.`);
    const sixEach = quals.every((m) => m.red.length === 3 && m.blue.length === 3);
    if (!sixEach) throw new FirstError('A match does not have three teams per alliance.', 0);
  }

  const teams = await fetchEventTeams(event.key, credentials);
  const us = teams.find((t) => t.key === `frc${team}`);
  console.log(`  ${teams.length} teams listed; team ${team} is "${us?.nickname ?? 'not found'}".`);
  console.log('\nPASSED: the FIRST API works with these sign-in details.');
} catch (error) {
  console.log(`FAILED: ${error.message}${error.status ? ` (HTTP ${error.status})` : ''}`);
  process.exit(1);
}
