/* A chatter who changes their 7TV paint while the overlay is open: from 7TV's
 * live events, and without one, when they go on writing. Real runtime, Twitch
 * connector and 7TV event handling; only the network is faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedMessage } from '@/lib/kick';

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readyState = 1;
  readonly listeners = new Map<string, (event: { data: string }) => void>();
  constructor(readonly url: string) { FakeEventSource.all.push(this); }
  addEventListener(name: string, listener: (event: { data: string }) => void) { this.listeners.set(name, listener); }
  removeEventListener() {}
  close() {}
  dispatch(body: unknown) { this.listeners.get('dispatch')?.({ data: JSON.stringify(body) }); }
}

class FakeSocket {
  static last: FakeSocket | null = null;
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) { if (url.includes('twitch')) FakeSocket.last = this; }
  send() {}
  close() {}
}

const COLORS = { red: '#ff0000', blue: '#0000ff', green: '#00ff00' } as const;
const RGB = { red: 'rgba(255, 0, 0', blue: 'rgba(0, 0, 255', green: 'rgba(0, 255, 0' } as const;
type Paint = keyof typeof COLORS;

/** What each chatter wears at 7TV right now. */
let wearing: Record<string, Paint | null>;
let queries: string[];

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const v4Paint = (paint: Paint, whole: boolean) => ({
  id: `paint-${paint}`,
  ...(whole ? { data: { layers: [{ opacity: 1, ty: { __typename: 'PaintLayerTypeSingleColor', color: { hex: COLORS[paint] } } }], shadows: [] } } : {}),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeEventSource.all = [];
  FakeSocket.last = null;
  window.localStorage.clear();
  wearing = { 1: 'red', 2: 'red' };
  queries = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== 'https://api.7tv.app/v4/gql') return new Response('{}', { status: 404 });
    const query = String(JSON.parse(String(init?.body)).query);
    queries.push(query);
    const users = Object.fromEntries([...query.matchAll(/(u\d+): userByConnection\(platform: TWITCH, platformId: "(\d+)"\)/g)].map(([, alias, id]) => {
      const paint = wearing[id!];
      return [alias, { style: { activePaint: paint ? v4Paint(paint, query.includes('layers')) : null, activeBadge: null } }];
    }));
    return json({ data: { users } });
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function overlay(query: Record<string, string> = {}) {
  const { startMultichatRuntime } = await import('@/lib/multichatRuntime');
  let shown: ParsedMessage[] = [];
  const stop = startMultichatRuntime({ twitch: 'streamer', animation: 'none', ...query }, {
    onConfig: () => undefined,
    onLoaderPhase: () => undefined,
    onMessages: (messages) => { shown = messages; },
    onFadingIds: () => undefined,
    onSharedChat: () => undefined,
    onError: () => undefined,
  })!;
  await vi.advanceTimersByTimeAsync(50);
  const socket = FakeSocket.last!;
  const line = (text: string) => socket.onmessage?.({ data: `${text}\r\n` });
  socket.onopen?.();
  line('@room-id=1234 :tmi.twitch.tv ROOMSTATE #streamer');
  await vi.advanceTimersByTimeAsync(500);
  let count = 0;
  return {
    stop,
    async say(id: number, wait = 1_000) {
      count += 1;
      line(`@badges=;display-name=Chatter${id};id=m${count};user-id=${id} :chatter${id}!c@c.tmi.twitch.tv PRIVMSG #streamer :hello ${count}`);
      await vi.advanceTimersByTimeAsync(wait);
    },
    async event(type: string, object: unknown) {
      const events = FakeEventSource.all.filter((source) => source.url.startsWith('https://events.7tv.io/')).at(-1)!;
      events.dispatch({ type, body: { id: 'event', object } });
      await vi.advanceTimersByTimeAsync(500);
    },
    /** Each row's paint, oldest first ('none': their plain colour). */
    paints: () => shown.filter((message) => message.kind !== 'system').map((message) => {
      const background = JSON.stringify(message);
      return (Object.keys(RGB) as Paint[]).find((paint) => background.includes(RGB[paint])) ?? 'none';
    }),
  };
}

const entitlement = (paint: Paint, id: number) => ({
  id: '0', kind: 'PAINT', ref_id: `paint-${paint}`,
  user: { id: `stv-${id}`, connections: [{ id: String(id), platform: 'TWITCH' }] },
});
const cosmetic = (paint: Paint, color: number) => ({
  id: `paint-${paint}`, kind: 'PAINT',
  data: { id: `paint-${paint}`, name: paint, color: null, function: 'LINEAR_GRADIENT', angle: 0, repeat: false, stops: [{ at: 0, color }, { at: 1, color }], shadows: [] },
});

describe('a 7TV paint changed while the overlay is open', () => {
  it('shows from the live event at once, on the rows already there too', async () => {
    const chat = await overlay();
    await chat.say(1);
    await chat.say(2);
    expect(chat.paints()).toEqual(['red', 'red']);
    await chat.event('cosmetic.create', cosmetic('blue', 0x0000ffff));
    await chat.event('entitlement.create', entitlement('blue', 1));
    expect(chat.paints()).toEqual(['blue', 'red']);
    chat.stop();
  });

  it('goes when the live event says it was taken off', async () => {
    const chat = await overlay();
    await chat.say(1);
    await chat.event('entitlement.delete', entitlement('red', 1));
    expect(chat.paints()).toEqual(['none']);
    chat.stop();
  });

  it('keeps the paint shown when an event names one the overlay does not know yet', async () => {
    const chat = await overlay();
    await chat.say(1);
    await chat.event('entitlement.create', entitlement('green', 1));
    expect(chat.paints()).toEqual(['red']);
    chat.stop();
  });

  it('shows without any event once they write again', async () => {
    const chat = await overlay();
    await chat.say(1);
    await chat.say(2);
    wearing[1] = 'green';
    await chat.say(1, 16_000);
    expect(chat.paints()).toEqual(['green', 'red', 'green']);
    chat.stop();
  });

  it('comes back when they changed their mind after the event', async () => {
    const chat = await overlay();
    await chat.say(1);
    await chat.event('cosmetic.create', cosmetic('blue', 0x0000ffff));
    await chat.event('entitlement.create', entitlement('blue', 1));
    /* Red again at 7TV, with no event for it. */
    await chat.say(1, 16_000);
    expect(chat.paints()).toEqual(['red', 'red']);
    chat.stop();
  });

  it('goes without any event once they write again', async () => {
    const chat = await overlay();
    await chat.say(1);
    wearing[1] = null;
    await chat.say(1, 16_000);
    expect(chat.paints()).toEqual(['none', 'none']);
    chat.stop();
  });
});
