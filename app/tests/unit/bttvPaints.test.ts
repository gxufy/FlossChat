/* BTTV Pro name effects as paints (lib/bttvPaints): the CSS each becomes, and
 * what the overlay remembers of who wears one. */
import { describe, expect, it } from 'vitest';
import {
  BTTV_PAINT_CSS,
  BTTV_WORN_KEPT_MS,
  BTTV_WORN_MAX,
  bttvPaintId,
  bttvPaintName,
  buildBttvPaintStyle,
  createBttvWornPaints,
} from '@/lib/bttvPaints';

const animationName = (value: string | undefined) => value?.split(' ')[0];

describe('a BTTV effect as name CSS', () => {
  it('draws a pattern over their own colour, moving, with an outline', () => {
    const style = buildBttvPaintStyle('supernova', '#1e90ff', true);
    expect(style.background).toBe(
      'url("https://cdn.betterttv.net/assets/username_effects/supernova.png"), linear-gradient(#1e90ff, #1e90ff)',
    );
    expect(style.filter).toMatch(/^drop-shadow\(0\.07em 0 0 #[0-9a-f]{6}\) drop-shadow/);
    expect(BTTV_PAINT_CSS).toContain(`@keyframes ${animationName(style.animation)} `);
    expect(buildBttvPaintStyle('supernova', '#1e90ff', false).filter).toBe('');
    expect(buildBttvPaintStyle('supernova', '#1e90ff', true, true).animation).toBeUndefined();
  });

  it('draws an effect BTTV adds later the same way', () => {
    const style = buildBttvPaintStyle('newone', '#1e90ff', true);
    expect(style.background).toContain('/newone.png"), linear-gradient(#1e90ff');
    expect(style.filter).not.toContain('undefined');
  });

  it('keeps their colour for glow and flare; glow is only a shadow', () => {
    expect(buildBttvPaintStyle('glow', '#1e90ff', true)).toEqual({
      background: 'linear-gradient(#1e90ff, #1e90ff)',
      filter: 'drop-shadow(0 0 0.7em #1e90ffcc)',
    });
    expect(buildBttvPaintStyle('glow', '#1e90ff', false).background).toBe('');
    const flare = buildBttvPaintStyle('flare', '#1e90ff', true);
    expect(flare.background).toContain('#1e90ff');
    expect(BTTV_PAINT_CSS).toContain(`@keyframes ${animationName(flare.animation)} `);
    expect(buildBttvPaintStyle('flare', '#1e90ff', true, true)).toEqual({ background: 'linear-gradient(#1e90ff, #1e90ff)', filter: '' });
    expect(buildBttvPaintStyle('flare', 'red; } body {', true).background).toContain('#dcdcdc');
  });

  it('takes names only, never anything that could end up as CSS or an address', () => {
    expect(bttvPaintId('intergalactic')).toBe('intergalactic');
    for (const value of [null, undefined, 3, '', 'Midas', '../x', 'a"b', 'a b', 'x'.repeat(40)]) expect(bttvPaintId(value)).toBeNull();
    expect(bttvPaintName('supernova')).toBe('Supernova');
    expect(bttvPaintName('dark_star')).toBe('Dark star');
  });
});

describe('who wears one', () => {
  const memory = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => { kept.set(key, value); },
    } as unknown as Storage;
  };

  it('is remembered in this browser for a week after BTTV last said so', () => {
    const storage = memory();
    let now = 1_000_000_000_000;
    const first = createBttvWornPaints(storage, () => now);
    expect(first.set('twitch:1', 'midas')).toBe(true);
    expect(first.set('twitch:1', 'midas')).toBe(false);
    expect(first.set('twitch:2', null)).toBe(false);
    expect(first.set('twitch:3', 'onyx')).toBe(true);
    expect(first.set('twitch:3', null)).toBe(true);
    now += BTTV_WORN_KEPT_MS - 1;
    expect([...createBttvWornPaints(storage, () => now).worn]).toEqual([['twitch:1', 'midas']]);
    /* Named again: another week, without counting as a change. */
    expect(createBttvWornPaints(storage, () => now).set('twitch:1', 'midas')).toBe(false);
    now += BTTV_WORN_KEPT_MS - 1;
    expect(createBttvWornPaints(storage, () => now).worn.size).toBe(1);
    now += 1;
    expect(createBttvWornPaints(storage, () => now).worn.size).toBe(0);
  });

  it('keeps the newest thousand, and survives unreadable or missing storage', () => {
    const storage = memory();
    const paints = createBttvWornPaints(storage);
    for (let i = 0; i <= BTTV_WORN_MAX; i += 1) paints.set(`twitch:${i}`, 'glow');
    expect(paints.worn.size).toBe(BTTV_WORN_MAX);
    expect(paints.worn.has('twitch:0')).toBe(false);
    storage.setItem('flosschat:bttv-paints', '{"twitch:1":["bad name",1],"x":["glow",1],"twitch:2":"glow"}');
    expect(createBttvWornPaints(storage).worn.size).toBe(0);
    storage.setItem('flosschat:bttv-paints', '{');
    expect(createBttvWornPaints(storage).worn.size).toBe(0);
    expect(createBttvWornPaints(null).set('twitch:1', 'glow')).toBe(true);
  });
});
