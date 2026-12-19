/*
 * Gets a message's images downloaded and decoded before its row is drawn.
 *
 * Every new message already waits a moment before it is shown (the removal
 * and cosmetics holds in chatBurstPresentation.ts). The warmer uses that wait
 * to fetch the badges, emotes, avatar and paint art the row will draw, so the
 * row appears complete on its first frame instead of showing empty space that
 * fills in, or a line that grows, a moment later. The same goes for an update
 * to a row already on screen (a paint, badge or personal emote that arrives
 * late): it is drawn once its new art is ready.
 *
 * Nothing is drawn differently: the row uses the same addresses, and the
 * browser serves them from the copy the warmer already holds.
 */
import type { ParsedMessage } from './kick';
import { isChatElement, type ChatPart } from './render/elementTree';

/** Images kept loaded at once; the oldest are let go first. */
export const IMAGE_WARMER_MAX_ENTRIES = 600;

export interface ImageWarmer {
  /**
   * Starts loading every image `message` draws (once per address) and says
   * whether all of them have loaded or failed. A failed image counts as
   * settled: its row draws its usual fallback.
   */
  ready(message: ParsedMessage): boolean;
}

const CSS_URL = /url\(\s*(['"]?)(.*?)\1\s*\)/g;

function warmableUrl(value: unknown): value is string {
  return typeof value === 'string' && /^(?:https?:)?\/\/|^\/(?!\/)/.test(value);
}

function addCssUrls(css: unknown, out: Set<string>) {
  if (typeof css !== 'string' || !css.includes('url(')) return;
  for (const match of css.matchAll(CSS_URL)) {
    if (warmableUrl(match[2])) out.add(match[2]);
  }
}

function addPartUrls(parts: readonly ChatPart[] | undefined, out: Set<string>) {
  if (!parts) return;
  for (const part of parts) {
    if (!isChatElement(part)) continue;
    /* Slots (the Hype Train card and other event art) load their own art. */
    if (part.component) continue;
    const attrs = part.attrs;
    if (part.tag === 'img' && warmableUrl(attrs?.src)) out.add(attrs.src);
    const style = attrs?.style;
    if (style && typeof style === 'object') {
      for (const value of Object.values(style)) addCssUrls(value, out);
    }
    addPartUrls(part.children, out);
  }
}

const URLS_BY_MESSAGE = new WeakMap<ParsedMessage, readonly string[]>();

/** Every image address `message` draws: badges, text, reply, avatar, paint. */
export function messageImageUrls(message: ParsedMessage): readonly string[] {
  const cached = URLS_BY_MESSAGE.get(message);
  if (cached) return cached;
  const out = new Set<string>();
  addPartUrls(message.identity.badges, out);
  addPartUrls(message.message, out);
  addPartUrls(message.reply?.renderedText, out);
  addCssUrls(message.identity.background, out);
  if (warmableUrl(message.avatar)) out.add(message.avatar);
  const urls = [...out];
  URLS_BY_MESSAGE.set(message, urls);
  return urls;
}

type Entry = { settled: boolean; image: HTMLImageElement };

/** The browser warmer: one hidden Image per address, kept while recent. */
export function createImageWarmer(maxEntries = IMAGE_WARMER_MAX_ENTRIES): ImageWarmer {
  const entries = new Map<string, Entry>();

  function start(url: string): Entry {
    const image = new Image();
    image.decoding = 'async';
    const entry: Entry = { settled: false, image };
    const settle = () => {
      entry.settled = true;
    };
    image.src = url;
    /* decode() waits for the download and the first decoded frame, and
       rejects when the image cannot load. */
    image.decode().then(settle, settle);
    entries.set(url, entry);
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
    return entry;
  }

  return {
    ready(message) {
      let ready = true;
      for (const url of messageImageUrls(message)) {
        let entry = entries.get(url);
        if (entry) {
          /* Most recently wanted last, so the ones about to be drawn stay. */
          entries.delete(url);
          entries.set(url, entry);
        } else {
          entry = start(url);
        }
        if (!entry.settled) ready = false;
      }
      return ready;
    },
  };
}
