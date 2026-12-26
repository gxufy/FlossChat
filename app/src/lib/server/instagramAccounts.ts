/*
 * Connected Instagram accounts. An overlay link names one by its username
 * (?instagram=<username>); its access token is sealed before it is stored
 * (sealedToken), and never leaves the server.
 */
import { instagramName } from '../instagramName';
import { connectionRefused, noteConnection } from './connectionNotes';
import { instagramAppConfig, refreshInstagramToken, type InstagramAppConfig, type InstagramGrant } from './instagramApi';
import { MetaApiError } from './metaApi';
import { sealToken, unsealToken } from './sealedToken';
import { openSupporterStore } from './supporterStore';
import { sessionSecret } from './session';

/* Tokens last 60 days. An overlay that shows the account renews its token once
   this little of that is left, so one in use never runs out. */
const RENEW_WITHIN_MS = 50 * 24 * 60 * 60_000;

/** Connecting is on with the app's keys, a session key and the store. */
export function instagramSetup(env: NodeJS.ProcessEnv = process.env): InstagramAppConfig | null {
  const app = instagramAppConfig(env);
  return app && sessionSecret(env) && openSupporterStore(env) ? app : null;
}

export async function saveInstagramAccount(grant: InstagramGrant, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const store = openSupporterStore(env);
  const secret = sessionSecret(env);
  if (!store || !secret) throw new Error('Instagram accounts cannot be stored');
  await store.saveInstagramAccount({ ...grant, token: sealToken(grant.token, secret, 'instagram account') });
  noteConnection('instagram', grant.accountId, true);
}

export type InstagramAccount = { accountId: string; username: string };

/** The connected account with this username, or null. */
export async function instagramAccount(name: string, env: NodeJS.ProcessEnv = process.env): Promise<InstagramAccount | null> {
  const username = instagramName(name);
  const account = username ? await openSupporterStore(env)?.instagramAccount(username) : null;
  return account ? { accountId: account.accountId, username: account.username } : null;
}

/** The username of a connected account; null when it must be connected (again). */
export async function connectedInstagramName(name: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<string | null> {
  const username = instagramName(name);
  const secret = sessionSecret(env);
  const account = username ? await openSupporterStore(env)?.instagramAccount(username) : null;
  if (!account || !secret || account.expiresAt <= now || connectionRefused('instagram', account.accountId)) return null;
  return unsealToken(account.token, secret, 'instagram account') ? account.username : null;
}

/**
 * Renew the account's token when it is time. False when Meta no longer accepts
 * it, so its comments have stopped until the streamer connects again.
 */
export async function keepInstagramAccount(username: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<boolean> {
  const secret = sessionSecret(env);
  const account = await openSupporterStore(env)?.instagramAccount(username);
  const token = account && secret ? unsealToken(account.token, secret, 'instagram account') : null;
  if (!account || !token || account.expiresAt <= now) return false;
  if (account.expiresAt - now > RENEW_WITHIN_MS) return true;
  try {
    await saveInstagramAccount({ ...account, ...(await refreshInstagramToken(token, now)) }, env);
    return true;
  } catch (error) {
    /* Not answered: there are weeks left to try again. */
    const works = !(error instanceof MetaApiError && error.kind === 'token');
    if (!works) noteConnection('instagram', account.accountId, false);
    return works;
  }
}
