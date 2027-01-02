import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { multichatTool } from '@/features/multichat/config';
import { previewHoverFor, previewHoverIndex } from '@/lib/badgeHomepages';
import { chatPreviewConfig, chatPreviewRows } from '@/lib/chatPreviewRows';
import { createTwitchConnector } from '@/lib/connectors/twitch';
import { NO_COSMETICS } from '@/lib/messageCosmetics';
import {
  PRONOUNS_AT_ONCE,
  PRONOUNS_FRESH_MS,
  PRONOUNS_MAX_WAITING,
  PRONOUNS_RETRY_MS,
  __resetPronounsForTests,
  lookupPronouns,
} from '@/lib/pronouns';
import { partsToHtml } from '@/lib/render/elementTree';
import type { UnifiedMessage } from '@/lib/types';

vi.mock('@/lib/twitchEmotes', () => ({
  loadFFZRoomBadges: vi.fn(async () => ({})),
  loadFFZRoomUserBadges: vi.fn(async () => new Map()),
}));
vi.mock('@/lib/twitchProfileClient', () => ({ fetchTwitchProfile: vi.fn(async () => null) }));

const API = 'https://api.pronouns.alejo.io/v1';
/* The shape of <API>/pronouns and <API>/users/<login> (2026-12-24). */
const NAMES = {
  hehim: { name: 'hehim', subject: 'He', object: 'Him', singular: false },
  theythem: { name: 'theythem', subject: 'They', object: 'Them', singular: false },
  any: { name: 'any', subject: 'Any', object: 'Any', singular: true },
  odd: { name: 'odd', subject: '<b>x</b>', object: 'Y', singular: false },
};
const USERS: Record<string, [string, string | null]> = {
  someone: ['hehim', null], both: ['hehim', 'theythem'], anyone: ['any', null], strange: ['odd', null], newer: ['not-listed', null],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let asked: string[] = [];
function serve(answer?: (path: string) => Response | Promise<Response> | null) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith(`${API}/`)) return json({}, 404);
    const path = url.slice(API.length + 1);
    asked.push(path);
    const own = answer?.(path);
    if (own) return own;
    if (path === 'pronouns') return json(NAMES);
    const login = path.slice('users/'.length);
    const user = USERS[login];
    return user ? json({ channel_id: '1', channel_login: login, pronoun_id: user[0], alt_pronoun_id: user[1] }) : json({ error: 'not_found' }, 404);
  }));
}

beforeEach(() => {
  asked = [];
  __resetPronounsForTests();
  serve();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('looking pronouns up', () => {
  it('reads one set, two sets and a single word, and nothing else', async () => {
    expect(await lookupPronouns('Someone')).toBe('He/Him');
    expect(await lookupPronouns('both')).toBe('He/They');
    expect(await lookupPronouns('anyone')).toBe('Any');
    for (const login of ['strange', 'newer', 'nobody', '', 'not a login', '../pronouns']) expect(await lookupPronouns(login), login).toBeNull();
    expect(asked.filter((path) => path === 'pronouns')).toHaveLength(1);
    expect(asked.filter((path) => path.includes('..'))).toEqual([]);
  });

  it('asks once an hour a chatter, "none set" included, and sooner after a failure', async () => {
    vi.useFakeTimers();
    let down = false;
    serve(() => (down ? json({}, 500) : null));
    for (let round = 0; round < 3; round += 1) await Promise.all([lookupPronouns('someone'), lookupPronouns('nobody')]);
    expect(asked.sort()).toEqual(['pronouns', 'users/nobody', 'users/someone']);
    vi.advanceTimersByTime(PRONOUNS_FRESH_MS + 1);
    down = true;
    expect(await lookupPronouns('someone')).toBeNull();
    down = false;
    expect(await lookupPronouns('someone')).toBeNull();
    vi.advanceTimersByTime(PRONOUNS_RETRY_MS + 1);
    expect(await lookupPronouns('someone')).toBe('He/Him');
  });

  it('asks about a few chatters at a time, and lets a very busy chat go by', async () => {
    const open: (() => void)[] = [];
    serve((path) => (path === 'pronouns' ? null : new Promise<Response>((resolve) => { open.push(() => resolve(json({}, 404))); })));
    const lookups = Array.from({ length: PRONOUNS_AT_ONCE + PRONOUNS_MAX_WAITING + 5 }, (_, index) => lookupPronouns(`user${index}`));
    expect(open).toHaveLength(PRONOUNS_AT_ONCE);
    for (let done = 0; done < PRONOUNS_AT_ONCE + PRONOUNS_MAX_WAITING; done += 1) {
      await vi.waitFor(() => expect(open.length).toBeGreaterThan(done));
      open[done]!();
    }
    expect(new Set(await Promise.all(lookups))).toEqual(new Set([null]));
    expect(open).toHaveLength(PRONOUNS_AT_ONCE + PRONOUNS_MAX_WAITING);
  });

  it('stops asking for a minute when told it asks too much', async () => {
    vi.useFakeTimers();
    let limited = true;
    serve(() => (limited ? json({}, 429) : null));
    expect(await lookupPronouns('someone')).toBeNull();
    expect(await lookupPronouns('both')).toBeNull();
    expect(asked).toEqual(['users/someone']);
    limited = false;
    vi.advanceTimersByTime(PRONOUNS_RETRY_MS + 1);
    expect(await lookupPronouns('both')).toBe('He/They');
  });
});

const message = (fields: Partial<UnifiedMessage> = {}): UnifiedMessage => ({
  platform: 'twitch', id: 'm', senderId: '1', username: 'Someone', color: '#ffffff', text: 'hi', emotes: [], timestamp: 1, kind: 'chat',
  badges: [{ type: 'community:twir:aaa', title: 'Twir', url: 'https://s3.twir.app/badges/aaa.svg' }], pronouns: 'He/Him', ...fields,
});
const badges = (query: string, fields?: Partial<UnifiedMessage>) => {
  const [row] = chatPreviewRows(chatPreviewConfig(query), [message(fields)], NO_COSMETICS);
  return partsToHtml(row!.identity.badges);
};

describe('showing pronouns', () => {
  it('is off unless the link turns it on, which leaves every other link as it was', () => {
    const link = (style: Record<string, unknown>) => multichatTool.serialize(
      { twitch: 'x' }, multichatTool.normalize({ ...multichatTool.defaults, ...style } as never),
    );
    expect(link({})).not.toContain('pronouns');
    expect(link({ pronouns: true }).replace('&pronouns=true', '')).toBe(link({}));
    expect(badges('twitch=x')).not.toContain('He/Him');
    expect(badges('twitch=x&pronouns=1')).not.toContain('He/Him');
  });

  it('draws them after the badges, as plain text, on Twitch messages only', () => {
    expect(badges('twitch=x&pronouns=true')).toMatch(/<img[^>]*aaa\.svg[^>]*>.*<span class="ck-pronouns">He\/Him<\/span>$/);
    expect(badges('twitch=x&pronouns=true&showCommunityBadges=false')).toBe('<span class="ck-pronouns">He/Him</span>');
    expect(badges('twitch=x&pronouns=true', { pronouns: '<i>' })).toContain('&lt;i');
    /* A preview line of a Twitch chatter shown as another platform's keeps them, like their badges. */
    expect(badges('twitch=x&pronouns=true', { displayPlatform: 'kick' })).toContain('He/Him');
    for (const hidden of [badges('twitch=x&pronouns=true&hideBadges=true'), badges('twitch=x&pronouns=true', { platform: 'kick' }), badges('twitch=x&pronouns=true', { pronouns: undefined })]) {
      expect(hidden).not.toContain('ck-pronouns');
    }
  });

  it('links pr.alejo.io in the preview', () => {
    const tag = document.createElement('span');
    tag.className = 'ck-pronouns';
    expect(previewHoverFor(tag, null, previewHoverIndex([]))).toEqual({ link: 'https://pr.alejo.io', name: 'Pronouns' });
  });
});

describe('pronouns in a Twitch chat', () => {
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

  async function chat(pronouns?: boolean) {
    vi.stubGlobal('WebSocket', FakeSocket);
    const shown = new Map<string, UnifiedMessage>();
    const keep = (item: UnifiedMessage) => { shown.set(item.id, item); };
    const connector = createTwitchConnector({
      channel: 'local', onMessage: keep, onMessageUpdate: keep, onDelete: vi.fn(), onStatus: vi.fn(), ...(pronouns === undefined ? {} : { pronouns }),
    });
    connector.start();
    FakeSocket.last.onopen?.();
    FakeSocket.last.onmessage?.({
      data: ['someone', 'nobody'].map((login, index) => (
        `@room-id=100;display-name=${login};id=m${index};user-id=${index + 1} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #local :hi\r\n`
      )).join(''),
    });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    connector.stop();
    return shown;
  }

  it('are added to the message once known', async () => {
    const shown = await chat(true);
    expect(shown.get('m0')?.pronouns).toBe('He/Him');
    expect(shown.get('m1')).toBeDefined();
    expect(shown.get('m1')?.pronouns).toBeUndefined();
  });

  it('are never asked for while off', async () => {
    await chat();
    await chat(false);
    expect(asked).toEqual([]);
  });
});
