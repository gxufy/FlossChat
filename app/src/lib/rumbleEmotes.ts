/*
 * Rumble's emotes. Its chat writes an emote as a code: `:r+catjam:` for one of
 * Rumble's own, `:SIP:` for one of the channel's. The server reads the chat's
 * list of them (rumbleApi), sends each message with the codes it uses and
 * their pictures (rumbleEvents), and the overlay draws them (placeRumbleEmotes).
 */
import type { UnifiedEmote } from './types';

/** A code as Rumble's chat finds them; the list is then asked for it exactly. */
export const RUMBLE_EMOTE_CODE_RE = /:(?:r\+)?[a-z0-9]+:/gi;
const NAME_RE = /^(?:r\+)?[a-z0-9]{1,64}$/i;

export const isRumbleEmoteName = (name: string): boolean => NAME_RE.test(name);

/** A picture on Rumble's own hosts (rumble.com, rumble.cloud), over https. */
export function isRumbleImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)rumble\.(cloud|com)$/i.test(url.hostname);
  } catch {
    return false;
  }
}

/** Code -> picture, from what the server sent with a message. */
export function rumbleEmotePictures(raw: unknown): Map<string, string> {
  const pictures = new Map<string, string>();
  if (!Array.isArray(raw)) return pictures;
  for (const item of raw) {
    const { code, url } = (item ?? {}) as { code?: unknown; url?: unknown };
    if (typeof code !== 'string' || typeof url !== 'string') continue;
    if (!code.startsWith(':') || !code.endsWith(':') || !isRumbleEmoteName(code.slice(1, -1))) continue;
    if (isRumbleImageUrl(url)) pictures.set(code, url);
  }
  return pictures;
}

const codePoints = (value: string): number => [...value].length;

/**
 * The text with each code that has a picture written as the emote's name
 * (`catjam`, `SIP`), and where each one is, counted in code points.
 */
export function placeRumbleEmotes(
  text: string,
  pictures: ReadonlyMap<string, string>,
): { text: string; emotes: UnifiedEmote[] } {
  if (!pictures.size) return { text, emotes: [] };
  const emotes: UnifiedEmote[] = [];
  let out = '';
  let at = 0;
  let last = 0;
  for (const match of text.matchAll(RUMBLE_EMOTE_CODE_RE)) {
    const url = pictures.get(match[0]);
    if (!url) continue;
    const before = text.slice(last, match.index);
    out += before;
    at += codePoints(before);
    const name = match[0].slice(1, -1).replace(/^r\+/i, '');
    emotes.push({ begin: at, end: at + codePoints(name), text: name, url });
    out += name;
    at += codePoints(name);
    last = match.index + match[0].length;
  }
  return { text: out + text.slice(last), emotes };
}
