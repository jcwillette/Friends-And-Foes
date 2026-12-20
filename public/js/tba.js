// Minimal client for The Blue Alliance (TBA) read API v3.
// Docs: https://www.thebluealliance.com/apidocs/v3

const BASE_URL = 'https://www.thebluealliance.com/api/v3';

export class TbaError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'TbaError';
    this.status = status;
  }
}

async function get(path, apiKey) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      headers: { 'X-TBA-Auth-Key': apiKey },
    });
  } catch {
    throw new TbaError('Could not reach The Blue Alliance. Check the internet connection.', 0);
  }
  if (response.status === 401) {
    throw new TbaError('The Blue Alliance rejected the API key. Check it in Settings.', 401);
  }
  if (response.status === 404) {
    throw new TbaError('The Blue Alliance has no record of that team or event.', 404);
  }
  if (!response.ok) {
    throw new TbaError(`The Blue Alliance returned an error (HTTP ${response.status}).`, response.status);
  }
  return response.json();
}

export const fetchTeamEvents = (team, year, apiKey) =>
  get(`/team/${team}/events/${year}/simple`, apiKey);

export const fetchEventMatches = (eventKey, apiKey) =>
  get(`/event/${eventKey}/matches/simple`, apiKey);

export const fetchEventTeams = (eventKey, apiKey) =>
  get(`/event/${eventKey}/teams/simple`, apiKey);
