/*
 * The 7TV account linked to a Twitch account, from 7TV's public GraphQL API
 * (no 7TV login needed, and the server never gets one). /badges uses it to
 * link straight to that account's cosmetics page on 7tv.app.
 *
 * One request per account, kept for SEVENTV_ACCOUNT_TTL_MS; the same account
 * asked twice at once shares one request.
 */
import { SEVENTV_V4_GQL } from '../cosmetics';
import { readBoundedFixedProviderJson } from './fixedProviderProxy';

export const SEVENTV_ACCOUNT_TIMEOUT_MS = 10_000;
export const SEVENTV_ACCOUNT_MAX_BYTES = 64 * 1024;
export const SEVENTV_ACCOUNT_TTL_MS = 10 * 60_000;
const CACHE_MAX_ACCOUNTS = 500;
const SEVENTV_ID = /^[0-9A-Za-z]{10,40}$/;

export function sevenTVAccountQuery(twitchId: string): string {
  return `query { users { userByConnection(platform: TWITCH, platformId: ${JSON.stringify(twitchId)}) { id } } }`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The 7TV account id in 7TV's answer (null: none); throws when 7TV answered with an error. */
export function parseSevenTVAccount(body: unknown): string | null {
  if (!isRecord(body)) throw new Error('7TV answered with something else');
  if (Array.isArray(body.errors) && body.errors.length) throw new Error('7TV answered with an error');
  const users = isRecord(body.data) && isRecord(body.data.users) ? body.data.users : null;
  if (!users) throw new Error('7TV answered with something else');
  const user = users.userByConnection;
  if (user === null || user === undefined) return null;
  if (!isRecord(user)) throw new Error('7TV answered with something else');
  return typeof user.id === 'string' && SEVENTV_ID.test(user.id) ? user.id : null;
}

type Entry = { at: number; value: string | null };
const cache = new Map<string, Entry>();
const inFlight = new Map<string, Promise<string | null>>();

async function request(twitchId: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEVENTV_ACCOUNT_TIMEOUT_MS);
  try {
    const response = await fetch(SEVENTV_V4_GQL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: sevenTVAccountQuery(twitchId) }),
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`7TV answered ${response.status}`);
    return parseSevenTVAccount(await readBoundedFixedProviderJson(response, SEVENTV_ACCOUNT_MAX_BYTES));
  } finally {
    clearTimeout(timer);
  }
}

/** The 7TV account of this Twitch account, or null (throws when 7TV can't be reached). */
export async function sevenTVAccountId(twitchId: string, now = Date.now()): Promise<string | null> {
  const id = twitchId.trim();
  if (!/^\d{1,20}$/.test(id)) return null;
  const cached = cache.get(id);
  if (cached && now - cached.at < SEVENTV_ACCOUNT_TTL_MS) return cached.value;
  const pending = inFlight.get(id);
  if (pending) return pending;
  const work = request(id)
    .then((value) => {
      cache.delete(id);
      cache.set(id, { at: Date.now(), value });
      while (cache.size > CACHE_MAX_ACCOUNTS) cache.delete(cache.keys().next().value as string);
      return value;
    })
    .finally(() => inFlight.delete(id));
  inFlight.set(id, work);
  return work;
}

export function __resetSevenTVAccountsForTests(): void {
  cache.clear();
  inFlight.clear();
}
