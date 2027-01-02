/* Twitch rewards: the feed that names them and carries the ones without a
 * message, and what the Twitch connector shows of it. Only the sockets are faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatOverlayView } from '@/lib/chatOverlayView';
import { createTwitchConnector } from '@/lib/connectors/twitch';
import { buildMessageFilter, buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import { loadRestoredMultichatMessages, saveRestoredMultichatMessages } from '@/lib/multichatMessagePersistence';
import { MULTICHAT_OVERLAY_DEFAULTS, type MultichatConfig } from '@/lib/multichatConfig';
import { MsgLine } from '@/lib/render/chatRows';
import { clearDrawn, drawParts } from '../fixtures/drawParts';
import {
  TWITCH_FEED_JITTER_MS,
  TWITCH_FEED_MIN_RETRY_MS,
  TWITCH_FEED_SILENCE_MS,
  TWITCH_FEED_URL,
} from '@/lib/twitchFeed';
import { parseTwitchReward, startTwitchRewards, type TwitchReward } from '@/lib/twitchRewards';
import type { UnifiedMessage } from '@/lib/types';

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(value: string) { this.sent.push(value); }
  close() { this.closed = true; }
  frame(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
}

const feeds = () => FakeSocket.all.filter(({ url }) => url === TWITCH_FEED_URL);
const feed = () => feeds().at(-1)!;
const ROOM = '1234';

function redeemed(over: Record<string, unknown> = {}, reward: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: 'reward-redeemed',
    data: {
      redemption: {
        id: 'redemption-1',
        user: { id: '77', login: 'viewer', display_name: 'Viewer' },
        channel_id: ROOM,
        redeemed_at: '2026-12-27T13:27:22.336Z',
        reward: { id: 'reward-1', title: 'Hydrate', cost: 500, bits_cost: 0, pricing_type: 'POINTS', is_user_input_required: false, ...reward },
        ...over,
      },
    },
  });
}

const notify = (pubsub: string) => feed().frame({ type: 'notification', notification: { pubsub } });

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('parseTwitchReward', () => {
  it('reads who redeemed what, for how much', () => {
    expect(parseTwitchReward(redeemed(), ROOM)).toEqual({
      id: 'redemption-1',
      rewardId: 'reward-1',
      title: 'Hydrate',
      cost: 500,
      bits: false,
      typed: false,
      user: { id: '77', login: 'viewer', displayName: 'Viewer' },
      at: Date.parse('2026-12-27T13:27:22.336Z'),
    });
    expect(parseTwitchReward(redeemed({}, { pricing_type: 'BITS', bits_cost: 200, cost: 0 }), ROOM)).toMatchObject({ bits: true, cost: 200 });
  });

  it('keeps an odd title on one readable line', () => {
    expect(parseTwitchReward(redeemed({}, { title: ' \u202eHy\ndrate\u0000 ' }), ROOM)?.title).toBe('Hydrate');
    expect(parseTwitchReward(redeemed({}, { title: 'x'.repeat(500) }), ROOM)?.title).toHaveLength(100);
  });

  it('ignores everything else', () => {
    for (const payload of [
      'not json', '[]', 5, null,
      JSON.stringify({ type: 'custom-reward-updated', data: {} }),
      redeemed({ channel_id: '999' }),
      redeemed({ user: null }),
      redeemed({ user: { id: 'x', login: 'viewer' } }),
      redeemed({ user: { id: '77', login: 'a b' } }),
      redeemed({}, { title: '\u0000 ' }),
    ]) expect(parseTwitchReward(payload, ROOM)).toBeNull();
  });
});

describe('startTwitchRewards', () => {
  const start = () => {
    const seen: TwitchReward[] = [];
    return { seen, stop: startTwitchRewards(ROOM, (reward) => seen.push(reward)) };
  };
  const RETRY = TWITCH_FEED_MIN_RETRY_MS + TWITCH_FEED_JITTER_MS;

  it('asks for the channel once welcomed and passes redemptions on', () => {
    const { seen, stop } = start();
    expect(feed().sent).toEqual([]);
    feed().frame({ type: 'welcome', welcome: { keepaliveSec: 15 } });
    expect(JSON.parse(feed().sent[0]!)).toMatchObject({
      type: 'subscribe',
      subscribe: { type: 'pubsub', pubsub: { topic: `community-points-channel-v1.${ROOM}` } },
    });
    notify(redeemed());
    notify('junk');
    expect(seen.map(({ title }) => title)).toEqual(['Hydrate']);
    stop();
  });

  it('comes back after a drop, a silence, a refusal and a request to reconnect', () => {
    const { stop } = start();
    const again = (happen: () => void) => {
      const before = feeds().length;
      happen();
      vi.advanceTimersByTime(TWITCH_FEED_MIN_RETRY_MS * 16 + TWITCH_FEED_JITTER_MS);
      expect(feeds().length).toBe(before + 1);
      feed().frame({ type: 'subscribeResponse', subscribeResponse: { result: 'ok' } });
    };
    again(() => feed().onclose?.());
    again(() => vi.advanceTimersByTime(TWITCH_FEED_SILENCE_MS));
    again(() => feed().frame({ type: 'subscribeResponse', subscribeResponse: { result: 'error' } }));
    again(() => feed().frame({ type: 'reconnect' }));
    stop();
  });

  it('stays connected while keepalives come, and waits longer after each failure', () => {
    const { stop } = start();
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(15_000);
      feed().frame({ type: 'keepalive' });
    }
    expect(feeds()).toHaveLength(1);
    feed().onclose?.();
    vi.advanceTimersByTime(RETRY);
    expect(feeds()).toHaveLength(2);
    feed().onclose?.();
    vi.advanceTimersByTime(TWITCH_FEED_MIN_RETRY_MS * 2 - 1);
    expect(feeds()).toHaveLength(2);
    vi.advanceTimersByTime(RETRY);
    expect(feeds()).toHaveLength(3);
    stop();
  });

  it('is quiet once stopped, and for a room id that is none', () => {
    const { seen, stop } = start();
    const socket = feed();
    stop();
    socket.frame({ type: 'notification', notification: { pubsub: redeemed() } });
    socket.onclose?.();
    vi.advanceTimersByTime(10 * 60_000);
    expect(socket.closed).toBe(true);
    expect(seen).toEqual([]);
    expect(feeds()).toHaveLength(1);
    startTwitchRewards('abc', () => {})();
    expect(feeds()).toHaveLength(1);
  });
});

describe('rewards in Twitch chat', () => {
  function connect(rewards?: boolean) {
    const messages: UnifiedMessage[] = [];
    const updates: UnifiedMessage[] = [];
    const connector = createTwitchConnector({
      channel: 'streamer',
      rewards,
      onMessage: (message) => messages.push(message),
      onMessageUpdate: (message) => updates.push(message),
      onDelete: () => {},
      onStatus: () => {},
    });
    connector.start();
    const irc = FakeSocket.all.find(({ url }) => url.includes('irc-ws'))!;
    const line = (value: string) => irc.onmessage?.({ data: `${value}\r\n` });
    line(`@room-id=${ROOM} :tmi.twitch.tv ROOMSTATE #streamer`);
    const say = (id: string, tags = '') => line(`@badges=vip/1;color=#FF0000;display-name=Viewer;id=${id};room-id=${ROOM};user-id=77${tags} :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #streamer :hello`);
    return { messages, updates, say, stop: () => connector.stop() };
  }

  it('shows a reward without a message as its own row, once, looking like the chatter', () => {
    const chat = connect(true);
    chat.say('m1');
    notify(redeemed());
    notify(redeemed());
    expect(chat.messages).toHaveLength(2);
    expect(chat.messages[1]).toMatchObject({
      id: 'reward-redemption-1',
      senderId: '77',
      senderUsername: 'viewer',
      username: 'Viewer',
      color: '#FF0000',
      kind: 'chat',
      text: 'redeemed Hydrate',
      redeem: true,
      reward: { title: 'Hydrate', cost: 500 },
    });
    expect(chat.messages[1]!.badges).toEqual([]);
    chat.stop();
    expect(feed().closed).toBe(true);
  });

  it('shows one from a chatter who has not written yet', () => {
    const chat = connect(true);
    notify(redeemed());
    expect(chat.messages[0]).toMatchObject({ username: 'Viewer', color: '', badges: [] });
    chat.stop();
  });

  it('names a reward with a message without showing it twice, whichever comes first', () => {
    const chat = connect(true);
    chat.say('m1', ';custom-reward-id=reward-1');
    expect(chat.messages[0]!.redeem).toBe('Channel Points');
    notify(redeemed({}, { title: 'TTS', is_user_input_required: true }));
    expect(chat.updates.at(-1)).toMatchObject({ id: 'm1', text: 'hello', redeem: 'TTS' });
    chat.say('m2', ';custom-reward-id=reward-1');
    expect(chat.messages).toHaveLength(2);
    expect(chat.messages[1]!.redeem).toBe('TTS');
    chat.stop();
  });

  it('connects to nothing when rewards are off', () => {
    const chat = connect();
    chat.say('m1', ';custom-reward-id=reward-1');
    expect(feeds()).toHaveLength(0);
    expect(chat.messages[0]!.redeem).toBe('Channel Points');
    chat.stop();
  });
});

describe('a reward row', () => {
  const cfg: MultichatConfig = { ...MULTICHAT_OVERLAY_DEFAULTS, twitch: 'streamer' };
  const row = (over: Partial<UnifiedMessage> = {}): UnifiedMessage => ({
    platform: 'twitch', id: 'reward-1', senderId: '77', senderUsername: 'viewer', username: 'Viewer', color: '#FF0000',
    badges: [], text: 'redeemed Hydrate', emotes: [], timestamp: Date.now(), kind: 'chat',
    redeem: true, reward: { title: 'Hydrate', cost: 1500 }, ...over,
  });
  const HYDRATE = { name: 'Hydrate', image: 'https://cdn.7tv.app/emote/1/2x.webp', height: 28, width: 28, zeroWidth: false, upscale: false };
  const parsed = (um: UnifiedMessage) => buildParsedMessage(
    um, cfg, { ...NO_COSMETICS, emotes: { ...NO_COSMETICS.emotes, twitch: [HYDRATE] } }, { enabled: true, colors: new Map() }, Date.now(),
  );
  function draw(um: UnifiedMessage, hideNames = false) {
    const view = chatOverlayView(cfg, { sourceTagExplicit: true });
    return drawParts([MsgLine({
      msg: parsed(um), sz: view.sz, emoteMaxH: view.emoteMaxH, emoteMaxW: view.emoteMaxW, paintEdgeShadow: view.textShadow,
      hideNames, tagMode: view.tagMode, showAvatar: false, showSharedSource: false, replyStyle: cfg.replyStyle,
    })]).container;
  }
  afterEach(clearDrawn);

  it('is one line in words, its name never swapped for an emote', () => {
    const line = draw(row());
    expect(line.textContent).toBe('🎁 Viewerredeemed Hydrate · 1,500');
    expect(line.querySelector('img[src*="7tv"]')).toBeNull();
    expect(draw(row(), true).textContent).toBe('🎁 redeemed Hydrate · 1,500');
    expect(draw(row({ reward: { title: 'Hydrate', cost: 0 } }), true).textContent).toBe('🎁 redeemed Hydrate');
    expect(draw(row({ reward: { title: 'Hydrate', cost: 200, bits: true } }), true).textContent).toBe('🎁 redeemed Hydrate · 200 Bits');
  });

  it('goes with the rewards setting, hidden names and a reload', () => {
    expect(buildMessageFilter(cfg)(row())).toBe(true);
    expect(buildMessageFilter({ ...cfg, showRedeems: false })(row())).toBe(false);
    expect(buildMessageFilter({ ...cfg, userBL: 'viewer' })(row())).toBe(false);
    let stored: string | null = null;
    const storage = { getItem: () => stored, setItem: (_: string, value: string) => { stored = value; }, removeItem: () => { stored = null; } } as unknown as Storage;
    saveRestoredMultichatMessages(storage, 'k', [parsed(row())]);
    expect(loadRestoredMultichatMessages(storage, 'k')[0]?.raw.reward).toEqual({ title: 'Hydrate', cost: 1500 });
  });
});
