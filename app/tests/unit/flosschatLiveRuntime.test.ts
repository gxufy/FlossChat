/* A Twitch chat overlay takes FlossChat badge changes pushed on its live
 * connection (event `flosschat`) and hands them to the badge lists at once.
 * Real runtime, refresh watcher and shared stream; only the network is faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flosschatUpdates = vi.hoisted(() => [] as unknown[]);
vi.mock('@/lib/communityBadges', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/communityBadges')>()),
  applyFlossChatLiveUpdate: (update: unknown) => {
    flosschatUpdates.push(update);
    return true;
  },
}));

import { startMultichatRuntime } from '@/lib/multichatRuntime';

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readyState = 0;
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener() {}
  close() {
    this.closed = true;
  }
}

class FakeWebSocket {
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  send() {}
  close() {}
}

const callbacks = {
  onConfig: () => undefined,
  onLoaderPhase: () => undefined,
  onMessages: () => undefined,
  onFadingIds: () => undefined,
  onSharedChat: () => undefined,
  onError: () => undefined,
};

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.all = [];
  flosschatUpdates.length = 0;
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function liveSubStream() {
  const shared = FakeEventSource.all.find((source) => source.url.startsWith('/api/overlay/stream?') && !source.closed);
  if (!shared) return null;
  const entry = new URLSearchParams(shared.url.split('?')[1])
    .getAll('s')
    .map((value) => value.split('|'))
    .find((parts) => parts[2]?.startsWith('/api/overlay/live'));
  return entry ? { shared, key: entry[0]!, url: entry[2]! } : null;
}

describe('FlossChat badge changes in a live Twitch overlay', () => {
  it('asks for badge events and passes each FlossChat change to the badge lists', async () => {
    const stop = startMultichatRuntime({ twitch: 'gxufy', animation: 'none' }, callbacks);
    await vi.advanceTimersByTimeAsync(2_000);
    const live = liveSubStream();
    expect(live).not.toBeNull();
    expect(new URLSearchParams(live!.url.split('?')[1]).get('b')).toBe('1');

    live!.shared.onopen?.(new Event('open'));
    live!.shared.onmessage?.({ data: `${live!.key}\t.open\t\t` } as MessageEvent);
    live!.shared.onmessage?.({ data: `${live!.key}\tflosschat\t\t{"v":"Abc_123"}` } as MessageEvent);
    expect(flosschatUpdates).toEqual([{ v: 'Abc_123' }]);
    stop?.();
  });

  it('an overlay without Twitch asks for them only with paints on, for the accounts its chatters linked', async () => {
    const paints = startMultichatRuntime({ youtube: 'SymfuhnyTV', animation: 'none' }, callbacks);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(new URLSearchParams(liveSubStream()!.url.split('?')[1]).get('b')).toBe('1');
    paints?.();
    const stop = startMultichatRuntime({
      youtube: 'SymfuhnyTV', animation: 'none',
      jiltvCosmeticsEnabled: 'false', solrinoPaintsEnabled: 'false', bttvPaintsEnabled: 'false', chatterinoPlusPaintsEnabled: 'false',
    }, callbacks);
    await vi.advanceTimersByTimeAsync(2_000);
    const live = liveSubStream();
    expect(live).not.toBeNull();
    expect(new URLSearchParams(live!.url.split('?')[1]).get('b')).toBeNull();
    stop?.();
  });
});
