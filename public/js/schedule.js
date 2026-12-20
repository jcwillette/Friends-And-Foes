// Pure schedule logic: no network and no page access, so it can be unit-tested.
// Input is the match list from The Blue Alliance (TBA) API v3, endpoint
// /event/{event_key}/matches/simple.

/** "frc5687" -> "5687" */
export function teamNumber(teamKey) {
  return String(teamKey).replace(/^frc/, '');
}

/** 5687 or "5687" -> "frc5687" */
export function teamKey(number) {
  return `frc${String(number).trim().replace(/^frc/, '')}`;
}

/** A match counts as played once TBA has a start time or a score for it. */
function isPlayed(match) {
  const red = match.alliances?.red?.score;
  const blue = match.alliances?.blue?.score;
  const hasScore = Number.isFinite(red) && Number.isFinite(blue) && red >= 0 && blue >= 0;
  return match.actual_time != null || hasScore;
}

/**
 * Keep only qualification matches, in play order, in a compact shape.
 * `time` is TBA's predicted start if it has one, otherwise the scheduled start
 * (Unix seconds, or null).
 */
export function normalizeQuals(matches) {
  return (matches ?? [])
    .filter((m) => m.comp_level === 'qm')
    .sort((a, b) => a.match_number - b.match_number)
    .map((m, index) => ({
      index,
      key: m.key,
      number: m.match_number,
      red: m.alliances.red.team_keys ?? [],
      blue: m.alliances.blue.team_keys ?? [],
      redScore: m.alliances.red.score,
      blueScore: m.alliances.blue.score,
      winner: m.winning_alliance ?? '',
      time: m.predicted_time ?? m.time ?? null,
      played: isPlayed(m),
    }));
}

/**
 * Work out which match is running.
 *
 * TBA does not publish a "now playing" flag; it only posts results, a few
 * minutes after each match ends. So the running match is taken to be the one
 * right after the latest match with a posted result.
 *
 * status: 'no_schedule' | 'not_started' | 'in_progress' | 'complete'
 */
export function findCurrent(quals) {
  if (!quals.length) return { status: 'no_schedule', index: -1 };
  let lastPlayed = -1;
  quals.forEach((m, i) => {
    if (m.played) lastPlayed = i;
  });
  if (lastPlayed === -1) return { status: 'not_started', index: 0 };
  if (lastPlayed === quals.length - 1) return { status: 'complete', index: lastPlayed };
  return { status: 'in_progress', index: lastPlayed + 1 };
}

/** Which alliance a team is on in a match: 'red', 'blue' or null. */
export function sideOf(match, team) {
  if (match.red.includes(team)) return 'red';
  if (match.blue.includes(team)) return 'blue';
  return null;
}

// Order candidates: a last look outranks everything, then the sooner match
// with us, then driver-station order so the result is stable.
function compareEntries(a, b) {
  return (
    Number(b.lastLook) - Number(a.lastLook) ||
    a.match.index - b.match.index ||
    a.side.localeCompare(b.side) ||
    a.station - b.station
  );
}

/**
 * Who is worth watching in the match at `index`?
 *
 * friends: teams in this match that will later be on our alliance.
 * foes:    teams in this match that will later be against us.
 *
 * Each entry describes the team's spot in THIS match (side, station) and the
 * NEXT match where it meets us in that role (match, matchesAway). `laterLooks`
 * lists the matches it plays between now and then; when that is empty, this is
 * the last look (`lastLook`).
 */
export function watchList(quals, index, us) {
  const current = quals[index];
  if (!current) return null;

  const friends = [];
  const foes = [];

  for (const side of ['red', 'blue']) {
    current[side].forEach((team, i) => {
      if (team === us) return;

      const theirLater = [];
      let withUs = null;
      let againstUs = null;

      for (let j = index + 1; j < quals.length; j += 1) {
        const later = quals[j];
        const theirSide = sideOf(later, team);
        if (!theirSide) continue;
        theirLater.push(later);
        const ourSide = sideOf(later, us);
        if (!ourSide) continue;
        if (ourSide === theirSide) withUs ??= later;
        else againstUs ??= later;
      }

      const entry = (match) => {
        const laterLooks = theirLater
          .filter((m) => m.index < match.index)
          .map((m) => m.number);
        return {
          team,
          side,
          station: i + 1,
          match,
          matchesAway: match.index - index,
          laterLooks,
          lastLook: laterLooks.length === 0,
        };
      };

      if (withUs) friends.push(entry(withUs));
      if (againstUs) foes.push(entry(againstUs));
    });
  }

  friends.sort(compareEntries);
  foes.sort(compareEntries);

  const ourSide = sideOf(current, us);
  return {
    match: current,
    us: ourSide ? { side: ourSide, station: current[ourSide].indexOf(us) + 1 } : null,
    friends,
    foes,
  };
}

/**
 * Pick one team per scout. If the same team tops both lists, the scout with
 * the weaker claim takes their next candidate so the two scouts do not watch
 * the same robot. `shared` is true when there is no other candidate.
 */
export function assignPicks(friends, foes) {
  let friend = friends[0] ?? null;
  let foe = foes[0] ?? null;
  let shared = false;

  if (friend && foe && friend.team === foe.team) {
    const friendAlt = friends[1];
    const foeAlt = foes[1];
    if (friendAlt && foeAlt) {
      if (compareEntries(friend, foe) <= 0) foe = foeAlt;
      else friend = friendAlt;
    } else if (foeAlt) {
      foe = foeAlt;
    } else if (friendAlt) {
      friend = friendAlt;
    } else {
      shared = true;
    }
  }
  return { friend, foe, shared };
}

/** The next match after `index` with somebody to watch in `role` ('friends' | 'foes'). */
export function nextCandidate(quals, index, us, role) {
  for (let j = index + 1; j < quals.length; j += 1) {
    const list = watchList(quals, j, us);
    if (list[role].length) return { match: list.match, entry: list[role][0] };
  }
  return null;
}

/** Picks for the `count` matches after `index`, for planning ahead. */
export function comingUp(quals, index, us, count) {
  const rows = [];
  for (let j = index + 1; j < quals.length && rows.length < count; j += 1) {
    const list = watchList(quals, j, us);
    rows.push({ match: list.match, us: list.us, ...assignPicks(list.friends, list.foes) });
  }
  return rows;
}

/** Our own qualification matches, with partners, opponents and results. */
export function ourSchedule(quals, us) {
  return quals
    .filter((m) => sideOf(m, us))
    .map((m) => {
      const side = sideOf(m, us);
      const other = side === 'red' ? 'blue' : 'red';
      let result = null;
      if (m.played) {
        if (m.winner === side) result = 'Win';
        else if (m.winner === other) result = 'Loss';
        else result = 'Tie';
      }
      return {
        match: m,
        side,
        partners: m[side].filter((t) => t !== us),
        opponents: m[other],
        result,
        ourScore: m[`${side}Score`],
        theirScore: m[`${other}Score`],
      };
    });
}
