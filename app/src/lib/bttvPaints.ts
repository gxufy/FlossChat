/*
 * BetterTTV Pro name effects, as name paints. BTTV's live
 * feed (lib/bttvLive) says who wears which, by name; the patterns are BTTV's
 * own pictures. Used by the overlay and /badges.
 *
 * Browser-safe, no network.
 */

/** An effect's name as BTTV sends it. Ones added later are drawn from their
 *  picture the same way. */
const EFFECT_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const ART = 'https://cdn.betterttv.net/assets/username_effects';
/** One repeat of the pattern: 96px beside Twitch's 13px names. */
const TILE_EM = 7.4;
/** The outline around each pattern: a dark shade of its colour. */
const OUTLINES: Readonly<Record<string, string>> = {
  abyss: '#175163',
  arcane: '#2c1763',
  crimson: '#461018',
  evergreen: '#1b4210',
  glacier: '#176357',
  intergalactic: '#422259',
  iridescence: '#1a2e60',
  midas: '#4a3a11',
  onyx: '#0f0f10',
  peach: '#633117',
  phoenix: '#422510',
  sakura: '#631734',
  supernova: '#631721',
};
const OTHER_OUTLINE = '#1f1f24';
/** The outline's steps out from the letters (each adds to the ones before):
 *  thin around them, deeper below. */
const OUTLINE_STEPS = ['0.07em 0', '-0.07em 0', '0 -0.07em', '0 0.08em', '0 0.12em'];

/** The motion, for every page that draws these paints. In steps (15 and 30 a
 *  second), so a chat full of them doesn't redraw at the full frame rate. */
export const BTTV_PAINT_CSS = `
@keyframes gx-bttv-drift {
  from { background-position: 0 0, 0 0; }
  to { background-position: -${TILE_EM}em -${TILE_EM}em, 0 0; }
}
@keyframes gx-bttv-glint {
  from { background-position: 200% 0, 0 0; }
  50%, to { background-position: -200% 0, 0 0; }
}`;

export type BttvPaintStyle = {
  background: string;
  filter: string;
  /** CSS background-size and background-repeat, one value per layer. */
  size?: string;
  repeat?: string;
  /** CSS animation, by BTTV_PAINT_CSS. */
  animation?: string;
};

/** An effect name worth keeping, or null (none, or not one). */
export function bttvPaintId(value: unknown): string | null {
  return typeof value === 'string' && EFFECT_RE.test(value) ? value : null;
}

/** "supernova" as shown to people: "Supernova". */
export function bttvPaintName(id: string): string {
  const words = id.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A BTTV effect as name CSS. `color` is the chatter's own name colour: glow
 * and flare keep it, and a pattern has it underneath, so the name shows while
 * the picture loads. Glow is a shadow and nothing else, so it goes with them.
 */
export function buildBttvPaintStyle(
  id: string,
  color: string,
  paintShadows: boolean,
  reducedMotion = false,
): BttvPaintStyle {
  const own = /^#[0-9a-f]{6}/i.exec(color)?.[0] ?? '#dcdcdc';
  const plain = `linear-gradient(${own}, ${own})`;
  if (id === 'glow') {
    return paintShadows
      ? { background: plain, filter: `drop-shadow(0 0 0.7em ${own}cc)` }
      : { background: '', filter: '' };
  }
  if (id === 'flare') {
    if (reducedMotion) return { background: plain, filter: '' };
    return {
      background: `linear-gradient(75deg, transparent 40%, rgba(255, 255, 255, 0.8) 50%, transparent 60%), ${plain}`,
      filter: '',
      size: '200% 100%, 100% 100%',
      repeat: 'no-repeat, no-repeat',
      animation: 'gx-bttv-glint 8s steps(120) infinite',
    };
  }
  const outline = OUTLINES[id] ?? OTHER_OUTLINE;
  return {
    background: `url("${ART}/${id}.png"), ${plain}`,
    filter: paintShadows
      ? OUTLINE_STEPS.map((at) => `drop-shadow(${at} 0 ${outline})`).join(' ')
      : '',
    size: `${TILE_EM}em ${TILE_EM}em, 100% 100%`,
    repeat: 'repeat, no-repeat',
    ...(reducedMotion ? {} : { animation: 'gx-bttv-drift 16s steps(240) infinite' }),
  };
}

/** Chatters remembered, newest kept, and for how long after BTTV last named them. */
export const BTTV_WORN_MAX = 1_000;
export const BTTV_WORN_KEPT_MS = 7 * 24 * 60 * 60_000;
const STORAGE_KEY = 'flosschat:bttv-paints';
const DAY_MS = 24 * 60 * 60_000;

export type BttvWornPaints = {
  /** What each chatter (`twitch:<user id>`) wears. */
  readonly worn: ReadonlyMap<string, string>;
  /** What BTTV just said they wear (null: nothing). True when it changed. */
  set(key: string, id: string | null): boolean;
};

/**
 * BTTV names a chatter's effect only when they open the channel, so it is
 * kept in this browser: an overlay that reloads mid-stream still has it.
 */
export function createBttvWornPaints(storage?: Storage | null, now: () => number = Date.now): BttvWornPaints {
  const store = storage === undefined
    ? (() => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } })()
    : storage;
  const worn = new Map<string, string>();
  const seen = new Map<string, number>();
  try {
    const raw: unknown = JSON.parse(store?.getItem(STORAGE_KEY) ?? 'null');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [key, value] of Object.entries(raw).slice(-BTTV_WORN_MAX)) {
        const [effect, at] = Array.isArray(value) ? value as unknown[] : [];
        const id = bttvPaintId(effect);
        if (!id || !/^(?:twitch:\d{1,20}|youtube:UC[\w-]{22})$/.test(key) || typeof at !== 'number' || !(now() - at < BTTV_WORN_KEPT_MS)) continue;
        worn.set(key, id);
        seen.set(key, at);
      }
    }
  } catch { /* unreadable storage: start empty */ }

  return {
    worn,
    set(key, id) {
      const before = worn.get(key) ?? null;
      const at = seen.get(key) ?? 0;
      /* They come back every few minutes: written again once a day is enough. */
      if (before === id && (id === null || now() - at < DAY_MS)) return false;
      worn.delete(key);
      seen.delete(key);
      if (id) {
        worn.set(key, id);
        seen.set(key, now());
        if (worn.size > BTTV_WORN_MAX) {
          const oldest = worn.keys().next().value as string;
          worn.delete(oldest);
          seen.delete(oldest);
        }
      }
      try {
        store?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries([...worn].map(([who, effect]) => [who, [effect, seen.get(who)]]))));
      } catch { /* full or blocked storage: still held for this session */ }
      return before !== id;
    },
  };
}
