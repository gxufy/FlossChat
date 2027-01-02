/* Each badge service's newest badges for the previews on /badges: reading
 * whether a picture moves, choosing up to five, and the cached route. Every
 * list and picture is stubbed. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import handler from '@/api/badges/newest';
import {
  NEWEST_BADGE_SERVICES,
  chooseNewest,
  loadNewestBadges,
  newestBadges,
  pictureKind,
  previewCandidates,
  resetNewestBadgesForTests,
  settleNewestBadgesForTests,
} from '@/lib/server/newestBadges';

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));
const GIF_MOVING = bytes('GIF89a', [1, 0, 1, 0, 0, 0, 0], '\x21\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00');
const GIF_STILL = bytes('GIF89a', [1, 0, 1, 0, 0, 0, 0], '\x21\xf9\x04\x00\x00\x00\x00\x00,');
const webp = (flags: number) => bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, flags, 0, 0, 0]);
const PNG_MOVING = bytes('\x89PNG\r\n\x1a\n', [0, 0, 0, 8], 'acTL', [0, 0, 0, 2, 0, 0, 0, 0], 'IDAT');
const PNG_STILL = bytes('\x89PNG\r\n\x1a\n', [0, 0, 0, 13], 'IHDR', [0, 0, 0, 0], 'IDAT');
const avif = (brands: string) => bytes([0, 0, 0, 8 + brands.length], 'ftyp', brands);

describe('whether a picture moves', () => {
  it('reads GIF, WebP, PNG and AVIF from their first bytes', () => {
    expect(pictureKind(GIF_MOVING)).toBe('animated');
    expect(pictureKind(bytes(GIF_STILL.toString('latin1'), '\x21\xf9\x04\x00\x00\x00\x00\x00,'))).toBe('animated');
    expect(pictureKind(GIF_STILL)).toBe('still');
    expect(pictureKind(webp(0x02))).toBe('animated');
    expect(pictureKind(webp(0x10))).toBe('still');
    expect(pictureKind(bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ', [0, 0, 0, 0]))).toBe('still');
    expect(pictureKind(PNG_MOVING)).toBe('animated');
    expect(pictureKind(PNG_STILL)).toBe('still');
    expect(pictureKind(avif('avismif1'))).toBe('animated');
    expect(pictureKind(avif('avifmif1'))).toBe('still');
  });

  it('takes JPEG and SVG as still, and anything else as no picture', () => {
    expect(pictureKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('still');
    expect(pictureKind(Buffer.from('<?xml version="1.0"?>\n<!-- art -->\n<svg viewBox="0 0 1 1"></svg>'))).toBe('still');
    expect(pictureKind(Buffer.from('<!DOCTYPE html><html><body>Not found</body></html>'))).toBeNull();
    expect(pictureKind(Buffer.from('{"error":"nope"}'))).toBeNull();
    expect(pictureKind(Buffer.alloc(0))).toBeNull();
  });
});

describe('choosing the newest', () => {
  const HOSTS = ['cdn.example.com'];
  const at = (day: number) => Date.UTC(2026, 11, day);

  it('keeps only https pictures on the service\'s hosts, once each, and no test or custom badges', () => {
    const titles = previewCandidates([
      { title: 'Kept', url: 'https://cdn.example.com/a.webp' },
      { title: 'Same picture', url: 'https://cdn.example.com/a.webp' },
      { title: 'Elsewhere', url: 'https://other.example.com/b.webp' },
      { title: 'Plain http', url: 'http://cdn.example.com/c.webp' },
      { title: 'Test badge', url: 'https://cdn.example.com/d.webp' },
      { title: 'My Custom', url: 'https://cdn.example.com/e.webp' },
      { title: '  ', url: 'https://cdn.example.com/f.webp' },
      { title: 'Tester', url: 'https://cdn.example.com/g.webp' },
    ], HOSTS).map((badge) => badge.title);
    expect(titles).toEqual(['Tester', 'Same picture']);
  });

  it('puts the newest first: by date when every badge has one, else the last listed first', () => {
    const dated = previewCandidates([
      { title: 'Old', url: 'https://cdn.example.com/1.png', at: at(1) },
      { title: 'New', url: 'https://cdn.example.com/2.png', at: at(20) },
      { title: 'Middle', url: 'https://cdn.example.com/3.png', at: at(10) },
    ], HOSTS);
    expect(dated.map((badge) => badge.title)).toEqual(['New', 'Middle', 'Old']);
    const listed = previewCandidates([
      { title: 'First', url: 'https://cdn.example.com/1.png', at: at(20) },
      { title: 'Second', url: 'https://cdn.example.com/2.png' },
      { title: 'Third', url: 'https://cdn.example.com/3.png' },
    ], HOSTS);
    expect(listed.map((badge) => badge.title)).toEqual(['Third', 'Second', 'First']);
  });

  it('chooses up to five, animated before still, and a badge one person holds after the others', () => {
    const list = previewCandidates([
      { title: 'Still 1', url: 'https://cdn.example.com/s1.png', animated: false },
      { title: 'Moving 1', url: 'https://cdn.example.com/m1.gif', animated: true },
      { title: 'Only one holder', url: 'https://cdn.example.com/o.gif', animated: true, holders: 1 },
      { title: 'Still 2', url: 'https://cdn.example.com/s2.png', animated: false },
      { title: 'Moving 2', url: 'https://cdn.example.com/m2.gif', animated: true, holders: 40 },
      { title: 'Still 3', url: 'https://cdn.example.com/s3.png', animated: false },
      { title: 'Still 4', url: 'https://cdn.example.com/s4.png', animated: false },
    ], HOSTS);
    expect(chooseNewest(list).map((badge) => badge.title)).toEqual(['Moving 2', 'Moving 1', 'Still 4', 'Still 3', 'Still 2']);
    expect(chooseNewest(list.filter((badge) => badge.holders === 1 || !badge.animated)).map((badge) => badge.title))
      .toEqual(['Still 4', 'Still 3', 'Still 2', 'Still 1', 'Only one holder']);
    expect(Object.keys(chooseNewest(list)[0]!)).toEqual(['title', 'url']);
  });
});

type Picture = { body: Buffer; modified?: string; status?: number };

function stubUpstreams(lists: Record<string, unknown>, pictures: Record<string, Picture>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    expect(init?.redirect).toBe('error');
    if (url in lists) return new Response(JSON.stringify(lists[url]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const picture = pictures[url];
    if (picture) {
      return new Response(new Uint8Array(picture.body), {
        status: picture.status ?? 200,
        headers: picture.modified ? { 'Last-Modified': picture.modified } : {},
      });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const WYDIOS_LIST = 'https://api.wydios.de/badges';
const wydios = (name: string, created: string, users = 5) => ({
  name,
  created_at: created,
  urls: { '18': `https://cdn.wydios.de/badges/${name}/18.png`, '36': `https://cdn.wydios.de/badges/${name}/36.png` },
  stats: { total_users: users },
});
const wydiosPicture = (name: string) => `https://cdn.wydios.de/badges/${name}/36.png`;

afterEach(() => {
  resetNewestBadgesForTests();
  vi.unstubAllGlobals();
});

describe('reading a service', () => {
  it('reads each picture\'s first bytes and puts the newest moving ones first, leaving out any that won\'t load', async () => {
    const fetchMock = stubUpstreams(
      {
        [WYDIOS_LIST]: {
          data: {
            badges: [
              wydios('Owner', '2025-01-01T00:00:00Z', 1),
              wydios('Supporter', '2025-06-01T00:00:00Z'),
              wydios('Christmas', '2026-12-01T00:00:00Z'),
              wydios('Pastel', '2026-12-21T00:00:00Z'),
              wydios('Broken', '2026-12-21T01:00:00Z'),
              wydios('Gone', '2026-12-21T02:00:00Z'),
            ],
          },
        },
      },
      {
        [wydiosPicture('Owner')]: { body: GIF_MOVING },
        [wydiosPicture('Supporter')]: { body: PNG_STILL },
        [wydiosPicture('Christmas')]: { body: GIF_MOVING, status: 206 },
        [wydiosPicture('Pastel')]: { body: PNG_STILL },
        [wydiosPicture('Broken')]: { body: Buffer.from('<html>error</html>') },
      },
    );
    expect(await loadNewestBadges('wydios')).toEqual([
      { title: 'Christmas', url: wydiosPicture('Christmas') },
      { title: 'Pastel', url: wydiosPicture('Pastel') },
      { title: 'Supporter', url: wydiosPicture('Supporter') },
      { title: 'Owner', url: wydiosPicture('Owner') },
    ]);
    /* Only the first bytes of each picture are asked for. */
    const pictureCalls = fetchMock.mock.calls.filter(([url]) => String(url) !== WYDIOS_LIST);
    expect(pictureCalls.every(([, init]) => new Headers(init?.headers).get('Range') === 'bytes=0-32767')).toBe(true);
  });

  it('goes by the list\'s order when nearly every picture has the same upload date', async () => {
    const list = 'https://api.jil.chat/v1/badges';
    const picture = (name: string) => `https://api.jil.chat/badges/${name}.png`;
    const deployed = 'Mon, 14 Dec 2026 10:00:00 GMT';
    stubUpstreams(
      {
        [list]: ['First', 'Second', 'Third', 'Fourth', 'Fifth'].map((name, index) => ({ name, image_url: picture(name), users: [String(index), 'x'] })),
      },
      {
        [picture('First')]: { body: PNG_STILL, modified: 'Fri, 18 Dec 2026 10:00:00 GMT' },
        [picture('Second')]: { body: PNG_STILL, modified: deployed },
        [picture('Third')]: { body: PNG_STILL, modified: deployed },
        [picture('Fourth')]: { body: PNG_STILL, modified: deployed },
        [picture('Fifth')]: { body: PNG_STILL, modified: deployed },
      },
    );
    expect((await loadNewestBadges('jilchat')).map((badge) => badge.title)).toEqual(['Fifth', 'Fourth', 'Third', 'Second', 'First']);
  });

  it('knows no service by another name', async () => {
    const fetchMock = stubUpstreams({}, {});
    expect(await loadNewestBadges('somewhere-else')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(NEWEST_BADGE_SERVICES).toEqual(expect.arrayContaining(['7tv', 'ffz', 'bttv', 'chatterino', 'wydios', 'uchat']));
    expect(NEWEST_BADGE_SERVICES).not.toEqual(expect.arrayContaining(['previews', 'polita', 'eloward', 'gxufy', 'bchat']));
  });
});

function makeRes() {
  const result: { status: number; body: unknown; headers: Record<string, unknown> } = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(name: string, value: unknown) { result.headers[name.toLowerCase()] = value; return this; },
    status(code: number) { result.status = code; return this; },
    json(value: unknown) { result.body = value; return this; },
  } as unknown as ApiResponse;
  return { res, result };
}

const get = (method = 'GET') => {
  const { res, result } = makeRes();
  handler({ method, query: {}, headers: {} } as unknown as ApiRequest, res);
  return result;
};

describe('GET /api/badges/newest', () => {
  it('answers at once, reads the lists in the background, and keeps what it read for hours', async () => {
    const fetchMock = stubUpstreams(
      { [WYDIOS_LIST]: { data: { badges: [wydios('Pastel', '2026-12-21T00:00:00Z')] } } },
      { [wydiosPicture('Pastel')]: { body: GIF_MOVING } },
    );
    const first = get();
    expect(first).toMatchObject({ status: 200, body: { services: {} }, headers: { 'cache-control': 'public, max-age=30' } });
    await settleNewestBadgesForTests();
    const calls = fetchMock.mock.calls.length;
    const second = get();
    expect(second.body).toEqual({ services: { wydios: [{ title: 'Pastel', url: wydiosPicture('Pastel') }] } });
    expect(second.headers['cache-control']).toBe('public, max-age=900, stale-while-revalidate=3600');
    /* Nothing is due again yet (a list that failed waits too). */
    await settleNewestBadgesForTests();
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('answers only GET', () => {
    stubUpstreams({}, {});
    expect(get('POST')).toMatchObject({ status: 405, headers: { allow: 'GET' } });
  });
});
