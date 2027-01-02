/*
 * Chatterino+ name paints: what one is, and how it is drawn on a name. Who
 * wears which is in the service's list (communityBadges). Used by the overlay,
 * the generator's preview and /badges.
 *
 * Browser-safe, no network.
 */

export type ChatterinoPlusPaintView = {
  /** The paint's number and version in the list. */
  id: string;
  type: 'linear' | 'radial' | 'image';
  /** CSS degrees. */
  angle: number;
  /** Where each colour sits (0 to 1); none for a picture. */
  stops: [number, string][];
  /** How often the colours repeat along the name, mirrored so no seam shows. */
  tiles: number;
  anim?: { kind: 'slide' | 'spin' | 'pulse'; speed: number };
  img?: string;
  fit?: 'cover' | 'tile' | 'stretch';
  /** The picture moves. */
  moving?: true;
  /** [x, y, blur, colour], in px beside 14px text. */
  shadows: [number, number, number, string][];
};

const ID_RE = /^\d{1,12}-\d{1,12}$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const ART_RE = /^https:\/\/(?:ws\.)?chat\.eblo\.id\/[\w/-]{1,120}\.webp$/;
const SHADOW_TEXT_PX = 14;
const DEFAULT_SPEED_S = 6;
const STEPS_PER_SECOND = 15;

/* The motion, for every page that draws these paints: the colours slide by one
   repeat, turn once, or grow and shrink. In steps, so a chat full of them
   doesn't redraw at the full frame rate. Sliding and growing move a background
   larger than the name, which costs the browser least; turning, and rings that
   slide outwards, need a changing gradient (still without @property). */
const PULSE = [1, 1.177, 1.25, 1.177, 1, 0.823, 0.75, 0.823, 1];
export const CHATTERINO_PLUS_PAINT_CSS = `
@property --gx-cp-shift { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
@property --gx-cp-turn { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
@keyframes gx-cp-slide-right-down { from { background-position: 100% 100%; } to { background-position: 0% 0%; } }
@keyframes gx-cp-slide-right-up { from { background-position: 100% 0%; } to { background-position: 0% 100%; } }
@keyframes gx-cp-slide-left-down { from { background-position: 0% 100%; } to { background-position: 100% 0%; } }
@keyframes gx-cp-slide-left-up { from { background-position: 0% 0%; } to { background-position: 100% 100%; } }
@keyframes gx-cp-rings { from { --gx-cp-shift: 0%; } to { --gx-cp-shift: 100%; } }
@keyframes gx-cp-spin { from { --gx-cp-turn: 0deg; } to { --gx-cp-turn: 360deg; } }
@keyframes gx-cp-pulse { ${PULSE.map((size, index) => `${index * 12.5}% { background-size: ${tidy(size * 200)}% ${tidy(size * 200)}%; }`).join(' ')} }`;

function tidy(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function within(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** A paint from the list (`{ id, ...spec }`) or from a kept message, checked
 *  where it arrives: it becomes CSS. Null when it can't be drawn. */
export function parseChatterinoPlusPaint(raw: unknown): ChatterinoPlusPaintView | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  const { type } = raw;
  if (type !== 'linear' && type !== 'radial' && type !== 'image') return null;
  const shadows = (Array.isArray(raw.shadows) ? raw.shadows : []).slice(0, 3).flatMap((shadow): [number, number, number, string][] => {
    if (!Array.isArray(shadow) || typeof shadow[3] !== 'string' || !HEX_RE.test(shadow[3])) return [];
    const [x, y, blur] = [within(shadow[0], -8, 8), within(shadow[1], -8, 8), within(shadow[2], 0, 16)];
    return x === null || y === null || blur === null ? [] : [[x, y, blur, shadow[3]]];
  });
  const base: ChatterinoPlusPaintView = { id: raw.id, type, angle: within(raw.angle, -360, 360) ?? 90, stops: [], tiles: 1, shadows };
  if (type === 'image') {
    if (typeof raw.img !== 'string' || !ART_RE.test(raw.img)) return null;
    return {
      ...base,
      img: raw.img,
      fit: raw.fit === 'tile' || raw.fit === 'stretch' ? raw.fit : 'cover',
      ...(raw.anim === 1 || raw.moving === true ? { moving: true as const } : {}),
    };
  }
  const stops = (Array.isArray(raw.stops) ? raw.stops : []).slice(0, 16).flatMap((stop): [number, string][] => {
    const at = Array.isArray(stop) ? within(stop[0], 0, 1) : null;
    return at === null || typeof stop[1] !== 'string' || !HEX_RE.test(stop[1]) ? [] : [[at, stop[1]]];
  }).sort((a, b) => a[0] - b[0]);
  if (!stops.length) return null;
  const kind = isRecord(raw.anim) ? raw.anim.kind : undefined;
  const speed = isRecord(raw.anim) ? within(raw.anim.speed, 0.5, 600) : null;
  return {
    ...base,
    stops,
    tiles: Math.round(within(raw.tiles, 1, 6) ?? 1),
    ...(kind === 'slide' || kind === 'spin' || kind === 'pulse' ? { anim: { kind, speed: speed ?? DEFAULT_SPEED_S } } : {}),
  };
}

export type ChatterinoPlusPaintStyle = {
  background: string;
  filter: string;
  /** CSS background-size, -repeat and -position, one value per layer. */
  size?: string;
  repeat?: string;
  position?: string;
  /** CSS animation, by CHATTERINO_PLUS_PAINT_CSS. */
  animation?: string;
};

/* The colours, and how large they are laid out when they move: a slide needs
   one repeat more than the name shows, a pulse twice the name. */
function gradient(paint: ChatterinoPlusPaintView, kind: NonNullable<ChatterinoPlusPaintView['anim']>['kind'] | undefined): string {
  const { stops, tiles, type } = paint;
  const mirrored = tiles > 1 || kind === 'slide';
  /* First colour to last and back, once per repeat. */
  const there = stops.map(([at, color]): [number, string] => [at / 2, color]);
  const points = mirrored
    ? [[0, stops[0]![1]] as [number, string], ...there, ...there.map(([at, color]): [number, string] => [1 - at, color]).reverse(), [1, stops[0]![1]] as [number, string]]
    : stops;
  const place = (at: number) => {
    const percent = (at * 100) / (mirrored ? tiles : 1);
    if (kind === 'slide') {
      return type === 'radial'
        ? `calc(${tidy(percent)}% + var(--gx-cp-shift, 0%) / ${tiles})`
        : `${tidy((at * 100) / (tiles + 1))}%`;
    }
    if (kind === 'pulse') return `${tidy(type === 'radial' ? percent / 2 : 25 + percent / 2)}%`;
    return `${tidy(percent)}%`;
  };
  const colors = points.map(([at, color]) => `${color} ${place(at)}`);
  /* One colour is a whole paint too. */
  if (colors.length === 1) colors.push(`${points[0]![1]} 100%`);
  const shape = type === 'radial'
    ? 'circle farthest-side at center'
    : kind === 'spin' ? `calc(${paint.angle}deg + var(--gx-cp-turn, 0deg))` : `${paint.angle}deg`;
  return `${mirrored ? 'repeating-' : ''}${type}-gradient(${shape}, ${colors.join(', ')})`;
}

/* How a moving paint is laid out and which keyframes move it. Moved by the
   name's width and height over its repeats, a linear gradient lands on itself
   one repeat further, whatever its angle. */
function motion({ type, angle, tiles, anim }: ChatterinoPlusPaintView): { size: string; position?: string; animation: string } | null {
  if (!anim || (anim.kind === 'spin' && type === 'radial')) return null;
  const run = (name: string, parts = 1) =>
    `${name} ${tidy(anim.speed)}s steps(${Math.max(1, Math.round((anim.speed / parts) * STEPS_PER_SECOND))}) infinite`;
  if (anim.kind === 'spin') return { size: '100% 100%', animation: run('gx-cp-spin') };
  /* The steps apply between each two of its keyframes. */
  if (anim.kind === 'pulse') return { size: '200% 200%', position: 'center', animation: run('gx-cp-pulse', PULSE.length - 1) };
  if (type === 'radial') return { size: '100% 100%', animation: run('gx-cp-rings') };
  const turn = (angle * Math.PI) / 180;
  const size = `${tidy(100 + 100 / tiles)}%`;
  return { size: `${size} ${size}`, animation: run(`gx-cp-slide-${Math.sin(turn) < 0 ? 'left' : 'right'}-${Math.cos(turn) > 0.001 ? 'up' : 'down'}`) };
}

/**
 * A Chatterino+ paint as name CSS. `color` is the chatter's own name colour:
 * it lies under a picture, so the name shows while that loads or if it can't.
 * Reduced motion draws the colours still, and a moving picture's first frame.
 */
export function buildChatterinoPlusPaintStyle(
  paint: ChatterinoPlusPaintView,
  color: string,
  paintShadows: boolean,
  reducedMotion = false,
): ChatterinoPlusPaintStyle {
  const em = (px: number) => `${tidy(px / SHADOW_TEXT_PX)}em`;
  const filter = paintShadows
    ? paint.shadows.map(([x, y, blur, shade]) => `drop-shadow(${em(x)} ${em(y)} ${em(blur)} ${shade})`).join(' ')
    : '';
  if (paint.type !== 'image') {
    const moving = reducedMotion ? null : motion(paint);
    return { background: gradient(paint, moving ? paint.anim?.kind : undefined), filter, size: '100% 100%', repeat: 'no-repeat', ...moving };
  }
  const own = /^#[0-9a-f]{6}/i.exec(color)?.[0] ?? '#dcdcdc';
  const picture = reducedMotion && paint.moving ? paint.img!.replace(/\.webp$/, '.p.webp') : paint.img!;
  return {
    background: `url("${picture}"), linear-gradient(${own}, ${own})`,
    filter,
    size: `${paint.fit === 'tile' ? 'auto 100%' : paint.fit === 'stretch' ? '100% 100%' : 'cover'}, 100% 100%`,
    repeat: `${paint.fit === 'tile' ? 'repeat-x' : 'no-repeat'}, no-repeat`,
    ...(paint.fit === 'cover' ? { position: 'center, 0 0' } : {}),
  };
}
