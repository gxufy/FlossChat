/*
 * A looping picture (animated PNG) from raw RGBA frames, for paints drawn on
 * our server. Small by design: whole frames, one delay, endless loop.
 */
import { crc32, deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** How a row is stored: plain, as the change from the pixel to the left, or as
 *  the change from the row above (PNG's filters 0, 1 and 2). */
type RowFilter = 0 | 1 | 2;

function packed(frame: Uint8Array, width: number, height: number, channels: 3 | 4, filter: RowFilter): Buffer {
  const stride = width * channels;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rows[y * (stride + 1)] = filter;
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const back = filter === 1 && x > 0 ? at - 4 : filter === 2 && y > 0 ? at - width * 4 : -1;
      for (let channel = 0; channel < channels; channel += 1) {
        rows[y * (stride + 1) + 1 + x * channels + channel] = frame[at + channel]! - (back < 0 ? 0 : frame[back + channel]!);
      }
    }
  }
  return deflateSync(rows, { level: 6, memLevel: 5 });
}

export function encodeAnimatedPng({ width, height, frames, delayMs }: {
  width: number;
  height: number;
  /** RGBA, `width * height * 4` bytes each. */
  frames: readonly Uint8Array[];
  delayMs: number;
}): Buffer {
  if (!frames.length || frames.some((frame) => frame.length !== width * height * 4)) throw new Error('Bad picture frames');
  const seeThrough = frames.some((frame) => {
    for (let at = 3; at < frame.length; at += 4) if (frame[at] !== 255) return true;
    return false;
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = seeThrough ? 6 : 2;
  const loop = Buffer.alloc(8);
  loop.writeUInt32BE(frames.length, 0);
  const parts = [SIGNATURE, chunk('IHDR', header), chunk('acTL', loop)];
  /* The way that packs one frame smallest is used for them all: one a little
     way in, as a turning picture's first is flatter than the rest. */
  const sample = frames[Math.floor(frames.length / 8)]!;
  const channels = seeThrough ? 4 : 3;
  const filter = ([0, 1, 2] as const)
    .map((way) => ({ way, size: packed(sample, width, height, channels, way).length }))
    .reduce((best, next) => (next.size < best.size ? next : best)).way;
  let sequence = 0;
  frames.forEach((frame, index) => {
    const control = Buffer.alloc(26);
    control.writeUInt32BE(sequence, 0);
    sequence += 1;
    control.writeUInt32BE(width, 4);
    control.writeUInt32BE(height, 8);
    control.writeUInt16BE(Math.min(65_535, Math.max(20, Math.round(delayMs))), 20);
    control.writeUInt16BE(1000, 22);
    parts.push(chunk('fcTL', control));
    const data = packed(frame, width, height, channels, filter);
    if (index === 0) {
      parts.push(chunk('IDAT', data));
      return;
    }
    const numbered = Buffer.alloc(data.length + 4);
    numbered.writeUInt32BE(sequence, 0);
    sequence += 1;
    data.copy(numbered, 4);
    parts.push(chunk('fdAT', numbered));
  });
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}
