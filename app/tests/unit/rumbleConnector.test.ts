/* The Rumble connector: what the shared feed's events look like in chat, and
 * who may use commands there. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRumbleConnector } from '@/lib/connectors/rumble';
import { multichatAccessLevel } from '@/lib/multichatCommandRuntimeCore';
import { buildMultichatQuery, MULTICHAT_WORKSPACE_DEFAULTS } from '@/lib/multichatConfig';
import type { UnifiedMessage } from '@/lib/types';

class FakeEventSource {
  static last: FakeEventSource;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  constructor(readonly url: string) { FakeEventSource.last = this; }
  emit(data: object): void { this.onmessage?.({ data: JSON.stringify(data) }); }
  close(): void { this.readyState = 2; }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function connect() {
  const messages: UnifiedMessage[] = [];
  const deleted: unknown[] = [];
  const connector = createRumbleConnector({
    channel: '453746222',
    onMessage: (message) => messages.push(message),
    onDelete: (removal) => deleted.push(removal),
    onStatus: () => undefined,
  });
  connector.start();
  return { connector, messages, deleted, source: FakeEventSource.last };
}

describe('Rumble in chat', () => {
  it('shows messages with Rumble\'s badges, once each', () => {
    const { source, messages, connector } = connect();
    expect(source.url).toBe('/api/rumble/chat?channel=453746222&since=10000');
    const line = {
      type: 'chat', id: 'a', senderId: '11', username: 'Big Fan', color: '#f06a30', text: 'hi', timestamp: 10_001,
      badges: ['moderator', 'premium', 'whale-grey', 'recurring_subscription', 'constructor'],
    };
    source.emit(line);
    source.emit(line);
    source.emit({ ...line, id: 'old', timestamp: 9_000 });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ platform: 'rumble', id: 'a', senderId: '11', username: 'Big Fan', color: '#f06a30', text: 'hi', kind: 'chat' });
    expect(messages[0]!.badges.map((badge) => badge.type)).toEqual(['moderator', 'whale', 'subscriber']);
    connector.stop();
  });

  it('draws each badge with the picture and label the channel\'s chat gives it', () => {
    const { source, messages, connector } = connect();
    const at = { type: 'chat', senderId: '11', username: 'Fan', text: 'hi', timestamp: 10_001 };
    source.emit({
      ...at, id: 'b1', badges: ['recurring_subscription', 'moderator', 'founder', 'secret'],
      badgeArt: [
        { name: 'recurring_subscription', url: 'https://rumble.com/i/badges/channel_sub_96.png', title: 'Gxufy Sub' },
        { name: 'founder', url: 'https://hugh.cdn.rumble.cloud/badges/founder.png', title: 'Founder' },
        { name: 'secret', url: 'https://example.com/secret.png', title: 'Not Rumble' },
      ],
    });
    /* Without pictures from the chat: Rumble's own Sub picture, FlossChat's if it fails. */
    source.emit({ ...at, id: 'b2', badges: ['recurring_subscription'] });
    expect(messages[0]!.badges).toEqual([
      { type: 'subscriber', title: 'Gxufy Sub', url: 'https://rumble.com/i/badges/channel_sub_96.png', fallbackUrl: '/badges/subscriber.svg' },
      { type: 'moderator', title: 'Moderator', url: 'https://rumble.com/i/badges/moderator_48.png', fallbackUrl: '/badges/moderator.svg' },
      { type: 'rumble-founder', title: 'Founder', url: 'https://hugh.cdn.rumble.cloud/badges/founder.png' },
    ]);
    expect(messages[1]!.badges).toEqual([
      { type: 'subscriber', title: 'Sub', url: 'https://rumble.com/i/badges/locals_96.png', fallbackUrl: '/badges/subscriber.svg' },
    ]);
    connector.stop();
  });

  it('turns rants and gifts into event cards, and takes removed messages back', () => {
    const { source, messages, deleted, connector } = connect();
    const at = { username: 'Fan', timestamp: 10_001 };
    source.emit({ type: 'rant', id: 'r1', cents: 500, text: 'gg', ...at });
    source.emit({ type: 'rant', id: 'r2', cents: 1250, text: '', ...at });
    source.emit({ type: 'gift', id: 'g1', count: 1, ...at });
    source.emit({ type: 'gift', id: 'g2', count: 5, ...at });
    source.emit({ type: 'other', id: 'o1', ...at });
    source.emit({ type: 'delete', id: 'r1', timestamp: 10_002 });
    expect(messages.map((message) => [message.kind, message.category, message.text])).toEqual([
      ['system', 'cheer', 'Fan sent a $5 Rant: gg'],
      ['system', 'cheer', 'Fan sent a $12.50 Rant!'],
      ['system', 'gift', 'Fan gifted 1 sub!'],
      ['system', 'gift', 'Fan gifted 5 subs!'],
    ]);
    expect(deleted).toEqual([{ id: 'r1' }]);
    connector.stop();
  });

  it('draws the channel\'s and Rumble\'s emotes as pictures, from Rumble\'s hosts only', () => {
    const { source, messages, connector } = connect();
    const cat = 'https://hugh.cdn.rumble.cloud/video/z12/c/a/t/catjam.baa.gif';
    const sip = 'https://hugh.cdn.rumble.cloud/video/z12/s/i/p/sip.baa.png';
    const at = { senderId: '11', username: 'Fan', timestamp: 10_001 };
    source.emit({
      type: 'chat', id: 'e1', text: '🔥 :r+catjam: hi :SIP::SIP: :other: :Evil:', ...at,
      emotes: [
        { code: ':r+catjam:', url: cat },
        { code: ':SIP:', url: sip },
        { code: ':Evil:', url: 'https://example.com/evil.png' },
        { code: 'not a code', url: sip },
      ],
    });
    source.emit({ type: 'rant', id: 'e2', cents: 500, text: 'gg :SIP:', emotes: [{ code: ':SIP:', url: sip }], ...at });
    expect(messages.map((message) => message.text)).toEqual([
      '🔥 catjam hi SIPSIP :other: :Evil:',
      'Fan sent a $5 Rant: gg SIP',
    ]);
    /* Where each sits counts code points, as Kick's do: the flame is one. */
    expect(messages[0]!.emotes).toEqual([
      { begin: 2, end: 8, text: 'catjam', url: cat },
      { begin: 12, end: 15, text: 'SIP', url: sip },
      { begin: 15, end: 18, text: 'SIP', url: sip },
    ]);
    expect(messages[1]!.emotes).toEqual([{ begin: 23, end: 26, text: 'SIP', url: sip }]);
    connector.stop();
  });

  it('gives commands to the streamer and moderators by badge, never by a matching name', () => {
    const from = (...badges: string[]) => {
      const { source, messages, connector } = connect();
      source.emit({ type: 'chat', id: 'x', username: 'GxufyShow', text: '!flosschat clear', badges, timestamp: 10_001 });
      connector.stop();
      return multichatAccessLevel(messages[0]!, { rumble: '453746222' });
    };
    expect(from('admin')).toBe(1000);
    expect(from('moderator')).toBe(500);
    expect(from()).toBe(0);
  });

  it('is in the overlay link only when a stream is given', () => {
    const channels = { kick: '', twitch: 'gxufy', youtube: '', tiktok: '' };
    const without = buildMultichatQuery(channels, MULTICHAT_WORKSPACE_DEFAULTS);
    expect(without).not.toContain('rumble');
    expect(buildMultichatQuery({ ...channels, rumble: '' }, MULTICHAT_WORKSPACE_DEFAULTS)).toBe(without);
    const query = new URLSearchParams(buildMultichatQuery({ ...channels, rumble: 'https://rumble.com/chat/popup/453746222' }, MULTICHAT_WORKSPACE_DEFAULTS));
    expect(query.get('twitch')).toBe('gxufy');
    expect(query.get('rumble')).toBe('453746222');
  });
});
