/* Who may run overlay commands from Twitch chat, read off real IRC lines by the
 * real Twitch connector: a Lead Moderator (whose badge replaces the moderator
 * one) may, and nobody typing in a Shared Chat partner's room may, except for
 * their own paint. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTwitchConnector } from '@/lib/connectors/twitch';
import { MULTICHAT_ACCESS_MODERATOR } from '@/lib/multichatCommands';
import {
  createMultichatCommandRunner,
  multichatAccessLevel,
  type CommandHost,
} from '@/lib/multichatCommandRuntime';
import type { Connector, UnifiedMessage } from '@/lib/types';

vi.mock('@/lib/twitchProfileClient', () => ({ fetchTwitchProfile: vi.fn(async () => null) }));
vi.mock('@/lib/twitchEmotes', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  loadFFZRoomBadges: vi.fn(async () => ({})),
  loadFFZRoomUserBadges: vi.fn(async () => new Map()),
}));

class FakeSocket {
  static last: FakeSocket;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { FakeSocket.last = this; }
  send() {}
  close() {}
}

let connector: Connector | null = null;

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
});

afterEach(() => {
  connector?.stop();
  connector = null;
  vi.unstubAllGlobals();
});

/** One chat line through the real connector; returns what it delivered. */
function twitchLine(tags: string, login: string, text: string): UnifiedMessage {
  const delivered: UnifiedMessage[] = [];
  connector = createTwitchConnector({
    channel: 'streamer',
    onMessage: (message) => delivered.push(message),
    onDelete: () => {},
    onStatus: () => {},
  });
  connector.start();
  FakeSocket.last.onopen?.();
  FakeSocket.last.onmessage?.({
    data: `@room-id=100;user-id=9;id=m-${Math.random()};${tags} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #streamer :${text}\r\n`,
  });
  expect(delivered).toHaveLength(1);
  return delivered[0]!;
}

function host() {
  const log = { clears: 0, paints: [] as string[] };
  const value = {
    channels: { twitch: 'streamer' },
    showFloat: () => {},
    removeFloat: () => {},
    removeAllFloats: () => {},
    clearChatMessages: () => { log.clears += 1; },
    choosePaint: (key: string, choice: string) => log.paints.push(`${key}=${choice}`),
    setChatPresentationPaused: () => {},
    toggleChatPresentationPaused: () => {},
    mountFloat: () => {},
    createElement: (tag: string) => document.createElement(tag),
    setChatVisible: () => {},
    setPlatformChatVisible: () => {},
    setSharedChatVisible: () => {},
    setCounterBackground: () => {},
    reload: () => {},
    refreshEmotes: async () => {},
    findEmoteUrl: () => null,
    speak: () => {},
    stopSpeaking: () => {},
    readReloadStamp: () => null,
    writeReloadStamp: () => {},
    now: () => 1_000_000,
  } as unknown as CommandHost;
  return { log, runner: createMultichatCommandRunner(value) };
}

describe('Twitch command access', () => {
  it('lets a Lead Moderator run commands like any moderator', () => {
    const message = twitchLine('badges=lead_moderator/1;display-name=LeadMod', 'leadmod', '!flosschat clear');
    expect(multichatAccessLevel(message, { twitch: 'streamer' })).toBe(MULTICHAT_ACCESS_MODERATOR);
    const { log, runner } = host();
    expect(runner.handle(message)?.name).toBe('clear');
    expect(log.clears).toBe(1);
  });

  it('ignores commands typed in a Shared Chat partner’s room, even from its broadcaster or mods', () => {
    for (const [badges, login] of [
      ['broadcaster/1', 'partner'],
      ['moderator/1', 'partnermod'],
      ['lead_moderator/1', 'partnerlead'],
      /* Even a login that matches this channel's name. */
      ['', 'streamer'],
    ]) {
      const message = twitchLine(`badges=${badges};source-room-id=200;display-name=X`, login, '!flosschat clear');
      expect(message.sharedChat).toBe(true);
      const { log, runner } = host();
      runner.handle(message);
      expect(log.clears, `${badges} ${login}`).toBe(0);
    }
  });

  it('still lets anyone in a partner room pick their own paint', () => {
    const message = twitchLine('badges=;source-room-id=200;display-name=Viewer', 'viewer', '!flosschat paint jiltv');
    const { log, runner } = host();
    expect(runner.handle(message)?.name).toBe('paint');
    expect(log.paints).toEqual(['twitch:9=jiltv']);
  });

  it('keeps the streamer’s own room working when Shared Chat is on', () => {
    const message = twitchLine('badges=moderator/1;source-room-id=100;display-name=Mod', 'mod', '!flosschat clear');
    expect(message.sharedChat ?? false).toBe(false);
    const { log, runner } = host();
    expect(runner.handle(message)?.name).toBe('clear');
    expect(log.clears).toBe(1);
  });
});
