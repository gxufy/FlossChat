/*
 * BTTV's live feed for a Twitch or YouTube channel, straight from the overlay
 * (wss://sockets.betterttv.net/ws, the feed BTTV's own extension uses):
 *  - an emote the streamer adds, renames or removes on betterttv.com shows
 *    (or goes) without reloading the overlay, as 7TV's already do;
 *  - a BTTV Pro chatter's personal emotes, which BTTV sends to everyone in
 *    the channel when their own BTTV announces them, show in their messages,
 *    and the name effect they wear shows on their name (lib/bttvPaints).
 *
 *   sent      {"name":"join_channel","data":{"name":"twitch:<channel id>"}}
 *             (or "youtube:<channel id>")
 *   received  emote_create, emote_update  {channel:"twitch:<id>", emote:{id, code}}
 *             emote_delete                {channel:"twitch:<id>", emoteId}
 *             lookup_user                 {channel:"twitch:<id>", providerId, pro,
 *                                          emotes:[{id, code, width?, height?}],
 *                                          usernameEffect:"midas"|null, …}
 *
 * Anything else (name fonts, badges) is ignored. The overlay only listens:
 * it never says who it is. Reconnects after 1 s, doubling to 2 minutes, with
 * jitter.
 */
import { bttvPaintId } from './bttvPaints';
import type { SevenTVEmote } from './kick';
import { BTTV_ZERO_WIDTH } from './twitchEmotes';

export const BTTV_LIVE_URL = 'wss://sockets.betterttv.net/ws';
export const BTTV_LIVE_MIN_RETRY_MS = 1_000;
export const BTTV_LIVE_MAX_RETRY_MS = 2 * 60_000;
export const BTTV_LIVE_JITTER_MS = 1_000;
const MAX_MESSAGE_CHARS = 64 * 1024;
/** BTTV emote ids are 24 hex digits. */
const BTTV_ID_RE = /^[0-9a-f]{24}$/;
const CODE_RE = /^[^\s\u0000-\u001f\u007f]{1,100}$/;
/** A channel, and a chatter, as BTTV names them: "twitch:<id>" or "youtube:<channel id>". */
const ACCOUNT_RE = /^(?:twitch:\d{1,20}|youtube:UC[\w-]{22})$/;
const BTTV_IMAGE_RE = /^https:\/\/cdn\.betterttv\.net\/emote\/([0-9a-f]{24})\//;

/** At most this many personal emotes are kept for one chatter. */
export const BTTV_PERSONAL_MAX_EMOTES = 50;

export type BttvEmoteChange =
  | { kind: 'add'; id: string; code: string }
  | { kind: 'remove'; id: string };

/** A BTTV Pro chatter's (`twitch:<id>` or `youtube:<id>`) personal emotes and name effect (none: no longer Pro). */
export type BttvUser = { kind: 'user'; user: string; emotes: SevenTVEmote[]; paint: string | null };

export type BttvLiveChange = BttvEmoteChange | BttvUser;

function size(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1_000 ? value : 28;
}

function bttvEmote(id: string, code: string, width = 28, height = 28): SevenTVEmote {
  return {
    name: code,
    image: `https://cdn.betterttv.net/emote/${id}/3x`,
    height,
    width,
    zeroWidth: BTTV_ZERO_WIDTH.has(id),
    upscale: false,
  };
}

type SocketLike = {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
};

export type BttvLiveDeps = {
  socket?: (url: string) => SocketLike;
  random?: () => number;
  setTimeout?: (run: () => void, ms: number) => unknown;
  clearTimeout?: (timer: unknown) => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One message from BTTV's feed, as a change for this channel (`twitch:<id>` or
 *  `youtube:<id>`), or null. */
export function parseBttvLiveMessage(data: unknown, channel: string): BttvLiveChange | null {
  if (typeof data !== 'string' || data.length > MAX_MESSAGE_CHARS) return null;
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isRecord(message) || !isRecord(message.data) || message.data.channel !== channel) return null;
  const body = message.data;
  if (message.name === 'emote_create' || message.name === 'emote_update') {
    const emote = isRecord(body.emote) ? body.emote : {};
    const id = typeof emote.id === 'string' ? emote.id : '';
    const code = typeof emote.code === 'string' ? emote.code : '';
    return BTTV_ID_RE.test(id) && CODE_RE.test(code) ? { kind: 'add', id, code } : null;
  }
  if (message.name === 'emote_delete') {
    const id = typeof body.emoteId === 'string' ? body.emoteId : '';
    return BTTV_ID_RE.test(id) ? { kind: 'remove', id } : null;
  }
  if (message.name === 'lookup_user') {
    const user = `${channel.split(':', 1)[0]}:${typeof body.providerId === 'string' ? body.providerId : ''}`;
    if (!ACCOUNT_RE.test(user)) return null;
    const emotes: SevenTVEmote[] = [];
    const seen = new Set<string>();
    for (const entry of body.pro === true && Array.isArray(body.emotes) ? body.emotes : []) {
      if (!isRecord(entry) || emotes.length >= BTTV_PERSONAL_MAX_EMOTES) continue;
      const id = typeof entry.id === 'string' ? entry.id : '';
      const code = typeof entry.code === 'string' ? entry.code : '';
      if (!BTTV_ID_RE.test(id) || !CODE_RE.test(code) || seen.has(code)) continue;
      seen.add(code);
      emotes.push(bttvEmote(id, code, size(entry.width), size(entry.height)));
    }
    return { kind: 'user', user, emotes, paint: body.pro === true ? bttvPaintId(body.usernameEffect) : null };
  }
  return null;
}

/**
 * Listens for BTTV's changes in this channel (`twitch:<id>` or `youtube:<id>`); returns stop.
 * `onChange` gets each one as it comes.
 */
export function startBttvLive(
  channel: string,
  onChange: (change: BttvLiveChange) => void,
  deps: BttvLiveDeps = {},
): () => void {
  if (!ACCOUNT_RE.test(channel)) return () => {};
  const open = deps.socket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike);
  const random = deps.random ?? Math.random;
  const later = deps.setTimeout ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const cancel = deps.clearTimeout ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let socket: SocketLike | null = null;
  let retryTimer: unknown = null;
  let failures = 0;
  let stopped = false;

  const connect = () => {
    retryTimer = null;
    if (stopped) return;
    let current: SocketLike;
    try {
      current = open(BTTV_LIVE_URL);
    } catch {
      retry();
      return;
    }
    socket = current;
    current.onopen = () => {
      if (socket !== current) return;
      try {
        current.send(JSON.stringify({ name: 'join_channel', data: { name: channel } }));
      } catch { /* the close that follows retries */ }
    };
    current.onmessage = (event) => {
      if (socket !== current) return;
      /* A working feed: the next drop retries soon again. */
      failures = 0;
      const change = parseBttvLiveMessage(event.data, channel);
      if (change) onChange(change);
    };
    current.onerror = () => {};
    current.onclose = () => {
      if (socket !== current) return;
      socket = null;
      retry();
    };
  };

  function retry() {
    if (stopped || retryTimer !== null) return;
    const wait = Math.min(BTTV_LIVE_MIN_RETRY_MS * 2 ** Math.min(failures, 8), BTTV_LIVE_MAX_RETRY_MS);
    failures += 1;
    retryTimer = later(connect, wait + Math.floor(random() * BTTV_LIVE_JITTER_MS));
  }

  connect();
  return () => {
    stopped = true;
    if (retryTimer !== null) cancel(retryTimer);
    retryTimer = null;
    const current = socket;
    socket = null;
    try { current?.close(); } catch { /* already closed */ }
  };
}

/** The BTTV emote id behind an emote in Twitch's list, or null for other providers. */
function bttvIdOf(emote: SevenTVEmote): string | null {
  return BTTV_IMAGE_RE.exec(emote.image)?.[1] ?? null;
}

/** FFZ and BTTV give way to BTTV; JilTV and 7TV win a shared name. */
function bttvMayReplace(emote: SevenTVEmote): boolean {
  return bttvIdOf(emote) !== null || emote.image.startsWith('https://cdn.frankerfacez.com/');
}

/**
 * A chat's emote list (FFZ → BTTV → JilTV → 7TV, later wins) with one BTTV
 * change applied, or null when it changes nothing. An added or renamed emote
 * replaces its old name and any FFZ or BTTV emote of the same name, but not a
 * JilTV or 7TV one; a removed one goes.
 */
export function applyBttvEmoteChange(list: readonly SevenTVEmote[], change: BttvEmoteChange): SevenTVEmote[] | null {
  const withoutIt = list.filter((emote) => bttvIdOf(emote) !== change.id);
  if (change.kind === 'remove') return withoutIt.length === list.length ? null : withoutIt;
  const taken = withoutIt.find((emote) => emote.name === change.code);
  if (taken && !bttvMayReplace(taken)) return withoutIt.length === list.length ? null : withoutIt;
  const current = list.find((emote) => bttvIdOf(emote) === change.id);
  if (current && current.name === change.code && withoutIt.length === list.length - 1) return null;
  return [
    ...withoutIt.filter((emote) => emote.name !== change.code),
    bttvEmote(change.id, change.code, current?.width ?? 28, current?.height ?? 28),
  ];
}

/** Whether two personal emote lists show the same thing. */
export function sameBttvEmotes(a: readonly SevenTVEmote[] | undefined, b: readonly SevenTVEmote[]): boolean {
  if (!a) return b.length === 0;
  return a.length === b.length && a.every((emote, index) => emote.name === b[index].name && emote.image === b[index].image);
}

/* BTTV's own answers can lag behind its feed, so changes are put on top of a
   list loaded within ten minutes of them. */
const CHANGES_KEPT_MS = 10 * 60_000;
const CHANGES_MAX = 50;

/** Each channel's latest emote changes, to put on top of a list loaded after them. */
export function createBttvChanges(now: () => number = Date.now) {
  const kept = new Map<string, { change: BttvEmoteChange; at: number }[]>();
  return {
    add(channel: string, change: BttvEmoteChange): void {
      const changes = kept.get(channel) ?? [];
      changes.push({ change, at: now() });
      kept.set(channel, changes.slice(-CHANGES_MAX));
    },
    apply(channel: string, emotes: SevenTVEmote[]): SevenTVEmote[] {
      const since = now() - CHANGES_KEPT_MS;
      let next = emotes;
      for (const { change, at } of kept.get(channel) ?? []) if (at >= since) next = applyBttvEmoteChange(next, change) ?? next;
      return next;
    },
  };
}

export type BttvChanges = ReturnType<typeof createBttvChanges>;
