/* Solrino name paints: reading Solrino's paint file, the looping pictures our
 * server makes from it, the two routes, who wears which paint, and the name as
 * the overlay draws it. The network is faked. */
import { crc32, inflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import artHandler from '@/api/twitch/solrino-paint-art';
import paintHandler from '@/api/twitch/solrino-paint';
import { previewHoverIndex } from '@/lib/badgeHomepages';
import {
  SOLRINO_BADGES_URL,
  SOLRINO_WEARERS_TTL_MS,
  __resetCommunityBadgeCache,
  parseFlossChatLooks,
  parseSolrinoPaintWearers,
} from '@/lib/communityBadges';
import { buildParsedMessage, NO_COSMETICS } from '@/lib/multichatMessageModel';
import { loadRestoredMultichatMessages, saveRestoredMultichatMessages } from '@/lib/multichatMessagePersistence';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resetFixedProviderResourcesForTests } from '@/lib/server/fixedProviderProxy';
import { SOLRINO_PAINTS_URL, parseSolrinoPaints, resetSolrinoPaintsForTests } from '@/lib/server/solrinoPaintCatalog';
import { __resetSolrinoPaintsForTests, lookupSolrinoPaint } from '@/lib/solrinoPaints';
import { buildSolrinoPaintStyle, parseSolrinoPaintView, type SolrinoPaintView } from '@/lib/solrinoPaintsContract';
import type { UnifiedMessage } from '@/lib/types';

const FRAMES = 24;
/* Solrino's file: colours with alpha are #AARRGGBB. */
const FILE = [
  { id: 'sunset', name: 'Sunset', animated: false, angle: 0, radial: false, spin: 0, frames: [['#ff0000', '#80ffffff', '#0000ff']], shadows: [[0, 0, 4, '#8cff6a3d'], [1, 1, 0, '#000000']] },
  { id: 'eclipse', name: 'Eclipse', animated: false, angle: 0, radial: true, frames: [['#ffffff', '#000000']], shadows: [] },
  { id: 'candy_cane', name: 'Candy Cane', animated: false, angle: 45, stripes: [[0, '#ff0000'], [0.5, '#ff0000'], [0.5, '#ffffff'], [1, '#ffffff']], stripeWidth: 0.5, stripeSpeed: 0, shadows: [] },
  { id: 'flow', name: 'Flow', animated: true, angle: 0, fps: 12, frames: Array.from({ length: FRAMES }, (_, i) => [`#0000${(i * 10).toString(16).padStart(2, '0')}`, '#00ff00']), shadows: [] },
  { id: 'spinner', name: 'Spinner', animated: true, angle: 0, spin: 90, fps: 10, frames: [['#ff0000', '#0000ff']], shadows: [] },
  { id: 'barber', name: 'Barber', animated: true, angle: 60, fps: 15, stripes: [[0, '#ff0000'], [0.5, '#ff0000'], [0.5, '#ffffff'], [1, '#ffffff']], stripeWidth: 0.5, stripeSpeed: 1, shadows: [] },
  { id: 'bah', name: 'bah', animated: true, angle: 0, image: '/assets/paints/bah.gif', still: '/assets/paints/bah.png', shadows: [] },
];
const catalog = () => parseSolrinoPaints(structuredClone(FILE))!;
const view = (id: string) => catalog().get(id)!.view;

/** The picture's parts, every checksum checked. */
function chunks(png: Buffer) {
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  const out: { type: string; data: Buffer }[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const body = png.subarray(at + 4, at + 8 + length);
    expect(png.readUInt32BE(at + 8 + length)).toBe(crc32(body));
    out.push({ type: body.subarray(0, 4).toString(), data: body.subarray(4) });
    at += length + 12;
  }
  return out;
}

/** Every frame's pixels, rows undone from their stored form. */
function frames(png: Buffer) {
  const parts = chunks(png);
  const header = parts[0]!.data;
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const channels = header[9] === 6 ? 4 : 3;
  const stride = width * channels;
  return {
    width, height, channels,
    delay: parts.find((part) => part.type === 'fcTL')!.data.readUInt16BE(20),
    pixels: parts.filter((part) => part.type === 'IDAT' || part.type === 'fdAT').map((part) => {
      const rows = inflateSync(part.type === 'fdAT' ? part.data.subarray(4) : part.data);
      const out = Buffer.alloc(stride * height);
      for (let y = 0; y < height; y += 1) {
        const filter = rows[y * (stride + 1)];
        for (let x = 0; x < stride; x += 1) {
          const left = x >= channels ? out[y * stride + x - channels]! : 0;
          const up = y > 0 ? out[(y - 1) * stride + x]! : 0;
          out[y * stride + x] = rows[y * (stride + 1) + 1 + x]! + (filter === 1 ? left : filter === 2 ? up : 0);
        }
      }
      return out;
    }),
  };
}

describe('reading Solrino’s paint file', () => {
  it('turns its colours round to CSS and keeps shadows', () => {
    expect(view('sunset')).toEqual({
      id: 'sunset', name: 'Sunset', angle: 0,
      colors: ['#ff0000', '#ffffff80', '#0000ff'],
      shadows: [{ x: 0, y: 0, blur: 4, color: '#ff6a3d8c' }, { x: 1, y: 1, blur: 0, color: '#000000' }],
    });
    expect(view('eclipse')).toMatchObject({ radial: true });
    expect(view('candy_cane')).toMatchObject({ angle: 45, period: 1.36 });
    expect(view('candy_cane').motion).toBeUndefined();
  });

  it('gives a moving paint a picture of ours, and the cat its own from Solrino', () => {
    for (const id of ['flow', 'spinner', 'barber']) {
      expect(view(id).motion).toMatch(new RegExp(`^/api/twitch/solrino-paint-art\\?id=${id}&v=[0-9a-f]{12}$`));
      expect(catalog().get(id)!.picture).not.toBeNull();
    }
    expect(view('bah')).toMatchObject({
      motion: 'https://solrino.solrino-badge-server.workers.dev/assets/paints/bah.gif',
      still: 'https://solrino.solrino-badge-server.workers.dev/assets/paints/bah.png',
    });
    expect(catalog().get('bah')!.picture).toBeNull();
  });

  it('changes the picture’s address when the paint changes', () => {
    const changed = structuredClone(FILE) as typeof FILE;
    changed[3]!.fps = 13;
    expect(parseSolrinoPaints(changed)!.get('flow')!.view.motion).not.toBe(view('flow').motion);
  });

  it('leaves out what it can’t read, and knows when it is no paint file', () => {
    const bad = [
      { ...FILE[0], id: '../x' },
      { ...FILE[0], id: 'colour', frames: [['red;}', '#fff']] },
      { ...FILE[0], id: 'uneven', frames: [['#ffffff'], ['#ffffff', '#000000']] },
      { ...FILE[6], id: 'elsewhere', image: 'https://evil.example/a.gif' },
      { ...FILE[2], id: 'backwards', stripes: [[1, '#ffffff'], [0, '#000000']] },
      null,
      FILE[0],
    ];
    expect([...parseSolrinoPaints(bad)!.keys()]).toEqual(['sunset']);
    for (const none of [null, {}, [], 'x', [null]]) expect(parseSolrinoPaints(none)).toBeNull();
  });
});

describe('the looping pictures', () => {
  it('draws straight colours as one thin row that loops without a jump', () => {
    const picture = catalog().get('flow')!.picture!();
    const { width, height, channels, delay, pixels } = frames(picture);
    expect([width, height, channels, delay]).toEqual([2, 1, 3, 83]);
    expect(pixels).toHaveLength(FRAMES - 8);
    const blues = pixels.map((pixel) => pixel[2]!);
    /* The jump from the last colour back to the first is spread over the blend. */
    const steps = blues.map((blue, index) => Math.abs(blue - blues[(index + 1) % blues.length]!));
    expect(Math.max(...steps)).toBeLessThanOrEqual(20);
    expect(chunks(picture).find((part) => part.type === 'acTL')!.data.readUInt32BE(4)).toBe(0);
    /* Made once. */
    const paint = catalog().get('flow')!;
    expect(paint.picture!()).toBe(paint.picture!());
  });

  it('turns a turning paint all the way round once', () => {
    const { width, height, delay, pixels } = frames(catalog().get('spinner')!.picture!());
    /* 90 degrees a second at 10 frames a second: 4 seconds. */
    expect([pixels.length, delay]).toEqual([40, 100]);
    const red = (frame: number, x: number) => pixels[frame]![(Math.floor(height / 2) * width + x) * 3]!;
    expect(red(0, 0)).toBeGreaterThan(240);
    expect(red(0, width - 1)).toBeLessThan(15);
    expect(red(20, 0)).toBeLessThan(15);
    expect(red(20, width - 1)).toBeGreaterThan(240);
  });

  it('moves stripes by exactly one repeat, on a tile as wide as they repeat', () => {
    const { width, height, pixels } = frames(catalog().get('barber')!.picture!());
    expect(view('barber').tile).toBeCloseTo(1.36 / Math.cos(Math.PI / 3), 2);
    expect([width, height, pixels.length]).toEqual([65, 41, 15]);
    /* The tile's two ends meet: every row, end joined to start, is one red
       half and one white half. */
    for (let y = 0; y < height; y += 1) {
      const white = Array.from({ length: width }, (_, x) => pixels[0]![(y * width + x) * 3 + 1]! > 127);
      expect(Math.abs(white.filter(Boolean).length - width / 2)).toBeLessThanOrEqual(1.5);
      expect(white.filter((on, x) => on !== white[(x + 1) % width])).toHaveLength(2);
    }
    expect(pixels[0]!.equals(pixels[1]!)).toBe(false);
  });
});

describe('a paint as CSS', () => {
  it('draws still paints as gradients, Solrino’s way round', () => {
    expect(buildSolrinoPaintStyle(view('sunset'), true)).toEqual({
      background: 'linear-gradient(90deg, #ff0000 0%, #ffffff80 50%, #0000ff 100%)',
      filter: 'drop-shadow(0px 0px 4px #ff6a3d8c) drop-shadow(1px 1px 0px #000000)',
      size: '100% 100%',
      repeat: 'no-repeat',
    });
    expect(buildSolrinoPaintStyle(view('sunset'), false).filter).toBe('');
    expect(buildSolrinoPaintStyle(view('eclipse'), true).background)
      .toBe('radial-gradient(circle farthest-side at center, #ffffff 0%, #000000 110%)');
    expect(buildSolrinoPaintStyle(view('candy_cane'), true).background)
      .toBe('repeating-linear-gradient(135deg, #ff0000 0em, #ff0000 0.68em, #ffffff 0.68em, #ffffff 1.36em)');
  });

  it('draws moving paints as their picture over the still colours, and only those with reduced motion', () => {
    const flow = view('flow');
    const moving = buildSolrinoPaintStyle(flow, true);
    expect(moving.background).toMatch(/^url\("\/api\/twitch\/solrino-paint-art\?id=flow&v=\w+"\), linear-gradient\(90deg, /);
    expect(moving.size).toBe('100% 100%, 100% 100%');
    expect(buildSolrinoPaintStyle(flow, true, true).background).toMatch(/^linear-gradient/);
    const barber = buildSolrinoPaintStyle(view('barber'), true);
    expect(barber.size).toBe('2.72em 100%, 100% 100%');
    expect(barber.repeat).toBe('repeat-x, no-repeat');
    expect(buildSolrinoPaintStyle(view('bah'), true).background).toContain('bah.gif');
    expect(buildSolrinoPaintStyle(view('bah'), true, true).background).toMatch(/bah\.png/);
    expect(buildSolrinoPaintStyle(view('bah'), true, true).background).not.toContain('bah.gif');
    /* A see-through paint shows nothing under its picture. */
    expect(buildSolrinoPaintStyle({ ...flow, colors: ['#ffffff80', '#000000'] }, true).background).not.toContain('gradient');
  });

  it('takes only what our server sends', () => {
    for (const paint of catalog().values()) expect(parseSolrinoPaintView(structuredClone(paint.view))).toEqual(paint.view);
    const flow = view('flow');
    expect(parseSolrinoPaintView({ ...flow, motion: 'https://evil.example/x.png' })?.motion).toBeUndefined();
    expect(parseSolrinoPaintView({ ...flow, motion: '/api/twitch/solrino-paint-art?id=a&v=1"),url(//evil' })?.motion).toBeUndefined();
    expect(parseSolrinoPaintView({ ...flow, colors: ['red'], motion: undefined })).toBeNull();
    expect(parseSolrinoPaintView({ ...flow, id: 'A B' })).toBeNull();
    for (const none of [null, undefined, 'x', []]) expect(parseSolrinoPaintView(none)).toBeNull();
  });
});

describe('the routes', () => {
  let requests: (string | undefined)[] = [];
  let answer: () => Response;
  const file = () => new Response(JSON.stringify(FILE), { headers: { 'Content-Type': 'application/json', ETag: '"one"' } });

  beforeEach(() => {
    resetSolrinoPaintsForTests();
    resetFixedProviderResourcesForTests();
    requests = [];
    answer = file;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(SOLRINO_PAINTS_URL);
      requests.push(new Headers(init?.headers).get('If-None-Match') ?? undefined);
      return answer();
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetSolrinoPaintsForTests();
  });

  async function call(handler: typeof paintHandler, query: Record<string, string>, method = 'GET') {
    const result: { status: number; body: any; headers: Record<string, string> } = { status: 200, body: undefined, headers: {} };
    const res = {
      setHeader(name: string, value: string) { result.headers[name.toLowerCase()] = value; return this; },
      status(code: number) { result.status = code; return this; },
      json(value: unknown) { result.body = value; return this; },
      send(value: unknown) { result.body = value; return this; },
    } as unknown as ApiResponse;
    await handler({ method, query, headers: {}, socket: { remoteAddress: '203.0.113.9' } } as unknown as ApiRequest, res);
    return result;
  }

  it('describes a paint, and says null for one Solrino doesn’t have', async () => {
    const found = await call(paintHandler, { id: 'flow' });
    expect(found.status).toBe(200);
    expect(found.body.paint).toEqual(view('flow'));
    expect(found.headers['cache-control']).toContain('s-maxage=1800');
    expect((await call(paintHandler, { id: 'nobody_has_this' })).body).toEqual({ paint: null });
    expect((await call(paintHandler, { id: '../etc' })).status).toBe(400);
    expect((await call(paintHandler, {})).status).toBe(400);
    expect((await call(paintHandler, { id: 'flow' }, 'POST')).status).toBe(405);
    /* One read of the file for all of it. */
    expect(requests).toHaveLength(1);
  });

  it('sends the picture, kept for good at its own address only', async () => {
    const version = view('flow').motion!.split('&v=')[1]!;
    const picture = await call(artHandler, { id: 'flow', v: version });
    expect(picture.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff' });
    expect(picture.headers['cache-control']).toContain('immutable');
    expect(Buffer.isBuffer(picture.body)).toBe(true);
    expect((await call(artHandler, { id: 'flow', v: 'old' })).headers['cache-control']).toBe('public, max-age=300');
    expect((await call(artHandler, { id: 'sunset', v: version })).status).toBe(404);
    expect((await call(artHandler, { id: 'nope', v: version })).status).toBe(404);
    expect((await call(artHandler, { id: 'flow' }, 'POST')).status).toBe(405);
  });

  it('asks for the file again only if it changed, and keeps the last one when Solrino is down', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await call(paintHandler, { id: 'flow' });
    answer = () => new Response(null, { status: 304 });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    await call(paintHandler, { id: 'flow' });
    await vi.waitFor(() => expect(requests).toEqual([undefined, '"one"']));
    /* Let that answer settle before the clock moves again. */
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await call(paintHandler, { id: 'flow' })).body.paint).toEqual(view('flow'));
    answer = () => new Response('no', { status: 500 });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    await call(paintHandler, { id: 'flow' });
    await vi.waitFor(() => expect(requests).toHaveLength(3));
    expect((await call(paintHandler, { id: 'flow' })).body.paint).toEqual(view('flow'));
  });

  it('says so when the file can’t be had at all', async () => {
    answer = () => new Response('no', { status: 500 });
    expect((await call(paintHandler, { id: 'flow' })).status).toBe(502);
    expect((await call(artHandler, { id: 'flow' })).status).toBe(502);
  });
});

const PAINT: SolrinoPaintView = { id: 'sunset', name: 'Sunset', angle: 0, colors: ['#ff0000', '#0000ff'], shadows: [{ x: 0, y: 0, blur: 4, color: '#ff6a3d8c' }] };
const LIST = { badges: [], users: { '99': { badges: [], login: 'viewer', paint: 'sunset' }, '98': { badges: [] }, '97': { paint: '<b>' }, x: { paint: 'sunset' } } };

describe('who wears what', () => {
  let requests: string[] = [];
  let list: () => Response;
  beforeEach(() => {
    __resetCommunityBadgeCache();
    __resetSolrinoPaintsForTests();
    requests = [];
    list = () => new Response(JSON.stringify(LIST));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      if (url === SOLRINO_BADGES_URL) return list();
      if (url === '/api/twitch/solrino-paint?id=sunset') return new Response(JSON.stringify({ paint: PAINT }));
      return new Response('{}', { status: 404 });
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    __resetCommunityBadgeCache();
    __resetSolrinoPaintsForTests();
  });

  it('comes from Solrino’s badge list', () => {
    expect([...parseSolrinoPaintWearers(LIST)]).toEqual([['99', 'sunset']]);
    expect(parseSolrinoPaintWearers(null).size).toBe(0);
  });

  it('asks for the list once and for a paint only when someone wears it', async () => {
    expect(await Promise.all(['98', '97', 'x', ''].map((id) => lookupSolrinoPaint(id)))).toEqual([null, null, null, null]);
    expect(requests).toEqual([SOLRINO_BADGES_URL]);
    expect(await Promise.all([lookupSolrinoPaint('99'), lookupSolrinoPaint('99')])).toEqual([PAINT, PAINT]);
    expect(requests).toEqual([SOLRINO_BADGES_URL, '/api/twitch/solrino-paint?id=sunset']);
  });

  it('shows a paint taken off or put on once the list is read again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    expect(await lookupSolrinoPaint('99')).toEqual(PAINT);
    list = () => new Response(JSON.stringify({ badges: [], users: { '98': { paint: 'sunset' } } }));
    vi.setSystemTime(Date.now() + SOLRINO_WEARERS_TTL_MS - 1);
    expect(await lookupSolrinoPaint('98')).toBeNull();
    vi.setSystemTime(Date.now() + 1);
    expect(await lookupSolrinoPaint('98')).toEqual(PAINT);
    expect(await lookupSolrinoPaint('99')).toBeNull();
  });

  it('leaves Solrino alone for a while after its list fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    list = () => new Response('no', { status: 500 });
    expect(await lookupSolrinoPaint('99')).toBeNull();
    expect(await lookupSolrinoPaint('99')).toBeNull();
    expect(requests).toHaveLength(1);
    list = () => new Response(JSON.stringify(LIST));
    vi.setSystemTime(Date.now() + 6 * 60_000);
    expect(await lookupSolrinoPaint('99')).toEqual(PAINT);
  });
});

describe('the drawn name', () => {
  const SEVENTV = {
    ...NO_COSMETICS,
    paints: [{ id: 'worn', name: 'TwitchCon', func: 'LINEAR_GRADIENT', angle: 0, repeat: false, shadows: [], stops: [{ color: 0x9146ffff, at: 0 }, { color: 0x00e5ffff, at: 1 }] }],
    entitlements: { 'twitch:99': { paint: 'worn' } },
  };
  const JILTV = { id: 'j1', name: 'Molten Gold', texture: 'https://cdn.jiltv.app/paints/gold.webp', fallback: '#e7be6cff', shadows: [] };
  const message = (extra: Partial<UnifiedMessage> = {}): UnifiedMessage => ({
    platform: 'twitch', id: 'm1', senderId: '99', username: 'Viewer', color: '#ffffff', badges: [],
    text: 'hey', emotes: [], timestamp: 1, kind: 'chat', solrinoPaint: PAINT, ...extra,
  });
  const cfg = { sevenTVEmotesEnabled: true, sevenTVCosmeticsEnabled: true, showCommunityBadges: true, paintShadows: true };
  const draw = (um: UnifiedMessage, extra: object = {}, cosmetics: typeof NO_COSMETICS = NO_COSMETICS) =>
    buildParsedMessage(um, { ...cfg, ...extra }, cosmetics, { enabled: false, colors: new Map() }, 1).identity;

  it('shows it when they wear no other, behind 7TV’s and JilTV’s otherwise', () => {
    expect(draw(message())).toMatchObject({ background: 'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)', backgroundSize: '100% 100%' });
    expect(draw(message(), {}, SEVENTV).background).toContain('rgba(145, 70, 255');
    expect(draw(message({ jiltvPaint: JILTV })).background).toContain('gold.webp');
  });

  it('shows it over the others once they ask for it, in the channel or on /badges', () => {
    const asked = { ...SEVENTV, paintSources: new Map([['twitch:99', 'solrino' as const]]) };
    expect(draw(message({ jiltvPaint: JILTV }), {}, asked).background).toContain('#ff0000');
    expect(draw(message({ jiltvPaint: JILTV, flosschatPaint: { source: 'solrino' } }), {}, SEVENTV).background).toContain('#ff0000');
    /* Not worn any more: back to the usual order. */
    expect(draw(message({ solrinoPaint: undefined, flosschatPaint: { source: 'solrino' } }), {}, SEVENTV).background).toContain('rgba(145, 70, 255');
    expect(parseFlossChatLooks({ users: { '99': { p: { s: 'solrino' }, b: { s: 'solrino' } } } }))
      .toMatchObject({ paints: new Map([['99', { source: 'solrino' }]]), badges: new Map() });
  });

  it('has its own switches, and shows on Twitch only', () => {
    expect(draw(message(), { solrinoPaintsEnabled: false }).background).toBe('');
    expect(draw(message()).filter).toContain('drop-shadow');
    expect(draw(message(), { solrinoPaintShadows: false })).toMatchObject({ filter: '' });
    expect(draw(message(), { sevenTVCosmeticsEnabled: false, jiltvCosmeticsEnabled: false, paintShadows: false }).filter).toContain('drop-shadow');
    expect(draw(message({ platform: 'kick' })).background).toBe('');
  });

  it('is named and linked in the preview, and kept across a reload', () => {
    expect(previewHoverIndex([message()], NO_COSMETICS).paints.get('viewer')).toEqual({
      name: 'Sunset paint', link: 'https://solrino.solrino-badge-server.workers.dev',
    });
    expect(previewHoverIndex([message()], NO_COSMETICS, { sevenTVCosmeticsEnabled: true, jiltvCosmeticsEnabled: true, solrinoPaintsEnabled: false }).paints.size).toBe(0);
    const items = new Map<string, string>();
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    } as unknown as Storage;
    const row = (um: UnifiedMessage) => ({ ...buildParsedMessage(um, cfg, NO_COSMETICS, { enabled: false, colors: new Map() }, Date.now()), raw: um });
    const tampered = { ...PAINT, colors: ['red;}'] };
    saveRestoredMultichatMessages(storage, 'k', [
      row(message({ flosschatPaint: { source: 'solrino' } })),
      row(message({ id: 'm2', solrinoPaint: tampered })),
      row(message({ id: 'm3', solrinoPaint: undefined })),
    ]);
    const restored = loadRestoredMultichatMessages(storage, 'k').map((entry) => entry.raw);
    expect(restored.map((raw) => raw.solrinoPaint)).toEqual([PAINT, undefined, undefined]);
    expect(restored[0]!.flosschatPaint).toEqual({ source: 'solrino' });
  });
});
