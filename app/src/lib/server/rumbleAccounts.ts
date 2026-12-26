/*
 * Connected Rumble channels. An overlay link names one (?rumble=<name>); the
 * key of its private link is sealed before it is stored (sealedToken), and
 * never leaves the server.
 */
import { rumbleChannel } from '../rumbleStream';
import { connectionRefused, noteConnection } from './connectionNotes';
import { RumbleReadError, rumbleAccountOf, type RumbleAccount } from './rumbleApi';
import { sealToken, unsealToken } from './sealedToken';
import { openSupporterStore, type StoredRumbleAccount } from './supporterStore';
import { sessionSecret } from './session';

/** Connecting is on with a session key and the store. */
export function rumbleConnectReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(sessionSecret(env) && openSupporterStore(env));
}

/**
 * What overlay links call it: its username, or else its title with its id
 * ("The Gxufy Show" -> "TheGxufyShow-c77"). Anyone can give a channel someone
 * else's name, so a title alone is never enough.
 */
function namesInLinks({ id, name, username }: RumbleAccount): { channel: string; spare: string } {
  const title = (username ?? name).normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 45 - id.length);
  const withId = title ? `${title}-${id}` : id;
  return { channel: username && rumbleChannel(username) === username ? username : withId, spare: withId };
}

/** Keep the key Rumble just accepted; returns the channel's name in overlay links. */
export async function saveRumbleAccount(account: RumbleAccount, key: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const store = openSupporterStore(env);
  const secret = sessionSecret(env);
  if (!store || !secret) throw new Error('Rumble channels cannot be stored');
  const { channel, spare } = namesInLinks(account);
  const saved = await store.saveRumbleAccount(
    { accountId: account.id, channel, name: account.name, token: sealToken(key, secret, 'rumble channel') },
    spare,
  );
  noteConnection('rumble', account.id, true);
  return saved;
}

async function connected(name: string, env: NodeJS.ProcessEnv): Promise<(StoredRumbleAccount & { key: string }) | null> {
  const channel = rumbleChannel(name);
  const secret = sessionSecret(env);
  const account = channel && secret ? await openSupporterStore(env)?.rumbleAccount(channel) : null;
  const key = account ? unsealToken(account.token, secret!, 'rumble channel') : null;
  return account && key ? { ...account, key } : null;
}

/** A connected channel's name in links and its title; null when it must be connected (again). */
export async function connectedRumble(name: string, env: NodeJS.ProcessEnv = process.env): Promise<{ channel: string; name: string } | null> {
  const account = await connected(name, env);
  return account && !connectionRefused('rumble', account.accountId) ? { channel: account.channel, name: account.name } : null;
}

/** The video id of a connected channel's live stream, or null. Throws RumbleReadError. */
export async function connectedRumbleLive(name: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const account = await connected(name, env);
  if (!account) throw new RumbleReadError('not-connected');
  try {
    const { liveVideoId } = await rumbleAccountOf(account.key);
    noteConnection('rumble', account.accountId, true);
    return liveVideoId;
  } catch (error) {
    if (error instanceof RumbleReadError && error.kind === 'refused') noteConnection('rumble', account.accountId, false);
    throw error;
  }
}
