
import { getSevenTVGlobalEmotes, getSevenTVChannelEmotes, type SevenTVEmote } from './kick';
import { loadJilTVGlobalEmotes, loadJilTVTwitchEmotes } from './jiltvEmotes';
import type { EmoteServices } from './emoteServices';

type SevenTVChannelResult = Awaited<ReturnType<typeof getSevenTVChannelEmotes>>;

/** BTTV emotes drawn on top of the one before (zero-width). */
export const BTTV_ZERO_WIDTH: ReadonlySet<string> = new Set([
  '5e76d338d6581c3724c0f0b2', '5e76d399d6581c3724c0f0b8',
  '567b5b520e984428652809b6', '567b5c080e984428652809ba',
  '567b5dc00e984428652809bd', '567b5d270e984428652809bb',
  '58487cc6f52be01a7ee5f205', '5849c9c8f52be01a7ee5f43a',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function positiveNumber(value: unknown, fallback = 28): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function httpsUrl(value: unknown): value is string {
  if (!nonEmpty(value)) return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

function ffzToEmote(value: unknown): SevenTVEmote | null {
  if (!isPlainObject(value) || !nonEmpty(value.code) || !isPlainObject(value.images)) return null;
  const image = value.images['4x'] ?? value.images['2x'] ?? value.images['1x'];
  if (!httpsUrl(image)) return null;
  return {
    name: value.code,
    image,
    height: positiveNumber(value.height),
    width: positiveNumber(value.width),
    zeroWidth: false,
    upscale: !httpsUrl(value.images['4x']),
  };
}

function bttvToEmote(value: unknown): SevenTVEmote | null {
  if (!isPlainObject(value) || !nonEmpty(value.id) || !nonEmpty(value.code)) return null;
  return {
    name: value.code,
    image: `https://cdn.betterttv.net/emote/${encodeURIComponent(value.id)}/3x`,
    height: positiveNumber(value.height),
    width: positiveNumber(value.width),
    zeroWidth: BTTV_ZERO_WIDTH.has(value.id),
    upscale: false,
  };
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

type TwitchEmoteResourceBundle =
  Record<string, unknown>;

/* The emote list and the FFZ room badges both read this bundle; share one
   request per channel (in flight, and for a minute after a good answer) so a
   page load asks the server once instead of twice. Failures are not kept. */
const RESOURCE_REUSE_MS = 60_000;
const resourceRequests = new Map<string, { at: number; promise: Promise<TwitchEmoteResourceBundle> }>();

/** Forget shared BTTV/FFZ answers (a manual emote refresh, and tests). */
export function clearTwitchEmoteResourceCache(): void {
  resourceRequests.clear();
}

/** Whose BTTV and FFZ emotes to load: a Twitch channel's, a YouTube channel's
 *  (BTTV only), or with neither the global ones alone. */
export type EmoteAccount = { twitchId?: string; youtubeId?: string };

function resourceQuery({ twitchId, youtubeId }: EmoteAccount): string {
  if (twitchId) return `channelId=${encodeURIComponent(twitchId)}`;
  return youtubeId ? `youtubeId=${encodeURIComponent(youtubeId)}` : 'globals=1';
}

async function loadTwitchEmoteResources(
  account: EmoteAccount,
  signal?: AbortSignal,
): Promise<TwitchEmoteResourceBundle> {
  const query = resourceQuery(account);
  if (signal) return requestTwitchEmoteResources(query, signal);
  const now = Date.now();
  const reused = resourceRequests.get(query);
  if (reused && now - reused.at < RESOURCE_REUSE_MS) return reused.promise;
  const promise = requestTwitchEmoteResources(query);
  resourceRequests.set(query, { at: now, promise });
  void promise.then((bundle) => {
    if (!Object.keys(bundle).length && resourceRequests.get(query)?.promise === promise) {
      resourceRequests.delete(query);
    }
  });
  return promise;
}

/* A busy or briefly failing server (502/503/504, e.g. many overlays loading
   at once after Refresh all) gets one more try a moment later, instead of the
   overlay going without BTTV/FFZ for the rest of the stream. */
export const TWITCH_EMOTE_RESOURCE_RETRY_MS = 2_000;
const RETRY_STATUSES = new Set([502, 503, 504]);

async function requestTwitchEmoteResources(
  query: string,
  signal?: AbortSignal,
): Promise<TwitchEmoteResourceBundle> {
  const url = `/api/twitch/emote-resources?${query}`;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { signal });
      if (response.ok) {
        const body: unknown = await response.json();
        return isPlainObject(body) ? body : {};
      }
      if (attempt > 0 || !RETRY_STATUSES.has(response.status)) return {};
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      /*
       * BTTV/FFZ are supplemental. Their proxy being unavailable must not
       * suppress the independent 7TV catalog.
       */
      return {};
    }
    await new Promise((resolve) => setTimeout(resolve, TWITCH_EMOTE_RESOURCE_RETRY_MS));
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  }
  return {};
}

/** FFZ, then BTTV, then JilTV, each global then channel: a later one wins a shared name. */
function mergeShared(
  resources: TwitchEmoteResourceBundle,
  jiltv: readonly SevenTVEmote[],
  services: EmoteServices,
): Map<string, SevenTVEmote> {
  const byName = new Map<string, SevenTVEmote>();
  const add = (values: unknown[], read: (value: unknown) => SevenTVEmote | null) => {
    for (const value of values) {
      const emote = read(value);
      if (emote) byName.set(emote.name, emote);
    }
  };
  if (services.ffz) add([...array(resources.ffzGlobal), ...array(resources.ffzChannel)], ffzToEmote);
  if (services.bttv) {
    const channel = isPlainObject(resources.bttvChannel) ? resources.bttvChannel : {};
    add([...array(resources.bttvGlobal), ...array(channel.channelEmotes), ...array(channel.sharedEmotes)], bttvToEmote);
  }
  for (const emote of jiltv) byName.set(emote.name, emote);
  return byName;
}

const DEFAULT_SERVICES: EmoteServices = { sevenTV: true, bttv: true, ffz: true, jiltv: false };

/**
 * A Twitch channel's emotes from the services switched on. Later services
 * override earlier ones by exact emote name:
 * FFZ -> BTTV -> JilTV -> 7TV, each global then channel, so 7TV's emote wins a
 * shared name.
 */
export async function loadTwitchEmotes(
  channelId: string,
  signal?: AbortSignal,
  strictSevenTV = false,
  /** A 7TV channel answer the caller already has (or is fetching), so the
   *  multi-MB channel request is not made twice. */
  sevenTVChannel?: SevenTVChannelResult | Promise<SevenTVChannelResult>,
  services: EmoteServices = DEFAULT_SERVICES,
): Promise<SevenTVEmote[]> {
  if (!/^\d+$/.test(channelId)) return [];
  const [resources, stvGlobal, stvChannel, jiltv] = await Promise.all([
    services.bttv || services.ffz ? loadTwitchEmoteResources({ twitchId: channelId }, signal) : {},
    services.sevenTV ? (strictSevenTV ? getSevenTVGlobalEmotes(true) : getSevenTVGlobalEmotes()) : [],
    services.sevenTV
      ? sevenTVChannel
        ?? (strictSevenTV ? getSevenTVChannelEmotes(channelId, 'twitch', true) : getSevenTVChannelEmotes(channelId, 'twitch'))
      : null,
    services.jiltv ? loadJilTVTwitchEmotes(channelId, signal, strictSevenTV) : [],
  ]);
  const byName = mergeShared(resources, jiltv, services);
  for (const emote of [...stvGlobal, ...(stvChannel?.emotes ?? [])]) byName.set(emote.name, emote);
  return [...byName.values()];
}

/** The FFZ, BTTV and JilTV emotes of a streamer's account, for their chats
 *  elsewhere: those services know channels on Twitch (BTTV on YouTube too). */
export async function loadSharedEmotes(
  account: EmoteAccount,
  services: EmoteServices,
  fresh = false,
): Promise<SevenTVEmote[]> {
  const [resources, jiltv] = await Promise.all([
    services.bttv || services.ffz ? loadTwitchEmoteResources(account) : {},
    services.jiltv
      ? account.twitchId ? loadJilTVTwitchEmotes(account.twitchId, undefined, fresh) : loadJilTVGlobalEmotes(undefined, fresh)
      : [],
  ]);
  return [...mergeShared(resources, jiltv, services).values()];
}

/** Validated FFZ custom moderator/VIP room badge replacements. */
export async function loadFFZRoomBadges(
  channelId: string,
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  if (
    !/^\d+$/.test(
      channelId,
    )
  ) {
    return {};
  }

  const resources =
    await loadTwitchEmoteResources(
      { twitchId: channelId },
      signal,
    );

  /*
   * Production uses the wrapped ffzRoom field.
   * Accepting the direct room shape keeps isolated unit fixtures simple.
   */
  const response =
    isPlainObject(
      resources.ffzRoom,
    )
      ? resources.ffzRoom
      : resources;

  if (
    !isPlainObject(
      response,
    )
    || !isPlainObject(
      response.room,
    )
  ) {
    return {};
  }

  const out:
    Record<
      string,
      string
    > = {};

  if (
    response.room
      .moderator_badge
  ) {
    out['moderator/1'] =
      'https://cdn.frankerfacez.com/room-badge/mod/id/'
      + channelId
      + '/4/rounded';
  }

  if (
    response.room
      .vip_badge
  ) {
    out['vip/1'] =
      'https://cdn.frankerfacez.com/room-badge/vip/id/'
      + channelId
      + '/4';
  }

  return out;
}

const FFZ_ROOM_BADGE_MAX_IDS = 32;
const FFZ_ROOM_BADGE_MAX_USERS = 2_000;

/**
 * Badges a channel gives to particular chatters through FFZ (for example the
 * Bot badge on a channel's own bots). The room lists them by login
 * (`user_badges`) and, in the full room answer, by Twitch id
 * (`user_badge_ids`). Keys are `id:<twitch id>` and `login:<lowercase login>`;
 * values are FFZ badge ids.
 */
export function parseFFZRoomUserBadges(value: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const room = isPlainObject(value) && isPlainObject(value.room)
    ? value.room
    : isPlainObject(value) && isPlainObject(value.ffzRoom) && isPlainObject(value.ffzRoom.room)
      ? value.ffzRoom.room
      : null;
  if (!room) return out;

  let users = 0;
  const add = (key: string, badgeId: string) => {
    const list = out.get(key);
    if (list?.includes(badgeId)) return;
    if (!list && users >= FFZ_ROOM_BADGE_MAX_USERS) return;
    if (!list) users += 1;
    out.set(key, [...(list ?? []), badgeId]);
  };
  const read = (field: unknown, kind: 'id' | 'login') => {
    if (!isPlainObject(field)) return;
    for (const [badgeId, holders] of Object.entries(field).slice(0, FFZ_ROOM_BADGE_MAX_IDS)) {
      if (!/^\d{1,9}$/.test(badgeId) || !Array.isArray(holders)) continue;
      for (const holder of holders.slice(0, FFZ_ROOM_BADGE_MAX_USERS)) {
        const text = kind === 'id' && typeof holder === 'number' && Number.isSafeInteger(holder) && holder > 0
          ? String(holder)
          : typeof holder === 'string' ? holder.trim().toLowerCase() : '';
        if (kind === 'id' && /^[1-9]\d{0,19}$/.test(text)) add(`id:${text}`, badgeId);
        if (kind === 'login' && /^[a-z0-9_]{1,25}$/.test(text)) add(`login:${text}`, badgeId);
      }
    }
  };
  read(room.user_badge_ids, 'id');
  read(room.user_badges, 'login');
  return out;
}

const FFZ_BOT_BADGE_ID = '2';

/**
 * The accounts a channel's own streamer named as its bots: BTTV's bot list (by
 * login) and the holders of FFZ's Bot badge in the room. Keys as above.
 */
export function parseChannelBots(value: unknown): Set<string> {
  const bots = new Set<string>();
  const bttv = isPlainObject(value) && isPlainObject(value.bttvChannel) ? value.bttvChannel.bots : null;
  for (const bot of array(bttv).slice(0, FFZ_ROOM_BADGE_MAX_USERS)) {
    const login = typeof bot === 'string' ? bot.trim().toLowerCase() : '';
    if (/^[a-z0-9_]{1,25}$/.test(login)) bots.add(`login:${login}`);
  }
  for (const [holder, badgeIds] of parseFFZRoomUserBadges(value)) {
    if (badgeIds.includes(FFZ_BOT_BADGE_ID)) bots.add(holder);
  }
  return bots;
}

/** The channel's own bots, from the same answer as its BTTV and FFZ emotes. */
export async function loadChannelBots(channelId: string, signal?: AbortSignal): Promise<Set<string>> {
  if (!/^\d+$/.test(channelId)) return new Set();
  return parseChannelBots(await loadTwitchEmoteResources({ twitchId: channelId }, signal));
}

/** The channel's FFZ badge assignments, from the same room answer as the custom mod/VIP badges. */
export async function loadFFZRoomUserBadges(
  channelId: string,
  signal?: AbortSignal,
): Promise<Map<string, string[]>> {
  if (!/^\d+$/.test(channelId)) return new Map();
  return parseFFZRoomUserBadges(await loadTwitchEmoteResources({ twitchId: channelId }, signal));
}
