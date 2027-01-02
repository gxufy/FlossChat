/* A chatter's own badge order and visibility on FlossChat (set on /badges):
 * saving it (signed in, our own pages only), the list overlays read, the
 * fingerprint that tells them to reload it, and how an overlay applies it
 * (in place of their Moltorino layout, inside the streamer's layout).
 * The supporter store is a real file in a temp folder. */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import layoutHandler, { __resetLayoutLimitForTests } from '@/api/badges/layout';
import layoutsHandler from '@/api/twitch/flosschat-layouts';
import meHandler from '@/api/auth/me';
import versionHandler from '@/api/twitch/gxufy-badges-version';
import { writeSession } from '@/lib/server/session';
import { SupporterStore, __closeSupporterStoresForTests } from '@/lib/server/supporterStore';
import { __resetGxufyBadgesCacheForTests } from '@/lib/server/gxufyBadges';
import {
  FLOSSCHAT_BADGE_KINDS,
  FLOSSCHAT_BADGE_KIND_LABEL,
  applyViewerBadgeLayout,
  flosschatBadgeLayoutFrom,
  viewerBadgeLayoutFrom,
  viewerBadgeSlot,
  viewerShowsBadge,
} from '@/lib/viewerBadgeLayout';
import {
  draftFrom,
  hiddenKinds,
  isDefaultLayout,
  layoutBadges,
  layoutKinds,
  layoutToSave,
  moveKind,
  orderedKinds,
  previewBadges,
  toggleKind,
  withOrder,
} from '@/lib/badgeLayoutPage';
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';

const SECRET = 'x'.repeat(40);
const ORIGIN = 'http://localhost:3000';
const VIEWER = { id: '555', login: 'viewer', displayName: 'Viewer' };
let dir = '';
let storePath = '';

type Result = { status: number; body: any; headers: Record<string, unknown> };

function makeRes() {
  const result: Result = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    getHeader(name: string) { return result.headers[name.toLowerCase()]; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
    end() { return this; },
  } as unknown as ApiResponse;
  return { res, result };
}

async function call(
  handler: (req: ApiRequest, res: ApiResponse) => unknown,
  init: { method?: string; body?: unknown; cookie?: string; origin?: string } = {},
) {
  const { res, result } = makeRes();
  const headers: Record<string, string> = { host: 'localhost:3000' };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.origin) headers.origin = init.origin;
  const req = {
    method: init.method ?? 'GET',
    query: {},
    body: init.body,
    headers,
    socket: { remoteAddress: '203.0.113.40' },
  } as unknown as ApiRequest;
  await handler(req, res);
  return result;
}

async function signedIn(user = VIEWER): Promise<string> {
  const { res, result } = makeRes();
  writeSession(res, user);
  const value = result.headers['set-cookie'];
  const list = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
  return list.map((c) => c.split(';')[0]).filter((pair) => !pair.endsWith('=')).join('; ');
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'fc-layout-'));
  storePath = path.join(dir, 'supporters.db');
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('GXUFY_SUPPORT_PAGE_ENABLED', '1');
  vi.stubEnv('TWITCH_CLIENT_ID', 'client-id');
  vi.stubEnv('TWITCH_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('FLOSSCHAT_SESSION_SECRET', SECRET);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_PATH', storePath);
  vi.stubEnv('GXUFY_SUPPORTER_STORE_BACKUPS', 'off');
  __resetLayoutLimitForTests();
  __resetGxufyBadgesCacheForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  __closeSupporterStoresForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('saving a badge layout (/api/badges/layout)', () => {
  it('saves it for the signed-in chatter, lists it for overlays and changes the fingerprint', async () => {
    const cookie = await signedIn();
    const v1 = (await call(versionHandler)).body.v;
    expect((await call(meHandler, { cookie })).body.layout).toBeNull();

    const saved = await call(layoutHandler, {
      method: 'POST', origin: ORIGIN, cookie,
      body: { order: ['7', 'fc', 'nope', 7, 'ta'], hidden: ['bt', 'BT', 'zz'] },
    });
    expect(saved.status).toBe(200);
    expect(saved.headers['cache-control']).toBe('private, no-store');
    /* Unknown kinds and repeats dropped, case folded. */
    expect(saved.body).toEqual({ layout: { order: ['7', 'fc', 'ta'], hidden: ['bt'] } });
    expect((await call(meHandler, { cookie })).body.layout).toEqual({ order: ['7', 'fc', 'ta'], hidden: ['bt'] });

    const list = await call(layoutsHandler);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({ users: { '555': { o: ['7', 'fc', 'ta'], h: ['bt'] } } });
    expect(list.headers['cache-control']).toBe('public, s-maxage=300, stale-while-revalidate=3600');
    const v2 = (await call(versionHandler)).body.v;
    expect(v2).not.toBe(v1);

    /* Reset (and a layout that changes nothing) clears it: back to the default. */
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { reset: true } })).body).toEqual({ layout: null });
    expect((await call(layoutsHandler)).body).toEqual({ users: {} });
    expect((await call(meHandler, { cookie })).body.layout).toBeNull();
    expect((await call(versionHandler)).body.v).toBe(v1);
    await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { order: ['x'], hidden: [] } });
    expect((await call(layoutsHandler)).body).toEqual({ users: {} });
  });

  it('a save that changes nothing leaves the fingerprint alone', async () => {
    const cookie = await signedIn();
    const body = { order: ['m', 'c'], hidden: [] };
    await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body });
    const store = new SupporterStore(storePath);
    const revision = await store.revision();
    await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body });
    expect(await store.revision()).toBe(revision);
  });

  it('refuses signed-out visitors, other sites, other methods, odd bodies, and too many saves', async () => {
    const cookie = await signedIn();
    const body = { order: ['7'], hidden: [] };
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, body })).status).toBe(401);
    expect((await call(layoutHandler, { method: 'POST', origin: 'https://evil.example', cookie, body })).status).toBe(403);
    expect((await call(layoutHandler, { method: 'GET', cookie })).status).toBe(405);
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { order: '7' } })).status).toBe(400);
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: 'x' })).status).toBe(400);
    /* 30 a minute per visitor and account; the two refused bodies above counted. */
    for (let i = 0; i < 28; i += 1) expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body })).status).toBe(200);
    const limited = await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body });
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
  });

  it('is hidden while sign-in is not set up', async () => {
    const cookie = await signedIn();
    vi.stubEnv('TWITCH_CLIENT_ID', '');
    expect((await call(layoutHandler, { method: 'POST', origin: ORIGIN, cookie, body: { reset: true } })).status).toBe(404);
  });
});

describe('FlossChat badge kinds', () => {
  it('keep bChat badges hidden until the chatter places them and doesn\u2019t hide them', () => {
    const bchat = { type: 'community:bchat:supporters' };
    expect(viewerBadgeSlot(bchat, 'flosschat')).toBe('bc');
    expect(viewerShowsBadge(bchat, null)).toBe(false);
    /* A layout saved before they showed it, one that hides it, and Moltorino's. */
    expect(viewerShowsBadge(bchat, flosschatBadgeLayoutFrom(['bl'], ['ff']))).toBe(false);
    expect(viewerShowsBadge(bchat, flosschatBadgeLayoutFrom(['bl', 'bc'], ['bc']))).toBe(false);
    expect(viewerShowsBadge(bchat, viewerBadgeLayoutFrom(['bl'], []))).toBe(false);
    expect(viewerShowsBadge(bchat, flosschatBadgeLayoutFrom(['bl', 'bc'], ['ff']))).toBe(true);
    expect(viewerShowsBadge({ type: 'community:bluzyrino:tier1' }, null)).toBe(true);
    expect(viewerShowsBadge({ type: 'moderator' }, null)).toBe(true);
    expect(draftFrom({ order: ['bl', 'bc', 'bh'], hidden: ['bc', 'ff'] }))
      .toEqual({ order: ['bl', 'bc', 'bh'], hidden: ['bc', 'ff'] });
  });

  it('name every source an overlay draws, each with a label', () => {
    const kinds = new Set(FLOSSCHAT_BADGE_KINDS);
    for (const provider of [
      'gxufy', 'limerino', 'streamnook', 'enhancer', 'previews', 'chatlee', 'uchat', 'yautc', '7overlay', 'chatterino',
      'homies', 'custom-homies', 'moltorino', 'bluzyrino', 'solrino', 'ffz', 'ffzap', 'bttv', 'turteg', 'polandbot',
      'bchat', 'badgehq', 'folhinha', 'dankchat', 'chatty', 'chatsen', 'jilchat',
      'pears', 'wydios', 'moddex', 'satorino', 'polita', 'twir', 'eloward', 'cyex', 'betterino', 'chatterinoplus', 'jiltv',
    ]) {
      const kind = viewerBadgeSlot({ type: `community:${provider}:x` }, 'flosschat');
      expect(kind, provider).not.toBeNull();
      expect(kinds.has(kind as never), provider).toBe(true);
    }
    for (const kind of FLOSSCHAT_BADGE_KINDS) expect(FLOSSCHAT_BADGE_KIND_LABEL[kind]).toBeTruthy();
    expect(viewerBadgeSlot({ type: 'moderator' }, 'flosschat')).toBe('ta');
    expect(viewerBadgeSlot({ type: 'subscriber' }, 'flosschat')).toBe('ts');
    expect(viewerBadgeSlot({ type: 'premium' }, 'flosschat')).toBe('tv');
  });

  it('Moltorino layouts keep their own slots: a source Moltorino has no slot for stays kind-less', () => {
    expect(viewerBadgeSlot({ type: 'community:gxufy:woo' })).toBeNull();
    expect(viewerBadgeSlot({ type: 'community:limerino:x' })).toBeNull();
    expect(viewerBadgeSlot({ type: 'community:moltorino:x' })).toBe('m');
    const molto = viewerBadgeLayoutFrom(['7', 'm'], []);
    expect(molto?.scheme).toBeUndefined();
  });

  it('a FlossChat layout hides and sorts every source, unplaced kinds after in FlossChat’s order', () => {
    const layout = flosschatBadgeLayoutFrom(['7', 'li'], ['fc'])!;
    expect(layout).toEqual({ order: ['7', 'li'], hidden: ['fc'], scheme: 'flosschat' });
    const items = [
      { slot: 'ta', value: 'mod' },
      { slot: 'fc', value: 'woo' },
      { slot: 'm', value: 'molto' },
      { slot: 'li', value: 'limerino' },
      { slot: '7', value: '7tv' },
      { slot: 'c', value: 'chatterino' },
    ];
    expect(applyViewerBadgeLayout(items, layout)).toEqual(['7tv', 'limerino', 'mod', 'chatterino', 'molto']);
    expect(flosschatBadgeLayoutFrom([], [])).toBeNull();
    expect(flosschatBadgeLayoutFrom(['bogus'], 'x')).toBeNull();
  });
});

describe('the /badges card helpers', () => {
  const identity = {
    identity: { userId: '42', login: 'viewer', displayName: 'Viewer' },
    providers: {
      Twitch: { status: 'loaded', resources: { ownedBadges: [{ type: 'premium', version: '1', url: 'https://x/prime.png', title: 'Prime' }] } },
      '7TV': { status: 'loaded', resources: { badge: { id: 'sub', image: 'https://x/7tv.webp' } } },
      FFZ: { status: 'loaded', resources: { ownedBadges: [{ id: 'supporter', image: 'https://x/ffz.png' }] } },
    },
    communityBadges: [
      { type: 'community:limerino:a', url: 'https://x/li.webp', title: 'Limerino' },
      { type: 'community:gxufy:supporter', url: 'https://x/fc-old.webp', title: 'FlossChat Sanctioned' },
      { type: 'community:chatterino:b', url: 'https://x/prime.png', title: 'Same picture' },
    ],
  } as unknown as PreviewIdentityResponse;

  it('one chip per kind (Twitch role and sub always), in the default order; the FlossChat badge from what they wear', () => {
    const badges = layoutBadges(identity, { id: 'woo', title: 'WOO', url: '/badges/gxufy/woo-hand.webp' });
    expect(badges.map((badge) => badge.kind)).toEqual(['tv', 'ff', '7', 'li', 'fc']);
    const kinds = layoutKinds(badges);
    expect(kinds.map((chip) => chip.kind)).toEqual(['ta', 'ts', 'tv', 'fc', 'li', 'ff', '7']);
    expect(kinds.filter((chip) => chip.perChannel).map((chip) => chip.kind)).toEqual(['ta', 'ts']);
  });

  it('order, move, preview and default all agree', () => {
    const badges = layoutBadges(identity, null);
    const kinds = layoutKinds(badges);
    const empty = { order: [], hidden: [] };
    expect(isDefaultLayout(kinds, empty)).toBe(true);
    const order = moveKind(orderedKinds(kinds, empty), '7', 0);
    expect(order).toEqual(['7', 'ta', 'ts', 'tv', 'li', 'ff']);
    const draft = { order, hidden: ['ff' as const] };
    expect(isDefaultLayout(kinds, draft)).toBe(false);
    expect(previewBadges(badges, draft).map((badge) => badge.kind)).toEqual(['7', 'tv', 'li']);
    /* With a JilTV badge too, one of them shows, by their badge pick. */
    const both = [...badges, { key: 'jt', kind: 'jt' as const, title: 'JilTV Doppler', url: 'https://cdn.jiltv.app/badges/a-128.webp' }];
    const kindsOf = (source: 'auto' | '7tv' | 'jiltv' | 'none') => previewBadges(both, draft, { source }).map((badge) => badge.kind);
    expect(kindsOf('auto')).toEqual(['7', 'tv', 'li']);
    expect(kindsOf('jiltv')).toEqual(['tv', 'li', 'jt']);
    expect(kindsOf('none')).toEqual(['tv', 'li']);
    expect(previewBadges(both, { order, hidden: ['7'] }, { source: '7tv' }).map((badge) => badge.kind)).toContain('jt');
    /* Back in the default order with nothing hidden is the default again. */
    expect(isDefaultLayout(kinds, { order: ['ta', 'ts', 'tv', 'li', 'ff', '7'], hidden: [] })).toBe(true);
    expect(draftFrom({ order: ['m', 'bad'], hidden: ['7'] })).toEqual({ order: ['m'], hidden: ['7'] });
    expect(draftFrom(null)).toEqual({ order: [], hidden: [] });
  });

  it('show a bChat chip hidden until it is tapped, and keep it hidden when the order changes', () => {
    const withBChat = {
      ...identity,
      communityBadges: [...(identity.communityBadges ?? []), { type: 'community:bchat:supporters', url: 'https://x/bchat.webp', title: 'bChat Supporter' }],
    } as PreviewIdentityResponse;
    const badges = layoutBadges(withBChat, null);
    const kinds = layoutKinds(badges);
    const empty = { order: [], hidden: [] };
    expect(kinds.map((chip) => chip.kind)).toContain('bc');
    expect(hiddenKinds(empty).has('bc')).toBe(true);
    expect(isDefaultLayout(kinds, empty)).toBe(true);
    expect(previewBadges(badges, empty).map((badge) => badge.kind)).not.toContain('bc');
    /* Moving another chip places bChat too, so it is saved hidden. */
    const moved = withOrder(empty, moveKind(orderedKinds(kinds, empty), '7', 0));
    expect(hiddenKinds(moved).has('bc')).toBe(true);
    expect(layoutToSave(orderedKinds(kinds, moved), moved).hidden).toEqual(['bc']);
    /* Tapping it shows it, in its place, and that is a change from the default. */
    const shown = toggleKind(empty, orderedKinds(kinds, empty), 'bc');
    expect(shown.order).toEqual(orderedKinds(kinds, empty).map((chip) => chip.kind));
    expect(shown.hidden).toEqual([]);
    expect(isDefaultLayout(kinds, shown)).toBe(false);
    expect(previewBadges(badges, shown).map((badge) => badge.kind)).toContain('bc');
    expect(viewerShowsBadge({ type: 'community:bchat:supporters' }, flosschatBadgeLayoutFrom(shown.order, shown.hidden))).toBe(true);
    /* Tapping it again hides it, and nothing else changed: the default again. */
    const hiddenAgain = toggleKind(shown, orderedKinds(kinds, shown), 'bc');
    expect(hiddenAgain.hidden).toEqual(['bc']);
    expect(isDefaultLayout(kinds, hiddenAgain)).toBe(true);
  });
});
