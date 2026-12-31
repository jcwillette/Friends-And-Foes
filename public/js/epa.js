// Team ratings ("EPA", Expected Points Added) from Statbotics, read from the
// mirror that FRC Team 6238 runs. The original, statbotics.io, has been down
// or showing errors since summer 2026.
//
// The mirror's API is free, needs no key and allows requests from web pages,
// so the page asks it directly. Its guide asks apps to fetch a whole event in
// one request and to keep a copy, which is what this file and app.js do.
// Guide: https://statbotics.popcornpenguins.com/docs/api

export const EPA_BASE_URL = 'https://api-statbotics.popcornpenguins.com/v3';
export const EPA_SITE_URL = 'https://statbotics.popcornpenguins.com';

const EVENT_KEY = /^\d{4}[a-z0-9]+$/;
const TIMEOUT_MS = 15_000;

const round1 = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : null;

/**
 * A team's EPA from one record of /v3/team_events. Since June 2026
 * `epa.total_points` is a number; before then it was { mean, sd }, so both
 * are read.
 */
function totalPoints(record) {
  const total = record?.epa?.total_points;
  return round1(total && typeof total === 'object' ? total.mean : total);
}

/**
 * Convert the mirror's answer for /v3/team_events?event={eventKey} into the
 * shape the page keeps: { eventKey, fetchedAt, teamCount, teams: { "5687": {...} } }.
 * `rank` is the team's place at this event by EPA, 1 = highest.
 */
export function toEpaFile(eventKey, answer, fetchedAt = new Date()) {
  const rated = [];
  for (const record of Array.isArray(answer) ? answer : []) {
    const epa = totalPoints(record);
    if (!record?.team || epa == null) continue;
    if (record.event && record.event !== eventKey) continue;
    const parts = record.epa.breakdown ?? {};
    rated.push({
      number: String(record.team),
      epa,
      auto: round1(parts.auto_points),
      teleop: round1(parts.teleop_points),
      endgame: round1(parts.endgame_points),
    });
  }
  rated.sort((a, b) => b.epa - a.epa || Number(a.number) - Number(b.number));

  const teams = {};
  rated.forEach(({ number, ...rest }, index) => {
    // Equal ratings share a place.
    const rank = index > 0 && rated[index - 1].epa === rest.epa ? teams[rated[index - 1].number].rank : index + 1;
    teams[number] = { ...rest, rank };
  });
  return { eventKey, fetchedAt: new Date(fetchedAt).toISOString(), teamCount: rated.length, teams };
}

/** True for ratings this page can use. */
export function isEpaFile(file) {
  return Boolean(file && typeof file === 'object' && file.teams && typeof file.teams === 'object');
}

/** One team's rating, or null. `team` is "frc5687" or "5687". */
export function teamEpa(file, team) {
  if (!isEpaFile(file)) return null;
  const entry = file.teams[String(team).replace(/^frc/, '')];
  return entry && typeof entry.epa === 'number' ? entry : null;
}

/** The address of the one request that returns every team at an event. */
export const eventEpaUrl = (eventKey) =>
  `${EPA_BASE_URL}/team_events?event=${encodeURIComponent(eventKey)}&limit=1000`;

/**
 * Every team's EPA at an event, or null when there is none (the mirror does
 * not know the event, it is busy, or there is no connection).
 */
export async function fetchEventEpa(eventKey) {
  if (!EVENT_KEY.test(String(eventKey))) return null;
  try {
    const response = await fetch(eventEpaUrl(eventKey), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const file = toEpaFile(eventKey, await response.json());
    return file.teamCount ? file : null;
  } catch {
    return null;
  }
}
