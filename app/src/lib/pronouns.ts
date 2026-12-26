/*
 * The pronouns a Twitch chatter set on pr.alejo.io, from its public API, for
 * the overlay and the generator's preview. Browsers may ask it directly. A few
 * chatters are asked about at a time, answers are kept for an hour ("none set"
 * too), and in a chat too busy to keep up with, the newest chatters wait for
 * their next message.
 */
const API = 'https://api.pronouns.alejo.io/v1';
export const PRONOUNS_FRESH_MS = 60 * 60_000;
export const PRONOUNS_RETRY_MS = 60_000;
export const PRONOUNS_AT_ONCE = 4;
export const PRONOUNS_MAX_WAITING = 100;
const MAX_CHATTERS = 5_000;
const TIMEOUT_MS = 8_000;
const WORD = /^[\p{L}\p{M}'’-]{1,16}$/u;

type Names = ReadonlyMap<string, { subject: string; object: string; singular: boolean }>;
type Kept = { text: Promise<string | null>; until: number };

const kept = new Map<string, Kept>();
const waiting: (() => void)[] = [];
let active = 0;
let pausedUntil = 0;
let names: { list: Promise<Names>; until: number } | null = null;

/** The JSON answer, or null for "not found". Throws on any other failure. */
async function request(path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${API}/${path}`, { signal: controller.signal, credentials: 'omit' });
    if (response.status === 404) return null;
    if (response.status === 429) pausedUntil = Date.now() + PRONOUNS_RETRY_MS;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json() as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/** The API's own list of pronouns, by id: `{ hehim: { subject: 'He', object: 'Him', singular: false } }`. */
async function requestNames(): Promise<Names> {
  const body = await request('pronouns');
  const list = new Map<string, { subject: string; object: string; singular: boolean }>();
  for (const [id, raw] of Object.entries(typeof body === 'object' && body !== null ? body : {})) {
    const { subject, object, singular } = (raw ?? {}) as Record<string, unknown>;
    if (typeof subject === 'string' && WORD.test(subject) && typeof object === 'string' && WORD.test(object)) {
      list.set(id, { subject, object, singular: singular === true });
    }
  }
  if (!list.size) throw new Error('no pronouns');
  return list;
}

function pronounNames(): Promise<Names> {
  if (names && Date.now() < names.until) return names.list;
  const entry = { list: requestNames(), until: Number.POSITIVE_INFINITY };
  entry.list.then(
    () => { entry.until = Date.now() + PRONOUNS_FRESH_MS; },
    () => { entry.until = 0; },
  );
  names = entry;
  return entry.list;
}

/** "He/Him", "He/They" with a second set, or "Any". */
async function requestPronouns(login: string): Promise<string | null> {
  const user = await request(`users/${encodeURIComponent(login)}`) as Record<string, unknown> | null;
  if (typeof user?.pronoun_id !== 'string') return null;
  const list = await pronounNames();
  const main = list.get(user.pronoun_id);
  if (!main) return null;
  const second = typeof user.alt_pronoun_id === 'string' ? list.get(user.alt_pronoun_id) : undefined;
  if (second) return `${main.subject}/${second.subject}`;
  return main.singular ? main.subject : `${main.subject}/${main.object}`;
}

/** Runs now, or once one of the lookups under way ends. */
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  if (active < PRONOUNS_AT_ONCE) active += 1;
  else await new Promise<void>((resolve) => { waiting.push(resolve); });
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
}

/** The pronouns this Twitch chatter shows, or null (none set, or they can't be
 *  had right now). Never rejects. */
export function lookupPronouns(rawLogin: string): Promise<string | null> {
  const login = rawLogin.trim().toLowerCase();
  if (!/^[a-z0-9_]{1,25}$/.test(login)) return Promise.resolve(null);
  const now = Date.now();
  const before = kept.get(login);
  if (before && now < before.until) return before.text;
  if (now < pausedUntil || waiting.length >= PRONOUNS_MAX_WAITING) return Promise.resolve(null);
  const entry: Kept = { text: Promise.resolve(null), until: Number.POSITIVE_INFINITY };
  entry.text = inTurn(() => requestPronouns(login)).then((text) => {
    entry.until = Date.now() + PRONOUNS_FRESH_MS;
    return text;
  }, () => {
    entry.until = Date.now() + PRONOUNS_RETRY_MS;
    return null;
  });
  kept.delete(login);
  kept.set(login, entry);
  while (kept.size > MAX_CHATTERS) {
    const oldest = kept.keys().next();
    if (oldest.done) break;
    kept.delete(oldest.value);
  }
  return entry.text;
}

export function __resetPronounsForTests(): void {
  kept.clear();
  waiting.length = 0;
  active = 0;
  pausedUntil = 0;
  names = null;
}
