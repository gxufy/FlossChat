import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ParsedMessage } from '@/lib/kick';
import { componentSlot, el } from '@/lib/render/elementTree';
import { createImageWarmer, messageImageUrls } from '@/lib/imageWarmer';
import { IMAGE_HOLD_MAX_MS, takeReadyPresentationPrefix } from '@/lib/chatBurstPresentation';

function message(id: string, extra: Partial<ParsedMessage> = {}, urls: string[] = []): ParsedMessage {
  return {
    id,
    identity: { username: id, color: '#fff', background: '', filter: '', badges: [] },
    message: urls.map((src, i) => el('img', { class: 'ck-emote', src }, undefined, { key: i })),
    ...extra,
  };
}

/** An Image whose decode() the test settles by hand. */
class FakeImage {
  static made: FakeImage[] = [];
  src = '';
  decoding = '';
  settle!: (ok: boolean) => void;
  readonly decoded = new Promise<void>((resolve, reject) => {
    this.settle = (ok) => (ok ? resolve() : reject(new Error('broken')));
  });
  constructor() {
    FakeImage.made.push(this);
  }
  decode() {
    return this.decoded;
  }
}

afterEach(() => {
  FakeImage.made = [];
  vi.unstubAllGlobals();
});

describe('a row’s images', () => {
  it('lists every image a row draws: badges, text, reply, avatar and paint art', () => {
    const row = message('a', {
      avatar: 'https://yt3.example/avatar.jpg',
      identity: {
        username: 'a',
        color: '#fff',
        background: 'url("https://cdn.7tv.app/paint/p/layer/l/1x.webp") center / cover, linear-gradient(red, blue)',
        filter: '',
        badges: [el('img', { class: 'ck-badge-img', src: 'https://static-cdn.jtvnw.net/badges/v1/x/3' })],
      },
      reply: { renderedText: [el('img', { src: 'https://cdn.betterttv.net/emote/r/3x' })] } as ParsedMessage['reply'],
    }, ['https://cdn.7tv.app/emote/e/2x.webp', 'https://cdn.7tv.app/emote/e/2x.webp']);
    row.message.push(
      el('span', { class: 'ck-zw' }, [el('img', { src: 'https://cdn.7tv.app/emote/zw/2x.webp' })]),
      el('span', { style: { background: "url('https://cdn.7tv.app/paint/m/1x.webp')" } }, ['@b']),
      el('img', { src: 'data:image/svg+xml,<svg/>' }),
      componentSlot('hype-train', { art: 'https://example.com/train.png' }),
    );
    expect(messageImageUrls(row)).toEqual([
      'https://static-cdn.jtvnw.net/badges/v1/x/3',
      'https://cdn.7tv.app/emote/e/2x.webp',
      'https://cdn.7tv.app/emote/zw/2x.webp',
      'https://cdn.7tv.app/paint/m/1x.webp',
      'https://cdn.betterttv.net/emote/r/3x',
      'https://cdn.7tv.app/paint/p/layer/l/1x.webp',
      'https://yt3.example/avatar.jpg',
    ]);
  });

  it('is ready once every image has loaded or failed, and loads each address once', async () => {
    vi.stubGlobal('Image', FakeImage);
    const warmer = createImageWarmer();
    const first = message('a', {}, ['https://cdn/e1', 'https://cdn/e2']);
    const second = message('b', {}, ['https://cdn/e2']);

    expect(warmer.ready(first)).toBe(false);
    expect(warmer.ready(second)).toBe(false);
    expect(FakeImage.made.map((image) => image.src)).toEqual(['https://cdn/e1', 'https://cdn/e2']);

    FakeImage.made[0].settle(true);
    FakeImage.made[1].settle(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(warmer.ready(first)).toBe(true);
    expect(warmer.ready(second)).toBe(true);
    expect(warmer.ready(message('c'))).toBe(true);
    expect(FakeImage.made).toHaveLength(2);
  });

  it('keeps a bounded number of images, letting the oldest go', () => {
    vi.stubGlobal('Image', FakeImage);
    const warmer = createImageWarmer(2);
    warmer.ready(message('a', {}, ['https://cdn/1', 'https://cdn/2', 'https://cdn/3']));
    warmer.ready(message('b', {}, ['https://cdn/1']));
    expect(FakeImage.made.map((image) => image.src)).toEqual(['https://cdn/1', 'https://cdn/2', 'https://cdn/3', 'https://cdn/1']);
  });
});

describe('the image hold', () => {
  it('holds a row whose images are loading, and everything behind it, until they load or the hold ends', () => {
    const queue = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const arrived = new Map([['a', 1_000], ['b', 1_000], ['c', 1_100]]);
    const loading = new Set(['b']);
    const take = (now: number) =>
      takeReadyPresentationPrefix(queue, () => false, (m) => arrived.get(m.id), now, 0, (m) => loading.has(m.id)).map((m) => m.id);

    expect(take(1_200)).toEqual(['a']);
    expect(take(1_000 + IMAGE_HOLD_MAX_MS - 1)).toEqual([]);
    expect(take(1_000 + IMAGE_HOLD_MAX_MS)).toEqual(['b', 'c']);

    queue.push({ id: 'd' }, { id: 'e' });
    arrived.set('d', 2_000).set('e', 2_000);
    loading.add('d');
    expect(take(2_100)).toEqual([]);
    loading.delete('d');
    expect(take(2_150)).toEqual(['d', 'e']);
  });
});
