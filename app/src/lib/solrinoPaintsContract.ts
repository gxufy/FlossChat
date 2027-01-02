/*
 * Solrino name paints: how our server describes one (api/twitch/solrino-paint)
 * and how it is drawn on a name. Shared by the server and the browser. No
 * server-only imports, no side effects.
 */

export type SolrinoPaintShadow = { x: number; y: number; blur: number; color: string };

export type SolrinoPaintView = {
  id: string;
  name: string;
  /** Degrees: 0 runs left to right, 90 top to bottom. */
  angle: number;
  /** The colours spread out from the middle of the name instead of across it. */
  radial?: true;
  /** Evenly spaced colours; a moving paint's first moment. */
  colors?: string[];
  /** Striped instead: the stops (0 to 1) of one repeat, `period` em long. */
  stripes?: [number, string][];
  period?: number;
  /** A looping picture, stretched over the name, or repeated sideways every
   *  `tile` em. Ours for a paint made of colours, Solrino's own otherwise. */
  motion?: string;
  tile?: number;
  /** A picture's still version, for reduced motion. */
  still?: string;
  shadows: SolrinoPaintShadow[];
};

export const SOLRINO_PAINT_ID_RE = /^[a-z0-9_]{1,64}$/;
export const SOLRINO_ASSET_ORIGIN = 'https://solrino.solrino-badge-server.workers.dev';
export const SOLRINO_PAINT_ART_PATH = '/api/twitch/solrino-paint-art';
export const SOLRINO_PAINT_MAX_COLORS = 64;
export const SOLRINO_PAINT_MAX_STRIPES = 32;
export const SOLRINO_PAINT_MAX_SHADOWS = 4;

const CSS_HEX_RE = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const OUR_ART_RE = /^\/api\/twitch\/solrino-paint-art\?id=[a-z0-9_]{1,64}&v=[0-9a-f]{12}$/;
const THEIR_ART_RE = /^\/assets\/paints\/[A-Za-z0-9_-]{1,80}\.(?:gif|png|webp|avif)$/;
/** Under a picture paint, so the name still shows if the picture can't load. */
const PICTURE_FALLBACK = '#dcdcdc';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** A picture on Solrino's own site, given as its path there. */
export function solrinoAssetUrl(path: unknown): string | null {
  return typeof path === 'string' && THEIR_ART_RE.test(path) ? `${SOLRINO_ASSET_ORIGIN}${path}` : null;
}

function isPaintArt(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return OUR_ART_RE.test(value)
    || (value.startsWith(SOLRINO_ASSET_ORIGIN) && THEIR_ART_RE.test(value.slice(SOLRINO_ASSET_ORIGIN.length)));
}

/** One paint as our server sends it, checked where it arrives (it becomes CSS). */
export function parseSolrinoPaintView(raw: unknown): SolrinoPaintView | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !SOLRINO_PAINT_ID_RE.test(raw.id)) return null;
  const angle = finite(raw.angle, -360, 360);
  if (angle === null) return null;
  const isColor = (value: unknown): value is string => typeof value === 'string' && CSS_HEX_RE.test(value);
  const colors = Array.isArray(raw.colors) && raw.colors.length > 0 && raw.colors.length <= SOLRINO_PAINT_MAX_COLORS
    && raw.colors.every(isColor) ? raw.colors : null;
  const period = finite(raw.period, 0.05, 20);
  const stripes = Array.isArray(raw.stripes) && period !== null
    && raw.stripes.length >= 2 && raw.stripes.length <= SOLRINO_PAINT_MAX_STRIPES
    && raw.stripes.every((stop) => Array.isArray(stop) && finite(stop[0], 0, 1) !== null && isColor(stop[1]))
    ? raw.stripes as [number, string][] : null;
  const motion = isPaintArt(raw.motion) ? raw.motion : null;
  const still = isPaintArt(raw.still) ? raw.still : null;
  if (!colors && !stripes && !motion) return null;
  const tile = finite(raw.tile, 0.05, 60);
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  return {
    id: raw.id,
    name: name || 'Solrino paint',
    angle,
    ...(raw.radial === true ? { radial: true as const } : {}),
    ...(colors ? { colors } : {}),
    ...(stripes ? { stripes, period: period! } : {}),
    ...(motion ? { motion } : {}),
    ...(motion && tile !== null ? { tile } : {}),
    ...(still ? { still } : {}),
    shadows: (Array.isArray(raw.shadows) ? raw.shadows : [])
      .slice(0, SOLRINO_PAINT_MAX_SHADOWS)
      .flatMap((shadow): SolrinoPaintShadow[] => {
        if (!isRecord(shadow) || !isColor(shadow.color)) return [];
        const x = finite(shadow.x, -50, 50);
        const y = finite(shadow.y, -50, 50);
        const blur = finite(shadow.blur, 0, 50);
        return x === null || y === null || blur === null ? [] : [{ x, y, blur, color: shadow.color }];
      }),
  };
}

const tidy = (value: number) => String(Math.round(value * 1000) / 1000);

/** The paint's colours as one CSS gradient ('' for a paint that is a picture). */
function colorLayer(paint: SolrinoPaintView): string {
  if (paint.stripes && paint.period) {
    const period = paint.period;
    const stops = paint.stripes.map(([at, color]) => `${color} ${tidy(at * period)}em`);
    return `repeating-linear-gradient(${tidy(paint.angle + 90)}deg, ${stops.join(', ')})`;
  }
  const colors = paint.colors;
  if (!colors?.length) return '';
  if (colors.length === 1) return `linear-gradient(${colors[0]}, ${colors[0]})`;
  /* Solrino's circle reaches 0.55 of the name's longer side; farthest-side is 0.5 of it. */
  const end = paint.radial ? 110 : 100;
  const stops = colors.map((color, index) => `${color} ${tidy((index / (colors.length - 1)) * end)}%`).join(', ');
  return paint.radial
    ? `radial-gradient(circle farthest-side at center, ${stops})`
    : `linear-gradient(${tidy(paint.angle + 90)}deg, ${stops})`;
}

export type SolrinoPaintStyle = {
  background: string;
  filter: string;
  /** CSS background-size and background-repeat, one value per layer. */
  size?: string;
  repeat?: string;
};

/**
 * A Solrino paint as name CSS. A moving paint is its looping picture with its
 * first colours underneath, so the name shows while the picture loads (left
 * out when the paint is see-through, where they would show through it).
 * Reduced motion draws the still colours or the still picture alone.
 */
export function buildSolrinoPaintStyle(
  paint: SolrinoPaintView,
  paintShadows: boolean,
  reducedMotion = false,
): SolrinoPaintStyle {
  const colors = colorLayer(paint);
  const picture = reducedMotion ? paint.still ?? (colors ? '' : paint.motion ?? '') : paint.motion ?? '';
  const layers: { image: string; size: string; repeat: string }[] = [];
  if (picture) {
    const tiled = picture === paint.motion && paint.tile !== undefined;
    layers.push({
      image: `url("${picture}")`,
      size: tiled ? `${tidy(paint.tile!)}em 100%` : '100% 100%',
      repeat: tiled ? 'repeat-x' : 'no-repeat',
    });
  }
  const seeThrough = [...(paint.colors ?? []), ...(paint.stripes ?? []).map(([, color]) => color)]
    .some((color) => color.length === 9 && !/ff$/i.test(color));
  const under = colors || (picture ? `linear-gradient(${PICTURE_FALLBACK}, ${PICTURE_FALLBACK})` : '');
  if (under && !(picture && seeThrough)) layers.push({ image: under, size: '100% 100%', repeat: 'no-repeat' });
  if (!layers.length) return { background: '', filter: '' };
  return {
    background: layers.map((layer) => layer.image).join(', '),
    filter: paintShadows
      ? paint.shadows.map(({ x, y, blur, color }) => `drop-shadow(${x}px ${y}px ${blur}px ${color})`).join(' ')
      : '',
    size: layers.map((layer) => layer.size).join(', '),
    repeat: layers.map((layer) => layer.repeat).join(', '),
  };
}
