/*
 * X's official API, for accounts connected with Connect X:
 *   x.com/i/oauth2/authorize, /2/oauth2/token   the sign-in (OAuth 2.0 with PKCE)
 *   /2/users/me                                 whose account it is
 *   /2/activity/subscriptions                   what X sends us of an account
 *   /2/activity/stream                          what it sends, for every account
 *
 * The owner's access token is used once, to ask for their live chat. X then goes
 * on sending it until they remove FlossChat on x.com, so no token is kept.
 */
import { readBoundedFixedProviderJson, withFixedProviderTimeout } from './fixedProviderProxy';
import { X_USER_AGENT } from './xFeed';

const API = 'https://api.x.com/2';
export const X_AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
/** A sign-in lasts two hours; `offline.access` asks to stay connected until the owner ends it. */
export const X_SCOPES = 'broadcast.read tweet.read users.read offline.access';
export const X_CHAT_EVENTS = ['broadcast.chat', 'broadcast.chat.remove'] as const;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 256 * 1024;

export type XAppConfig = { clientId: string; clientSecret: string; bearerToken: string };

export function xAppConfig(env: NodeJS.ProcessEnv = process.env): XAppConfig | null {
  const clientId = env.X_CLIENT_ID?.trim();
  const clientSecret = env.X_CLIENT_SECRET?.trim();
  const bearerToken = env.X_BEARER_TOKEN?.trim();
  return clientId && clientSecret && bearerToken ? { clientId, clientSecret, bearerToken } : null;
}

export type XGrant = { userId: string; username: string };

type Answer = { data?: unknown; [field: string]: unknown };

async function ask(what: string, path: string, authorization: string, body?: URLSearchParams | object): Promise<Answer> {
  return withFixedProviderTimeout(TIMEOUT_MS, async (signal) => {
    const form = body instanceof URLSearchParams;
    const response = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'User-Agent': X_USER_AGENT,
        Accept: 'application/json',
        Authorization: authorization,
        ...(body ? { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}),
      },
      ...(body ? { body: form ? body.toString() : JSON.stringify(body) } : {}),
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if (response.ok) return (await readBoundedFixedProviderJson(response, MAX_BYTES)) as Answer;
    /* X names the reason (credits-depleted, client-forbidden...) at the end of a link. */
    const problem = (await readBoundedFixedProviderJson(response, MAX_BYTES).catch(() => null)) as { type?: unknown; error?: unknown } | null;
    const reason = String(problem?.type ?? problem?.error ?? '').split('/').pop()!.replace(/[^a-z_-]/gi, '').slice(0, 60);
    throw new Error(`X answered ${response.status}${reason ? ` (${reason})` : ''} for ${what}`);
  });
}

export function xAuthorizeUrl(app: XAppConfig, redirectUri: string, state: string, challenge: string): string {
  return `${X_AUTHORIZE_URL}?${new URLSearchParams({
    response_type: 'code',
    client_id: app.clientId,
    redirect_uri: redirectUri,
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
}

/** Which of its live chat's events X sends us for this account. */
export async function xChatEventsOf(app: XAppConfig, userId: string): Promise<Set<string>> {
  const { data } = await ask('the subscriptions', `/activity/subscriptions?user_id=${encodeURIComponent(userId)}`, `Bearer ${app.bearerToken}`);
  return new Set((Array.isArray(data) ? data : []).flatMap((one: { event_type?: unknown; filter?: { user_id?: unknown } } | null) =>
    one?.filter?.user_id === userId && typeof one.event_type === 'string' ? [one.event_type] : []));
}

/** Swaps the sign-in's code for its account, and asks X to send that account's live chat from now on. */
export async function connectXAccount(app: XAppConfig, code: string, redirectUri: string, verifier: string): Promise<XGrant> {
  const basic = Buffer.from(`${encodeURIComponent(app.clientId)}:${encodeURIComponent(app.clientSecret)}`).toString('base64');
  const { access_token: token } = await ask('the sign-in', '/oauth2/token', `Basic ${basic}`, new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier,
  }));
  if (typeof token !== 'string' || !token) throw new Error('X gave no access token');
  const me = (await ask('the account', '/users/me', `Bearer ${token}`)).data as { id?: unknown; username?: unknown } | undefined;
  const userId = typeof me?.id === 'string' && /^\d{1,30}$/.test(me.id) ? me.id : '';
  const username = typeof me?.username === 'string' && /^\w{1,30}$/.test(me.username) ? me.username.toLowerCase() : '';
  if (!userId || !username) throw new Error('X did not say whose account it is');
  const sent = await xChatEventsOf(app, userId);
  for (const event of X_CHAT_EVENTS) {
    if (!sent.has(event)) await ask(event, '/activity/subscriptions', `Bearer ${token}`, { event_type: event, filter: { user_id: userId } });
  }
  return { userId, username };
}

/** Opens the feed of every connected account's live chat. */
export function openXActivity(app: XAppConfig, signal: AbortSignal): Promise<Response> {
  return fetch(`${API}/activity/stream`, {
    headers: { 'User-Agent': X_USER_AGENT, Authorization: `Bearer ${app.bearerToken}` },
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
}
