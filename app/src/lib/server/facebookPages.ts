/*
 * Connected Facebook Pages. An overlay link names a Page the way its address
 * does (?facebook=<name>); its access token is sealed before it is stored
 * (sealedToken), and never leaves the server.
 */
import { facebookPageName } from '../facebookPageName';
import { connectionRefused, noteConnection } from './connectionNotes';
import { sealToken, unsealToken } from './sealedToken';
import { openSupporterStore, type StoredFacebookPage } from './supporterStore';
import { sessionSecret } from './session';
import { facebookAppConfig, type FacebookAppConfig, type FacebookPageGrant } from './facebookGraph';

export type FacebookSetup = { app: FacebookAppConfig; secret: string };

/** Connecting is on with the Meta app's keys, a session key and the store. */
export function facebookSetup(env: NodeJS.ProcessEnv = process.env): FacebookSetup | null {
  const app = facebookAppConfig(env);
  const secret = sessionSecret(env);
  return app && secret && openSupporterStore(env) ? { app, secret } : null;
}

/** What names a Page in an overlay link: its handle, or its id when it has none. */
const pageInLinks = (page: { pageId: string; handle: string }): string => page.handle || page.pageId;

/** Store the Pages a streamer chose; returns how links name each one, and its title. */
export async function saveFacebookPages(
  pages: readonly FacebookPageGrant[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<Array<{ page: string; name: string }>> {
  const store = openSupporterStore(env);
  const secret = sessionSecret(env);
  if (!store || !secret) throw new Error('Facebook pages cannot be stored');
  await store.saveFacebookPages(pages.map((page) => ({ ...page, token: sealToken(page.token, secret, 'facebook page') })));
  for (const page of pages) noteConnection('facebook', page.pageId, true);
  return pages.map((page) => ({ page: pageInLinks(page), name: page.name }));
}

export type FacebookPage = Omit<StoredFacebookPage, 'token'> & { token: string | null };

/** The connected Page a name belongs to, its token unsealed (null if it can't be). */
export async function facebookPage(name: string, env: NodeJS.ProcessEnv = process.env): Promise<FacebookPage | null> {
  const wanted = facebookPageName(name);
  if (!wanted) return null;
  const store = openSupporterStore(env);
  const secret = sessionSecret(env);
  if (!store || !secret) return null;
  const page = await store.facebookPage(wanted);
  return page ? { ...page, token: unsealToken(page.token, secret, 'facebook page') } : null;
}

/** The title of the connected Page a name belongs to; null when it must be connected (again). */
export async function facebookPageTitle(name: string): Promise<string | null> {
  const page = await facebookPage(name);
  return page?.token && !connectionRefused('facebook', page.pageId) ? page.name : null;
}
