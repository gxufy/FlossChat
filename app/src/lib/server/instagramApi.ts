/*
 * Instagram accounts through Meta's "Instagram API with Instagram Login".
 *
 * A streamer connects once ("Connect Instagram"): Instagram's own sign-in asks
 * them to let FlossChat read their comments. No Facebook Page is needed, but
 * the account must be a Business or Creator one, and public. From then on Meta
 * sends each comment on their live video to our webhook (api/instagram/webhook)
 * as it is written; there is nothing to ask for.
 *
 *   www.instagram.com/oauth/authorize: the sign-in.
 *   api.instagram.com/oauth/access_token: the code for a token good for an hour.
 *   graph.instagram.com/access_token: that one for a token good for 60 days.
 *   graph.instagram.com/refresh_access_token: 60 days more, once it is a day old.
 *   graph.instagram.com/<version>/me: the account's id (the one webhooks name)
 *     and username.
 *   graph.instagram.com/<version>/<id>/subscribed_apps: send us its comments.
 *
 * Needs, from the Meta app's Instagram product: INSTAGRAM_APP_ID and
 * INSTAGRAM_APP_SECRET (its own pair, not the Facebook one), this redirect URL
 *   https://flosschat.app/api/instagram/callback
 * and a webhook on the `live_comments` field at
 *   https://flosschat.app/api/instagram/webhook
 * with INSTAGRAM_WEBHOOK_VERIFY_TOKEN as its verify token. Tokens never go in a
 * log line.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { instagramName } from '../instagramName';
import { ConnectRefused } from './accountConnect';
import { MetaApiError, metaRequest } from './metaApi';

export const INSTAGRAM_GRAPH_VERSION = 'v27.0';
const GRAPH_URL = 'https://graph.instagram.com';
const COMMENTS_SCOPE = 'instagram_business_manage_comments';
export const INSTAGRAM_SCOPES = ['instagram_business_basic', COMMENTS_SCOPE] as const;
const ACCOUNT_ID_RE = /^\d{1,30}$/;
const TOKEN_DAYS_DEFAULT = 60;

export type InstagramAppConfig = {
  appId: string;
  appSecret: string;
  verifyToken: string;
  /** What Meta may sign a webhook with: the Instagram app's secret, or its Meta app's. */
  signingSecrets: string[];
};

export function instagramAppConfig(env: NodeJS.ProcessEnv = process.env): InstagramAppConfig | null {
  const appId = env.INSTAGRAM_APP_ID?.trim();
  const appSecret = env.INSTAGRAM_APP_SECRET?.trim();
  const verifyToken = env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN?.trim();
  if (!appId || !/^\d{5,20}$/.test(appId) || !appSecret || !verifyToken) return null;
  const metaSecret = env.FACEBOOK_APP_SECRET?.trim();
  return { appId, appSecret, verifyToken, signingSecrets: metaSecret ? [appSecret, metaSecret] : [appSecret] };
}

export function instagramAuthorizeUrl(config: InstagramAppConfig, redirectUri: string, state: string): string {
  const url = new URL('https://www.instagram.com/oauth/authorize');
  url.searchParams.set('client_id', config.appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', INSTAGRAM_SCOPES.join(','));
  url.searchParams.set('state', state);
  return url.toString();
}

export type InstagramToken = { token: string; expiresAt: number };
export type InstagramGrant = InstagramToken & { accountId: string; username: string };

/* Meta answers some of these as the object itself and some as { data: [object] }. */
function first(body: Record<string, unknown>): Record<string, unknown> {
  const item: unknown = Array.isArray(body.data) ? body.data[0] : body;
  return item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
}

function longToken(body: Record<string, unknown>, now: number): InstagramToken {
  const { access_token: token, expires_in: seconds } = first(body);
  if (typeof token !== 'string' || !token) throw new MetaApiError('unavailable', 0, 'no long-lived token');
  const lasts = Number(seconds) > 0 ? Number(seconds) : TOKEN_DAYS_DEFAULT * 86_400;
  return { token, expiresAt: now + lasts * 1000 };
}

function graphUrl(path: string, params: Record<string, string>): URL {
  const url = new URL(`${GRAPH_URL}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

/** The account that signed in, its comments now coming to our webhook. */
export async function instagramAccountFromCode(
  config: InstagramAppConfig,
  code: string,
  redirectUri: string,
  now = Date.now(),
): Promise<InstagramGrant> {
  const signedIn = first(await metaRequest(new URL('https://api.instagram.com/oauth/access_token'), new URLSearchParams({
    client_id: config.appId,
    client_secret: config.appSecret,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code,
  })));
  const short = typeof signedIn.access_token === 'string' ? signedIn.access_token : '';
  if (!short) throw new MetaApiError('unavailable', 0, 'no token');
  /* A list, or one string with commas. They can sign in and still turn comments off. */
  const permissions = Array.isArray(signedIn.permissions) ? signedIn.permissions.map(String) : String(signedIn.permissions ?? '').split(',');
  if (permissions.some(Boolean) && !permissions.some((name) => name.trim() === COMMENTS_SCOPE)) {
    throw new ConnectRefused('no-comments', 'reading comments was not allowed');
  }

  const long = longToken(await metaRequest(graphUrl('/access_token', {
    grant_type: 'ig_exchange_token',
    client_secret: config.appSecret,
    access_token: short,
  })), now);

  const me = first(await metaRequest(graphUrl(`/${INSTAGRAM_GRAPH_VERSION}/me`, { fields: 'user_id,username', access_token: long.token })));
  const accountId = String(me.user_id ?? '');
  const username = instagramName(me.username);
  if (!ACCOUNT_ID_RE.test(accountId) || !username) throw new MetaApiError('unavailable', 0, 'no account');

  const subscribed = await metaRequest(
    graphUrl(`/${INSTAGRAM_GRAPH_VERSION}/${accountId}/subscribed_apps`, { subscribed_fields: 'live_comments', access_token: long.token }),
    new URLSearchParams(),
  );
  if (subscribed.success !== true) throw new MetaApiError('unavailable', 0, 'its comments were not subscribed to');
  return { accountId, username, ...long };
}

/** The token with another 60 days on it. */
export async function refreshInstagramToken(token: string, now = Date.now()): Promise<InstagramToken> {
  return longToken(await metaRequest(graphUrl('/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: token })), now);
}

/** Whether Meta sent this webhook: its X-Hub-Signature-256 over the exact body. */
export function verifyInstagramSignature(raw: string, header: unknown, config: InstagramAppConfig): boolean {
  const given = typeof header === 'string' ? /^sha256=([0-9a-f]{64})$/i.exec(header)?.[1] : undefined;
  if (!given) return false;
  const signature = Buffer.from(given, 'hex');
  return config.signingSecrets.some((secret) => timingSafeEqual(signature, createHmac('sha256', secret).update(raw).digest()));
}
