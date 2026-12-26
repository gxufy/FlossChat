/*
 * Instagram's live viewer counts.
 *
 * Meta gives them only through the Facebook Page an account is linked to, so
 * they have a connection of their own beside the chat's (instagramApi): "Count
 * viewers" asks for it with Facebook's sign-in (facebookConnect), and this
 * keeps the Page's token, sealed (sealedToken), under the account's username.
 */
import { instagramName } from '../instagramName';
import { cached, type Cached } from './cachedAnswers';
import { connectionRefused, noteConnection } from './connectionNotes';
import { instagramLiveViewers, type LinkedInstagram } from './facebookGraph';
import { facebookSetup } from './facebookPages';
import { MetaApiError } from './metaApi';
import { sealToken, unsealToken } from './sealedToken';
import { openSupporterStore } from './supporterStore';

/* Meta limits how often a small account may be asked in a day. */
export const INSTAGRAM_VIEWERS_CACHE_MS = 30_000;
const SEALED_FOR = 'instagram viewers';

const viewerCounts = new Map<string, Cached<{ live: boolean; viewers: number | null }>>();

export async function saveInstagramViewers(accounts: readonly LinkedInstagram[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const setup = facebookSetup(env);
  const store = openSupporterStore(env);
  if (!setup || !store) throw new Error('Instagram viewer counts cannot be stored');
  await store.saveInstagramViewers(accounts.map((account) => ({ ...account, token: sealToken(account.token, setup.secret, SEALED_FOR) })));
  for (const { instagramId, username } of accounts) {
    noteConnection('instagram viewers', instagramId, true);
    viewerCounts.delete(username);
  }
}

async function linked(name: string): Promise<LinkedInstagram | null> {
  const username = instagramName(name);
  const setup = facebookSetup();
  const account = username && setup ? await openSupporterStore()?.instagramViewers(username) : null;
  const token = account && setup ? unsealToken(account.token, setup.secret, SEALED_FOR) : null;
  return account && token ? { ...account, token } : null;
}

/** Whether an account's viewers are counted; null while that can't be connected at all. */
export async function instagramViewersConnected(name: string): Promise<boolean | null> {
  if (!facebookSetup()) return null;
  const account = await linked(name);
  return account !== null && !connectionRefused('instagram viewers', account.instagramId);
}

/** The live viewer count of an account. Throws when it isn't connected for that or Meta doesn't answer. */
export function instagramViewers(name: string): Promise<{ live: boolean; viewers: number | null }> {
  return cached(viewerCounts, instagramName(name), INSTAGRAM_VIEWERS_CACHE_MS, async () => {
    const setup = facebookSetup();
    const account = await linked(name);
    if (!setup || !account) throw new MetaApiError('unavailable', 0, 'not connected');
    try {
      const count = await instagramLiveViewers(setup.app, account.instagramId, account.token);
      noteConnection('instagram viewers', account.instagramId, true);
      return count;
    } catch (error) {
      if (error instanceof MetaApiError && error.kind === 'token') noteConnection('instagram viewers', account.instagramId, false);
      throw error;
    }
  }, () => INSTAGRAM_VIEWERS_CACHE_MS);
}

export function resetInstagramViewersForTests(): void {
  viewerCounts.clear();
}
