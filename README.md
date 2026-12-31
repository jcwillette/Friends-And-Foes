# Friends and foes

A web page for FRC scouts. During qualification matches it looks up which match
is running, reads team 5687's schedule, and tells two scouts which robot to
watch:

- **Friends scout:** a team in this match that will be on 5687's alliance later.
- **Foes scout:** a team in this match that will play against 5687 later.

It runs entirely in the browser of a phone or laptop. There is no server to
maintain and nothing to install.

## How it decides

Match data comes from FIRST's official
[FRC Events API](https://frc-api-docs.firstinspires.org/). If FIRST cannot be
reached or rejects the sign-in, the page asks
[The Blue Alliance](https://www.thebluealliance.com/) (TBA) instead, through its
[read API](https://www.thebluealliance.com/apidocs/v3). The line at the top of
the page says which source the schedule on screen came from.

1. **Which match is running.** Neither source has a "now playing" signal. Each
   posts a result shortly after the match ends. The page therefore treats the
   match right after the latest posted result as the current one, and checks
   for new results every 30 seconds.
2. **Who to watch.** For each of the other teams in that match, the page finds
   the next match where the team is with 5687 (a friend) or against 5687 (a
   foe).
3. **Who comes first.** Each scout gets one robot. A team that does not play
   again before it meets 5687 is a "last look" and goes first. After that, the
   team that meets 5687 soonest goes first.
4. **No doubling up.** If the same team tops both lists, one scout takes their
   next candidate, unless there is no other candidate.

Beside each robot to watch, the page shows the team's **xP**, its rating from
[match13](https://www.match13.com/): the rating itself, the team's place among
the teams at the event, and the autonomous and teleop parts. See
[Team ratings](#4-team-ratings-from-match13-optional) below.

Under it is the team's **EPA** (Expected Points Added), its rating from
Statbotics, shown the same way. The original site, statbotics.io, has been down
or showing errors since summer 2026, so the page reads the
[copy that FRC Team 6238 runs](https://statbotics.popcornpenguins.com/). That
copy's [API](https://statbotics.popcornpenguins.com/docs/api) is free and needs
no key, so there is nothing to set up. The page asks it for the whole event in
one request, about every 2 minutes, and keeps the last answer for when the
venue's internet drops.

The page also lists the picks for the next six matches and 5687's full
schedule. Previous and Next step through matches by hand, which is useful when
results are slow to post.

## Set up

### 1. Get the sign-in details (once, free)

- **FIRST (main source).** Request a username and key at
  <https://frc-events.firstinspires.org/services/API>. FIRST emails them.
- **The Blue Alliance (backup).** Sign in at
  <https://www.thebluealliance.com/account>, add a key under "Read API Keys"
  and copy it.

Both only allow reading public match data. The page works with either one
alone; with both, FIRST is used and TBA steps in when FIRST fails.

### 2. Publish the page (once)

1. In this repository on GitHub, open **Settings > Pages**.
2. Under **Source**, choose **GitHub Actions**.
3. Merge a change into `main`, or run the **Deploy** workflow from the
   **Actions** tab.

The page is then served at `https://jcwillette.github.io/Friends-And-Foes/`.

### 3. Build the sign-in details into the page (once)

1. In this repository on GitHub, open **Settings > Secrets and variables >
   Actions**.
2. Press **New repository secret** and add each of these:

   | Secret | Value |
   |---|---|
   | `FIRST_API_USERNAME` | The FIRST username |
   | `FIRST_API_KEY` | The FIRST key (authorization token) |
   | `TBA_API_KEY` | The Blue Alliance key |

3. Run the **Deploy** workflow from the **Actions** tab.

Every device that opens the page then works without pasting anything. The
details are not stored in this repository, but they are part of the published
page, so anyone who inspects the page can read them. They only allow reading
public match data, and they can be replaced at any time by changing the secrets
and deploying again.

Without the secrets, each device asks for the details in **Settings** instead,
and **Copy scout link** makes a link that carries them to other scouts. Details
entered in **Settings** are used on that device in place of the built-in ones.

### 4. Team ratings from match13 (optional)

1. Sign in at <https://www.match13.com/> and create an API key on the account
   page.
2. Add it as the repository secret `MATCH13_API_KEY`, in the same place as the
   secrets above.
3. Run the **Deploy** workflow from the **Actions** tab.

match13's API cannot be called from a web page (see its
[API docs](https://www.match13.com/docs/api)), so the **Deploy** workflow
fetches the ratings instead and publishes them as small files beside the page
(`data/xp/<event>.json`). The workflow runs on every change to `main` and about
every 30 minutes, so ratings on the page can be up to about half an hour old.
The footer of the page shows when they were last refreshed.

Unlike the sign-in details in step 3, this key is **not** part of the published
page. Only the ratings are.

Ratings are fetched for the events of the default team (`DEFAULT_TEAM`) last
season, this season and next. Without the secret, or for any other event, the
page simply shows no ratings.

## At an event

- Leave **Event** on "Automatic". The page shows the event 5687 is attending
  today, otherwise the next one.
- Each scout can press **Friends** or **Foes** to see only their own robot.
- The coloured tag (for example `RED 2`) is the alliance colour and driver
  station of the robot in the current match.
- If the venue internet drops, the page keeps showing the last schedule it
  loaded and says so at the top. Use Previous and Next to keep up by hand.

To practise before an event, choose a past event in **Settings** and step
through its matches.

To see a match day in progress when no real event is on, choose **Demo event** in
**Settings**. Its teams and matches are made up, it is always part-way through
qualification, and one more match completes every 7 minutes. Adding `#event=demo`
to the page address selects it too.

## Limits

- "Now" can lag the field by a few minutes, because it depends on when
  results are posted.
- Only qualification matches are covered.
- FIRST gives match times as the clock time at the venue. The page converts
  them using the event's time zone for the zones FRC events are commonly held
  in; for any other zone it assumes the device is in the venue's time zone.
- The fallback to TBA assumes both sources use the same event code (for example
  `MEPIN` and `2027mepin`), which holds for nearly all events.
- The page does not know which robots your scouts have already watched.
- match13 ratings are refreshed about every 30 minutes, not after every match,
  and only for the default team's events.

## Development

Requires [Node.js](https://nodejs.org/) 20 or newer. There are no packages to
install.

```bash
npm start
```

```bash
npm test
```

```bash
FIRST_API_USERNAME=... FIRST_API_KEY=... npm run check:first
```

```bash
MATCH13_API_KEY=... npm run fetch:xp
```

`npm start` serves the page at <http://localhost:8000>. `npm test` runs the
unit tests. `npm run check:first` makes real requests to FIRST to confirm a
username and key work; pull requests run it with the repository secrets.
`npm run fetch:xp` fetches the match13 ratings into `public/data/xp/` (not
committed), so they show up under `npm start`; pull requests run it too.

| Path | Purpose |
|---|---|
| `public/index.html`, `public/css/` | The page and its styling |
| `public/js/schedule.js` | Decides the current match and who to watch |
| `public/js/events.js` | Chooses which event to show |
| `public/js/first.js` | Fetches data from FIRST and converts it to TBA's shape |
| `public/js/tba.js` | Fetches data from The Blue Alliance |
| `public/js/source.js` | Tries FIRST, then falls back to The Blue Alliance |
| `scripts/check-first.js` | Live check of a FIRST username and key |
| `public/js/xp.js` | Reads the published match13 ratings |
| `scripts/fetch-xp.js` | Fetches the ratings from match13 when the page is published |
| `public/js/epa.js` | Fetches EPA from the Statbotics mirror |
| `public/js/settings.js` | Saved settings and the scout link |
| `public/js/app.js` | Draws the screen and refreshes the data |
| `tests/` | Unit tests for the logic above |
| `.github/workflows/` | Runs tests on pull requests; publishes `main` |

To use the page for another team, change the team number in **Settings**, or
change `DEFAULT_TEAM` in `public/js/settings.js`.

### Contributing

1. Create a branch from `main`.
2. Make the change and run `npm test`.
3. Open a pull request. The tests run automatically, and merging to `main`
   publishes the page.
