// Settings live in the browser's localStorage, so each device remembers its own.

export const DEFAULT_TEAM = '5687';

const STORAGE_KEY = 'friends-and-foes.settings';

export const DEFAULT_SETTINGS = Object.freeze({
  apiKey: '',
  team: DEFAULT_TEAM,
  eventKey: 'auto', // 'auto', 'demo' (made-up event) or a TBA event key such as '2027mepin'
  view: 'both', // 'both' | 'friends' | 'foes'
});

export function cleanTeam(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits || DEFAULT_TEAM;
}

/** The key to use: one saved on this device wins, otherwise the one built into the page. */
export function effectiveApiKey(settings, builtInKey = '') {
  return settings?.apiKey?.trim() || String(builtInKey ?? '').trim();
}

export function loadSettings(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings, storage = globalThis.localStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked (private browsing); the app still works for this visit.
  }
}

/**
 * Read settings handed over in the link, e.g. "#key=abc&team=5687&event=2027mepin".
 * They sit after the "#", which browsers never send to the web server.
 */
export function parseHash(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const out = {};
  const key = params.get('key')?.trim();
  if (key) out.apiKey = key;
  if (params.get('team')) out.team = cleanTeam(params.get('team'));
  const event = params.get('event')?.trim().toLowerCase();
  if (event && /^(auto|demo|\d{4}[a-z0-9]+)$/.test(event)) out.eventKey = event;
  return out;
}

/** A link that sets up another scout's device in one tap. */
export function buildShareLink(baseUrl, settings) {
  const params = new URLSearchParams();
  if (settings.apiKey) params.set('key', settings.apiKey);
  if (settings.team !== DEFAULT_TEAM) params.set('team', settings.team);
  if (settings.eventKey !== 'auto') params.set('event', settings.eventKey);
  const hash = params.toString();
  return hash ? `${baseUrl}#${hash}` : baseUrl;
}
