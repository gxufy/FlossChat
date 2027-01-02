/* Chatterino+: its list of who shows which badge and paint (whole, then only
 * the changes), and a paint as the overlay draws it. The network is faked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { badgeHomepage, previewHoverIndex } from '@/lib/badgeHomepages';
import { MULTICHAT_BADGE_PROVIDERS, badgeProviderFromType, normalizeBadgeLayout } from '@/lib/badgeLayout';
import { badgeListName } from '@/lib/badgesPage';
import {
  CHATTERINO_PLUS_PAINT_CSS,
  buildChatterinoPlusPaintStyle,
  parseChatterinoPlusPaint,
  type ChatterinoPlusPaintView,
} from '@/lib/chatterinoPlusPaints';
import {
  CHATTERINO_PLUS_ROSTER_URL,
  CHATTERINO_PLUS_TTL_MS,
  __resetCommunityBadgeCache,
  chatterinoPlusAssignments,
  lookupChatterinoPlusPaint,
  parseFlossChatLooks,
  readChatterinoPlus,
  resolveTwitchCommunityBadges,
} from '@/lib/communityBadges';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import { loadRestoredMultichatMessages, saveRestoredMultichatMessages } from '@/lib/multichatMessagePersistence';
import type { UnifiedMessage } from '@/lib/types';

const art = (name: string) => `https://ws.chat.eblo.id/chat/static/pb-${name}.png`;
const sizes = (name: string) => ({ '1x': art(`${name}-dark-18`), '2x': art(`${name}-dark-36`), '4x': art(`${name}-dark-72`) });
const TWO = { type: 'linear', angle: 90, stops: [[0, '#ff0000'], [1, '#0000ff']] };
const PICTURE = { type: 'image', img: 'https://ws.chat.eblo.id/chatterino/media/ab12.webp', fit: 'cover', w: 320, h: 80, anim: 1 };
/* The shape of CHATTERINO_PLUS_ROSTER_URL (2027-01-01). */
const LIST = {
  version: 'v1',
  users: [
    { id: '1001', login: 'one', badge: true, badge_id: 'm2', months: 2, paint: 3, paint_v: 8 },
    { id: '1002', login: 'two', badge: true, paint: null, paint_v: 0 },
    { id: '1003', login: 'three', badge: false, badge_id: 'm1', paint: 4, paint_v: 1 },
    { id: '1004', login: 'four', badge: true, badge_id: 'brand-new', paint: 99, paint_v: 1 },
    { id: 'x', login: 'five', badge: true, badge_id: 'm1', paint: 3 },
    null,
  ],
  paints: { 3: { v: 8, spec: TWO }, 4: { v: 1, spec: PICTURE }, 5: { v: 1, spec: { type: 'odd' } } },
  badges: {
    set: {
      m1: { title: 'PLUS', title_en: 'PLUS', kind: 'month', urls: sizes('m1') },
      m2: { title: 'PLUS · 2 мес.', title_en: 'PLUS · 2 months', kind: 'month', urls: sizes('m2') },
      own: { title: 'Команда', title_en: 'Chatterino+ Team', kind: 'own', urls: sizes('own') },
      bad: { title: 'Elsewhere', urls: { '4x': 'https://evil.example/4x.png' } },
    },
  },
};
const paint = (spec: object, id = '3-8') => parseChatterinoPlusPaint({ id, ...spec })!;
const changes = (list: unknown[], since = 'v1') => ({ version: 'v2', since, changes: list });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  __resetCommunityBadgeCache();
});

describe('the Chatterino+ list', () => {
  it('says who shows which badge, one each, with art from its own server only', () => {
    const shown = chatterinoPlusAssignments(readChatterinoPlus(LIST, null)!);
    expect(shown.map(({ id, title, url, userIds }) => [id, title, url, userIds])).toEqual([
      /* A badge the list doesn't describe yet is drawn as the plain one. */
      ['m1', 'Chatterino+ PLUS', art('m1-dark-72'), ['1002', '1004']],
      ['m2', 'Chatterino+ PLUS · 2 months', art('m2-dark-72'), ['1001']],
      ['own', 'Chatterino+ Team', art('own-dark-72'), []],
    ]);
    for (const body of [null, {}, 'x', { version: 'v1' }, { users: [] }]) expect(readChatterinoPlus(body, null)).toBeNull();
  });

  it('follows its changes, and knows when it needs the whole list again', () => {
    const before = readChatterinoPlus(LIST, null)!;
    const after = readChatterinoPlus(changes([
      { login: 'one', user: null, paint: null },
      { login: 'two', user: { id: '1002', login: 'two', badge: true, badge_id: 'm2', paint: 6 }, paint: { id: 6, v: 1, spec: TWO } },
    ]), before)!;
    expect(after.version).toBe('v2');
    expect([...after.users.keys()]).toEqual(['two', 'three', 'four']);
    expect(after.users.get('two')).toEqual({ id: '1002', badge: 'm2', paint: '6' });
    expect(after.paints.get('6')?.id).toBe('6-1');
    expect(before.users.has('one')).toBe(true);
    expect(readChatterinoPlus(changes([]), before)?.users).toEqual(before.users);
    expect(readChatterinoPlus(changes([], 'v0'), before)).toBeNull();
    expect(readChatterinoPlus(changes([]), null)).toBeNull();
    expect(readChatterinoPlus(changes([{ login: 'two', user: { id: '1002', badge: true, badge_id: 'ny27', paint: null } }]), before)).toBeNull();
  });
});

describe('asking Chatterino+', () => {
  let requests: string[];
  let answer: (url: string) => unknown;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    requests = [];
    answer = () => LIST;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.startsWith(CHATTERINO_PLUS_ROSTER_URL)) return new Response('{}', { status: 404 });
      requests.push(url.slice(CHATTERINO_PLUS_ROSTER_URL.length));
      const body = answer(url);
      return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 500, headers: { 'Content-Type': 'application/json' } });
    }));
  });

  it('shows a badge and a paint from one request, then asks only for changes', async () => {
    expect((await Promise.all(['1001', '1003', '1002', ''].map(lookupChatterinoPlusPaint))).map((view) => view?.id)).toEqual(['3-8', '4-1', undefined, undefined]);
    expect(requests).toEqual(['']);
    answer = (url) => (url.includes('?since=v1') ? changes([{ login: 'one', user: null, paint: null }]) : LIST);
    vi.setSystemTime(Date.now() + CHATTERINO_PLUS_TTL_MS);
    expect(await lookupChatterinoPlusPaint('1001')).toBeNull();
    expect((await lookupChatterinoPlusPaint('1003'))?.id).toBe('4-1');
    expect(requests).toEqual(['', '?since=v1']);
  });

  it('shows one badge a chatter', async () => {
    const shown = (userId: string) => resolveTwitchCommunityBadges({ userId, login: 'x', eloward: false });
    expect(await shown('1001')).toEqual([{ type: 'community:chatterinoplus:m2', title: 'Chatterino+ PLUS · 2 months', url: art('m2-dark-72') }]);
    expect(await shown('1003')).toEqual([]);
  });

  it('keeps what it had, and leaves the service alone for a while, when it is down', async () => {
    expect((await lookupChatterinoPlusPaint('1001'))?.id).toBe('3-8');
    answer = () => null;
    vi.setSystemTime(Date.now() + CHATTERINO_PLUS_TTL_MS);
    expect((await lookupChatterinoPlusPaint('1001'))?.id).toBe('3-8');
    expect((await lookupChatterinoPlusPaint('1001'))?.id).toBe('3-8');
    expect(requests).toHaveLength(2);
  });
});

describe('a Chatterino+ paint', () => {
  const css = (view: ChatterinoPlusPaintView, reducedMotion = false) => buildChatterinoPlusPaintStyle(view, '#12ab34', true, reducedMotion);

  it('draws its colours straight, round, and mirrored when they repeat', () => {
    expect(css(paint(TWO))).toEqual({ background: 'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)', filter: '', size: '100% 100%', repeat: 'no-repeat' });
    expect(css(paint({ ...TWO, type: 'radial' })).background).toBe('radial-gradient(circle farthest-side at center, #ff0000 0%, #0000ff 100%)');
    expect(css(paint({ ...TWO, tiles: 2 })).background).toBe(
      'repeating-linear-gradient(90deg, #ff0000 0%, #ff0000 0%, #0000ff 25%, #0000ff 25%, #ff0000 50%, #ff0000 50%)',
    );
    expect(css(paint({ ...TWO, stops: [[0.5, '#00ff00']] })).background).toBe('linear-gradient(90deg, #00ff00 50%, #00ff00 100%)');
  });

  it('moves in steps by keyframes the page has, and stays still with reduced motion', () => {
    const slide = paint({ ...TWO, tiles: 2, anim: { kind: 'slide', speed: 4 } });
    /* One repeat more than the name shows, moved along by that repeat. */
    expect(css(slide)).toEqual({
      background: 'repeating-linear-gradient(90deg, #ff0000 0%, #ff0000 0%, #0000ff 16.667%, #0000ff 16.667%, #ff0000 33.333%, #ff0000 33.333%)',
      filter: '', size: '150% 150%', repeat: 'no-repeat', animation: 'gx-cp-slide-right-down 4s steps(60) infinite',
    });
    expect([0, 45, 135, 225, 315, -90].map((angle) => css({ ...slide, angle }).animation!.split(' ')[0])).toEqual([
      'gx-cp-slide-right-up', 'gx-cp-slide-right-up', 'gx-cp-slide-right-down', 'gx-cp-slide-left-down', 'gx-cp-slide-left-up', 'gx-cp-slide-left-down',
    ]);
    expect(css(paint({ ...TWO, type: 'radial', anim: { kind: 'slide', speed: 4 } }))).toMatchObject({ animation: 'gx-cp-rings 4s steps(60) infinite', size: '100% 100%' });
    expect(css(paint({ ...TWO, anim: { kind: 'spin', speed: 2 } }))).toMatchObject({
      animation: 'gx-cp-spin 2s steps(30) infinite',
      background: 'linear-gradient(calc(90deg + var(--gx-cp-turn, 0deg)), #ff0000 0%, #0000ff 100%)',
    });
    expect(css(paint({ ...TWO, anim: { kind: 'pulse', speed: 0 } }))).toMatchObject({
      animation: 'gx-cp-pulse 6s steps(11) infinite', size: '200% 200%', position: 'center', background: 'linear-gradient(90deg, #ff0000 25%, #0000ff 75%)',
    });
    expect(css(paint({ ...TWO, anim: { kind: 'none', speed: 3 } })).animation).toBeUndefined();
    expect(css(slide, true)).toEqual(css({ ...slide, anim: undefined }));
    for (const name of ['slide-right-down', 'slide-right-up', 'slide-left-down', 'slide-left-up', 'rings', 'spin', 'pulse']) expect(CHATTERINO_PLUS_PAINT_CSS).toContain(`@keyframes gx-cp-${name} {`);
  });

  it('lays a picture over their own colour, its first frame with reduced motion', () => {
    expect(css(paint(PICTURE))).toEqual({
      background: `url("${PICTURE.img}"), linear-gradient(#12ab34, #12ab34)`, filter: '', size: 'cover, 100% 100%', repeat: 'no-repeat, no-repeat', position: 'center, 0 0',
    });
    expect(css(paint(PICTURE), true).background).toContain('/ab12.p.webp"');
    expect(css(paint({ ...PICTURE, anim: 0 }), true).background).toContain('/ab12.webp"');
    expect(css(paint({ ...PICTURE, fit: 'tile' }))).toMatchObject({ size: 'auto 100%, 100% 100%', repeat: 'repeat-x, no-repeat' });
    expect(buildChatterinoPlusPaintStyle(paint(PICTURE), 'red;}', true).background).toContain('linear-gradient(#dcdcdc, #dcdcdc)');
  });

  it('sizes its shadows with the text, and leaves them out when told', () => {
    const view = paint({ ...TWO, shadows: [[0, 0, 7, '#00ff00'], [1.4, 0, 99, '#00ff00'], [0, 0, 1, 'red'], null] });
    expect(css(view).filter).toBe('drop-shadow(0em 0em 0.5em #00ff00)');
    expect(buildChatterinoPlusPaintStyle(view, '', false).filter).toBe('');
  });

  it('takes only what can be drawn safely', () => {
    for (const spec of [
      { type: 'conic' }, { ...TWO, stops: [] }, { ...TWO, stops: [[0, 'red;}']] }, { ...TWO, stops: 'x' },
      { ...PICTURE, img: 'https://evil.example/a.webp' }, { ...PICTURE, img: 'https://ws.chat.eblo.id/a.webp");x' }, { ...PICTURE, img: undefined },
    ]) expect(parseChatterinoPlusPaint({ id: '1-1', ...spec })).toBeNull();
    for (const raw of [null, 'x', TWO, { id: '../1', ...TWO }]) expect(parseChatterinoPlusPaint(raw)).toBeNull();
    for (const view of [paint(TWO), paint(PICTURE), paint({ ...TWO, tiles: 3, anim: { kind: 'slide', speed: 2 } })]) {
      expect(parseChatterinoPlusPaint(JSON.parse(JSON.stringify(view)))).toEqual(view);
    }
  });
});

describe('the drawn name', () => {
  const PAINT = paint(TWO);
  const SOLRINO = { id: 'sunset', name: 'Sunset', angle: 90, colors: ['#ff9d5c', '#b06bff'], shadows: [] };
  const message = (extra: Partial<UnifiedMessage> = {}): UnifiedMessage => ({
    platform: 'twitch', id: 'm1', senderId: '99', username: 'Viewer', color: '#ffffff', badges: [],
    text: 'hey', emotes: [], timestamp: 1, kind: 'chat', chatterinoPlusPaint: PAINT, ...extra,
  });
  const cfg = { sevenTVEmotesEnabled: true, sevenTVCosmeticsEnabled: true, showCommunityBadges: true, paintShadows: true };
  const draw = (um: UnifiedMessage, extra: object = {}, cosmetics: typeof NO_COSMETICS = NO_COSMETICS) =>
    buildParsedMessage(um, { ...cfg, ...extra }, cosmetics, { enabled: false, colors: new Map() }, 1).identity;

  it('shows it behind the others unless they ask for it, and has its own switches', () => {
    expect(draw(message())).toMatchObject({ background: 'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)', backgroundSize: '100% 100%' });
    expect(draw(message({ solrinoPaint: SOLRINO })).background).toContain('#ff9d5c');
    expect(draw(message({ solrinoPaint: SOLRINO, flosschatPaint: { source: 'chatterinoplus' } })).background).toContain('#ff0000');
    expect(draw(message({ solrinoPaint: SOLRINO }), {}, { ...NO_COSMETICS, paintSources: new Map([['twitch:99', 'chatterinoplus' as const]]) }).background).toContain('#ff0000');
    expect(draw(message(), { chatterinoPlusPaintsEnabled: false }).background).toBe('');
    const shadowed = message({ chatterinoPlusPaint: paint({ ...TWO, shadows: [[0, 0, 7, '#00ff00']] }) });
    expect(draw(shadowed).filter).toContain('drop-shadow');
    expect(draw(shadowed, { chatterinoPlusPaintShadows: false }).filter).toBe('');
    expect(draw(message({ platform: 'kick' })).background).toBe('');
    expect(parseFlossChatLooks({ users: { '99': { p: { s: 'chatterinoplus' } } } }).paints.get('99')).toEqual({ source: 'chatterinoplus' });
  });

  it('carries its motion and its picture’s place', () => {
    expect(draw(message({ chatterinoPlusPaint: paint({ ...TWO, anim: { kind: 'slide', speed: 4 } }) })).animation).toBe('gx-cp-slide-right-down 4s steps(60) infinite');
    expect(draw(message({ chatterinoPlusPaint: paint(PICTURE), color: '#12ab34' }))).toMatchObject({ backgroundPosition: 'center, 0 0', backgroundSize: 'cover, 100% 100%' });
  });

  it('is named and linked in the preview, and kept across a reload', () => {
    expect(previewHoverIndex([message()], NO_COSMETICS).paints.get('viewer')).toEqual({ name: 'Chatterino+ paint', link: 'https://chat.eblo.id' });
    const items = new Map<string, string>();
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    } as unknown as Storage;
    const row = (um: UnifiedMessage) => ({ ...buildParsedMessage(um, cfg, NO_COSMETICS, { enabled: false, colors: new Map() }, Date.now()), raw: um });
    saveRestoredMultichatMessages(storage, 'k', [
      row(message({ flosschatPaint: { source: 'chatterinoplus' } })),
      row(message({ id: 'm2', chatterinoPlusPaint: { ...PAINT, stops: [[0, 'red;}']] } })),
    ]);
    const restored = loadRestoredMultichatMessages(storage, 'k').map((entry) => entry.raw);
    expect(restored.map((raw) => raw.chatterinoPlusPaint)).toEqual([PAINT, undefined]);
    expect(restored[0]!.flosschatPaint).toEqual({ source: 'chatterinoplus' });
  });
});

describe('Chatterino+ in badge layouts', () => {
  it('is its own group, and leaves every link made before it as it was', () => {
    expect(badgeProviderFromType('community:chatterinoplus:m1')).toBe('chatterinoplus');
    expect(badgeHomepage({ type: 'community:chatterinoplus:m1' }, 'twitch')).toBe('https://chat.eblo.id');
    expect(badgeListName('chat.eblo.id/api/v1/plus/roster')).toBe('Chatterino+');
    const before = ['7tv', '!ffz', ...MULTICHAT_BADGE_PROVIDERS.filter((provider) => !['7tv', 'ffz', 'chatterinoplus'].includes(provider))].join(',');
    expect(normalizeBadgeLayout(before)).toBe(before);
  });
});
