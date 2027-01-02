import type { SevenTVBadge, SevenTVPaint, Entitlements } from './kick';
import {
  cosmeticName,
  parseCosmeticBadge,
  parseSevenTVBadge,
  parseSevenTVPaint,
  validateCosmeticAssetUrl,
} from './cosmeticMetadata';
import { BoundedMap, CHATTER_MEMORY_LIMIT } from './boundedCollections';
import type { SevenTVPlatform } from './sevenTVPlatforms';

export const SEVENTV_V4_GQL = 'https://api.7tv.app/v4/gql';

/*
 * 7TV rejects any v4 query whose complexity exceeds 400 with
 * `{ data: null, errors: [{ message: 'Query is too complex.' }] }` (HTTP 200).
 * One userByConnection with SEVENTV_V4_STYLE_FIELDS costs 40, so 9 users is the
 * hard ceiling (measured 2026-11-14). Stay one below it for headroom.
 */
export const SEVENTV_V4_MAX_USERS_PER_QUERY = 8;
/** Users the live fetcher drains per flush, sent as parallel capped queries. */
export const SEVENTV_V4_USERS_PER_FLUSH = 40;

export const SEVENTV_V4_STYLE_FIELDS = sevenTVV4StyleFields(false);

/** The same fields plus each paint's and badge's name, for the generator's
 * preview, whose hover hint names them (measured 2026-11-22: 8 and 9 users
 * per query still pass 7TV's complexity limit). */
export const SEVENTV_V4_PREVIEW_STYLE_FIELDS = sevenTVV4StyleFields(true);

function sevenTVV4StyleFields(names: boolean): string {
  const name = names ? '\n      name' : '';
  return `
  style {
    activePaint {
      id${name}
      data {
        layers {
          opacity
          ty {
            __typename
            ... on PaintLayerTypeSingleColor {
              color { hex }
            }
            ... on PaintLayerTypeLinearGradient {
              angle
              repeating
              stops { at color { hex } }
            }
            ... on PaintLayerTypeRadialGradient {
              repeating
              shape
              stops { at color { hex } }
            }
            ... on PaintLayerTypeImage {
              images { url mime scale frameCount }
            }
          }
        }
        shadows {
          color { hex }
          offsetX
          offsetY
          blur
        }
      }
    }
    activeBadge {
      id${name}
      images { url mime scale frameCount }
    }
  }
`;
}

export interface CosmeticsStores {
  paints: SevenTVPaint[];
  badges: SevenTVBadge[];
  entitlements: Entitlements;
}

/** How long a new chatter's lookups wait to be grouped into one request. */
export const COSMETICS_FLUSH_DELAY_MS = 100;

/**
 * 7TV's live events name a changed paint or badge only when the chatter's own
 * 7TV tells the channel, and never one taken off. So a chatter who goes on
 * writing is asked about again, at most this often: only which ones they wear,
 * for everyone due at once, and the whole look when that changed.
 */
export const COSMETICS_RECHECK_MS = 15_000;
const COSMETICS_RECHECK_TICK_MS = 1_000;
/** Far below 7TV's complexity limit (60 pass, measured 2026-12-27). */
const SEVENTV_V4_MAX_USERS_PER_RECHECK = 50;
const SEVENTV_V4_WORN_FIELDS = 'style { activePaint { id } activeBadge { id } }';

type Chatter = { platform: SevenTVPlatform; senderId: string };

/** 7TV's names for the chats, where they differ. */
const SEVENTV_V4_PLATFORM: Partial<Record<SevenTVPlatform, string>> = { youtube: 'GOOGLE' };

/** A chatter's Twitch account, linked at 7TV. */
export type LinkedTwitchAccount = { id: string; login: string };

/** Asked for chatters outside Twitch, whose paints elsewhere go by that account. */
const SEVENTV_V4_LINK_FIELDS = 'connections { platform platformId platformUsername }';

function linkedTwitchAccount(connections: unknown): LinkedTwitchAccount | null {
  if (!Array.isArray(connections)) return null;
  const twitch = connections.filter(isRecord).find((connection) => connection.platform === 'TWITCH');
  const id = typeof twitch?.platformId === 'string' ? twitch.platformId : '';
  const login = typeof twitch?.platformUsername === 'string' ? twitch.platformUsername.toLowerCase() : '';
  return /^\d{1,20}$/.test(id) && /^[a-z0-9_]{1,25}$/.test(login) ? { id, login } : null;
}

export interface CosmeticsFetcher {
  /** The chatter wrote: looks them up, or later checks for a changed look. */
  want(platform: SevenTVPlatform, senderId: string): void;
  /** True while this chatter's first lookup has not answered yet. */
  isPending(platform: string, senderId: string | undefined): boolean;
  stop(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Which paint and badge a 7TV answer says someone wears, as one string. */
function wornLook(style: Record<string, unknown>): string {
  return [style.activePaint ?? style.paint, style.activeBadge ?? style.badge]
    .map((item) => (isRecord(item) && typeof item.id === 'string' ? item.id : ''))
    .join('|');
}

function colorHexToUint32(value: unknown): number | null {
  const record = isRecord(value) ? value : null;
  const hex = typeof record?.hex === 'string' ? record.hex : '';
  if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(hex)) return null;
  return Number.parseInt(hex.slice(1) + (hex.length === 7 ? 'ff' : ''), 16);
}

function applyOpacity(color: number, opacity: number): number {
  const alpha = color & 0xff;
  const nextAlpha = Math.max(0, Math.min(255, Math.round(alpha * opacity)));
  return (((color & 0xffffff00) | nextAlpha) >>> 0);
}

function numeric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function chooseV4Image(value: unknown, preferredScale: number): string | null {
  if (!Array.isArray(value)) return null;
  const candidates = value
    .filter(isRecord)
    .map((image) => ({
      url: validateCosmeticAssetUrl(image.url, '7tv'),
      scale: numeric(image.scale) ?? 0,
      animated: (numeric(image.frameCount) ?? 0) > 1,
    }))
    .filter((image): image is { url: string; scale: number; animated: boolean } => Boolean(image.url));

  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const aPreferred = a.scale === preferredScale ? 1 : 0;
    const bPreferred = b.scale === preferredScale ? 1 : 0;
    if (aPreferred !== bPreferred) return bPreferred - aPreferred;
    if (a.animated !== b.animated) return Number(b.animated) - Number(a.animated);
    return b.scale - a.scale;
  });
  return candidates[0]!.url;
}

/**
 * Convert the current 7TV v4 paint payload into the renderer's bounded legacy
 * paint model. The renderer currently consumes one background paint, so when a
 * v4 paint has multiple visual layers we use the topmost supported non-empty
 * layer while preserving the paint's complete shadow stack.
 */
export function parseSevenTVV4Paint(value: unknown): SevenTVPaint | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  const paint = parseSevenTVV4PaintLayers({ ...value, id: value.id });
  const name = cosmeticName(value.name);
  return paint && name ? { ...paint, name } : paint;
}

function parseSevenTVV4PaintLayers(value: Record<string, unknown> & { id: string }): SevenTVPaint | null {
  const data = isRecord(value.data) ? value.data : null;
  const layers = Array.isArray(data?.layers) ? data.layers : [];

  const rawShadows = Array.isArray(data?.shadows) ? data.shadows : [];
  const shadows = rawShadows.map((shadow) => {
    if (!isRecord(shadow)) return null;
    const color = colorHexToUint32(shadow.color);
    const x = numeric(shadow.offsetX);
    const y = numeric(shadow.offsetY);
    const radius = numeric(shadow.blur);
    if (color === null || x === null || y === null || radius === null) return null;
    return { color, x_offset: x, y_offset: y, radius };
  }).filter((shadow): shadow is NonNullable<typeof shadow> => shadow !== null);

  for (let index = layers.length - 1; index >= 0; index -= 1) {
    const layer = isRecord(layers[index]) ? layers[index] : null;
    const ty = isRecord(layer?.ty) ? layer.ty : null;
    const typename = typeof ty?.__typename === 'string' ? ty.__typename : '';
    const opacityRaw = numeric(layer?.opacity);
    const opacity = opacityRaw === null ? 1 : Math.max(0, Math.min(1, opacityRaw));
    if (!ty || opacity <= 0) continue;

    if (typename === 'PaintLayerTypeSingleColor') {
      const color = colorHexToUint32(ty.color);
      if (color === null) continue;
      const withOpacity = applyOpacity(color, opacity);
      return parseSevenTVPaint({
        id: value.id,
        function: 'LINEAR_GRADIENT',
        angle: 0,
        repeat: false,
        stops: [
          { color: withOpacity, at: 0 },
          { color: withOpacity, at: 1 },
        ],
        shadows,
      });
    }

    if (typename === 'PaintLayerTypeLinearGradient') {
      const stops = Array.isArray(ty.stops)
        ? ty.stops.map((stop: unknown) => {
            if (!isRecord(stop)) return null;
            const color = colorHexToUint32(stop.color);
            const at = numeric(stop.at);
            if (color === null || at === null) return null;
            return { color: applyOpacity(color, opacity), at };
          }).filter((stop: { color: number; at: number } | null): stop is { color: number; at: number } => stop !== null)
        : [];
      return parseSevenTVPaint({
        id: value.id,
        function: 'LINEAR_GRADIENT',
        angle: numeric(ty.angle) ?? 0,
        repeat: ty.repeating === true,
        stops,
        shadows,
      });
    }

    if (typename === 'PaintLayerTypeRadialGradient') {
      const stops = Array.isArray(ty.stops)
        ? ty.stops.map((stop: unknown) => {
            if (!isRecord(stop)) return null;
            const color = colorHexToUint32(stop.color);
            const at = numeric(stop.at);
            if (color === null || at === null) return null;
            return { color: applyOpacity(color, opacity), at };
          }).filter((stop: { color: number; at: number } | null): stop is { color: number; at: number } => stop !== null)
        : [];
      return parseSevenTVPaint({
        id: value.id,
        function: 'RADIAL_GRADIENT',
        repeat: ty.repeating === true,
        shape: typeof ty.shape === 'string' ? ty.shape : undefined,
        stops,
        shadows,
      });
    }

    if (typename === 'PaintLayerTypeImage') {
      const imageUrl = chooseV4Image(ty.images, 1);
      if (!imageUrl) continue;
      return parseSevenTVPaint({
        id: value.id,
        function: 'URL',
        image_url: imageUrl,
        repeat: false,
        shadows,
      });
    }
  }

  return null;
}

export function parseSevenTVV4Badge(value: unknown): SevenTVBadge | null {
  if (!isRecord(value)) return null;
  const image = chooseV4Image(value.images, 3);
  return parseCosmeticBadge({ id: value.id, image, name: value.name }, '7tv');
}

/**
 * Merge one cosmetics batch with the existing catalog while preserving the
 * previous "remove then append" semantics.
 */
function mergeBatchToEnd<T extends { id: string }>(existing: T[], updates: Map<string, T>): T[] {
  if (!updates.size) return existing;
  return [
    ...existing.filter((item) => !updates.has(item.id)),
    ...updates.values(),
  ];
}

export function createCosmeticsFetcher(
  stores: CosmeticsStores,
  onApplied: (keys: string[]) => void,
  /** Who a chatter outside Twitch is on Twitch (keyed as in the stores). */
  onLinked?: (key: string, account: LinkedTwitchAccount) => void,
  /** Whether looks are shown, so a changed one is worth asking for. */
  recheckLooks = true,
): CosmeticsFetcher {
  /* When each chatter was last asked for, what they wore, and what was stored
     for it (7TV's events store their own); bounded, so a chatter forgotten on a
     very long stream is simply new when they next speak. */
  const seen = new BoundedMap<string, { at: number; look?: string; stored?: Entitlements[string] }>(CHATTER_MEMORY_LIMIT);
  /* Chatters who wrote since they were last asked for. */
  const again = new Map<string, Chatter>();
  let recheckTimer: ReturnType<typeof setTimeout> | null = null;
  /* Wanted but not answered yet (queued or in flight). */
  const pending = new Set<string>();
  const queue: Chatter[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const activeControllers = new Set<AbortController>();

  async function flush() {
    timer = null;
    if (stopped || !queue.length) return;
    const drained = queue.splice(0, SEVENTV_V4_USERS_PER_FLUSH);
    if (queue.length) schedule();

    await Promise.all(batches(drained, SEVENTV_V4_MAX_USERS_PER_QUERY).map((batch) => flushBatch(batch)));
  }

  /** X and YouTube are asked for apart: one name 7TV refuses fails its whole
   *  query, and must not cost Kick and Twitch chatters theirs. */
  function batches(chatters: Chatter[], size: number): Chatter[][] {
    const chunks: Chatter[][] = [];
    const apart = (platform: SevenTVPlatform) => (platform === 'x' || platform === 'youtube' ? platform : '');
    for (const kind of ['', 'x', 'youtube']) {
      const group = chatters.filter(({ platform }) => apart(platform) === kind);
      for (let start = 0; start < group.length; start += size) chunks.push(group.slice(start, start + size));
    }
    return chunks;
  }

  async function flushBatch(batch: Chatter[]) {
    try {
      await lookupBatch(batch);
    } finally {
      for (const entry of batch) pending.delete(`${entry.platform}:${entry.senderId}`);
    }
  }

  /** 7TV's answer for a batch (`u0`, `u1`, …), or null when there is none. */
  async function ask(batch: Chatter[], fields: (chatter: Chatter) => string): Promise<Record<string, unknown> | null> {
    const parts = batch.map((entry, index) =>
      `u${index}: userByConnection(platform: ${SEVENTV_V4_PLATFORM[entry.platform] ?? entry.platform.toUpperCase()}, platformId: ${JSON.stringify(entry.senderId)}) { ${fields(entry)} }`
    );
    const controller = new AbortController();
    activeControllers.add(controller);
    try {
      const response = await fetch(SEVENTV_V4_GQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: `query { users { ${parts.join(' ')} } }` }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('request failed');
      const body: unknown = await response.json();
      const root = isRecord(body) ? body.data : null;
      if (stopped || !isRecord(root)) return null;
      return isRecord(root.users) ? root.users : root;
    } catch {
      return null;
    } finally {
      activeControllers.delete(controller);
    }
  }

  /** Whether the chatters who went on writing still wear what they did. */
  async function recheckBatch(batch: Chatter[]) {
    const now = Date.now();
    for (const { platform, senderId } of batch) {
      seen.set(`${platform}:${senderId}`, { ...seen.get(`${platform}:${senderId}`), at: now });
    }
    const result = await ask(batch, () => SEVENTV_V4_WORN_FIELDS);
    if (!result) return;
    const changed = batch.filter(({ platform, senderId }, index) => {
      const user = result[`u${index}`];
      const key = `${platform}:${senderId}`;
      const known = seen.get(key);
      return isRecord(user) && isRecord(user.style)
        && (wornLook(user.style) !== (known?.look ?? '|') || stores.entitlements[key] !== known?.stored);
    });
    await Promise.all(batches(changed, SEVENTV_V4_MAX_USERS_PER_QUERY).map((group) => lookupBatch(group)));
  }

  function recheck() {
    recheckTimer = null;
    const now = Date.now();
    const due: Chatter[] = [];
    for (const [key, chatter] of again) {
      const asked = seen.get(key);
      if (asked && now - asked.at < COSMETICS_RECHECK_MS) continue;
      again.delete(key);
      if (asked) due.push(chatter);
    }
    scheduleRecheck();
    for (const batch of batches(due, SEVENTV_V4_MAX_USERS_PER_RECHECK)) void recheckBatch(batch);
  }

  async function lookupBatch(batch: Chatter[]) {
    if (stopped) return;
    const result = await ask(batch, ({ platform }) =>
      `${SEVENTV_V4_STYLE_FIELDS}${platform === 'twitch' ? '' : ` ${SEVENTV_V4_LINK_FIELDS}`}`);
    if (!result) {
      for (const entry of batch) seen.delete(`${entry.platform}:${entry.senderId}`);
      return;
    }

    const applied: string[] = [];
    const paintUpdates = new Map<string, SevenTVPaint>();
    const badgeUpdates = new Map<string, SevenTVBadge>();

    batch.forEach((entry, index) => {
      const user = result[`u${index}`];
      const twitch = entry.platform !== 'twitch' && isRecord(user) ? linkedTwitchAccount(user.connections) : null;
      if (twitch) onLinked?.(`${entry.platform}:${entry.senderId}`, twitch);
      const style = isRecord(user) && isRecord(user.style) ? user.style : null;
      if (!style) return;

      const key = `${entry.platform}:${entry.senderId}`;
      const before = stores.entitlements[key];
      const ent: { badge?: string; paint?: string } = {};

      const mappedPaint = parseSevenTVV4Paint(style.activePaint)
        ?? parseSevenTVPaint(style.paint);
      if (mappedPaint) {
        paintUpdates.delete(mappedPaint.id);
        paintUpdates.set(mappedPaint.id, mappedPaint);
        ent.paint = mappedPaint.id;
      }

      const mappedBadge = parseSevenTVV4Badge(style.activeBadge)
        ?? parseSevenTVBadge(style.badge);
      if (mappedBadge) {
        badgeUpdates.delete(mappedBadge.id);
        badgeUpdates.set(mappedBadge.id, mappedBadge);
        ent.badge = mappedBadge.id;
      }

      /* One they took off goes. */
      if (ent.paint || ent.badge || before?.paint || before?.badge) {
        stores.entitlements[key] = ent;
        applied.push(key);
      }
      seen.set(key, { at: seen.get(key)?.at ?? Date.now(), look: wornLook(style), stored: stores.entitlements[key] });
    });

    if (paintUpdates.size) stores.paints = mergeBatchToEnd(stores.paints, paintUpdates);
    if (badgeUpdates.size) stores.badges = mergeBatchToEnd(stores.badges, badgeUpdates);
    if (applied.length) onApplied(applied);
  }

  function schedule() {
    if (!timer) timer = setTimeout(flush, COSMETICS_FLUSH_DELAY_MS);
  }

  function scheduleRecheck() {
    if (again.size && !recheckTimer) recheckTimer = setTimeout(recheck, COSMETICS_RECHECK_TICK_MS);
  }

  return {
    want(platform, senderId) {
      if (stopped || !senderId) return;
      const key = `${platform}:${senderId}`;
      if (seen.has(key)) {
        if (recheckLooks && !pending.has(key)) again.set(key, { platform, senderId });
        scheduleRecheck();
        return;
      }
      seen.set(key, { at: Date.now() });
      pending.add(key);
      queue.push({ platform, senderId });
      schedule();
    },
    isPending(platform, senderId) {
      return Boolean(senderId) && pending.has(`${platform}:${senderId}`);
    },
    stop() {
      stopped = true;
      queue.length = 0;
      pending.clear();
      if (timer) clearTimeout(timer);
      timer = null;
      again.clear();
      if (recheckTimer) clearTimeout(recheckTimer);
      recheckTimer = null;
      for (const controller of activeControllers) controller.abort();
      activeControllers.clear();
    },
  };
}
