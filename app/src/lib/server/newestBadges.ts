/*
 * Each badge service's newest badges, for the previews of "Badges you don't
 * have yet" on /badges: up to five a service, its newest animated badges
 * first, then its newest still ones when it has fewer than five that move.
 *
 * Each service's own list is read at most every six hours (a list that
 * fails is tried again after fifteen minutes), and the first bytes of up to
 * 32 of its newest pictures are read to see whether they move and when they
 * were uploaded; a picture that doesn't load is left out. Newest means: by
 * the date the list gives (Wydios) or the time in 7TV's ids, else by the
 * upload dates the pictures' host gives (when they differ, not one date for
 * every picture), else by the list's own order, last first (services add new
 * badges at the end). Badges only one person holds come after the others.
 *
 * Left out: test and custom badges, and badges a list marks unlisted or
 * switched off. Pictures are read only from each service's own hosts, over
 * https, without following redirects.
 * Previews (fixed subscriber tiers), Polita and EloWard (no public list) aren't
 * here: /badges keeps its own picks for them, and for any service missing here.
 */
import {
  CHATTERINO_PLUS_ROSTER_URL,
  chatterinoPlusAssignments,
  cyexBadgeTitle,
  readChatterinoPlus,
} from '../communityBadges';
import { BETTERINO_BADGES_URL, parseBetterinoBadges } from './betterinoBadges';
import { SEVENTV_V4_GQL } from '../cosmetics';
import { parseJilTVCatalog } from '../jiltvCosmeticsContract';
import { JILTV_CATALOG_URL } from './jiltvCosmetics';
import { isSafeRemoteMediaUrl } from '../remoteMediaUrl';
import {
  discardFixedProviderBody,
  FixedProviderUpstreamError,
  readBoundedFixedProviderJson,
  withFixedProviderTimeout,
} from './fixedProviderProxy';

export type NewestBadge = { title: string; url: string };

/** One badge from a service's list: `at` when the list dates it,
 *  `animated` when the list says, `holders` when it says who holds it. */
export type BadgeCandidate = { title: string; url: string; animated?: boolean; at?: number; holders?: number };

type Service = { hosts: readonly string[]; load: () => Promise<BadgeCandidate[]> };

export const NEWEST_BADGES_MAX = 5;
const PROBE_MAX = 32;
const HEAD_BYTES = 32 * 1024;
const LIST_MAX_BYTES = 8 * 1024 * 1024;
const LIST_TIMEOUT_MS = 10_000;
const PICTURE_TIMEOUT_MS = 6_000;
const REFRESH_MS = 6 * 60 * 60_000;
const RETRY_MS = 15 * 60_000;
const LISTS_AT_ONCE = 4;
const PICTURES_AT_ONCE = 6;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

/* ── Reading the lists ─────────────────────────────────────────────────── */

type Json = Record<string, unknown>;

function rec(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {};
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(rec) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** The first of these keys that holds text. */
function first(raw: Json, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(raw[key]);
    if (value) return value;
  }
  return '';
}

function count(value: unknown): number | undefined {
  return Array.isArray(value) ? value.length : undefined;
}

/** How many users hold each badge id, from a map of users to their badge
 *  ids (`{ id: [...] }`, or `{ id: { badges, unlocked } }`). */
function holdersByBadge(users: unknown): Map<string, number> {
  const holders = new Map<string, number>();
  for (const entry of Object.values(rec(users)).concat(Array.isArray(users) ? users : [])) {
    const value = rec(entry);
    const ids = Array.isArray(entry) ? entry : [...(Array.isArray(value.badges) ? value.badges : []), ...(Array.isArray(value.unlocked) ? value.unlocked : [])];
    for (const id of new Set(ids.map((item) => text(item) || text(rec(item).badgeName)))) {
      if (id) holders.set(id, (holders.get(id) ?? 0) + 1);
    }
  }
  return holders;
}

async function getJson(url: string, init: RequestInit = {}): Promise<unknown> {
  return withFixedProviderTimeout(LIST_TIMEOUT_MS, async (signal) => {
    const response = await fetch(url, {
      ...init,
      signal,
      redirect: 'error',
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...init.headers },
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new FixedProviderUpstreamError(`HTTP ${response.status}`);
    }
    return readBoundedFixedProviderJson(response, LIST_MAX_BYTES);
  });
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** When a ULID (7TV's ids) was made, in ms. */
function ulidTime(id: string): number | undefined {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(id)) return undefined;
  let time = 0;
  for (const char of id.slice(0, 10).toUpperCase()) time = time * 32 + CROCKFORD.indexOf(char);
  return time;
}

/** Lists shaped like Chatterino's: `{ badges: [{ tooltip, image1-3, users }] }`. */
function chatterinoLike(body: unknown): BadgeCandidate[] {
  return records(rec(body).badges).map((badge) => ({
    title: first(badge, 'tooltip', 'title'),
    url: first(badge, 'image2', 'image3', 'image1'),
    holders: count(badge.users),
  }));
}

/** Lists shaped like Moltorino's v2: `{ badges: [{ tooltip, images, listed }], users }`. */
function moltorinoLike(body: unknown): BadgeCandidate[] {
  const holders = holdersByBadge(rec(body).users);
  return records(rec(body).badges).filter((badge) => badge.listed !== false).map((badge) => ({
    title: first(badge, 'tooltip'),
    url: first(rec(badge.images), '2x', '1x'),
    ...(typeof badge.animated === 'boolean' ? { animated: badge.animated } : {}),
    holders: holders.get(text(badge.id)) ?? 0,
  }));
}

/** UChat's and YAUTC's shared list, one of its two parts. */
async function unii(part: 'UChat' | 'YAUTC'): Promise<BadgeCandidate[]> {
  return records(rec(await getJson('https://unii.molto.lol/badges'))[part]).map((badge) => {
    const images = rec(badge.imgs);
    const moving = first(rec(images.animated), '2x', '1x');
    return {
      title: first(badge, 'title'),
      url: moving || first(rec(images.static), '2x', '1x'),
      ...(moving ? { animated: true } : {}),
      holders: count(badge.users),
    };
  });
}

const SERVICES: Readonly<Record<string, Service>> = {
  '7overlay': {
    hosts: ['7overlay.com'],
    load: async () => records(rec(await getJson('https://7overlay.com/api/public/badges/all')).badges)
      .filter((badge) => badge.enabled !== false)
      .map((badge) => ({
        title: first(badge, 'display_name', 'name'),
        url: first(rec(badge.images), 'webp', 'png').replace(/([?&]size=)\d+/, '$164'),
        holders: count(badge.users),
      })),
  },
  '7tv': {
    hosts: ['cdn.7tv.app'],
    load: async () => {
      const body = await getJson(SEVENTV_V4_GQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ badges { badges { id name images { url mime frameCount scale } } } }' }),
      });
      return records(rec(rec(rec(body).data).badges).badges).map((badge) => {
        const images = records(badge.images).filter((image) => image.scale === 2 && image.mime === 'image/webp');
        const moving = images.find((image) => Number(image.frameCount) > 1);
        return { title: first(badge, 'name'), url: text((moving ?? images[0])?.url), animated: Boolean(moving), at: ulidTime(text(badge.id)) };
      });
    },
  },
  badgehq: {
    hosts: ['www.badgehq.xyz', 'badgehq.jessekettle.xyz'],
    load: async () => moltorinoLike(await getJson('https://www.badgehq.xyz/api/v1/badges')),
  },
  bluzyrino: {
    hosts: ['bluzyrino-badge-registry.blu901-55.workers.dev'],
    load: async () => {
      const body = rec(await getJson('https://bluzyrino-badge-registry.blu901-55.workers.dev/v1/badges'));
      const holders = new Map(records(body.badges).map((badge) => [text(badge.id), count(badge.users) ?? 0]));
      return records(body.catalog).map((badge) => ({
        title: first(badge, 'tooltip'),
        url: first(badge, 'image_url_2x', 'image_url_1x'),
        holders: holders.get(text(badge.id)) ?? 0,
      }));
    },
  },
  bttv: {
    hosts: ['cdn.betterttv.net'],
    load: async () => {
      const bySvg = new Map<string, BadgeCandidate>();
      for (const user of records(await getJson('https://api.betterttv.net/3/cached/badges/twitch'))) {
        const badge = rec(user.badge);
        const url = first(badge, 'svg');
        const known = bySvg.get(url);
        if (known) known.holders = (known.holders ?? 0) + 1;
        else if (url) bySvg.set(url, { title: first(badge, 'description'), url, holders: 1 });
      }
      return [...bySvg.values()];
    },
  },
  chatlee: {
    hosts: ['api.chatlee.lol'],
    load: async () => chatterinoLike(await getJson('https://api.chatlee.lol/api/chatlee/badges/chatterino')),
  },
  chatsen: {
    hosts: ['raw.githubusercontent.com'],
    load: async () => {
      const body = rec(await getJson('https://raw.githubusercontent.com/chatsen/resources/master/assets/data.json'));
      const holders = holdersByBadge(body.users);
      return records(body.badges).map((badge) => ({
        title: first(badge, 'title', 'name'),
        url: first(badge, 'image'),
        holders: holders.get(text(badge.name)) ?? 0,
      }));
    },
  },
  chatterino: {
    hosts: ['fourtf.com'],
    load: async () => chatterinoLike(await getJson('https://api.chatterino.com/badges')),
  },
  chatty: {
    hosts: ['tduva.com'],
    load: async () => records(await getJson('https://tduva.com/res/badges'))
      .filter((badge) => badge.id === 'chatty')
      .map((badge) => ({
        title: first(badge, 'meta_title'),
        url: first(badge, 'image_url_2', 'image_url').replace(/^\/\//, 'https://'),
        holders: count(badge.usernames) ?? count(badge.userids),
      })),
  },
  dankchat: {
    hosts: ['api.dank.chat', 'flxrs.com'],
    load: async () => records(await getJson('https://flxrs.com/api/badges'))
      .map((badge) => ({ title: first(badge, 'type'), url: first(badge, 'url'), holders: count(badge.users) })),
  },
  enhancer: {
    hosts: ['cdn.enhancer.at'],
    load: async () => {
      const body = rec(await getJson('https://api.enhancer.at/v1/channel/twitch/global/aggregate'));
      const holders = holdersByBadge(records(body.accounts).map((account) => account.badgesIds));
      return records(body.badges).map((badge) => ({
        title: first(badge, 'name'),
        url: first(rec(badge.sources), '36x36', '18x18'),
        holders: holders.get(text(badge.badgeId)) ?? 0,
      }));
    },
  },
  ffz: {
    hosts: ['cdn.frankerfacez.com'],
    load: async () => {
      const body = rec(await getJson('https://api.frankerfacez.com/v1/badges'));
      const users = rec(body.users);
      return records(body.badges).map((badge) => ({
        title: first(badge, 'title'),
        url: first(rec(badge.urls), '2', '1'),
        holders: count(users[String(badge.id)]),
      }));
    },
  },
  ffzap: {
    hosts: ['api.ffzap.com'],
    /* One badge in each supporter's own colour: one picture per colour. */
    load: async () => {
      const byColor = new Map<string, BadgeCandidate>();
      for (const supporter of records(await getJson('https://api.ffzap.com/v1/supporters'))) {
        const id = String(supporter.id ?? '');
        const color = supporter.badge_is_colored ? text(supporter.badge_color).toLowerCase() : 'default';
        if (!/^\d{1,20}$/.test(id) || !color) continue;
        byColor.delete(color);
        byColor.set(color, { title: 'FFZ:AP Supporter', url: `https://api.ffzap.com/v1/user/badge/${id}/2` });
      }
      return [...byColor.values()];
    },
  },
  folhinha: {
    hosts: ['folhinhabot.com'],
    load: async () => Object.entries(rec(rec(await getJson('https://api.folhinhabot.com/plus')).badges))
      .map(([id, images]) => ({ title: `Folhinha+ ${id}`, url: first(rec(images), '2', '1') })),
  },
  homies: {
    hosts: ['itzalex.github.io'],
    load: async () => {
      const lists = await Promise.allSettled([getJson('https://itzalex.github.io/badges'), getJson('https://itzalex.github.io/badges2')]);
      if (lists.every((list) => list.status === 'rejected')) throw new FixedProviderUpstreamError('no Homies list');
      return lists.flatMap((list) => (list.status === 'fulfilled' ? chatterinoLike(list.value) : []));
    },
  },
  /* Its catalog (paints, badges, …) has no dates; its ids are ULIDs. */
  jiltv: {
    hosts: ['cdn.jiltv.app'],
    load: async () => [...(parseJilTVCatalog(await getJson(JILTV_CATALOG_URL))?.badges.values() ?? [])].map((badge) => ({
      title: /^jiltv\b/i.test(badge.name) ? badge.name : `JilTV ${badge.name}`,
      url: badge.url,
      at: ulidTime(badge.id),
    })),
  },
  jilchat: {
    hosts: ['api.jil.chat'],
    load: async () => records(await getJson('https://api.jil.chat/v1/badges'))
      .map((badge) => ({ title: first(badge, 'name'), url: first(badge, 'image_url'), holders: count(badge.users) })),
  },
  limerino: {
    hosts: ['api.limerino.com'],
    load: async () => records(rec(await getJson('https://api.limerino.com/v1/badges')).badges).map((badge) => {
      const data = rec(badge.data);
      const host = rec(data.host);
      const file = records(host.files).find((item) => item.name === '2x.webp');
      return {
        title: first(data, 'name', 'tooltip'),
        url: file && text(host.url) ? `https:${text(host.url).replace(/^https?:/, '')}/2x.webp` : '',
        ...(file ? { animated: Number(file.frame_count) > 1 } : {}),
      };
    }),
  },
  moddex: {
    hosts: ['moddex.tv'],
    load: async () => records(await getJson('https://api.moddex.tv/v1/chat-badges')).map((badge) => ({
      title: first(badge, 'name'),
      url: first(rec(badge.images), '2', '1'),
      ...(typeof badge.animated === 'boolean' ? { animated: badge.animated } : {}),
      holders: count(badge.users),
    })),
  },
  moltorino: {
    hosts: ['api.moltorino.com'],
    load: async () => moltorinoLike(await getJson('https://api.moltorino.com/v2/badges')),
  },
  pears: {
    hosts: ['pears.fyi'],
    load: async () => {
      const body = rec(await getJson('https://pears.fyi/api/badges/supporters'));
      const holders = holdersByBadge(body.show);
      return records(body.badges).map((badge) => ({
        title: first(badge, 'title'),
        url: first(badge, 'url'),
        holders: holders.get(text(badge.id)) ?? 0,
      }));
    },
  },
  polandbot: {
    hosts: ['devpoland.xyz'],
    load: async () => Object.entries(rec(await getJson('https://devpoland.xyz/api/roles')))
      .filter(([role]) => /^[a-z0-9_-]{1,40}$/i.test(role))
      .map(([role, users]) => ({ title: `PolandBOT ${role.replace(/_/g, ' ')}`, url: `https://devpoland.xyz/badges/4x/${role}.avif`, holders: count(users) })),
  },
  satorino: {
    hosts: ['satorino.satos.cc'],
    load: async () => {
      const body = rec(await getJson('https://satorino.satos.cc/api/badges/v2'));
      const holders = holdersByBadge(body.users);
      /* `custom-<name>` badges are each made for someone. */
      return Object.entries(rec(body.badges)).filter(([id]) => !id.startsWith('custom-')).map(([id, badge]) => ({
        title: first(rec(badge), 'pickerName', 'name'),
        url: first(rec(badge), 'image2x', 'image1x'),
        holders: holders.get(id) ?? 0,
      }));
    },
  },
  solrino: {
    hosts: ['solrino.solrino-badge-server.workers.dev'],
    load: async () => moltorinoLike(await getJson('https://solrino-badges.solrino-badge-server.workers.dev/v2/badges')),
  },
  streamnook: {
    hosts: ['cdn.streamnook.app', 'streamnook.app'],
    load: async () => records(rec(await getJson('https://streamnook.app/api/v1/cosmetics/badges/users')).badges).map((badge) => ({
      title: first(badge, 'name'),
      url: first(badge, 'image_url_2', 'image_url'),
      ...(typeof badge.animated === 'boolean' ? { animated: badge.animated } : {}),
      holders: typeof badge.count === 'number' ? badge.count : undefined,
    })),
  },
  turteg: {
    hosts: ['i.xslash.ovh'],
    load: async () => records(rec(await getJson('https://turteg-api.xslash.ovh/v1/ffz/badges')).badges)
      .map((badge) => ({ title: first(badge, 'title'), url: first(rec(badge.urls), '2', '1'), holders: count(badge.users) })),
  },
  twir: {
    hosts: ['s3.twir.app'],
    load: async () => records(await getJson('https://twir.app/api/v1/public/badges'))
      .map((badge) => ({ title: first(badge, 'name'), url: first(badge, 'url'), holders: count(badge.users) })),
  },
  betterino: {
    hosts: ['cdn.ddrx.at'],
    load: async () => (parseBetterinoBadges(await getJson(BETTERINO_BADGES_URL)) ?? [])
      .map(({ title, url, users }) => ({ title, url, holders: users.length })),
  },
  chatterinoplus: {
    hosts: ['ws.chat.eblo.id', 'chat.eblo.id'],
    load: async () => {
      const roster = readChatterinoPlus(await getJson(CHATTERINO_PLUS_ROSTER_URL), null);
      return roster ? chatterinoPlusAssignments(roster).map(({ title, url, userIds }) => ({ title, url, holders: userIds.length })) : [];
    },
  },
  cyex: {
    hosts: ['api.cyex.app'],
    load: async () => {
      const [catalog, held] = await Promise.all([
        getJson('https://api.cyex.app/badges/v1/badges'),
        getJson('https://api.cyex.app/badges/v1/users'),
      ]);
      const holders = holdersByBadge(Object.values(rec(rec(held).users)).map((list) => records(list).map((badge) => first(badge, 'id'))));
      /* `custom` stands for the pictures subscribers bring themselves. */
      return records(rec(catalog).badges).filter((badge) => badge.id !== 'custom').map((badge) => ({
        title: cyexBadgeTitle(first(badge, 'title')),
        url: first(rec(badge.animatedUrls), '2x', '1x') || first(rec(badge.images), '2x', '1x'),
        ...(typeof badge.animated === 'boolean' ? { animated: badge.animated } : {}),
        holders: holders.get(first(badge, 'id')) ?? 0,
      }));
    },
  },
  uchat: { hosts: ['cdn.unii.dev'], load: () => unii('UChat') },
  yautc: { hosts: ['cdn.unii.dev'], load: () => unii('YAUTC') },
  wydios: {
    hosts: ['api.wydios.de', 'cdn.wydios.de'],
    load: async () => records(rec(rec(await getJson('https://api.wydios.de/badges')).data).badges).map((badge) => {
      const at = Date.parse(text(badge.created_at));
      const holders = rec(badge.stats).total_users;
      return {
        title: first(badge, 'name'),
        url: first(rec(badge.urls), '36', '18'),
        ...(Number.isFinite(at) ? { at } : {}),
        ...(typeof holders === 'number' ? { holders } : {}),
      };
    }),
  },
};

export const NEWEST_BADGE_SERVICES: readonly string[] = Object.keys(SERVICES);

/* ── Reading the pictures ──────────────────────────────────────────────── */

function has(bytes: Buffer, ascii: string, from = 0): number {
  return bytes.indexOf(ascii, from, 'latin1');
}

/** Whether a picture moves, from its first bytes (GIF, WebP, PNG, AVIF,
 *  SVG, JPEG), or null when they aren't a picture. */
export function pictureKind(bytes: Buffer): 'animated' | 'still' | null {
  const head = bytes.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF8')) {
    let frames = 0;
    for (let at = has(bytes, '\x21\xf9\x04'); at >= 0 && frames < 2; at = has(bytes, '\x21\xf9\x04', at + 3)) frames += 1;
    return has(bytes, 'NETSCAPE2.0') >= 0 || frames > 1 ? 'animated' : 'still';
  }
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') {
    return bytes.subarray(12, 16).toString('latin1') === 'VP8X' && ((bytes[20] ?? 0) & 0x02) ? 'animated' : 'still';
  }
  if (head.startsWith('\x89PNG')) {
    const animation = has(bytes, 'acTL');
    const data = has(bytes, 'IDAT');
    return animation >= 0 && (data < 0 || animation < data) ? 'animated' : 'still';
  }
  if (head.slice(4, 8) === 'ftyp') {
    const brands = bytes.subarray(8, Math.min(bytes.length, bytes.readUInt32BE(0))).toString('latin1');
    if (brands.includes('avis')) return 'animated';
    return /avif|mif1|heic/.test(brands) ? 'still' : null;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'still';
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(bytes.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, ''))
    ? 'still'
    : null;
}

/** The first bytes of a response; the rest is not read. */
async function readHead(response: Response): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (total < HEAD_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).subarray(0, HEAD_BYTES);
}

type Probe = { animated: boolean; at?: number };

async function probe(url: string): Promise<Probe | null> {
  try {
    return await withFixedProviderTimeout(PICTURE_TIMEOUT_MS, async (signal) => {
      const response = await fetch(url, {
        signal,
        redirect: 'error',
        headers: { Accept: 'image/*', Range: `bytes=0-${HEAD_BYTES - 1}`, 'User-Agent': USER_AGENT },
      });
      if (response.status !== 200 && response.status !== 206) {
        await discardFixedProviderBody(response);
        return null;
      }
      const kind = pictureKind(await readHead(response));
      if (!kind) return null;
      const modified = Date.parse(response.headers.get('last-modified') ?? '');
      return { animated: kind === 'animated', ...(Number.isFinite(modified) ? { at: modified } : {}) };
    });
  } catch {
    return null;
  }
}

/** Runs `work` on each item, at most `limit` at a time, in order. */
async function eachLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/* Pictures across every service share one limit. */
let picturesRunning = 0;
const pictureQueue: (() => void)[] = [];

async function probeLimited(url: string): Promise<Probe | null> {
  if (picturesRunning >= PICTURES_AT_ONCE) await new Promise<void>((resolve) => pictureQueue.push(resolve));
  picturesRunning += 1;
  try {
    return await probe(url);
  } finally {
    picturesRunning -= 1;
    pictureQueue.shift()?.();
  }
}

/* ── Choosing ──────────────────────────────────────────────────────────── */

function allowed(url: string, hosts: readonly string[]): boolean {
  if (!url.startsWith('https://') || !isSafeRemoteMediaUrl(url)) return false;
  try {
    return hosts.includes(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

type Checked = BadgeCandidate & { index: number };

/** Newest first: by date when every badge has one, else last listed first. */
function newestFirst<T extends Checked>(badges: readonly T[]): T[] {
  const dated = badges.length > 0 && badges.every((badge) => badge.at !== undefined);
  return [...badges].sort((a, b) => (dated ? b.at! - a.at! : 0) || b.index - a.index);
}

/** The badges worth showing from a list, newest first, before any picture
 *  is read: on the service's hosts, not a test or custom badge, each picture
 *  once. */
export function previewCandidates(list: readonly BadgeCandidate[], hosts: readonly string[]): Checked[] {
  const byUrl = new Map<string, Checked>();
  list.forEach((badge, index) => {
    const title = badge.title.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!title || /\b(?:test|custom)\b/i.test(title) || !allowed(badge.url, hosts)) return;
    byUrl.set(badge.url, { ...badge, title, index });
  });
  return newestFirst([...byUrl.values()]);
}

/** Its place in the choice: animated before still, and a badge only one
 *  person holds after the others. Unknown (not read yet) goes between. */
function rank(badge: BadgeCandidate): number {
  return (badge.holders === 1 ? 3 : 0) + (badge.animated === true ? 0 : badge.animated === undefined ? 1 : 2);
}

function byRank<T extends Checked>(badges: readonly T[]): T[] {
  return newestFirst(badges).sort((a, b) => rank(a) - rank(b));
}

/** Up to five, newest animated first, then newest still. */
export function chooseNewest(badges: readonly Checked[]): NewestBadge[] {
  return byRank(badges)
    .slice(0, NEWEST_BADGES_MAX)
    .map(({ title, url }) => ({ title, url }));
}

/** One service's newest badges, read now. */
export async function loadNewestBadges(key: string): Promise<NewestBadge[]> {
  const service = SERVICES[key];
  if (!service) return [];
  /* Badges a list says move are read first, those it says are still last. */
  const candidates = byRank(previewCandidates(await service.load(), service.hosts)).slice(0, PROBE_MAX);
  const listDated = candidates.every((badge) => badge.at !== undefined);
  const probes = await Promise.all(candidates.map((badge) => probeLimited(badge.url)));
  const checked: Checked[] = candidates.flatMap((badge, index) => {
    const found = probes[index];
    return found ? [{ ...badge, animated: badge.animated ?? found.animated, at: badge.at ?? found.at }] : [];
  });
  /* One upload date for (nearly) every picture is when the site was put up,
     not when its badges were: the list's order says more then. */
  if (!listDated && new Set(checked.map((badge) => badge.at)).size * 2 < checked.length) {
    for (const badge of checked) delete badge.at;
  }
  return chooseNewest(checked);
}

/* ── The cache ─────────────────────────────────────────────────────────── */

const found = new Map<string, NewestBadge[]>();
const dueAt = new Map<string, number>();
let refreshing: Promise<void> | null = null;

async function refresh(): Promise<void> {
  const now = Date.now();
  const due = NEWEST_BADGE_SERVICES.filter((key) => (dueAt.get(key) ?? 0) <= now);
  await eachLimited(due, LISTS_AT_ONCE, async (key) => {
    try {
      const badges = await loadNewestBadges(key);
      if (badges.length) found.set(key, badges);
      else found.delete(key);
      dueAt.set(key, Date.now() + REFRESH_MS);
    } catch {
      /* The last good badges stay until the list answers again. */
      dueAt.set(key, Date.now() + RETRY_MS);
    }
  });
}

/**
 * Every service's newest badges as last read, and whether every service has
 * been read. Starts reading the lists that are due, in the background.
 */
export function newestBadges(): { services: Record<string, NewestBadge[]>; complete: boolean } {
  const now = Date.now();
  if (!refreshing && NEWEST_BADGE_SERVICES.some((key) => (dueAt.get(key) ?? 0) <= now)) {
    refreshing = refresh().finally(() => {
      refreshing = null;
    });
  }
  return {
    services: Object.fromEntries(found),
    complete: !refreshing && NEWEST_BADGE_SERVICES.every((key) => dueAt.has(key)),
  };
}

/** For tests: waits for a running refresh. */
export async function settleNewestBadgesForTests(): Promise<void> {
  await refreshing;
}

export function resetNewestBadgesForTests(): void {
  found.clear();
  dueAt.clear();
  refreshing = null;
}
