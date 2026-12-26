/* An overlay left open in OBS: with one platform its error is shown instead of
 * the chat, and the chat comes back by itself once the platform does. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type OnStatus = (status: string, detail?: string) => void;
/** What each fake connector reports its status with. */
const statusOf = vi.hoisted(() => ({}) as Record<string, OnStatus>);
const connector = vi.hoisted(() => (platform: string) => (opts: { onStatus: OnStatus }) => {
  statusOf[platform] = opts.onStatus;
  return { start() {}, stop() {} };
});
vi.mock('@/lib/connectors/rumble', () => ({ createRumbleConnector: connector('rumble') }));
vi.mock('@/lib/connectors/kick', () => ({ createKickConnector: connector('kick') }));
vi.mock('@/lib/connectors/tiktok', () => ({ createTikTokConnector: connector('tiktok') }));

import { startMultichatRuntime } from '@/lib/multichatRuntime';

let stop: (() => void) | null = null;
function start(query: Record<string, string>) {
  const errors: Array<string | null> = [];
  const ignore = () => {};
  stop = startMultichatRuntime(query, {
    onConfig: ignore, onLoaderPhase: ignore, onMessages: ignore, onFadingIds: ignore, onSharedChat: ignore,
    onError: (message: string | null) => errors.push(message),
  } as unknown as Parameters<typeof startMultichatRuntime>[1]) ?? null;
  errors.length = 0;
  return errors;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('an overlay with one platform', () => {
  it('shows its error until the platform answers again', () => {
    for (const platform of ['rumble', 'tiktok', 'kick']) {
      const errors = start({ [platform]: 'somebody' });
      statusOf[platform]!('error', 'not connected');
      /* Only trying again: not an answer yet. */
      statusOf[platform]!('connecting');
      expect(errors, platform).toEqual(['not connected']);
      statusOf[platform]!('offline', 'Not live');
      expect(errors.at(-1), platform).toBeNull();
      statusOf[platform]!('error', 'failed');
      statusOf[platform]!('connected');
      expect(errors.slice(-2), platform).toEqual(['failed', null]);
      stop?.();
    }
  });

  it('with more than one, no platform\'s error hides the others', () => {
    const errors = start({ rumble: 'somebody', tiktok: 'somebody', kick: 'somebody' });
    statusOf.rumble!('error', 'not connected');
    statusOf.kick!('error', 'Could not find Kick channel');
    expect(errors).toEqual([]);
  });
});
