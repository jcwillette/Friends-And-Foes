// Page wiring: loads data from The Blue Alliance and draws the screen.
// The decisions about who to watch live in schedule.js.

import { DEMO_EVENT_KEY, DEMO_EVENT_NAME, demoEpa, demoEvent, demoMatches, demoTeams, demoXp } from './demo.js';
import { fetchEventEpa, isEpaFile, teamEpa } from './epa.js';
import { localDate, pickEvent, sortEvents } from './events.js';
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
} from './schedule.js';
import { BUILT_IN_API_KEY, BUILT_IN_FIRST_KEY, BUILT_IN_FIRST_USERNAME } from './config.js';
import * as first from './first.js';
import { SOURCE_NAMES, askWithBackup } from './source.js';
import {
  buildShareLink,
  cleanTeam,
  effectiveApiKey,
  effectiveFirst,
  loadSettings,
  parseHash,
  saveSettings,
} from './settings.js';
import * as tba from './tba.js';
import { fetchEventXp, formatXp, isXpFile, ordinal, teamXp } from './xp.js';

const POLL_MS = 30_000; // Kind to both data sources; TBA caches answers for about a minute anyway.
const COMING_UP_COUNT = 6;
const CACHE_KEY = 'friends-and-foes.cache';
const XP_CHECK_MS = 5 * 60_000; // The ratings file changes only when the page is republished.
const EPA_CHECK_MS = 2 * 60_000; // EPA moves after each match; one small request covers the whole event.

const state = {
  settings: loadSettings(),
  events: [], // the team's events, oldest first
  event: null, // the event on screen
  quals: [], // qualification matches of that event
  nicknames: {}, // team key -> nickname
  nicknamesFor: null, // event key the nicknames belong to
  xp: null, // match13 ratings for the event on screen (see xp.js), or null
  xpFor: null, // event key the ratings were last looked up for
  xpCheckedAt: 0, // when they were last looked up
  epa: null, // Statbotics ratings for the event on screen (see epa.js), or null
  epaFor: null, // event key those were last looked up for
  epaCheckedAt: 0, // when they were last looked up
  updatedAt: null, // when the schedule was last fetched
  error: null, // message from the last failed fetch
  source: null, // 'first' or 'tba': where the schedule on screen came from
  firstError: null, // why FIRST was passed over when the backup answered
  selected: null, // match index chosen by hand; null = follow the live match
  loading: false,
};

let lastMainSignature = '';
let loadToken = 0;

const $ = (id) => document.getElementById(id);

/** Build a DOM element. Text always goes in as text, never as HTML. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}

// ---------- formatting ----------

/** The sign-in details in use: saved on this device, otherwise built into the page. */
const apiKey = () => effectiveApiKey(state.settings, BUILT_IN_API_KEY);
const firstSignIn = () =>
  effectiveFirst(state.settings, BUILT_IN_FIRST_USERNAME, BUILT_IN_FIRST_KEY);
const hasSource = () => Boolean(firstSignIn() || apiKey());
const builtInFirst = Boolean(effectiveFirst(null, BUILT_IN_FIRST_USERNAME, BUILT_IN_FIRST_KEY));

/** Ask FIRST, falling back to The Blue Alliance. */
const ask = (askFirst, askTba) =>
  askWithBackup({ first: firstSignIn(), tbaKey: apiKey(), askFirst, askTba });

/** Events over several years; fails only if every year fails. */
async function eventsForYears(years, fetchYear) {
  const results = await Promise.allSettled(years.map(fetchYear));
  const loaded = results.filter((r) => r.status === 'fulfilled');
  if (!loaded.length) throw results[0].reason;
  return loaded.flatMap((r) => r.value);
}
const ourKey = () => teamKey(state.settings.team);
const ourNumber = () => state.settings.team;
const sideName = (side) => (side === 'red' ? 'Red' : 'Blue');
const nickname = (team) => state.nicknames[team] ?? '';

function clock(date, withSeconds = false) {
  return date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: withSeconds ? '2-digit' : undefined,
    hour12: false,
  });
}

/** Match time as 24-hour "14:32", with the weekday when it is not today. */
function matchTime(seconds) {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  const time = clock(date);
  if (localDate(date) === localDate()) return time;
  return `${date.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`;
}

function joinWords(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const teamList = (teams) => joinWords(teams.map(teamNumber));

// ---------- saved copy for bad venue internet ----------

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function writeCache() {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        team: state.settings.team,
        events: state.events,
        eventKey: state.event?.key ?? null,
        quals: state.quals,
        nicknames: state.nicknames,
        xp: state.xp,
        epa: state.epa,
        savedAt: state.updatedAt?.getTime() ?? null,
      }),
    );
  } catch {
    // Storage full or blocked: the app simply will not work offline.
  }
}

// ---------- loading ----------

function chooseEvent() {
  const wanted = state.settings.eventKey;
  if (wanted === DEMO_EVENT_KEY) return demoEvent();
  if (wanted !== 'auto') {
    return (
      state.events.find((e) => e.key === wanted) ?? {
        key: wanted,
        name: wanted,
        start_date: '',
        end_date: '',
      }
    );
  }
  return pickEvent(state.events, localDate());
}

async function loadEvents() {
  const { team } = state.settings;
  const year = new Date().getFullYear();
  const years = [year - 1, year, year + 1];

  try {
    const { value } = await ask(
      (signIn) => eventsForYears(years, (y) => first.fetchTeamEvents(team, y, signIn)),
      (key) => eventsForYears(years, (y) => tba.fetchTeamEvents(teamKey(team), y, key)),
    );
    state.events = sortEvents(value);
    state.error = null;
  } catch (error) {
    state.error = error.message;
    const cache = readCache();
    if (cache?.team === team && Array.isArray(cache.events)) state.events = cache.events;
  }
  state.event = chooseEvent();
}

/** Fill in the made-up event. It needs no network, so it cannot fail. */
function loadDemo() {
  const { team } = state.settings;
  state.quals = normalizeQuals(demoMatches(team));
  state.nicknames = Object.fromEntries(demoTeams(team).map((t) => [t.key, t.nickname]));
  state.nicknamesFor = DEMO_EVENT_KEY;
  state.xp = demoXp(team);
  state.xpFor = DEMO_EVENT_KEY;
  state.epa = demoEpa(team);
  state.epaFor = DEMO_EVENT_KEY;
  state.updatedAt = new Date();
  state.error = null;
  if (state.selected != null && state.selected >= state.quals.length) state.selected = null;
  render();
}

async function refresh() {
  const event = state.event;
  if (event?.key === DEMO_EVENT_KEY) {
    loadDemo();
    return;
  }
  if (!event || !hasSource()) {
    render();
    return;
  }
  const token = loadToken;

  try {
    const answer = await ask(
      (signIn) => first.fetchEventMatches(event.key, signIn, event.timezone),
      (key) => tba.fetchEventMatches(event.key, key),
    );
    if (token !== loadToken) return; // settings changed while we waited
    state.quals = normalizeQuals(answer.value);
    state.source = answer.source;
    state.firstError = answer.firstError;
    state.updatedAt = new Date();
    state.error = null;
  } catch (error) {
    if (token !== loadToken) return;
    state.error = error.message;
    if (!state.quals.length) {
      const cache = readCache();
      if (cache?.eventKey === event.key && Array.isArray(cache.quals)) {
        state.quals = cache.quals;
        state.nicknames = cache.nicknames ?? {};
        state.nicknamesFor = event.key;
        if (isXpFile(cache.xp) && cache.xp.eventKey === event.key) state.xp = cache.xp;
        if (isEpaFile(cache.epa) && cache.epa.eventKey === event.key) state.epa = cache.epa;
        state.updatedAt = cache.savedAt ? new Date(cache.savedAt) : null;
      }
    }
  }

  // Team nicknames are a nicety; fetch once per event and carry on without them.
  if (state.nicknamesFor !== event.key && !state.error) {
    try {
      const { value: teams } = await ask(
        (signIn) => first.fetchEventTeams(event.key, signIn),
        (key) => tba.fetchEventTeams(event.key, key),
      );
      if (token !== loadToken) return;
      state.nicknames = Object.fromEntries(teams.map((t) => [t.key, t.nickname ?? '']));
      state.nicknamesFor = event.key;
    } catch {
      // Numbers alone are enough to scout with.
    }
  }

  // match13 ratings are a nicety too. They come from a file published beside
  // the page, so look now and then rather than on every check.
  if (state.xpFor !== event.key || Date.now() - state.xpCheckedAt > XP_CHECK_MS) {
    const xp = await fetchEventXp(event.key);
    if (token !== loadToken) return;
    // Keep ratings already on screen if this look-up failed (venue internet).
    if (xp || state.xpFor !== event.key) state.xp = xp ?? (state.xp?.eventKey === event.key ? state.xp : null);
    state.xpFor = event.key;
    state.xpCheckedAt = Date.now();
  }

  // So is EPA. It comes straight from the Statbotics mirror, which asks apps
  // to go easy on it, so look every couple of minutes rather than every check.
  if (state.epaFor !== event.key || Date.now() - state.epaCheckedAt > EPA_CHECK_MS) {
    if (state.epaFor !== event.key) {
      const cache = readCache();
      state.epa = cache?.eventKey === event.key && isEpaFile(cache.epa) && cache.epa.eventKey === event.key ? cache.epa : null;
    }
    const epa = await fetchEventEpa(event.key);
    if (token !== loadToken) return;
    // Keep ratings already on screen if this look-up failed (venue internet).
    if (epa) state.epa = epa;
    state.epaFor = event.key;
    state.epaCheckedAt = Date.now();
  }

  if (!state.error) writeCache();
  if (state.selected != null && state.selected >= state.quals.length) state.selected = null;
  render();
}

/** Load everything from scratch. `quiet` retries without flashing "Loading". */
async function loadAll({ quiet = false } = {}) {
  loadToken += 1;
  const token = loadToken;
  state.loading = true;
  if (!quiet) {
    state.quals = [];
    state.nicknames = {};
    state.nicknamesFor = null;
    state.xp = null;
    state.xpFor = null;
    state.xpCheckedAt = 0;
    state.epa = null;
    state.epaFor = null;
    state.epaCheckedAt = 0;
    state.updatedAt = null;
    state.selected = null;
    state.error = null;
    state.source = null;
    state.firstError = null;
    render();
  }

  if (hasSource()) {
    await loadEvents();
    if (token !== loadToken) return;
    fillEventSelect();
    await refresh();
    if (token !== loadToken) return;
  }
  state.loading = false;
  render();
}

// ---------- drawing ----------

function renderHeader() {
  $('kicker').textContent = `FRC ${ourNumber()} · Scouting`;
  document.title = `Friends and foes · FRC ${ourNumber()}`;
  const event = state.event;
  let line = '';
  if (event) {
    line = event.name;
    if (event.start_date) {
      line += event.start_date === event.end_date
        ? ` · ${event.start_date}`
        : ` · ${event.start_date} to ${event.end_date}`;
    }
  }
  $('event-line').textContent = line;
}

function renderStatus() {
  const status = $('status');
  status.classList.toggle('is-problem', Boolean(state.error));
  if (state.error) {
    const saved = state.updatedAt && state.quals.length
      ? ` Showing the schedule saved at ${clock(state.updatedAt)}.`
      : '';
    status.textContent = `${state.error}${saved}`;
  } else if (state.updatedAt) {
    const from = state.source ? ` · from ${SOURCE_NAMES[state.source]}` : '';
    const backup = state.firstError ? ` (backup in use. ${state.firstError})` : '';
    status.textContent = `Updated ${clock(state.updatedAt, true)}${from}${backup} · checks every ${POLL_MS / 1000} s`;
  } else {
    status.textContent = '';
  }
}

/** Says in the footer where the ratings come from and how old they are. */
function renderXpNote() {
  const note = $('xp-note');
  const fetched = state.xp?.fetchedAt ? new Date(state.xp.fetchedAt) : null;
  note.hidden = !state.xp;
  if (!state.xp) return;
  const age = state.event?.key === DEMO_EVENT_KEY
    ? 'Made up for the demo event.'
    : fetched && !Number.isNaN(fetched.getTime())
      ? `Last refreshed ${matchTime(fetched.getTime() / 1000)}.`
      : '';
  $('xp-age').textContent = age;
}

/** The same for EPA. */
function renderEpaNote() {
  const note = $('epa-note');
  const fetched = state.epa?.fetchedAt ? new Date(state.epa.fetchedAt) : null;
  note.hidden = !state.epa;
  if (!state.epa) return;
  $('epa-age').textContent = state.event?.key === DEMO_EVENT_KEY
    ? 'Made up for the demo event.'
    : fetched && !Number.isNaN(fetched.getTime())
      ? `Last refreshed ${matchTime(fetched.getTime() / 1000)}.`
      : '';
}

/** The match13 rating of the robot to watch, or nothing when there is none. */
function xpLine(team) {
  const xp = teamXp(state.xp, team);
  if (!xp) return null;
  const details = [`${ordinal(xp.rank)} of ${state.xp.teamCount} here`];
  if (xp.auto != null) details.push(`auto ${formatXp(xp.auto)}`);
  if (xp.teleop != null) details.push(`teleop ${formatXp(xp.teleop)}`);
  return el(
    'p',
    { class: 'pick-xp' },
    el('span', { class: 'pick-xp-value' }, formatXp(xp.xp)),
    el('span', { class: 'meta' }, ` xP · ${details.join(' · ')}`),
  );
}

/** The Statbotics rating of the robot to watch, or nothing when there is none. */
function epaLine(team) {
  const epa = teamEpa(state.epa, team);
  if (!epa) return null;
  const details = [`${ordinal(epa.rank)} of ${state.epa.teamCount} here`];
  if (epa.auto != null) details.push(`auto ${formatXp(epa.auto)}`);
  if (epa.teleop != null) details.push(`teleop ${formatXp(epa.teleop)}`);
  return el(
    'p',
    { class: 'pick-xp pick-epa' },
    el('span', { class: 'pick-xp-value' }, formatXp(epa.epa)),
    el('span', { class: 'meta' }, ` EPA · ${details.join(' · ')}`),
  );
}

function notice(title, ...body) {
  return el('section', { class: 'notice' }, el('h2', {}, title), ...body);
}

function selectMatch(index) {
  state.selected = index;
  render();
  window.scrollTo({ top: 0 });
}

function matchBar(current, viewIndex) {
  const total = state.quals.length;
  const match = viewIndex == null ? null : state.quals[viewIndex];
  const isLive = match && state.selected == null;

  let label;
  let meta;
  if (!match) {
    label = 'Qualification matches finished';
    meta = 'Use Previous to look back through the schedule.';
  } else if (isLive && current.status === 'not_started') {
    label = 'Up first';
    meta = `Event has not started${match.time ? ` · scheduled ${matchTime(match.time)}` : ''}`;
  } else if (isLive) {
    label = 'Now';
    meta = match.time ? `Expected ${matchTime(match.time)}` : 'First match without a posted result';
  } else {
    label = 'Preview';
    const away = current.status === 'complete' ? null : viewIndex - current.index;
    if (match.played) meta = 'Already played';
    else if (away === 0) meta = 'This is the live match';
    else if (away > 0) meta = `${away} ${away === 1 ? 'match' : 'matches'} from now${match.time ? ` · expected ${matchTime(match.time)}` : ''}`;
    else meta = match.time ? `Scheduled ${matchTime(match.time)}` : '';
  }

  const previousIndex = viewIndex == null ? total - 1 : viewIndex - 1;
  const nextIndex = viewIndex == null ? total : viewIndex + 1;

  return [
    el(
      'section',
      { class: 'matchbar', 'aria-label': 'Match' },
      el('button', {
        type: 'button',
        class: 'btn',
        id: 'previous-match',
        disabled: previousIndex < 0,
        onclick: () => selectMatch(previousIndex),
      }, 'Previous'),
      el(
        'div',
        { class: 'matchbar-title' },
        el('p', { class: 'kicker' }, label),
        match
          ? el('h2', {}, `Qualification ${match.number} `, el('span', { class: 'of' }, `of ${total}`))
          : null,
        el('p', { class: 'meta' }, meta),
      ),
      el('button', {
        type: 'button',
        class: 'btn',
        id: 'next-match',
        disabled: nextIndex >= total,
        onclick: () => selectMatch(nextIndex),
      }, 'Next'),
    ),
    state.selected != null
      ? el(
          'p',
          { class: 'live-row' },
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            id: 'back-to-live',
            onclick: () => selectMatch(null),
          }, current.status === 'complete' ? 'Leave preview' : 'Back to the live match'),
        )
      : null,
  ];
}

function ourMatchCallout(list) {
  if (!list.us) return null;
  const { side, station } = list.us;
  const other = side === 'red' ? 'blue' : 'red';
  const partners = list.match[side].filter((t) => t !== ourKey());
  return el(
    'p',
    { class: 'callout' },
    el('strong', {}, `${ourNumber()} plays in this match · ${sideName(side)} ${station}. `),
    `With ${teamList(partners)} against ${teamList(list.match[other])}.`,
  );
}

function viewSwitch() {
  const option = (value, text) =>
    el('button', {
      type: 'button',
      class: 'btn',
      'aria-pressed': String(state.settings.view === value),
      onclick: () => {
        state.settings.view = value;
        saveSettings(state.settings);
        render();
      },
    }, text);
  return el(
    'div',
    { class: 'views', role: 'group', 'aria-label': 'Which scout' },
    option('both', 'Both scouts'),
    option('friends', 'Friends'),
    option('foes', 'Foes'),
  );
}

const ROLES = {
  friends: {
    title: 'Friends scout',
    sub: 'Future alliance partners',
    noun: 'Partner',
    plural: 'partners',
    other: 'foes scout',
  },
  foes: {
    title: 'Foes scout',
    sub: 'Future opponents',
    noun: 'Opponent',
    plural: 'opponents',
    other: 'friends scout',
  },
};

function whyLine(role, entry) {
  const when = entry.matchesAway === 1 ? 'the next match' : `${entry.matchesAway} matches from now`;
  const time = entry.match.time ? ` · about ${matchTime(entry.match.time)}` : '';
  return `${ROLES[role].noun} in Q${entry.match.number} · ${when}${time}`;
}

function lookLine(entry) {
  if (entry.lastLook) return `Last look before Q${entry.match.number}.`;
  return `Plays again before then: ${joinWords(entry.laterLooks.map((n) => `Q${n}`))}.`;
}

function scoutCard(role, list, picks, viewIndex) {
  const words = ROLES[role];
  const entries = list[role];
  const pick = role === 'friends' ? picks.friend : picks.foe;
  const card = el(
    'section',
    { class: 'card', id: `card-${role}` },
    el('p', { class: 'kicker' }, words.title),
    el('p', { class: 'card-sub' }, words.sub),
  );

  if (!pick) {
    card.append(
      el('p', { class: 'pick-none' }, 'Nobody to watch'),
      el('p', { class: 'pick-why' }, `No future ${words.plural} of ${ourNumber()} are in this match.`),
    );
    const next = nextCandidate(state.quals, viewIndex, ourKey(), role);
    if (next) {
      card.append(
        el('p', { class: 'pick-why' }, `Next up: ${teamNumber(next.entry.team)} in Q${next.match.number}${next.match.time ? ` · about ${matchTime(next.match.time)}` : ''}.`),
      );
    }
    return card;
  }

  card.append(
    el('p', { class: 'pick-number' }, teamNumber(pick.team)),
    nickname(pick.team) ? el('p', { class: 'pick-name' }, nickname(pick.team)) : null,
    xpLine(pick.team),
    epaLine(pick.team),
    el(
      'p',
      { class: 'pick-where' },
      el('span', { class: `chip chip-${pick.side}` }, `${sideName(pick.side)} ${pick.station}`),
      el('span', { class: 'meta' }, `${sideName(pick.side)} alliance, station ${pick.station}`),
    ),
    el('p', { class: 'pick-why' }, whyLine(role, pick)),
    el('p', { class: pick.lastLook ? 'pick-flag' : 'meta' }, lookLine(pick)),
  );
  if (picks.shared) {
    card.append(
      el('p', { class: 'meta' }, `Both scouts have this robot: no other team in this match meets ${ourNumber()} later.`),
    );
  }

  const others = entries.filter((entry) => entry !== pick);
  if (others.length) {
    const otherPick = role === 'friends' ? picks.foe : picks.friend;
    card.append(
      el(
        'div',
        { class: 'others' },
        el('p', { class: 'others-title' }, 'Also in this match'),
        el(
          'ul',
          {},
          others.map((entry) =>
            el(
              'li',
              {},
              el('b', {}, teamNumber(entry.team)),
              ` · ${sideName(entry.side)} ${entry.station} · ${words.noun.toLowerCase()} in Q${entry.match.number}`,
              teamXp(state.xp, entry.team) ? ` · xP ${formatXp(teamXp(state.xp, entry.team).xp)}` : '',
              teamEpa(state.epa, entry.team) ? ` · EPA ${formatXp(teamEpa(state.epa, entry.team).epa)}` : '',
              entry.lastLook ? ' · last look' : '',
              otherPick && entry.team === otherPick.team ? ` · the ${words.other} has it` : '',
            ),
          ),
        ),
      ),
    );
  }
  return card;
}

function pickCell(entry) {
  if (!entry) return el('td', { class: 'muted' }, 'Nobody');
  return el(
    'td',
    {},
    entry.lastLook ? el('strong', {}, teamNumber(entry.team)) : teamNumber(entry.team),
    ' ',
    el('span', { class: 'muted pick-detail' }, `${sideName(entry.side)} ${entry.station} · Q${entry.match.number}`),
  );
}

function matchButton(match) {
  return el('button', {
    type: 'button',
    class: 'link-btn',
    'aria-label': `Show qualification ${match.number}`,
    onclick: () => selectMatch(match.index),
  }, `Q${match.number}`);
}

function comingUpSection(viewIndex) {
  const rows = comingUp(state.quals, viewIndex, ourKey(), COMING_UP_COUNT);
  if (!rows.length) return null;
  return el(
    'section',
    { class: 'section', id: 'coming-up' },
    el('h2', {}, 'Coming up'),
    el(
      'div',
      { class: 'table-wrap' },
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, ['Match', 'Time', 'Friends scout', 'Foes scout'].map((t) => el('th', { scope: 'col' }, t)))),
        el(
          'tbody',
          {},
          rows.map((row) =>
            el(
              'tr',
              {},
              el('td', {}, matchButton(row.match), ' ', row.us ? el('span', { class: 'tag' }, `${ourNumber()} plays`) : null),
              el('td', {}, matchTime(row.match.time)),
              pickCell(row.friend),
              pickCell(row.foe),
            ),
          ),
        ),
      ),
    ),
    el('p', { class: 'hint' }, `Bold means last look. Each entry shows where the robot is in that match and the match where it meets ${ourNumber()}.`),
  );
}

function ourScheduleSection(viewIndex) {
  const rows = ourSchedule(state.quals, ourKey());
  if (!rows.length) return null;
  return el(
    'section',
    { class: 'section', id: 'our-schedule' },
    el('h2', {}, `${ourNumber()} schedule`),
    el(
      'div',
      { class: 'table-wrap' },
      el(
        'table',
        {},
        el('thead', {}, el('tr', {}, ['Match', 'Time', 'Partners', 'Opponents', 'Result'].map((t) => el('th', { scope: 'col' }, t)))),
        el(
          'tbody',
          {},
          rows.map((row) =>
            el(
              'tr',
              { class: row.match.index === viewIndex ? 'is-current' : null },
              el('td', {}, matchButton(row.match), ' ', el('span', { class: 'muted' }, sideName(row.side))),
              el('td', {}, matchTime(row.match.time)),
              el('td', {}, row.partners.map(teamNumber).join(' ')),
              el('td', {}, row.opponents.map(teamNumber).join(' ')),
              el(
                'td',
                { class: row.result ? null : 'muted' },
                row.result ? `${row.result} ${row.ourScore}–${row.theirScore}` : 'To play',
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function mainContent() {
  if (!hasSource()) {
    return [
      notice(
        'One-time setup',
        el('p', {}, 'This page reads the match schedule from FIRST, which needs a free username and key.'),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: openSettings }, 'Open settings'),
      ),
    ];
  }
  if (state.loading && !state.quals.length) {
    return [notice('Loading', el('p', {}, 'Fetching the schedule.'))];
  }
  if (state.error && !state.quals.length) {
    return [
      notice(
        'No schedule loaded',
        el('p', {}, state.error),
        el('p', {}, `This page tries again every ${POLL_MS / 1000} seconds.`),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: openSettings }, 'Open settings'),
      ),
    ];
  }
  if (!state.event) {
    return [
      notice(
        'No events found',
        el('p', {}, `No events are listed for team ${ourNumber()}. Check the team number in Settings.`),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: openSettings }, 'Open settings'),
      ),
    ];
  }
  if (!state.quals.length) {
    return [
      notice(
        'Schedule not posted yet',
        el('p', {}, `There is no qualification schedule for ${state.event.name} yet. This page checks again every ${POLL_MS / 1000} seconds.`),
        el('p', {}, 'To practise, choose a past event in Settings.'),
      ),
    ];
  }

  const current = findCurrent(state.quals);
  const viewIndex = state.selected ?? (current.status === 'complete' ? null : current.index);
  const content = [...matchBar(current, viewIndex)];

  if (viewIndex != null) {
    const list = watchList(state.quals, viewIndex, ourKey());
    const picks = assignPicks(list.friends, list.foes);
    const view = state.settings.view;
    content.push(
      ourMatchCallout(list),
      viewSwitch(),
      el(
        'div',
        { class: `cards${view === 'both' ? ' is-both' : ''}` },
        view !== 'foes' ? scoutCard('friends', list, picks, viewIndex) : null,
        view !== 'friends' ? scoutCard('foes', list, picks, viewIndex) : null,
      ),
      comingUpSection(viewIndex),
    );
  }
  content.push(ourScheduleSection(viewIndex));
  return content;
}

function render() {
  renderHeader();
  renderStatus();
  renderXpNote();
  renderEpaNote();

  // Redraw the main area only when something changed, so a button the user is
  // about to press does not get replaced under their finger.
  const signature = JSON.stringify([
    hasSource() ? 1 : 0,
    state.settings.team,
    state.settings.view,
    state.event?.key,
    state.quals,
    state.nicknamesFor,
    state.xp?.eventKey,
    state.xp?.fetchedAt,
    state.epa?.eventKey,
    state.epa?.fetchedAt,
    state.selected,
    state.loading,
    Boolean(state.error),
    localDate(),
  ]);
  if (signature === lastMainSignature) return;
  lastMainSignature = signature;
  $('app').replaceChildren(...mainContent().filter(Boolean));
}

// ---------- settings dialog ----------

function fillEventSelect() {
  const select = $('event');
  const options = [
    el('option', { value: 'auto' }, 'Automatic (current or next event)'),
    el('option', { value: DEMO_EVENT_KEY }, DEMO_EVENT_NAME),
  ];
  for (const event of [...state.events].reverse()) {
    options.push(el('option', { value: event.key }, `${event.start_date} · ${event.name}`));
  }
  const wanted = state.settings.eventKey;
  if (wanted !== 'auto' && wanted !== DEMO_EVENT_KEY && !state.events.some((e) => e.key === wanted)) {
    options.push(el('option', { value: wanted }, wanted));
  }
  select.replaceChildren(...options);
  select.value = wanted;
}

function openSettings() {
  $('first-username').value = state.settings.firstUsername;
  $('first-key').value = state.settings.firstKey;
  for (const id of ['first-username', 'first-key']) {
    $(id).placeholder = builtInFirst ? 'Built in. Leave empty.' : '';
  }
  $('first-hint').hidden = builtInFirst;
  $('first-built-in').hidden = !builtInFirst;
  $('api-key').value = state.settings.apiKey;
  $('api-key').placeholder = BUILT_IN_API_KEY ? 'Built in. Leave empty.' : '';
  $('api-key-hint').hidden = Boolean(BUILT_IN_API_KEY);
  $('api-key-built-in').hidden = !BUILT_IN_API_KEY;
  $('source-problem').hidden = true;
  $('share-hint-key').hidden = builtInFirst || Boolean(BUILT_IN_API_KEY);
  $('team').value = state.settings.team;
  fillEventSelect();
  $('share-link').hidden = true;
  $('copy-result').textContent = '';
  const dialog = $('settings');
  if (!dialog.open) dialog.showModal();
}

/** The sign-in fields as typed in the dialog. */
const typedSignIn = () => ({
  firstUsername: $('first-username').value.trim(),
  firstKey: $('first-key').value.trim(),
  apiKey: $('api-key').value.trim(),
});

function onSettingsSubmit(event) {
  const team = cleanTeam($('team').value);
  const teamChanged = team !== state.settings.team;
  const draft = { ...state.settings, ...typedSignIn() };
  const usable =
    effectiveFirst(draft, BUILT_IN_FIRST_USERNAME, BUILT_IN_FIRST_KEY) ||
    effectiveApiKey(draft, BUILT_IN_API_KEY);
  if (!usable) {
    // Keep the dialog open: without a data source the page can show nothing.
    event.preventDefault();
    $('source-problem').hidden = false;
    $('first-username').focus();
    return;
  }
  state.settings = {
    ...draft,
    team,
    // Another team's event list is not loaded yet, so start it on automatic.
    eventKey: teamChanged ? 'auto' : $('event').value,
  };
  saveSettings(state.settings);
  loadAll();
}

async function copyShareLink() {
  const draft = {
    ...state.settings,
    ...typedSignIn(),
    team: cleanTeam($('team').value),
    eventKey: $('event').value,
  };
  const link = buildShareLink(`${location.origin}${location.pathname}`, draft);
  const field = $('share-link');
  field.value = link;
  field.hidden = false;
  try {
    await navigator.clipboard.writeText(link);
    $('copy-result').textContent = 'Link copied.';
  } catch {
    field.select();
    $('copy-result').textContent = 'Copy the link above.';
  }
}

// ---------- start ----------

function start() {
  // A scout link carries settings after the "#". Save them, then clean the address bar.
  const fromLink = parseHash(location.hash);
  if (Object.keys(fromLink).length) {
    state.settings = { ...state.settings, ...fromLink };
    saveSettings(state.settings);
    history.replaceState(null, '', `${location.pathname}${location.search}`);
  }

  $('open-settings').addEventListener('click', openSettings);
  $('cancel-settings').addEventListener('click', () => $('settings').close());
  $('settings-form').addEventListener('submit', onSettingsSubmit);
  $('copy-link').addEventListener('click', copyShareLink);

  const refreshIfVisible = () => {
    if (document.hidden || state.loading || !hasSource()) return;
    // If the event list never arrived (no signal at start-up), start over.
    if (state.events.length) refresh();
    else loadAll({ quiet: true });
  };
  setInterval(refreshIfVisible, POLL_MS);
  document.addEventListener('visibilitychange', refreshIfVisible);
  window.addEventListener('online', refreshIfVisible);

  if (hasSource()) loadAll();
  else {
    render();
    openSettings();
  }
}

start();
