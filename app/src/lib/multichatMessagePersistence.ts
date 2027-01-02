import * as z from 'zod/mini';
import { isRetiredBadge } from './retiredBadges';
import type { ParsedMessage } from './kick';
import {
  MULTICHAT_MAX_MESSAGE_LINES,
  multichatKickChannel,
  normalizeMaxMessageAge,
  normalizeMaxMessageLines,
  type MultichatConfig,
} from './multichatConfig';
import { parseChatterinoPlusPaint } from './chatterinoPlusPaints';
import { parseSolrinoPaintView } from './solrinoPaintsContract';
import type { UnifiedMessage } from './types';
import { flosschatBadgeLayoutFrom, viewerBadgeLayoutFrom } from './viewerBadgeLayout';

const STORAGE_PREFIX = 'multichat:messages:v1:';

const text = z.string();
const optionalText = z.optional(text);
const optionalFlag = z.optional(z.boolean());
const number = z.number();
const position = z.int().check(z.nonnegative());
const maxText = (length: number) => z.string().check(z.maxLength(length));
/** A setting that is dropped when it can't be read, keeping the message. */
const orNothing = <T extends z.core.SomeType>(schema: T) => z.catch(z.optional(schema), undefined);

const platformSchema = z.enum(['kick', 'twitch', 'youtube', 'tiktok', 'rumble', 'facebook', 'instagram', 'x']);
// Use the same kind lists as live chat. A bad preference should not invalidate
// the entire session, and older histories may not have either preference.
const storedViewerLayout = orNothing(z.pipe(
  z.object({
    scheme: z.optional(z.literal('flosschat')),
    order: z.unknown(),
    hidden: z.unknown(),
  }),
  z.transform(({ scheme, order, hidden }) => {
    const parse = scheme === 'flosschat' ? flosschatBadgeLayoutFrom : viewerBadgeLayoutFrom;
    return parse(order, hidden) ?? undefined;
  }),
));
const storedPaintSource = orNothing(z.object({ source: z.enum(['7tv', 'jiltv', 'solrino', 'bttv', 'chatterinoplus', 'none']) }));
const storedBadgeSource = orNothing(z.object({ source: z.enum(['7tv', 'jiltv', 'none']) }));
const storedSolrinoPaint = orNothing(z.pipe(
  z.record(z.string(), z.unknown()),
  z.transform((paint) => parseSolrinoPaintView(paint) ?? undefined),
));
const storedChatterinoPlusPaint = orNothing(z.pipe(
  z.record(z.string(), z.unknown()),
  z.transform((paint) => parseChatterinoPlusPaint(paint) ?? undefined),
));

const unifiedMessageSchema = z.object({
  platform: platformSchema,
  displayPlatform: z.optional(platformSchema),
  id: z.string().check(z.minLength(1)),
  senderId: text,
  username: text,
  color: text,
  badges: z.array(z.object({
    type: text,
    title: optionalText,
    version: optionalText,
    count: z.optional(number),
    url: optionalText,
    fallbackUrl: optionalText,
    backgroundColor: optionalText,
  })),
  subscriber: orNothing(z.boolean()),
  viewerBadgeLayout: storedViewerLayout,
  flosschatPaint: storedPaintSource,
  flosschatBadge: storedBadgeSource,
  solrinoPaint: storedSolrinoPaint,
  chatterinoPlusPaint: storedChatterinoPlusPaint,
  pronouns: z.optional(maxText(40)),
  text,
  emotes: z.array(z.object({
    begin: position,
    end: position,
    text,
    url: text,
  })),
  timestamp: number,
  kind: z.enum(['chat', 'system']),
  category: z.optional(z.enum([
    'subscription', 'gift', 'raid', 'cheer', 'milestone', 'follow', 'announcement',
  ])),
  redeem: z.optional(z.union([z.boolean(), text])),
  reward: z.optional(z.object({
    title: maxText(100),
    cost: number,
    bits: optionalFlag,
  })),
  firstMessage: optionalFlag,
  gigantifiedEmote: optionalFlag,
  jiltvPaint: z.optional(z.object({
    id: maxText(64),
    name: maxText(80),
    texture: z.optional(maxText(512)),
    still: z.optional(maxText(512)),
    tileWidth: z.optional(z.number().check(z.minimum(1), z.maximum(2_048))),
    fallback: z.optional(maxText(9)),
    shadows: z.array(z.object({
      x: number,
      y: number,
      blur: number,
      color: maxText(9),
    })).check(z.maxLength(4)),
  })),
  twitchGifs: z.optional(z.array(z.object({
    start: position,
    end: z.int().check(z.positive()),
    id: z.string().check(z.minLength(1)),
    url: text,
  }))),
  gifUrl: optionalText,
  avatar: optionalText,
  reply: z.optional(z.object({
    messageId: optionalText,
    senderId: optionalText,
    username: text,
    text,
  })),
  sourceChannel: z.optional(z.object({
    roomId: text,
    displayName: optionalText,
    profileImageUrl: optionalText,
  })),
  sharedChat: optionalFlag,
});

const storedMessageSchema = z.object({
  raw: unifiedMessageSchema,
  displayedAt: number,
});

const storedEnvelopeSchema = z.object({
  version: z.literal(1),
  messages: z.array(storedMessageSchema).check(z.maxLength(MULTICHAT_MAX_MESSAGE_LINES)),
});

export type RestoredMultichatMessage = {
  raw: UnifiedMessage;
  displayedAt: number;
};

export type MultichatMessageRestoreOptions = {
  maxMessages?: number;
  maxAgeSeconds?: number;
  now?: number;
};

function restorePolicy(options: MultichatMessageRestoreOptions) {
  const maxMessages = normalizeMaxMessageLines(options.maxMessages);
  const maxAgeSeconds = normalizeMaxMessageAge(options.maxAgeSeconds);
  const now = Number.isFinite(options.now) ? options.now! : Date.now();
  const cutoff = maxAgeSeconds === 0
    ? Number.NEGATIVE_INFINITY
    : now - maxAgeSeconds * 1000;
  return { maxMessages, cutoff };
}

function normalizedChannel(value: string | undefined): string {
  return (value ?? '').trim().replace(/^@/, '').toLowerCase();
}

/** Session cache identity: appearance changes reuse the same channel history. */
export function multichatMessageStorageKey(config: MultichatConfig): string {
  const channels = [
    ['kick', multichatKickChannel(config)],
    ['twitch', config.twitch],
    ['youtube', config.youtube],
    ['tiktok', config.tiktok],
    ['rumble', config.rumble],
    ['facebook', config.facebook],
    ['instagram', config.instagram],
    ['x', config.x],
  ] as const;
  const identity = channels
    .map(([platform, channel]) => [platform, normalizedChannel(channel)] as const)
    .filter(([, channel]) => channel !== '')
    .map(([platform, channel]) => `${platform}:${encodeURIComponent(channel)}`)
    .join('|');
  return `${STORAGE_PREFIX}${identity}`;
}

/** Browser storage can throw in private/locked-down contexts; restoration is best-effort. */
export function multichatSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try { return window.sessionStorage; }
  catch { return null; }
}

export function loadRestoredMultichatMessages(
  storage: Storage | null,
  key: string,
  options: MultichatMessageRestoreOptions = {},
): RestoredMultichatMessage[] {
  if (!storage) return [];
  const { maxMessages, cutoff } = restorePolicy(options);
  let raw: string | null = null;
  try { raw = storage.getItem(key); }
  catch { return []; }
  if (!raw) return [];

  try {
    const parsed = storedEnvelopeSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      storage.removeItem(key);
      return [];
    }
    const byId = new Map<string, RestoredMultichatMessage>();
    for (const message of parsed.data.messages) {
      if (message.displayedAt < cutoff) continue;
      // Only change the parsed copy. Old tabs may have cached provider art.
      message.raw.badges = message.raw.badges.filter((badge) => !isRetiredBadge(badge));
      const id = `${message.raw.platform}:${message.raw.id}`;
      byId.delete(id);
      byId.set(id, message as RestoredMultichatMessage);
    }
    return [...byId.values()].slice(-maxMessages);
  } catch {
    try { storage.removeItem(key); } catch {}
    return [];
  }
}

export function saveRestoredMultichatMessages(
  storage: Storage | null,
  key: string,
  messages: readonly ParsedMessage[],
  options: MultichatMessageRestoreOptions = {},
): void {
  if (!storage) return;
  const { maxMessages, cutoff } = restorePolicy(options);
  const restorable = messages.flatMap((message): RestoredMultichatMessage[] => {
    const parsed = unifiedMessageSchema.safeParse(message.raw);
    if (!parsed.success || !Number.isFinite(message.timestamp)) return [];
    return [{ raw: parsed.data, displayedAt: message.timestamp! }];
  })
    .filter((message) => message.displayedAt >= cutoff)
    .slice(-maxMessages);

  try {
    if (!restorable.length) {
      storage.removeItem(key);
      return;
    }
    storage.setItem(key, JSON.stringify({ version: 1, messages: restorable }));
  } catch {
    // Quota/security failures only disable restoration; live chat stays untouched.
  }
}
