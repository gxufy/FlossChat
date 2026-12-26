/*
 * Connected X accounts. An overlay link names one by its username
 * (?x=<username>). Only whose account it is is stored: X sends its live chat
 * without a token of its owner's (xApi).
 */
import { xAccountName } from '../xBroadcast';
import { connectionRefused, noteConnection } from './connectionNotes';
import { openSupporterStore } from './supporterStore';
import { sessionSecret } from './session';
import { xAppConfig, type XAppConfig, type XGrant } from './xApi';

/** Connecting is on with the app's keys, a session key and the store. */
export function xSetup(env: NodeJS.ProcessEnv = process.env): XAppConfig | null {
  const app = xAppConfig(env);
  return app && sessionSecret(env) && openSupporterStore(env) ? app : null;
}

export async function saveXAccount(grant: XGrant, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const store = openSupporterStore(env);
  if (!store) throw new Error('X accounts cannot be stored');
  await store.saveXAccount(grant);
  noteConnection('x', grant.userId, true);
}

/** The connected account with this username, or null. */
export async function xAccount(name: string, env: NodeJS.ProcessEnv = process.env): Promise<XGrant | null> {
  const username = xAccountName(name).replace(/^@/, '');
  return (username && (await openSupporterStore(env)?.xAccount(username))) || null;
}

/** The username of a connected account; null when it must be connected (again). */
export async function connectedXName(name: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const account = await xAccount(name, env);
  return account && !connectionRefused('x', account.userId) ? `@${account.username}` : null;
}
