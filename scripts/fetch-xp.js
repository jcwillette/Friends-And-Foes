// Fetches team ratings (xP) from match13 and writes one file per event into
// public/data/xp/, for the page to read: `npm run fetch:xp`.
//
// Reads MATCH13_API_KEY from the environment and never prints it. The Deploy
// workflow runs this just before publishing, so the key stays in the
// repository's secrets and is not part of the published page.
//
// Covers every event the team attends last season, this season and next.
// Optional: TEAM (default: DEFAULT_TEAM) and YEARS (for example "2026,2027").
// With REQUIRE_MATCH13 set, a missing key or a failed request is an error.
//
// Docs: https://www.match13.com/docs/api

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { DEFAULT_TEAM } from '../public/js/settings.js';
import { XP_FOLDER, toXpFile } from '../public/js/xp.js';

const BASE_URL = 'https://actions.match13.com';
const OUT_DIR = fileURLToPath(new URL(`../public/${XP_FOLDER}/`, import.meta.url));

const key = (process.env.MATCH13_API_KEY ?? '').trim();
const team = (process.env.TEAM ?? DEFAULT_TEAM).replace(/\D/g, '') || DEFAULT_TEAM;
const required = Boolean(process.env.REQUIRE_MATCH13);
const thisYear = new Date().getFullYear();
const years = process.env.YEARS
  ? process.env.YEARS.split(',').map((y) => Number(y.trim())).filter(Boolean)
  : [thisYear - 1, thisYear, thisYear + 1];

function stop(message) {
  console.log(`${required ? 'FAILED' : 'SKIPPED'}: ${message}`);
  if (!required) console.log(`::warning::match13 ratings not published. ${message}`);
  process.exit(required ? 1 : 0);
}

async function get(path) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  });
  if (response.status === 404) return null;
  if (response.status === 401 || response.status === 403) {
    throw new Error(`match13 rejected the API key (HTTP ${response.status}).`);
  }
  if (response.status === 429) {
    throw new Error(`match13's request limit was reached (retry after ${response.headers.get('retry-after') ?? '?'} s).`);
  }
  if (!response.ok) throw new Error(`match13 returned an error (HTTP ${response.status}) for ${path}.`);
  return response.json();
}

if (!key) stop('MATCH13_API_KEY is not set.');

try {
  const eventKeys = [];
  for (const year of years) {
    const answer = await get(`/v1/teams/${team}/years/${year}/events`);
    const keys = (answer?.events ?? []).map((e) => e.eventKey).filter((k) => /^\d{4}[a-z0-9]+$/.test(k ?? ''));
    console.log(`Season ${year}: match13 lists ${keys.length} event(s) for team ${team}.`);
    eventKeys.push(...keys);
  }
  if (!eventKeys.length) throw new Error(`match13 lists no events for team ${team}.`);

  // Start clean, so an event that is no longer listed does not linger.
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });

  let written = 0;
  for (const eventKey of eventKeys) {
    const file = toXpFile(eventKey, await get(`/v1/events/${eventKey}/teams`));
    if (!file.teamCount) {
      console.log(`  ${eventKey}: no ratings yet.`);
      continue;
    }
    await writeFile(`${OUT_DIR}${eventKey}.json`, JSON.stringify(file));
    written += 1;
    const ours = file.teams[team];
    console.log(
      `  ${eventKey}: ${file.teamCount} teams` +
        (ours ? `; team ${team} has xP ${ours.xp}, ${ours.rank} of ${file.teamCount}.` : '.'),
    );
  }
  if (!written) throw new Error('No event had any ratings.');
  console.log(`\nPASSED: wrote ratings for ${written} event(s) to public/${XP_FOLDER}/.`);
} catch (error) {
  stop(error.message);
}
