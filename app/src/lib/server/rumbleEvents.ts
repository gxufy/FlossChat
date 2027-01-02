/*
 * One event of a Rumble chat stream (rumbleApi) as the overlay's feed carries
 * it. Rumble sends `init` (the last 50 messages, the chatters, the chat's
 * settings) when the stream opens, then `messages`, and `delete_messages` or
 * `delete_non_rant_messages` when a moderator removes some.
 */
import { isRumbleImageUrl, RUMBLE_EMOTE_CODE_RE } from '../rumbleEmotes';
import type { RumbleEmote } from './rumbleApi';

export type RumbleEvent =
  | {
    type: 'chat' | 'rant';
    id: string;
    senderId: string;
    username: string;
    /** The name colour Rumble gave the chatter, or ''. */
    color: string;
    text: string;
    /** Rumble's badge names: admin, moderator, verified, whale-blue, … */
    badges: string[];
    /** Rants only: what it cost. */
    cents?: number;
    /** The emote codes in the text that have pictures. */
    emotes?: Array<{ code: string; url: string }>;
    /** The pictures and labels this chat gives the sender's badges. */
    badgeArt?: Array<{ name: string; url: string; title: string }>;
    timestamp: number;
  }
  | { type: 'gift'; id: string; username: string; count: number; timestamp: number }
  | { type: 'delete'; id: string; timestamp: number };

const TEXT_MAX_LENGTH = 1_000;
const NAME_MAX_LENGTH = 80;

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === 'object' ? value as Fields : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown, max = TEXT_MAX_LENGTH): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '';
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const EMOTES_PER_MESSAGE_MAX = 50;
/* Rumble draws a subscribers-only emote only for a subscriber, a Locals
   supporter or the streamer; for anyone else it stays a code. */
const MAY_USE_SUBS_ONLY = new Set(['recurring_subscription', 'locals_supporter', 'admin']);
const NO_EMOTES: ReadonlyMap<string, RumbleEmote> = new Map();

/** Badge name -> the picture and label a chat gives it. */
export type RumbleBadgeArt = ReadonlyMap<string, { url: string; title: string }>;
const NO_BADGE_ART: RumbleBadgeArt = new Map();
const BADGE_NAME_RE = /^[a-z0-9_-]{1,40}$/i;
const BADGE_ART_MAX = 64;

/**
 * The badges an `init` event's chat settings define (`config.badges`): each
 * one's largest picture and English label, as that channel's chat shows them.
 * Null for any other event.
 */
export function readRumbleBadgeArt(raw: unknown): RumbleBadgeArt | null {
  const event = fields(raw);
  if (event.type !== 'init') return null;
  const art = new Map<string, { url: string; title: string }>();
  for (const [name, value] of Object.entries(fields(fields(fields(event.data).config).badges))) {
    if (!BADGE_NAME_RE.test(name)) continue;
    const [, path] = Object.entries(fields(fields(value).icons))
      .filter(([size, icon]) => /^\d{1,4}$/.test(size) && typeof icon === 'string')
      .sort(([a], [b]) => Number(b) - Number(a))[0] ?? [];
    let url = '';
    try {
      url = new URL(String(path ?? ''), 'https://rumble.com').href;
    } catch { /* not a picture */ }
    if (!path || !isRumbleImageUrl(url)) continue;
    art.set(name, { url, title: text(fields(fields(value).label).en, 40) });
    if (art.size >= BADGE_ART_MAX) break;
  }
  return art;
}

function usedEmotes(body: string, badges: string[], emotes: ReadonlyMap<string, RumbleEmote>): Array<{ code: string; url: string }> {
  if (!emotes.size) return [];
  const subscribed = badges.some((badge) => MAY_USE_SUBS_ONLY.has(badge));
  const used = new Map<string, string>();
  for (const [code] of body.matchAll(RUMBLE_EMOTE_CODE_RE)) {
    const emote = emotes.get(code);
    if (emote && (!emote.subsOnly || subscribed)) used.set(code, emote.url);
    if (used.size >= EMOTES_PER_MESSAGE_MAX) break;
  }
  return [...used].map(([code, url]) => ({ code, url }));
}

/**
 * The feed events in one parsed `data:` line of the chat stream, oldest first,
 * with the chat's emotes (rumbleApi's rumbleEmotes) that their text uses and
 * the chat's badge pictures (readRumbleBadgeArt; an `init` brings its own).
 */
export function readRumbleChatEvent(
  raw: unknown,
  now = Date.now(),
  emotes: ReadonlyMap<string, RumbleEmote> = NO_EMOTES,
  badgeArt: RumbleBadgeArt = NO_BADGE_ART,
): RumbleEvent[] {
  const event = fields(raw);
  const data = fields(event.data);
  if (event.type === 'delete_messages' || event.type === 'delete_non_rant_messages') {
    return list(data.message_ids).flatMap((id) => (text(id) ? [{ type: 'delete' as const, id: text(id), timestamp: now }] : []));
  }
  if (event.type !== 'init' && event.type !== 'messages') return [];
  const art = readRumbleBadgeArt(raw) ?? badgeArt;

  const users = new Map(list(data.users).map((user) => [text(fields(user).id), fields(user)]));
  const channels = new Map(list(data.channels).map((channel) => [text(fields(channel).id), fields(channel)]));
  const events: RumbleEvent[] = [];
  for (const item of list(data.messages)) {
    const message = fields(item);
    const id = text(message.id);
    const user = users.get(text(message.user_id)) ?? {};
    /* Sent as one of the chatter's channels: shown under the channel's name. */
    const channel = channels.get(text(message.channel_id));
    const username = text(channel?.username ?? user.username, NAME_MAX_LENGTH);
    const timestamp = Date.parse(text(message.time)) || now;
    if (!id || !username) continue;

    const gift = fields(message.gift_purchase_notification);
    if (Object.keys(gift).length) {
      const count = Math.floor(Number(gift.total_gifts));
      const buyer = text(gift.purchased_by, NAME_MAX_LENGTH) || username;
      if (count > 0) events.push({ type: 'gift', id, username: buyer, count, timestamp });
      continue;
    }

    const body = text(message.text);
    if (!body) continue;
    const cents = Math.floor(Number(fields(message.rant).price_cents));
    const color = text(user.color);
    const badges = list(user.badges).map((badge) => text(badge, 40)).filter(Boolean);
    const used = usedEmotes(body, badges, emotes);
    const pictures = badges.flatMap((name) => {
      const picture = art.get(name);
      return picture ? [{ name, ...picture }] : [];
    });
    events.push({
      type: cents > 0 ? 'rant' : 'chat',
      id,
      senderId: channel ? `c${text(channel.id)}` : text(message.user_id),
      username,
      color: COLOR_RE.test(color) ? color : '',
      text: body,
      badges,
      ...(cents > 0 ? { cents } : {}),
      ...(used.length ? { emotes: used } : {}),
      ...(pictures.length ? { badgeArt: pictures } : {}),
      timestamp,
    });
  }
  return events.sort((a, b) => a.timestamp - b.timestamp);
}
