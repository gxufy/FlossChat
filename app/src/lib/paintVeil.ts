/*
 * A 7TV paint with dark letters counts on its own bright edge. With paint
 * shadows off only the chat's black shadow is left behind them and the letters
 * are lost, so such a paint gets a light veil over its colours, as a dark name
 * colour is lightened (renderCore's readableColor). Every other paint is left
 * as it is.
 */
import type { SevenTVPaint } from './kick';

const VEIL = 'linear-gradient(rgba(255,255,255,.35),rgba(255,255,255,.35))';
/** Darker than this, a letter can't be told from the black shadow behind it. */
const LOST_LUMINANCE = 0.03;
/** The share of a paint that dark for its name to need the veil. */
const LOST_SHARE = 0.25;
/** An edge at least this bright was what kept the letters readable. */
const BRIGHT_EDGE = 0.05;
const SAMPLES = 24;

type Rgba = readonly [number, number, number, number];

const rgba = (color: number): Rgba => [(color >>> 24) & 255, (color >>> 16) & 255, (color >>> 8) & 255, color & 255];

/** Relative luminance over black (the shadow shows through a see-through colour). */
function luminance([r, g, b, a]: Rgba): number {
  const linear = (channel: number) => {
    const value = (channel * a) / 255 / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

const mostlyLost = (colors: readonly Rgba[]) =>
  colors.filter((color) => luminance(color) < LOST_LUMINANCE).length > colors.length * LOST_SHARE;

function gradientColors({ stops, repeat }: SevenTVPaint): Rgba[] {
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) return [];
  const [from, to] = repeat ? [first.at, last.at] : [0, 1];
  return Array.from({ length: SAMPLES }, (_, index) => {
    const at = from + ((to - from) * (index + 0.5)) / SAMPLES;
    const next = stops.findIndex((stop) => stop.at > at);
    if (next === 0) return rgba(first.color);
    if (next < 0) return rgba(last.color);
    const before = stops[next - 1]!;
    const after = stops[next]!;
    const mix = (at - before.at) / (after.at - before.at);
    const [a, b] = [rgba(before.color), rgba(after.color)];
    return a.map((channel, part) => channel + (b[part]! - channel) * mix) as unknown as Rgba;
  });
}

/* Each picture's veil is a CSS variable, set once the picture has been looked
   at, so names already on screen get it too. */
const pictures = new Map<string, string>();

function lookAtPicture(url: string, variable: string): void {
  const picture = new Image();
  picture.crossOrigin = 'anonymous';
  picture.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 8;
    const context = canvas.getContext('2d');
    if (!context) return;
    try {
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const colors = Array.from({ length: data.length / 4 }, (_, index) =>
        [...data.subarray(index * 4, index * 4 + 4)] as unknown as Rgba);
      if (mostlyLost(colors)) document.documentElement.style.setProperty(variable, VEIL);
    } catch {
      /* A picture that can't be read is drawn as it is. */
    }
  };
  picture.src = url;
}

/** The layer to draw over a 7TV paint whose shadows are off, or ''. */
export function paintVeil(paint: SevenTVPaint): string {
  if (!paint.shadows.some((shadow) => luminance(rgba(shadow.color)) >= BRIGHT_EDGE)) return '';
  if (paint.func !== 'URL') return mostlyLost(gradientColors(paint)) ? VEIL : '';
  const url = paint.image_url;
  if (!url || typeof Image === 'undefined') return '';
  let variable = pictures.get(url);
  if (!variable) {
    variable = `--gx-paint-veil-${pictures.size}`;
    pictures.set(url, variable);
    lookAtPicture(url, variable);
  }
  return `var(${variable},none)`;
}
