/*
 * Facebook Pages through Meta's Graph API.
 *
 * A streamer connects once ("Connect Facebook"): Meta's sign-in asks them which
 * Pages FlossChat may read, and the server keeps each Page's access token
 * (facebookPages). After that the overlay link works like any other: while an
 * overlay shows the Page, the server asks once a minute whether it is live and,
 * while it is, reads its live comments as server-sent events.
 *
 *   www.facebook.com/<version>/dialog/oauth: the sign-in (read-only scopes).
 *   graph.facebook.com/<version>/oauth/access_token: the code, then a
 *     long-lived user token; the Page tokens read with it don't expire.
 *   graph.facebook.com/<version>/me/accounts: the Pages they chose. It leaves
 *     out Pages a business owns, so /debug_token names those they picked one
 *     by one and each is read by its id.
 *   graph.facebook.com/<version>/<page id>/live_videos: the Page's live video and its viewers.
 *   streaming-graph.facebook.com/<live video id>/live_comments: its comments.
 *   graph.facebook.com/<version>/<instagram id>/live_media: the live video of
 *     the Instagram account linked to a Page, and its viewers.
 *
 * Needs FACEBOOK_APP_ID and FACEBOOK_APP_SECRET (a Meta app with the use case
 * "Manage everything on your Page", and `instagram_basic` for Instagram's viewer
 * counts), and this redirect URL registered on it:
 *   https://flosschat.app/api/facebook/callback
 * Meta allows http://localhost:3000 by itself while the app is in development.
 * Calls made with a user's or Page's token carry appsecret_proof. Tokens never
 * go in a log line.
 */
import { createHmac } from 'node:crypto';
import { facebookPageName } from '../facebookPageName';
import { instagramName } from '../instagramName';
import { metaError, MetaApiError, metaRequest } from './metaApi';

export const FACEBOOK_GRAPH_VERSION = 'v27.0';
export const FACEBOOK_DIALOG_URL = `https://www.facebook.com/${FACEBOOK_GRAPH_VERSION}/dialog/oauth`;
export const FACEBOOK_GRAPH_URL = `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}`;
export const FACEBOOK_STREAMING_URL = 'https://streaming-graph.facebook.com';
/* List the Pages they manage; read their live videos and the comments on them. */
export const FACEBOOK_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content'] as const;
/* Asked for apart ("Count viewers"), so Connect Facebook never depends on it. */
export const INSTAGRAM_VIEWERS_SCOPES = ['pages_show_list', 'pages_read_engagement', 'instagram_basic'] as const;
const PAGES_MAX = 100;
const BUSINESS_PAGES_MAX = 20;

export type FacebookAppConfig = { appId: string; appSecret: string };

export function facebookAppConfig(env: NodeJS.ProcessEnv = process.env): FacebookAppConfig | null {
  const appId = env.FACEBOOK_APP_ID?.trim();
  const appSecret = env.FACEBOOK_APP_SECRET?.trim();
  return appId && /^\d{5,20}$/.test(appId) && appSecret ? { appId, appSecret } : null;
}

export function facebookAuthorizeUrl(
  config: FacebookAppConfig, redirectUri: string, state: string, scopes: readonly string[] = FACEBOOK_SCOPES,
): string {
  const url = new URL(FACEBOOK_DIALOG_URL);
  url.searchParams.set('client_id', config.appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(','));
  return url.toString();
}

const proof = (token: string, config: FacebookAppConfig) => createHmac('sha256', config.appSecret).update(token).digest('hex');

function graphUrl(path: string, config: FacebookAppConfig, token: string, params: Record<string, string> = {}): URL {
  const url = new URL(`${FACEBOOK_GRAPH_URL}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set('access_token', token);
  url.searchParams.set('appsecret_proof', proof(token, config));
  return url;
}

/** `handle` is the last part of the Page's address, or '' when that is only its id. */
export type FacebookPageGrant = { pageId: string; handle: string; name: string; token: string };

const PAGE_FIELDS = 'id,name,username,link,access_token';

const PAGE_ID_RE = /^\d{1,30}$/;

function pageGrant(raw: unknown): FacebookPageGrant | null {
  const page = (raw ?? {}) as Record<string, unknown>;
  const pageId = typeof page.id === 'string' && PAGE_ID_RE.test(page.id) ? page.id : '';
  const token = typeof page.access_token === 'string' ? page.access_token : '';
  const name = typeof page.name === 'string' ? page.name.trim().slice(0, 100) : '';
  const handle = facebookPageName(page.username) || facebookPageName(page.link);
  return pageId && token && name ? { pageId, handle: handle === pageId ? '' : handle, name, token } : null;
}

/** The ids of the Pages picked one by one in the sign-in (none are named when all were allowed at once). */
async function chosenPageIds(config: FacebookAppConfig, user: string): Promise<string[]> {
  const url = new URL(`${FACEBOOK_GRAPH_URL}/debug_token`);
  url.searchParams.set('input_token', user);
  url.searchParams.set('access_token', `${config.appId}|${config.appSecret}`);
  const scopes = (await metaRequest(url) as { data?: { granular_scopes?: unknown } }).data?.granular_scopes;
  const ids = (Array.isArray(scopes) ? scopes : []).flatMap((raw) => {
    const { scope, target_ids: targets } = (raw ?? {}) as { scope?: unknown; target_ids?: unknown };
    return scope === 'pages_show_list' && Array.isArray(targets) ? targets.map(String) : [];
  });
  return [...new Set(ids)].filter((id) => PAGE_ID_RE.test(id));
}

/**
 * The Pages a streamer chose in Meta's sign-in, each with its own access
 * token. The code is swapped for a user token, that for a long-lived one,
 * and the Pages read with it; no user token is kept.
 */
export async function facebookPagesFromCode(config: FacebookAppConfig, code: string, redirectUri: string): Promise<FacebookPageGrant[]> {
  const exchange = new URL(`${FACEBOOK_GRAPH_URL}/oauth/access_token`);
  exchange.searchParams.set('client_id', config.appId);
  exchange.searchParams.set('client_secret', config.appSecret);
  exchange.searchParams.set('redirect_uri', redirectUri);
  exchange.searchParams.set('code', code);
  const short = String((await metaRequest(exchange) as { access_token?: unknown }).access_token ?? '');
  if (!short) throw new MetaApiError('unavailable', 0, 'no user token');

  const extend = new URL(`${FACEBOOK_GRAPH_URL}/oauth/access_token`);
  extend.searchParams.set('grant_type', 'fb_exchange_token');
  extend.searchParams.set('client_id', config.appId);
  extend.searchParams.set('client_secret', config.appSecret);
  extend.searchParams.set('fb_exchange_token', short);
  const user = String((await metaRequest(extend) as { access_token?: unknown }).access_token ?? '');
  if (!user) throw new MetaApiError('unavailable', 0, 'no long-lived token');

  const accounts = await metaRequest(graphUrl('/me/accounts', config, user, { fields: PAGE_FIELDS, limit: String(PAGES_MAX) }));
  const data = (accounts as { data?: unknown }).data;
  const grants = (Array.isArray(data) ? data : []).flatMap((raw) => pageGrant(raw) ?? []);

  /* The ones a business owns. A failure here matters only when no Page was listed. */
  try {
    const listed = new Set(grants.map((grant) => grant.pageId));
    const missing = (await chosenPageIds(config, user)).filter((id) => !listed.has(id)).slice(0, BUSINESS_PAGES_MAX);
    const answers = await Promise.allSettled(
      missing.map((id) => metaRequest(graphUrl(`/${id}`, config, user, { fields: PAGE_FIELDS }))),
    );
    for (const answer of answers) {
      const grant = answer.status === 'fulfilled' ? pageGrant(answer.value) : null;
      if (grant) grants.push(grant);
    }
    const failed = answers.find((answer) => answer.status === 'rejected');
    if (!grants.length && failed) throw failed.reason;
  } catch (error) {
    if (!grants.length) throw error;
  }
  return grants.slice(0, PAGES_MAX);
}

/** An Instagram account linked to a Page, with that Page's access token. */
export type LinkedInstagram = { instagramId: string; username: string; token: string };

/** The Instagram accounts linked to these Pages. Throws only when Meta answered for none of them. */
export async function linkedInstagrams(config: FacebookAppConfig, pages: readonly FacebookPageGrant[]): Promise<LinkedInstagram[]> {
  const answers = await Promise.allSettled(pages.slice(0, BUSINESS_PAGES_MAX).map(async ({ pageId, token }) => {
    const page = await metaRequest(graphUrl(`/${pageId}`, config, token, { fields: 'instagram_business_account{id,username}' }));
    const { id, username: raw } = (page.instagram_business_account ?? {}) as { id?: unknown; username?: unknown };
    const username = instagramName(raw);
    return typeof id === 'string' && PAGE_ID_RE.test(id) && username ? [{ instagramId: id, username, token }] : [];
  }));
  const failed = answers.find((answer) => answer.status === 'rejected');
  if (failed && answers.every((answer) => answer.status === 'rejected')) throw failed.reason;
  return answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []));
}

const viewerCount = (count: unknown): number | null =>
  typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null;

/** Whether an Instagram account is live, and how many people are watching (null when Meta doesn't say). */
export async function instagramLiveViewers(
  config: FacebookAppConfig,
  instagramId: string,
  token: string,
): Promise<{ live: boolean; viewers: number | null }> {
  const { data } = await metaRequest(graphUrl(`/${encodeURIComponent(instagramId)}/live_media`, config, token, {
    fields: 'live_status,current_live_viewer_count',
  }));
  /* It lists only what is being broadcast, which may still be a preview nobody sees. */
  const video = (Array.isArray(data) ? data : []).find((item) => !['PREVIEW', 'STOPPED', 'EXPIRED'].includes(item?.live_status));
  return { live: Boolean(video), viewers: viewerCount(video?.current_live_viewer_count) };
}

/** The Page's live video right now, with these fields. */
async function liveVideo(config: FacebookAppConfig, pageId: string, token: string, fields: string): Promise<Record<string, unknown> | null> {
  const { data } = await metaRequest(graphUrl(`/${encodeURIComponent(pageId)}/live_videos`, config, token, {
    broadcast_status: '["LIVE"]',
    fields,
    limit: '1',
  }));
  return (Array.isArray(data) ? data : []).find((video) => video?.status === 'LIVE') ?? null;
}

/** The id of the Page's live video, or null when it isn't live. */
export async function findFacebookLive(config: FacebookAppConfig, pageId: string, token: string): Promise<string | null> {
  const id = (await liveVideo(config, pageId, token, 'id,status'))?.id;
  return typeof id === 'string' && /^\d{1,30}$/.test(id) ? id : null;
}

/** Whether the Page is live, and how many people are watching (null when Meta doesn't say). */
export async function facebookLiveViewers(
  config: FacebookAppConfig,
  pageId: string,
  token: string,
): Promise<{ live: boolean; viewers: number | null }> {
  const video = await liveVideo(config, pageId, token, 'status,live_views');
  return { live: Boolean(video), viewers: viewerCount(video?.live_views) };
}

/** The live video's comments as they come (server-sent events). */
export async function openFacebookComments(
  config: FacebookAppConfig,
  liveId: string,
  token: string,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const url = new URL(`${FACEBOOK_STREAMING_URL}/${encodeURIComponent(liveId)}/live_comments`);
  url.searchParams.set('access_token', token);
  url.searchParams.set('appsecret_proof', proof(token, config));
  url.searchParams.set('comment_rate', 'ten_per_second');
  url.searchParams.set('fields', 'from{name,id},message,created_time');
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: 'text/event-stream' }, redirect: 'error', signal });
  } catch {
    throw new MetaApiError('unavailable');
  }
  if (!response.ok) throw await metaError(response);
  if (!response.body) throw new MetaApiError('unavailable', response.status);
  return response.body;
}
