// Team ratings ("xP", expected points) from match13.com.
//
// match13's API cannot be called from a web page: it sends no cross-origin
// headers and its key must stay private. So the Deploy workflow asks match13
// (scripts/fetch-xp.js) and publishes one small file per event beside the
// page, at data/xp/<event key>.json. The page only ever reads that file.
// Docs: https://www.match13.com/docs/api

export const XP_FOLDER = 'data/xp';

const round1 = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : null;

/**
 * Convert match13's answer for /v1/events/{eventKey}/teams into the file the
 * page reads: { eventKey, fetchedAt, teamCount, teams: { "5687": {...} } }.
 * `xp` is the rating now (`xpEnd`), or the one the team brought to the event.
 * `rank` is the team's place at this event by xP, 1 = highest.
 */
export function toXpFile(eventKey, answer, fetchedAt = new Date()) {
  const rated = [];
  for (const team of answer?.teams ?? []) {
    const xp = round1(team.xpEnd ?? team.xpStart);
    if (!team.teamNumber || xp == null) continue;
    rated.push({
      number: String(team.teamNumber),
      xp,
      auto: round1(team.xAuto),
      teleop: round1(team.xTele),
      endgame: round1(team.xEnd),
    });
  }
  rated.sort((a, b) => b.xp - a.xp || Number(a.number) - Number(b.number));

  const teams = {};
  rated.forEach(({ number, ...rest }, index) => {
    // Equal ratings share a place.
    const rank = index > 0 && rated[index - 1].xp === rest.xp ? teams[rated[index - 1].number].rank : index + 1;
    teams[number] = { ...rest, rank };
  });
  return { eventKey, fetchedAt: new Date(fetchedAt).toISOString(), teamCount: rated.length, teams };
}

/** True for a file this page can use. */
export function isXpFile(file) {
  return Boolean(file && typeof file === 'object' && file.teams && typeof file.teams === 'object');
}

/** One team's rating from a file, or null. `team` is "frc5687" or "5687". */
export function teamXp(file, team) {
  if (!isXpFile(file)) return null;
  const entry = file.teams[String(team).replace(/^frc/, '')];
  return entry && typeof entry.xp === 'number' ? entry : null;
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/** Always one decimal, so ratings line up: 87 -> "87.0". */
export const formatXp = (value) => value.toFixed(1);

/**
 * The published ratings for an event, or null when there are none (event not
 * covered, no match13 key set up, or no connection).
 */
export async function fetchEventXp(eventKey) {
  if (!/^\d{4}[a-z0-9]+$/.test(String(eventKey))) return null;
  try {
    const response = await fetch(`${XP_FOLDER}/${eventKey}.json`, { cache: 'no-cache' });
    if (!response.ok) return null;
    const file = await response.json();
    return isXpFile(file) ? file : null;
  } catch {
    return null;
  }
}
