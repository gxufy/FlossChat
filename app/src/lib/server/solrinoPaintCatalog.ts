/*
 * Every name paint Solrino offers, from the file its own site draws them with
 * (about 4 MB: moving paints are listed as eight seconds of colours). Held
 * here in a compact form for everyone, so an overlay only gets the one paint
 * it needs: a short description, and for a moving paint a small looping
 * picture made from those colours the first time it is asked for.
 *
 * In the file: `angle` 0 runs left to right and 90 top to bottom, `spin` is
 * degrees turned a second, `frames` are rows of evenly spaced colours at `fps`
 * a second, `stripes` are the stops of one repeat with `stripeWidth` (of the
 * text's height) and `stripeSpeed` (repeats a second), `shadows` are
 * [x, y, blur, colour], and colours with alpha are #AARRGGBB.
 */
import { createHash } from 'node:crypto';
import {
  SOLRINO_ASSET_ORIGIN,
  SOLRINO_PAINT_ART_PATH,
  SOLRINO_PAINT_ID_RE,
  SOLRINO_PAINT_MAX_COLORS,
  SOLRINO_PAINT_MAX_SHADOWS,
  SOLRINO_PAINT_MAX_STRIPES,
  solrinoAssetUrl,
  type SolrinoPaintView,
} from '../solrinoPaintsContract';
import { encodeAnimatedPng } from './animatedPng';
import { createBadgeListCopy } from './badgeListCopy';
import { discardFixedProviderBody, readBoundedFixedProviderJson, withFixedProviderTimeout } from './fixedProviderProxy';

export const SOLRINO_PAINTS_URL = `${SOLRINO_ASSET_ORIGIN}/assets/paints.json`;
const MAX_BYTES = 12 * 1024 * 1024;
const TIMEOUT_MS = 12_000;
const MAX_PAINTS = 1_000;
const MAX_FRAMES = 300;

/** Text height and the name box's height, in em (the chat's line height). */
const TEXT_EM = 1.36;
const LINE_EM = 1.7;
/** Slanted, round and turning paints are drawn at about a name's shape. */
const PICTURE_WIDTH = 56;
const PICTURE_HEIGHT = 16;
const STRIPE_PIXELS_PER_EM = 24;
/** The loop's last moments melt into its first ones, so it doesn't jump. */
const LOOP_BLEND_FRAMES = 8;
const MAX_LOOP_FRAMES = 240;

type Colors = { data: Uint8Array; samples: number; count: number };

export type SolrinoPaint = {
  view: SolrinoPaintView;
  /** The looping picture's bytes, or null for a paint that needs none from us. */
  picture: (() => Buffer) | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** #RRGGBB or #AARRGGBB as [r, g, b, a]. */
function rgba(value: unknown): [number, number, number, number] | null {
  if (typeof value !== 'string' || !/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return null;
  const number = Number.parseInt(value.slice(1), 16);
  const alpha = value.length === 9 ? number >>> 24 : 255;
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255, alpha];
}

function cssColor([r, g, b, a]: readonly number[]): string {
  return `#${[r, g, b, ...(a === 255 ? [] : [a])].map((part) => part!.toString(16).padStart(2, '0')).join('')}`;
}

function parseColors(raw: unknown): Colors | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_FRAMES || !Array.isArray(raw[0])) return null;
  const samples = raw[0].length;
  if (samples < 1 || samples > SOLRINO_PAINT_MAX_COLORS) return null;
  const data = new Uint8Array(raw.length * samples * 4);
  let at = 0;
  for (const row of raw) {
    if (!Array.isArray(row) || row.length !== samples) return null;
    for (const value of row) {
      const color = rgba(value);
      if (!color) return null;
      data.set(color, at);
      at += 4;
    }
  }
  return { data, samples, count: raw.length };
}

/** Frame `at` (it may fall between two, and wraps) at `position` 0 to 1 along
 *  the paint, written to `out`. */
function mixInto(out: Uint8Array, offset: number, colors: Colors, position: number, at: number): void {
  const { data, samples, count } = colors;
  const x = Math.min(1, Math.max(0, position)) * (samples - 1);
  const x0 = Math.floor(x);
  const x1 = Math.min(samples - 1, x0 + 1);
  const t0 = Math.floor(at) % count;
  const t1 = (t0 + 1) % count;
  const dx = x - x0;
  const dt = at - Math.floor(at);
  const now0 = (t0 * samples + x0) * 4;
  const now1 = (t0 * samples + x1) * 4;
  const next0 = (t1 * samples + x0) * 4;
  const next1 = (t1 * samples + x1) * 4;
  for (let channel = 0; channel < 4; channel += 1) {
    const now = data[now0 + channel]! * (1 - dx) + data[now1 + channel]! * dx;
    const next = data[next0 + channel]! * (1 - dx) + data[next1 + channel]! * dx;
    out[offset + channel] = Math.round(now * (1 - dt) + next * dt);
  }
}

/** The colours as a loop: the last few frames blended into the first few. */
function looped(colors: Colors): Colors {
  if (colors.count <= LOOP_BLEND_FRAMES * 2) return colors;
  const count = colors.count - LOOP_BLEND_FRAMES;
  const row = colors.samples * 4;
  const data = colors.data.slice(0, count * row);
  for (let frame = 0; frame < LOOP_BLEND_FRAMES; frame += 1) {
    const amount = frame / LOOP_BLEND_FRAMES;
    for (let at = 0; at < row; at += 1) {
      const ending = colors.data[(count + frame) * row + at]!;
      data[frame * row + at] = Math.round(ending * (1 - amount) + data[frame * row + at]! * amount);
    }
  }
  return { data, samples: colors.samples, count };
}

function colorPicture(colors: Colors, look: { angle: number; radial: boolean; spin: number; fps: number }): Buffer {
  const loop = looped(colors);
  const { angle, radial, spin, fps } = look;
  /* A turning paint loops when it is back where it started; its colours go
     round a whole number of times meanwhile. */
  const turnSeconds = spin ? 360 / Math.abs(spin) : 0;
  const count = spin ? Math.min(MAX_LOOP_FRAMES, Math.max(2, Math.round(turnSeconds * fps))) : loop.count;
  const rounds = spin ? Math.max(1, Math.round((turnSeconds * fps) / loop.count)) : 1;
  const flat = !radial && !spin && angle % 90 === 0;
  const sideways = flat && angle % 180 === 0;
  const width = flat ? (sideways ? loop.samples : 1) : PICTURE_WIDTH;
  const height = flat ? (sideways ? 1 : loop.samples) : PICTURE_HEIGHT;
  const frames = Array.from({ length: count }, (_, index) => {
    const frame = new Uint8Array(width * height * 4);
    const radians = ((angle + (spin ? Math.sign(spin) * 360 * (index / count) : 0)) * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const reach = Math.abs(width * cos) + Math.abs(height * sin);
    const at = (index * rounds * loop.count) / count;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const dx = x + 0.5 - width / 2;
        const dy = y + 0.5 - height / 2;
        const position = radial
          ? Math.hypot(dx, dy) / (Math.max(width, height) * 0.55)
          : (dx * cos + dy * sin) / reach + 0.5;
        mixInto(frame, (y * width + x) * 4, loop, position, at);
      }
    }
    return frame;
  });
  return encodeAnimatedPng({ width, height, frames, delayMs: spin ? (turnSeconds * 1000) / count : 1000 / fps });
}

type Stops = { at: number; color: [number, number, number, number] }[];

/** How far apart the stripes repeat along the name, in em (null: they run
 *  straight across it, so the picture is stretched instead of repeated). */
function stripeTile(angle: number, period: number): number | null {
  const cos = Math.abs(Math.cos((angle * Math.PI) / 180));
  return cos < 0.05 ? null : period / cos;
}

function stripePicture(stops: Stops, look: { angle: number; period: number; speed: number; fps: number }): Buffer {
  const { angle, period, speed, fps } = look;
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const tile = stripeTile(angle, period);
  const width = tile === null ? 1 : Math.min(160, Math.max(8, Math.round(tile * STRIPE_PIXELS_PER_EM)));
  const height = Math.abs(sin) < 0.05 ? 1 : Math.round(LINE_EM * STRIPE_PIXELS_PER_EM);
  const count = Math.min(MAX_LOOP_FRAMES, Math.max(2, Math.round(fps / Math.abs(speed))));
  const colorAt = (position: number) => {
    const last = stops.length - 1;
    for (let index = 0; index < last; index += 1) {
      const from = stops[index]!;
      const to = stops[index + 1]!;
      if (position < from.at || position >= to.at) continue;
      const amount = (position - from.at) / (to.at - from.at);
      return from.color.map((part, channel) => part * (1 - amount) + to.color[channel]! * amount);
    }
    return position < stops[0]!.at ? stops[0]!.color : stops[last]!.color;
  };
  /* One repeat's colours, looked up for the 4 x 4 points averaged into each
     pixel (so slanted edges come out smooth). */
  const STEPS = 2_048;
  const SMOOTH = 4;
  const repeat = new Uint8Array(STEPS * 4);
  for (let step = 0; step < STEPS; step += 1) repeat.set(colorAt((step + 0.5) / STEPS).map(Math.round), step * 4);
  const frames = Array.from({ length: count }, (_, index) => {
    const frame = new Uint8Array(width * height * 4);
    const moved = Math.sign(speed) * (index / count);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let red = 0;
        let green = 0;
        let blue = 0;
        let alpha = 0;
        for (let part = 0; part < SMOOTH * SMOOTH; part += 1) {
          const across = ((x + ((part % SMOOTH) + 0.5) / SMOOTH) / width) * (tile ?? 0);
          const down = ((y + (Math.floor(part / SMOOTH) + 0.5) / SMOOTH) / height) * LINE_EM;
          const position = (across * cos + (height === 1 ? 0 : down * sin)) / period - moved;
          const at = Math.min(STEPS - 1, Math.floor((position - Math.floor(position)) * STEPS)) * 4;
          red += repeat[at]!;
          green += repeat[at + 1]!;
          blue += repeat[at + 2]!;
          alpha += repeat[at + 3]!;
        }
        const pixel = (y * width + x) * 4;
        frame[pixel] = Math.round(red / (SMOOTH * SMOOTH));
        frame[pixel + 1] = Math.round(green / (SMOOTH * SMOOTH));
        frame[pixel + 2] = Math.round(blue / (SMOOTH * SMOOTH));
        frame[pixel + 3] = Math.round(alpha / (SMOOTH * SMOOTH));
      }
    }
    return frame;
  });
  return encodeAnimatedPng({ width, height, frames, delayMs: 1000 / Math.abs(speed) / count });
}

/** Where a paint's looping picture is: its own address, new when it changes.
 *  (Not a closure in parsePaint: the picture makers there would then keep the
 *  whole file they came from in memory.) */
function artUrl(raw: Record<string, unknown>, id: string): string {
  const version = createHash('sha256').update(JSON.stringify(raw)).digest('hex').slice(0, 12);
  return `${SOLRINO_PAINT_ART_PATH}?id=${id}&v=${version}`;
}

function parsePaint(raw: unknown): SolrinoPaint | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !SOLRINO_PAINT_ID_RE.test(raw.id)) return null;
  const angle = finite(raw.angle, -360, 360);
  if (angle === null) return null;
  const spin = finite(raw.spin, -720, 720) ?? 0;
  const fps = finite(raw.fps, 1, 60) ?? 15;
  const radial = raw.radial === true;
  const moving = raw.animated === true;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  const base = {
    id: raw.id,
    name: name || 'Solrino paint',
    angle: round(angle),
    ...(radial ? { radial: true as const } : {}),
  };
  const shadows = (Array.isArray(raw.shadows) ? raw.shadows : []).slice(0, SOLRINO_PAINT_MAX_SHADOWS).flatMap((shadow) => {
    if (!Array.isArray(shadow)) return [];
    const x = finite(shadow[0], -50, 50);
    const y = finite(shadow[1], -50, 50);
    const blur = finite(shadow[2], 0, 50);
    const color = rgba(shadow[3]);
    return x === null || y === null || blur === null || !color
      ? [] : [{ x: round(x), y: round(y), blur: round(blur), color: cssColor(color) }];
  });

  if (raw.image !== undefined) {
    const motion = solrinoAssetUrl(raw.image);
    const still = solrinoAssetUrl(raw.still);
    return motion ? { view: { ...base, motion, ...(still ? { still } : {}), shadows }, picture: null } : null;
  }

  if (Array.isArray(raw.stripes)) {
    const width = finite(raw.stripeWidth, 0.02, 5);
    if (width === null || raw.stripes.length < 2 || raw.stripes.length > SOLRINO_PAINT_MAX_STRIPES) return null;
    const stops: Stops = [];
    for (const stop of raw.stripes) {
      const at = Array.isArray(stop) ? finite(stop[0], 0, 1) : null;
      const color = Array.isArray(stop) ? rgba(stop[1]) : null;
      if (at === null || !color || at < (stops.at(-1)?.at ?? 0)) return null;
      stops.push({ at, color });
    }
    const period = round(TEXT_EM * width * 2);
    const speed = finite(raw.stripeSpeed, -10, 10) ?? 0;
    const tile = stripeTile(angle, period);
    return {
      view: {
        ...base,
        stripes: stops.map(({ at, color }) => [round(at), cssColor(color)]),
        period,
        ...(moving && speed ? { motion: artUrl(raw, base.id), ...(tile === null ? {} : { tile: round(tile) }) } : {}),
        shadows,
      },
      picture: moving && speed ? () => stripePicture(stops, { angle, period, speed, fps }) : null,
    };
  }

  const colors = parseColors(raw.frames);
  if (!colors) return null;
  const moves = moving && (colors.count > 1 || spin !== 0);
  return {
    view: {
      ...base,
      colors: Array.from({ length: colors.samples }, (_, index) => cssColor([...colors.data.subarray(index * 4, index * 4 + 4)])),
      ...(moves ? { motion: artUrl(raw, base.id) } : {}),
      shadows,
    },
    picture: moves ? () => colorPicture(colors, { angle, radial, spin, fps }) : null,
  };
}

/** Every paint in Solrino's file by its id, or null when it is no such file.
 *  A paint that can't be read is left out. */
export function parseSolrinoPaints(body: unknown): Map<string, SolrinoPaint> | null {
  if (!Array.isArray(body)) return null;
  const paints = new Map<string, SolrinoPaint>();
  for (const raw of body.slice(0, MAX_PAINTS)) {
    const paint = parsePaint(raw);
    if (!paint || paints.has(paint.view.id)) continue;
    const { picture } = paint;
    let made: Buffer | null = null;
    paints.set(paint.view.id, picture ? { ...paint, picture: () => (made ??= picture()) } : paint);
  }
  return paints.size ? paints : null;
}

/* The file changes only when Solrino does, so it is fetched again in full only
   when its ETag says it is different. */
let last: { etag: string; paints: Map<string, SolrinoPaint> } | null = null;

const copy = createBadgeListCopy('solrino-paints', () =>
  withFixedProviderTimeout(TIMEOUT_MS, async (signal) => {
    const response = await fetch(SOLRINO_PAINTS_URL, {
      signal,
      redirect: 'error',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'FlossChat (+https://flosschat.app)',
        ...(last ? { 'If-None-Match': last.etag } : {}),
      },
    });
    if (response.status === 304 && last) {
      await discardFixedProviderBody(response);
      return last.paints;
    }
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error('Solrino paint lookup failed');
    }
    const paints = parseSolrinoPaints(await readBoundedFixedProviderJson(response, MAX_BYTES));
    if (!paints) throw new Error('Solrino paint list unreadable');
    const etag = response.headers.get('etag') ?? '';
    last = etag ? { etag, paints } : null;
    return paints;
  }));

/** One paint by its id (null: Solrino has no such paint). Rejects when
 *  Solrino's file can't be had. */
export async function solrinoPaint(id: string, clientKey: string): Promise<SolrinoPaint | null> {
  return (await copy.get(clientKey)).get(id) ?? null;
}

export function resetSolrinoPaintsForTests(): void {
  last = null;
  copy.resetForTests();
}
