import { beforeEach, describe, expect, it } from 'vitest';
import { normalizeMultichatStyle } from '@/features/multichat/config';
import type { ParsedMessage } from '@/lib/kick';
import { MULTICHAT_GENERATOR_DEFAULTS, MultichatQuerySchema, buildMultichatQuery } from '@/lib/multichatConfig';
import { loadRestoredMultichatMessages, multichatMessageStorageKey, saveRestoredMultichatMessages } from '@/lib/multichatMessagePersistence';
import { resetRuntimeAnimationState } from '@/lib/multichatAnimationRuntime';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import { partsToHtml } from '@/lib/render/elementTree';
import type { UnifiedMessage } from '@/lib/types';

const channels = { kick: '', twitch: 'somechannel', youtube: '', tiktok: '' };

function rawMessage(id: string): UnifiedMessage {
  return {
    platform: 'twitch',
    id,
    senderId: `sender-${id}`,
    username: `User ${id}`,
    color: '#9146ff',
    badges: [],
    text: `message ${id}`,
    emotes: [],
    timestamp: Date.now(),
    kind: 'chat',
  };
}

function parsedMessage(id: string, displayedAt = Date.now()): ParsedMessage {
  const raw = rawMessage(id);
  return {
    id: `twitch:${id}`,
    platform: 'twitch',
    senderId: raw.senderId,
    raw,
    timestamp: displayedAt,
    identity: {
      username: raw.username,
      color: raw.color,
      background: '',
      filter: '',
      badges: [],
    },
    message: [raw.text],
  };
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetRuntimeAnimationState();
});

it('restores the message with every badge it had and leaves the stored history intact', () => {
  const raw = rawMessage('old');
  raw.badges = [
    { type: 'community:bchat:supporters', url: 'https://example.org/a.webp' },
    { type: 'community:bluzyrino:tier1', url: 'https://example.org/bl.webp' },
  ];
  const envelope = JSON.stringify({ version: 1, messages: [{ raw, displayedAt: Date.now() }] });
  sessionStorage.setItem('history', envelope);
  const restored = loadRestoredMultichatMessages(sessionStorage, 'history');
  expect(restored[0].raw).toMatchObject({ text: raw.text, badges: raw.badges });
  expect(sessionStorage.getItem('history')).toBe(envelope);
});

describe('restored viewer preferences', () => {
  it.each([
    { scheme: 'flosschat' as const, order: ['ff', 'ta'], hidden: ['bh', 'fc'] },
    { order: ['ff', 'ta'], hidden: ['bh'] },
  ])('keeps badge order and visibility through a reload with %o', (layout) => {
    const row = parsedMessage('viewer');
    const raw = row.raw as UnifiedMessage;
    raw.viewerBadgeLayout = layout;
    raw.flosschatPaint = { source: 'none' };
    raw.flosschatBadge = { source: 'jiltv' };
    raw.badges = [
      { type: 'moderator', url: 'https://example.org/mod.png' },
      { type: 'community:badgehq:test', url: 'https://example.org/hidden.png' },
      { type: 'community:ffz:test', url: 'https://example.org/ffz.png', title: 'Fresh' },
    ];
    saveRestoredMultichatMessages(sessionStorage, 'history', [row]);
    const [saved] = loadRestoredMultichatMessages(sessionStorage, 'history');
    expect(saved!.raw).toMatchObject({ viewerBadgeLayout: layout, flosschatPaint: { source: 'none' }, flosschatBadge: { source: 'jiltv' }, badges: raw.badges });
    const render = (badgeLayout = '') => partsToHtml(buildParsedMessage(
      saved!.raw, MultichatQuerySchema.parse({ badgeLayout }), NO_COSMETICS,
      { enabled: false, colors: new Map() }, saved!.displayedAt,
    ).identity.badges);
    const html = render();
    expect(html).not.toContain('hidden.png');
    expect(html).toContain('ffz.png');
    expect(html.indexOf('ffz.png')).toBeLessThan(html.indexOf('mod.png'));
    expect(render('!ffz,platform')).not.toContain('ffz.png');
  });

  it('discards invalid and retired preferences without losing cached messages', () => {
    const raw = rawMessage('older');
    const messages = [
      { raw: { ...raw, viewerBadgeLayout: { order: ['bc', 'bh', 'bh'], hidden: ['bad', 'jc'] } }, displayedAt: 1 },
      { raw: { ...raw, id: 'newer', viewerBadgeLayout: 'invalid', flosschatPaint: { source: 'invalid' }, flosschatBadge: { source: 'invalid' } }, displayedAt: 2 },
    ];
    sessionStorage.setItem('history', JSON.stringify({ version: 1, messages }));
    const restored = loadRestoredMultichatMessages(sessionStorage, 'history', { maxAgeSeconds: 0 });
    expect(restored).toHaveLength(2);
    expect(restored[0]!.raw.viewerBadgeLayout).toEqual({ order: ['bh'], hidden: ['jc'] });
    expect(restored[1]!.raw.viewerBadgeLayout).toBeUndefined();
    expect(restored[1]!.raw.flosschatPaint).toBeUndefined();
    expect(restored[1]!.raw.flosschatBadge).toBeUndefined();
  });
});

describe('restoreOnReload config', () => {
  it('defaults off and accepts only explicit true values', () => {
    const defaults = MultichatQuerySchema.parse({});
    expect(defaults.restoreOnReload).toBe(false);
    expect(defaults.maxMessageLines).toBe(100);
    expect(defaults.maxMessageAge).toBe(0);
    expect(MultichatQuerySchema.parse({ restoreOnReload: 'true' }).restoreOnReload).toBe(true);
    expect(MultichatQuerySchema.parse({ restoreOnReload: '1' }).restoreOnReload).toBe(true);
    expect(MultichatQuerySchema.parse({ restoreOnReload: 'false' }).restoreOnReload).toBe(false);
  });

  it('normalizes restore message limits and age values', () => {
    expect(MultichatQuerySchema.parse({ maxMessageLines: '25' }).maxMessageLines).toBe(25);
    expect(MultichatQuerySchema.parse({ maxMessageLines: '0' }).maxMessageLines).toBe(1);
    expect(MultichatQuerySchema.parse({ maxMessageLines: '101' }).maxMessageLines).toBe(100);
    expect(MultichatQuerySchema.parse({ maxMessageLines: 'nope' }).maxMessageLines).toBe(100);

    expect(MultichatQuerySchema.parse({ maxMessageAge: '300' }).maxMessageAge).toBe(300);
    expect(MultichatQuerySchema.parse({ maxMessageAge: '0' }).maxMessageAge).toBe(0);
    expect(MultichatQuerySchema.parse({ maxMessageAge: '-1' }).maxMessageAge).toBe(0);
    expect(MultichatQuerySchema.parse({ maxMessageAge: 'nope' }).maxMessageAge).toBe(0);
  });

  it('omits the default and serializes the opt-in explicitly', () => {
    const off = new URLSearchParams(buildMultichatQuery(channels, MULTICHAT_GENERATOR_DEFAULTS));
    const on = new URLSearchParams(buildMultichatQuery(channels, {
      ...MULTICHAT_GENERATOR_DEFAULTS,
      restoreOnReload: true,
    }));
    expect(off.has('restoreOnReload')).toBe(false);
    expect(on.get('restoreOnReload')).toBe('true');
  });

  it('serializes restore limits only while reload restoration is enabled', () => {
    const off = new URLSearchParams(buildMultichatQuery(channels, {
      ...MULTICHAT_GENERATOR_DEFAULTS,
      restoreOnReload: false,
      maxMessageLines: '25',
      maxMessageAge: '300',
    }));

    const defaultsOn = new URLSearchParams(buildMultichatQuery(channels, {
      ...MULTICHAT_GENERATOR_DEFAULTS,
      restoreOnReload: true,
    }));

    const customOn = new URLSearchParams(buildMultichatQuery(channels, {
      ...MULTICHAT_GENERATOR_DEFAULTS,
      restoreOnReload: true,
      maxMessageLines: '25',
      maxMessageAge: '300',
    }));

    expect(off.has('restoreOnReload')).toBe(false);
    expect(off.has('maxMessageLines')).toBe(false);
    expect(off.has('maxMessageAge')).toBe(false);

    expect(defaultsOn.get('restoreOnReload')).toBe('true');
    expect(defaultsOn.has('maxMessageLines')).toBe(false);
    expect(defaultsOn.has('maxMessageAge')).toBe(false);

    expect(customOn.get('restoreOnReload')).toBe('true');
    expect(customOn.get('maxMessageLines')).toBe('25');
    expect(customOn.get('maxMessageAge')).toBe('300');
  });

  it('normalizes saved workspace state back to the off default', () => {
    expect(normalizeMultichatStyle({ restoreOnReload: true }).restoreOnReload).toBe(true);
    expect(normalizeMultichatStyle({ restoreOnReload: 'yes' as never }).restoreOnReload).toBe(false);
  });
});

describe('session message persistence', () => {
  const config = MultichatQuerySchema.parse({ twitch: 'SomeChannel' });
  const key = multichatMessageStorageKey(config);

  it('keys history by normalized channel identity rather than appearance', () => {
    const sameChannel = MultichatQuerySchema.parse({
      twitch: '@somechannel',
      textSize: 'large',
      replyStyle: 'off',
    });
    const otherChannel = MultichatQuerySchema.parse({ twitch: 'someoneelse' });
    expect(multichatMessageStorageKey(sameChannel)).toBe(key);
    expect(multichatMessageStorageKey(otherChannel)).not.toBe(key);
  });

  it('round-trips raw messages and their original display timestamps', () => {
    const message = parsedMessage('saved', 123_456);
    saveRestoredMultichatMessages(window.sessionStorage, key, [message]);
    expect(loadRestoredMultichatMessages(window.sessionStorage, key)).toEqual([{
      raw: message.raw,
      displayedAt: 123_456,
    }]);
  });

  it('caps history at 100 and discards malformed storage', () => {
    const messages = Array.from({ length: 105 }, (_, index) => parsedMessage(String(index), index));
    saveRestoredMultichatMessages(window.sessionStorage, key, messages);
    const restored = loadRestoredMultichatMessages(window.sessionStorage, key);
    expect(restored).toHaveLength(100);
    expect(restored[0]!.raw.id).toBe('5');

    window.sessionStorage.setItem(key, JSON.stringify({ version: 1, messages: [{ raw: {} }] }));
    expect(loadRestoredMultichatMessages(window.sessionStorage, key)).toEqual([]);
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });

  it('applies configured message limits on both save and load', () => {
    const messages = Array.from(
      { length: 6 },
      (_, index) => parsedMessage(String(index), 10_000 + index),
    );

    saveRestoredMultichatMessages(
      window.sessionStorage,
      key,
      messages,
      { maxMessages: 4, now: 20_000 },
    );

    expect(
      loadRestoredMultichatMessages(window.sessionStorage, key)
        .map((message) => message.raw.id),
    ).toEqual(['2', '3', '4', '5']);

    expect(
      loadRestoredMultichatMessages(
        window.sessionStorage,
        key,
        { maxMessages: 2, now: 20_000 },
      ).map((message) => message.raw.id),
    ).toEqual(['4', '5']);
  });

  it('filters expired messages while saving and while loading an existing cache', () => {
    const now = 100_000;
    const old = parsedMessage('old', now - 10_000);
    const recent = parsedMessage('recent', now - 2_000);

    saveRestoredMultichatMessages(
      window.sessionStorage,
      key,
      [old, recent],
      { maxAgeSeconds: 5, now },
    );

    expect(
      loadRestoredMultichatMessages(window.sessionStorage, key)
        .map((message) => message.raw.id),
    ).toEqual(['recent']);

    saveRestoredMultichatMessages(
      window.sessionStorage,
      key,
      [old, recent],
      { now },
    );

    expect(
      loadRestoredMultichatMessages(
        window.sessionStorage,
        key,
        { maxAgeSeconds: 5, now },
      ).map((message) => message.raw.id),
    ).toEqual(['recent']);
  });
});
