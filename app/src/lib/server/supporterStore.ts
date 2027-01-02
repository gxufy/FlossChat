/*
 * Who has paid for the FlossChat supporter badge.
 *
 * A SQLite database (Node's built-in `node:sqlite`, no extra package). Every
 * change runs in one transaction, so a payment is either fully recorded or not
 * at all, and two requests for the same capture can never grant twice.
 *
 * Under `npm run dev` it defaults to .data/supporters.db next to where the
 * server runs (git-ignored). In production the location must be set explicitly
 * with GXUFY_SUPPORTER_STORE_PATH (outside the deploy folder); without it the
 * store is off and checkout refuses.
 *
 * Backups: once a day the database is copied (VACUUM INTO) to a `backups`
 * folder next to it, keeping the newest BACKUP_KEEP copies.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import {
  OVERLAY_REFRESH_PLATFORMS,
  type OverlayOwnerCommand,
  type OverlayRefreshTarget,
} from '../overlayRefreshWatcher';
import { facebookPageKey } from '../facebookPageName';
import { isPaintSource, type PaintSource } from '../paintChoice';
import { isExtraBadgeId } from '../extraBadges';
import { FOUNDER_EXTENSION, FOUNDER_MAX, nextFounderNumber, OWNER_FOUNDER_NUMBER, type Founder } from '../founders';
import { FOUNDER_LIMIT, isSupporterTierId, supporterTier, tierRank, type SupporterTierId } from '../supporterTiers';
import { isOwner } from './owner';

export type SupportRecipient = { id: string; login: string; displayName: string };

/** A badge the owner gave from Owner tools, with no payment. */
export type GivenBadge = SupportRecipient & { givenAt: string; tier: SupporterTierId };

/** Everything paid for one Twitch account (see SupporterStore.paidTotals). */
export type PaidTotal = { id: string; paidCents: number; reachedAt: string; login: string; displayName: string };

/** Only the amounts and dates needed to reconstruct WOO winners. */
export type WooPayment = { id: string; cents: number; paidAt: string; reversedAt: string | null };

/** A badge from extraBadges.ts the owner gave from Owner tools. */
export type GivenExtra = SupportRecipient & { givenAt: string; badge: string };

/** What giving a Founder, or a Founder another number, did: done, already a
    Founder (nothing to change), someone else has that number, no number left,
    or that account isn't a Founder. */
export type FounderResult =
  | { status: 'done' }
  | { status: 'already' }
  | { status: 'taken'; by: string }
  | { status: 'full' }
  | { status: 'none' };

/** self: bought for the signed-in account. gift: for a Twitch name. none: support only. */
export type SupportOrderKind = 'self' | 'gift' | 'none';

export type SupportOrderRecord = {
  orderId: string;
  reference: string;
  recipient: SupportRecipient | null;
  kind: SupportOrderKind;
  amountCents: number;
  /** The tier the buyer chose (support-page tier orders); absent for older orders. */
  tier?: SupporterTierId;
  status: 'created' | 'completed' | 'reversed';
  captureId?: string;
  createdAt: string;
  completedAt?: string;
  reversedAt?: string;
};

/** An order the server may ask PayPal about again (see paypalRecheck). */
export type PayPalRecheckCandidate = {
  orderId: string;
  status: 'created' | 'completed';
  captureId: string | null;
  completedAt: string | null;
  captureTriedAt: string | null;
  checkedAt: string | null;
};

export const BACKUP_KEEP = 14;
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LEGACY_JSON_NAME = 'supporters.json';

/* "Refresh one channel" requests are kept just long enough for every open
   overlay to see one (they ask about once a minute). */
export const OVERLAY_REFRESH_TARGET_TTL_MS = 10 * 60_000;
export const OVERLAY_REFRESH_TARGETS_MAX = 20;
/* Commands sent from Owner tools run on overlays that are open at the time, so
   they are kept only briefly. */
export const OVERLAY_OWNER_COMMAND_TTL_MS = 2 * 60_000;
export const OVERLAY_OWNER_COMMANDS_MAX = 20;

function liveOwnerCommands(raw: string, now: number): OverlayOwnerCommand[] {
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { id, platform, channel, text, at } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !id || typeof text !== 'string' || !text) return [];
    if (typeof platform !== 'string' || !(OVERLAY_REFRESH_PLATFORMS as readonly string[]).includes(platform)) return [];
    if (typeof channel !== 'string' || !channel) return [];
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= now - OVERLAY_OWNER_COMMAND_TTL_MS) return [];
    return [{ id, platform: platform as OverlayOwnerCommand['platform'], channel, text, at }];
  });
}

function liveRefreshTargets(raw: string, now: number): OverlayRefreshTarget[] {
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { platform, channel, at } = item as Record<string, unknown>;
    if (typeof platform !== 'string' || !(OVERLAY_REFRESH_PLATFORMS as readonly string[]).includes(platform)) return [];
    if (typeof channel !== 'string' || !channel) return [];
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= now - OVERLAY_REFRESH_TARGET_TTL_MS) return [];
    return [{ platform: platform as OverlayRefreshTarget['platform'], channel, at }];
  });
}

export function supporterStorePath(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.GXUFY_SUPPORTER_STORE_PATH?.trim();
  if (explicit) return path.resolve(explicit);
  if (env.NODE_ENV !== 'development') return null;
  return path.resolve(process.cwd(), '.data', 'supporters.db');
}

/* ------------------------------------------------------------------ */
/* SQLite plumbing                                                     */
/* ------------------------------------------------------------------ */

type Row = Record<string, unknown>;
type Statement = {
  run(...params: unknown[]): { changes: number | bigint };
  get(...params: unknown[]): Row | undefined;
  all(...params: unknown[]): Row[];
};
type Database = { exec(sql: string): void; prepare(sql: string): Statement; close(): void };

/** Which badge shows beside a chatter's name on FlossChat when they wear both
 *  a 7TV and a JilTV badge, picked on /badges (none: neither). */
export type StoredBadgePick = '7tv' | 'jiltv' | 'none';

/** A chatter's badge order and visibility as stored (badge kinds), and their
 *  badge pick (absent: the default, 7TV's, else JilTV's). */
export type StoredBadgeLayout = { order: string[]; hidden: string[]; badge?: StoredBadgePick };

function isBadgePick(value: unknown): value is StoredBadgePick {
  return value === '7tv' || value === 'jiltv' || value === 'none';
}

function parseStoredBadgeLayout(text: string): StoredBadgeLayout | null {
  try {
    const value = JSON.parse(text) as { o?: unknown; h?: unknown; b?: unknown };
    const list = (raw: unknown) => (Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : []);
    return { order: list(value.o), hidden: list(value.h), ...(isBadgePick(value.b) ? { badge: value.b } : {}) };
  } catch {
    return null;
  }
}

/* Saves the layout row (none when it holds nothing); true when it changed. */
function writeBadgeLayout(db: Database, twitchId: string, before: string | null, layout: StoredBadgeLayout): boolean {
  if (!layout.order.length && !layout.hidden.length && !layout.badge) {
    if (before === null) return false;
    db.prepare('DELETE FROM badge_layouts WHERE twitch_id = ?').run(twitchId);
    return true;
  }
  const text = JSON.stringify({ o: layout.order, h: layout.hidden, ...(layout.badge ? { b: layout.badge } : {}) });
  if (before === text) return false;
  db.prepare('INSERT INTO badge_layouts (twitch_id, layout, updated_at) VALUES (?, ?, ?) ON CONFLICT(twitch_id) DO UPDATE SET layout = excluded.layout, updated_at = excluded.updated_at')
    .run(twitchId, text, new Date().toISOString());
  return true;
}
/**
 * Which paint a chatter's name shows on FlossChat, picked on /badges: the one
 * they wear on 7TV, JilTV, Solrino, BTTV or Chatterino+, or none.
 */
export type StoredPaintChoice = { source: PaintSource | 'none' };

/**
 * A Facebook Page connected for chat. `handle` is the last part of its address
 * (facebook.com/<handle>), or '' when it has none; `token` is its access
 * token, sealed (facebookPages) before it is stored.
 */
export type StoredFacebookPage = { pageId: string; handle: string; name: string; token: string };

/** An Instagram account connected for chat; `accountId` is the id Meta's webhooks name it by. */
export type StoredInstagramAccount = { accountId: string; username: string; token: string; expiresAt: number };

/** An Instagram account connected for its viewer count, with the sealed token of the Page it is linked to. */
export type StoredInstagramViewers = { instagramId: string; username: string; token: string };

/**
 * A Rumble account or channel connected for chat. `accountId` is Rumble's id for
 * it, `channel` what overlay links call it, `name` its own title; `token` is the
 * key of its private link, sealed (rumbleAccounts) before it is stored.
 */
export type StoredRumbleAccount = { accountId: string; channel: string; name: string; token: string };

/** An X account connected for chat. */
export type StoredXAccount = { userId: string; username: string };

function parseStoredPaintChoice(source: string): StoredPaintChoice | null {
  return isPaintSource(source) || source === 'none' ? { source } : null;
}

type SqliteModule = { DatabaseSync: new (file: string) => Database };

/*
 * Loaded at runtime rather than imported, so the bundler never has to know the
 * module, and a Node without it turns the store off instead of crashing.
 */
function loadSqlite(): SqliteModule | null {
  try {
    const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
    return (getBuiltin?.('node:sqlite') as SqliteModule | undefined) ?? null;
  } catch {
    return null;
  }
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    recipient_id TEXT,
    recipient_login TEXT,
    recipient_display TEXT,
    kind TEXT NOT NULL DEFAULT 'none',
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('created', 'completed', 'reversed')),
    capture_id TEXT UNIQUE,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    reversed_at TEXT,
    notified_at TEXT
  );
  CREATE INDEX IF NOT EXISTS orders_recipient ON orders (recipient_id, status);
  CREATE TABLE IF NOT EXISTS hidden (twitch_id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS selected (twitch_id TEXT PRIMARY KEY, badge_id TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS given (
    twitch_id TEXT PRIMARY KEY,
    login TEXT NOT NULL,
    display TEXT NOT NULL,
    given_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS given_founders (
    twitch_id TEXT PRIMARY KEY,
    login TEXT NOT NULL,
    display TEXT NOT NULL,
    given_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS founder_numbers (
    twitch_id TEXT PRIMARY KEY,
    number INTEGER NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS given_extras (
    twitch_id TEXT NOT NULL,
    badge_id TEXT NOT NULL,
    login TEXT NOT NULL,
    display TEXT NOT NULL,
    given_at TEXT NOT NULL,
    unopened INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (twitch_id, badge_id)
  );
  CREATE TABLE IF NOT EXISTS seasonal_unlocks (
    twitch_id TEXT NOT NULL,
    badge_id TEXT NOT NULL,
    unlocked_at TEXT NOT NULL,
    PRIMARY KEY (twitch_id, badge_id)
  );
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT OR IGNORE INTO meta (key, value) VALUES ('revision', '0');
  CREATE TABLE IF NOT EXISTS badge_layouts (
    twitch_id TEXT PRIMARY KEY,
    layout TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS paint_choices (
    twitch_id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS instagram_connections (
    account_id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    connected_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS instagram_viewer_connections (
    instagram_id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    token TEXT NOT NULL,
    connected_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rumble_connections (
    account_id TEXT PRIMARY KEY,
    channel TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    token TEXT NOT NULL,
    connected_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS x_connections (
    user_id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    connected_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS facebook_connections (
    page_id TEXT PRIMARY KEY,
    handle TEXT NOT NULL,
    name TEXT NOT NULL,
    token TEXT NOT NULL,
    connected_at TEXT NOT NULL
  );
`;

/* Columns added after the first release; added in place to an existing file. */
const ADDED_COLUMNS: readonly { table: string; column: string; definition: string }[] = [
  /* The tier a given badge counts as. */
  { table: 'given', column: 'tier', definition: "TEXT NOT NULL DEFAULT 'supporter'" },
  /* The tier a support-page order was for. */
  { table: 'orders', column: 'tier', definition: 'TEXT' },
  /* When the buyer came back and the server first tried to take the
     payment, so a payment PayPal finishes later can be picked up. */
  { table: 'orders', column: 'capture_tried_at', definition: 'TEXT' },
  /* When the server last asked PayPal about this order. */
  { table: 'orders', column: 'paypal_checked_at', definition: 'TEXT' },
  /* 1 until the account opens the gift on the site (see unopenedGifts).
     Badges given before this existed count as opened. */
  { table: 'given', column: 'unopened', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { table: 'given_founders', column: 'unopened', definition: 'INTEGER NOT NULL DEFAULT 0' },
];

function addMissingColumns(db: Database): void {
  for (const { table, column, definition } of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name));
    if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/* One connection per file, shared across route modules (globalThis). */
type Shared = { connections: Map<string, Database>; backupTimers: Map<string, ReturnType<typeof setInterval>> };
const shared: Shared = ((globalThis as Record<string, unknown>).__flosschatSupporterDb ??= {
  connections: new Map(),
  backupTimers: new Map(),
}) as Shared;

function connect(file: string): Database {
  const open = shared.connections.get(file);
  if (open) return open;
  const sqlite = loadSqlite();
  if (!sqlite) throw new Error('node:sqlite is not available in this Node version');
  mkdirSync(path.dirname(file), { recursive: true });
  const isNew = !existsSync(file);
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  addMissingColumns(db);
  if (isNew) importLegacyJson(db, file);
  shared.connections.set(file, db);
  return db;
}

function transaction<T>(db: Database, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function bumpRevision(db: Database): void {
  db.prepare("UPDATE meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'revision'").run();
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function toRecord(row: Row): SupportOrderRecord {
  const recipientId = str(row.recipient_id);
  const kind = str(row.kind);
  return {
    orderId: String(row.order_id),
    reference: String(row.reference),
    recipient: recipientId
      ? { id: recipientId, login: str(row.recipient_login) ?? '', displayName: str(row.recipient_display) ?? '' }
      : null,
    kind: kind === 'self' || kind === 'gift' ? kind : 'none',
    amountCents: Number(row.amount_cents),
    ...(isSupporterTierId(row.tier) ? { tier: row.tier } : {}),
    status: row.status as SupportOrderRecord['status'],
    ...(str(row.capture_id) ? { captureId: str(row.capture_id) } : {}),
    createdAt: String(row.created_at),
    ...(str(row.completed_at) ? { completedAt: str(row.completed_at) } : {}),
    ...(str(row.reversed_at) ? { reversedAt: str(row.reversed_at) } : {}),
  };
}

/*
 * One-time carry-over from the earlier JSON store (only ever used under
 * `npm run dev`): when a new database is created next to a supporters.json,
 * its orders and taken-off badges are copied in. The JSON file is left as is.
 */
function importLegacyJson(db: Database, file: string): void {
  const legacy = path.join(path.dirname(file), LEGACY_JSON_NAME);
  if (path.resolve(legacy) === path.resolve(file) || !existsSync(legacy)) return;
  let data: {
    orders?: Record<string, Partial<SupportOrderRecord>>;
    hidden?: Record<string, true>;
  };
  try {
    data = JSON.parse(readFileSync(legacy, 'utf8'));
  } catch {
    return;
  }
  transaction(db, () => {
    const insert = db.prepare(`INSERT OR IGNORE INTO orders
      (order_id, reference, recipient_id, recipient_login, recipient_display, kind, amount_cents,
       status, capture_id, created_at, completed_at, reversed_at, notified_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const order of Object.values(data.orders ?? {})) {
      if (!order?.orderId || !order.reference || !order.status || !order.createdAt) continue;
      insert.run(
        order.orderId, order.reference,
        order.recipient?.id ?? null, order.recipient?.login ?? null, order.recipient?.displayName ?? null,
        order.recipient ? 'gift' : 'none', order.amountCents ?? 0, order.status,
        order.captureId ?? null, order.createdAt, order.completedAt ?? null, order.reversedAt ?? null,
        /* Already-imported purchases are never announced again. */
        order.status === 'created' ? null : new Date().toISOString(),
      );
    }
    const hide = db.prepare('INSERT OR IGNORE INTO hidden (twitch_id) VALUES (?)');
    for (const id of Object.keys(data.hidden ?? {})) hide.run(id);
    bumpRevision(db);
  });
}

/* ------------------------------------------------------------------ */
/* Backups                                                             */
/* ------------------------------------------------------------------ */

function backupDir(file: string): string {
  return path.join(path.dirname(file), 'backups');
}

/**
 * Copy the database to backups/<name>-YYYY-MM-DD.db (once per day) and keep
 * only the newest BACKUP_KEEP copies. Returns the backup path, or null when
 * today's copy already exists.
 */
export function backupSupporterStore(file: string, now = new Date()): string | null {
  const db = connect(file);
  const dir = backupDir(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const base = path.basename(file).replace(/\.[^.]+$/, '');
  const target = path.join(dir, `${base}-${now.toISOString().slice(0, 10)}.db`);
  if (existsSync(target)) return null;
  db.prepare('VACUUM INTO ?').run(target);
  const copies = readdirSync(dir)
    .filter((name) => name.startsWith(`${base}-`) && name.endsWith('.db'))
    .sort();
  for (const old of copies.slice(0, Math.max(0, copies.length - BACKUP_KEEP))) {
    unlinkSync(path.join(dir, old));
  }
  return target;
}

function scheduleBackups(file: string): void {
  if (shared.backupTimers.has(file) || process.env.NODE_ENV === 'test') return;
  const run = () => {
    try {
      backupSupporterStore(file);
    } catch (error) {
      console.error('Supporter store backup failed:', error instanceof Error ? error.message : error);
    }
  };
  const timer = setInterval(run, BACKUP_INTERVAL_MS);
  timer.unref?.();
  shared.backupTimers.set(file, timer);
  run();
}

type FounderRow = Omit<Founder, 'number'>;

/*
 * Who holds Founder, in line: from when their first payment that still stands
 * completed (gifts count), or from when it was given to them. ISO times sort
 * as text. The names are the latest known.
 */
function founderRows(db: Database): FounderRow[] {
  return db.prepare(`SELECT id, MIN(first) AS first, MAX(given) AS given,
        COALESCE((SELECT login FROM given_founders WHERE twitch_id = id),
          (SELECT recipient_login FROM orders WHERE recipient_id = id AND status = 'completed' ORDER BY completed_at DESC, order_id DESC LIMIT 1)) AS login,
        COALESCE((SELECT display FROM given_founders WHERE twitch_id = id),
          (SELECT recipient_display FROM orders WHERE recipient_id = id AND status = 'completed' ORDER BY completed_at DESC, order_id DESC LIMIT 1)) AS display
      FROM (
        SELECT recipient_id AS id, MIN(completed_at) AS first, 0 AS given FROM orders
          WHERE status = 'completed' AND recipient_id IS NOT NULL AND completed_at IS NOT NULL
          GROUP BY recipient_id
        UNION ALL
        SELECT twitch_id AS id, given_at AS first, 1 AS given FROM given_founders
      ) GROUP BY id ORDER BY first, id`).all()
    .filter((row, place) => place < FOUNDER_LIMIT || Number(row.given) === 1 || String(row.first) < FOUNDER_EXTENSION.closesAt)
    .slice(0, FOUNDER_MAX)
    .map((row) => ({
      id: String(row.id),
      login: str(row.login) ?? '',
      displayName: str(row.display) || (str(row.login) ?? ''),
      since: String(row.first),
      given: Number(row.given) === 1,
    }));
}

function founderNumbers(db: Database): Map<string, number> {
  return new Map(db.prepare('SELECT twitch_id, number FROM founder_numbers').all().map((row) => [String(row.twitch_id), Number(row.number)]));
}

/* Whoever stopped being a Founder gives their number up; each new one, in
   line, gets the lowest free one. The owner's account needs none. */
function numberFounders(db: Database): Map<string, number> {
  const numbers = founderNumbers(db);
  const founders = founderRows(db).filter(({ id }) => !isOwner(id));
  const held = new Set(founders.map(({ id }) => id));
  for (const id of numbers.keys()) {
    if (held.has(id)) continue;
    db.prepare('DELETE FROM founder_numbers WHERE twitch_id = ?').run(id);
    numbers.delete(id);
  }
  for (const { id } of founders) {
    const number = numbers.has(id) ? null : nextFounderNumber(numbers.values());
    if (number === null) continue;
    db.prepare('INSERT INTO founder_numbers (twitch_id, number) VALUES (?, ?)').run(id, number);
    numbers.set(id, number);
  }
  return numbers;
}

/* ------------------------------------------------------------------ */
/* The store                                                           */
/* ------------------------------------------------------------------ */

export class SupporterStore {
  constructor(private readonly file: string) {}

  private get db(): Database {
    return connect(this.file);
  }

  async getOrder(orderId: string): Promise<SupportOrderRecord | null> {
    const row = this.db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
    return row ? toRecord(row) : null;
  }

  async recordCreated(
    order: Omit<SupportOrderRecord, 'status' | 'createdAt' | 'kind'> & { kind?: SupportOrderKind },
  ): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      const result = db.prepare(`INSERT OR IGNORE INTO orders
        (order_id, reference, recipient_id, recipient_login, recipient_display, kind, amount_cents, tier, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'created', ?)`).run(
        order.orderId,
        order.reference,
        order.recipient?.id ?? null,
        order.recipient?.login ?? null,
        order.recipient?.displayName ?? null,
        order.kind ?? (order.recipient ? 'gift' : 'none'),
        order.amountCents,
        order.tier ?? null,
        new Date().toISOString(),
      );
      if (Number(result.changes) > 0) bumpRevision(db);
    });
  }

  /** Idempotent: the same capture id never grants twice. */
  async markCompleted(orderId: string, captureId: string): Promise<SupportOrderRecord | null> {
    const db = this.db;
    return transaction(db, () => {
      const row = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId);
      if (!row) return null;
      const owner = db.prepare('SELECT order_id FROM orders WHERE capture_id = ?').get(captureId);
      if (owner && owner.order_id !== orderId) return null;
      if (row.status === 'created') {
        db.prepare(`UPDATE orders SET status = 'completed', capture_id = ?, completed_at = ?
          WHERE order_id = ? AND status = 'created'`).run(captureId, new Date().toISOString(), orderId);
        bumpRevision(db);
      }
      return toRecord(db.prepare('SELECT * FROM orders WHERE order_id = ?').get(orderId)!);
    });
  }

  /**
   * True exactly once per completed order — the caller then sends the
   * purchase notice. A second capture call, a retry or a restart gets false.
   */
  async claimPurchaseNotice(orderId: string): Promise<boolean> {
    const db = this.db;
    return transaction(db, () => Number(db.prepare(`UPDATE orders SET notified_at = ?
      WHERE order_id = ? AND status = 'completed' AND notified_at IS NULL`)
      .run(new Date().toISOString(), orderId).changes) === 1);
  }

  /**
   * The buyer came back and the server is about to take the payment. Only
   * the first try is kept. Changes no badge, so the revision stays.
   */
  async markCaptureTried(orderId: string, at: Date = new Date()): Promise<void> {
    this.db.prepare(`UPDATE orders SET capture_tried_at = ?
      WHERE order_id = ? AND status = 'created' AND capture_tried_at IS NULL`).run(at.toISOString(), orderId);
  }

  /**
   * Orders worth asking PayPal about again: payments that stand (completed
   * since `completedSince`), and payments the server tried to take that have
   * not finished (tried since `triedSince`). Which of them are due is decided
   * by the caller.
   */
  async payPalRecheckCandidates(completedSince: Date, triedSince: Date): Promise<PayPalRecheckCandidate[]> {
    return this.db.prepare(`SELECT order_id, status, capture_id, completed_at, capture_tried_at, paypal_checked_at FROM orders
        WHERE (status = 'completed' AND capture_id IS NOT NULL AND completed_at >= ?)
           OR (status = 'created' AND capture_tried_at IS NOT NULL AND capture_tried_at >= ?)`)
      .all(completedSince.toISOString(), triedSince.toISOString())
      .map((row) => ({
        orderId: String(row.order_id),
        status: row.status === 'completed' ? 'completed' as const : 'created' as const,
        captureId: str(row.capture_id) ?? null,
        completedAt: str(row.completed_at) ?? null,
        captureTriedAt: str(row.capture_tried_at) ?? null,
        checkedAt: str(row.paypal_checked_at) ?? null,
      }));
  }

  /** Note that PayPal was just asked about this order. Changes no badge. */
  async markPayPalChecked(orderId: string, at: Date = new Date()): Promise<void> {
    this.db.prepare('UPDATE orders SET paypal_checked_at = ? WHERE order_id = ?').run(at.toISOString(), orderId);
  }

  /** Refunded / reversed / denied capture: the badge comes off. */
  async markReversed(captureId: string): Promise<SupportOrderRecord | null> {
    const db = this.db;
    return transaction(db, () => {
      const row = db.prepare('SELECT * FROM orders WHERE capture_id = ?').get(captureId);
      if (!row) return null;
      if (row.status !== 'reversed') {
        db.prepare("UPDATE orders SET status = 'reversed', reversed_at = ? WHERE capture_id = ?")
          .run(new Date().toISOString(), captureId);
        bumpRevision(db);
      }
      return toRecord(db.prepare('SELECT * FROM orders WHERE capture_id = ?').get(captureId)!);
    });
  }

  /** Wear (true) or take off (false) the badge for this Twitch id. */
  async setBadgeWorn(twitchId: string, worn: boolean): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      const result = worn
        ? db.prepare('DELETE FROM hidden WHERE twitch_id = ?').run(twitchId)
        : db.prepare('INSERT OR IGNORE INTO hidden (twitch_id) VALUES (?)').run(twitchId);
      if (Number(result.changes) > 0) bumpRevision(db);
    });
  }

  /** Pick the one FlossChat badge this Twitch id shows (and show it again if
      it was taken off). Whether they hold it is checked by the caller. */
  async selectBadge(twitchId: string, badgeId: string): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      const before = db.prepare('SELECT badge_id FROM selected WHERE twitch_id = ?').get(twitchId);
      const shownAgain = Number(db.prepare('DELETE FROM hidden WHERE twitch_id = ?').run(twitchId).changes) > 0;
      if (before?.badge_id !== badgeId) {
        db.prepare('INSERT INTO selected (twitch_id, badge_id) VALUES (?, ?) ON CONFLICT(twitch_id) DO UPDATE SET badge_id = excluded.badge_id')
          .run(twitchId, badgeId);
      }
      if (shownAgain || before?.badge_id !== badgeId) bumpRevision(db);
    });
  }

  /** The badge order and visibility this Twitch id set on /badges (badge
      kinds, see lib/viewerBadgeLayout) and their badge pick, or null for the
      default. */
  async badgeLayout(twitchId: string): Promise<StoredBadgeLayout | null> {
    const row = this.db.prepare('SELECT layout FROM badge_layouts WHERE twitch_id = ?').get(twitchId);
    return row ? parseStoredBadgeLayout(String(row.layout)) : null;
  }

  /** Save (or with null, clear) the badge order and visibility for this
      Twitch id; their badge pick stays. The caller passes kinds it has
      already checked. */
  async setBadgeLayout(twitchId: string, layout: Pick<StoredBadgeLayout, 'order' | 'hidden'> | null): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      const row = db.prepare('SELECT layout FROM badge_layouts WHERE twitch_id = ?').get(twitchId);
      const before = row ? String(row.layout) : null;
      const pick = before === null ? undefined : parseStoredBadgeLayout(before)?.badge;
      const next = { order: layout?.order ?? [], hidden: layout?.hidden ?? [], ...(pick ? { badge: pick } : {}) };
      if (writeBadgeLayout(db, twitchId, before, next)) bumpRevision(db);
    });
  }

  /** Save (or with null, clear) which badge this Twitch id shows when they
      wear both a 7TV and a JilTV badge; their order and visibility stay. */
  async setBadgePick(twitchId: string, badge: StoredBadgePick | null): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      const row = db.prepare('SELECT layout FROM badge_layouts WHERE twitch_id = ?').get(twitchId);
      const before = row ? String(row.layout) : null;
      const saved = before === null ? null : parseStoredBadgeLayout(before);
      const next = { order: saved?.order ?? [], hidden: saved?.hidden ?? [], ...(badge ? { badge } : {}) };
      if (writeBadgeLayout(db, twitchId, before, next)) bumpRevision(db);
    });
  }

  /** Every saved badge order and visibility (Twitch id -> layout). */
  async badgeLayouts(): Promise<Map<string, StoredBadgeLayout>> {
    const out = new Map<string, StoredBadgeLayout>();
    for (const row of this.db.prepare('SELECT twitch_id, layout FROM badge_layouts ORDER BY twitch_id').all()) {
      const layout = parseStoredBadgeLayout(String(row.layout));
      if (layout) out.set(String(row.twitch_id), layout);
    }
    return out;
  }

  /** The paint this Twitch id picked for FlossChat on /badges, or null for
      the default (7TV's, else JilTV's). */
  async paintChoice(twitchId: string): Promise<StoredPaintChoice | null> {
    const row = this.db.prepare('SELECT source FROM paint_choices WHERE twitch_id = ?').get(twitchId);
    return row ? parseStoredPaintChoice(String(row.source)) : null;
  }

  /** Save (or with null, clear) the paint this Twitch id shows on FlossChat. */
  async setPaintChoice(twitchId: string, choice: StoredPaintChoice | null): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      const before = db.prepare('SELECT source FROM paint_choices WHERE twitch_id = ?').get(twitchId);
      if (!choice) {
        if (before) {
          db.prepare('DELETE FROM paint_choices WHERE twitch_id = ?').run(twitchId);
          bumpRevision(db);
        }
        return;
      }
      if (before && String(before.source) === choice.source) return;
      db.prepare('INSERT INTO paint_choices (twitch_id, source, updated_at) VALUES (?, ?, ?) ON CONFLICT(twitch_id) DO UPDATE SET source = excluded.source, updated_at = excluded.updated_at')
        .run(twitchId, choice.source, new Date().toISOString());
      bumpRevision(db);
    });
  }

  /** Save the Pages a streamer connected; connecting one again replaces its name and token. */
  async saveFacebookPages(pages: readonly StoredFacebookPage[]): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      for (const { pageId, handle, name, token } of pages) {
        /* A handle another Page had before is this one's now. */
        db.prepare("UPDATE facebook_connections SET handle = '' WHERE page_id <> ? AND REPLACE(handle, '.', '') = ?")
          .run(pageId, facebookPageKey(handle));
        db.prepare('INSERT INTO facebook_connections (page_id, handle, name, token, connected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(page_id) DO UPDATE SET handle = excluded.handle, name = excluded.name, token = excluded.token, connected_at = excluded.connected_at')
          .run(pageId, handle, name, token, new Date().toISOString());
      }
    });
  }

  /** The connected Page with this handle or id, or null. */
  async facebookPage(name: string): Promise<StoredFacebookPage | null> {
    const key = facebookPageKey(name);
    if (!key) return null;
    const row = this.db.prepare("SELECT page_id, handle, name, token FROM facebook_connections WHERE page_id = ? OR REPLACE(handle, '.', '') = ? ORDER BY page_id = ? DESC LIMIT 1").get(key, key, key);
    return row ? { pageId: String(row.page_id), handle: String(row.handle), name: String(row.name), token: String(row.token) } : null;
  }

  /** Save an Instagram account a streamer connected, or its renewed token. */
  async saveInstagramAccount({ accountId, username, token, expiresAt }: StoredInstagramAccount): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      /* A username another account had before is this one's now. */
      db.prepare('DELETE FROM instagram_connections WHERE account_id <> ? AND username = ?').run(accountId, username);
      db.prepare('INSERT INTO instagram_connections (account_id, username, token, expires_at, connected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET username = excluded.username, token = excluded.token, expires_at = excluded.expires_at')
        .run(accountId, username, token, expiresAt, new Date().toISOString());
    });
  }

  /** The connected account with this username, or null. */
  async instagramAccount(username: string): Promise<StoredInstagramAccount | null> {
    const row = this.db.prepare('SELECT account_id, username, token, expires_at FROM instagram_connections WHERE username = ?').get(username);
    return row ? { accountId: String(row.account_id), username: String(row.username), token: String(row.token), expiresAt: Number(row.expires_at) } : null;
  }

  /** Save the Instagram accounts a streamer connected for their viewer counts. */
  async saveInstagramViewers(accounts: readonly StoredInstagramViewers[]): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      for (const { instagramId, username, token } of accounts) {
        /* A username another account had before is this one's now. */
        db.prepare('DELETE FROM instagram_viewer_connections WHERE instagram_id <> ? AND username = ?').run(instagramId, username);
        db.prepare('INSERT INTO instagram_viewer_connections (instagram_id, username, token, connected_at) VALUES (?, ?, ?, ?) ON CONFLICT(instagram_id) DO UPDATE SET username = excluded.username, token = excluded.token, connected_at = excluded.connected_at')
          .run(instagramId, username, token, new Date().toISOString());
      }
    });
  }

  /** The account with this username connected for its viewer count, or null. */
  async instagramViewers(username: string): Promise<StoredInstagramViewers | null> {
    const row = this.db.prepare('SELECT instagram_id, username, token FROM instagram_viewer_connections WHERE username = ?').get(username);
    return row ? { instagramId: String(row.instagram_id), username: String(row.username), token: String(row.token) } : null;
  }

  /**
   * Save a Rumble account a streamer connected; returns what overlay links call
   * it. It keeps the name it has, so links made before go on working. A new one
   * gets `channel`, or `spare` when another account has that name already (with
   * a number after it when that one is taken too).
   */
  async saveRumbleAccount({ accountId, channel, name, token }: StoredRumbleAccount, spare: string): Promise<string> {
    const db = this.db;
    let saved = channel;
    transaction(db, () => {
      const own = db.prepare('SELECT channel FROM rumble_connections WHERE account_id = ?').get(accountId);
      if (own) saved = String(own.channel);
      else {
        const taken = db.prepare('SELECT 1 FROM rumble_connections WHERE channel = ?');
        for (let next = 1; taken.get(saved); next += 1) saved = next === 1 ? spare : `${spare}-${next}`;
      }
      db.prepare('INSERT INTO rumble_connections (account_id, channel, name, token, connected_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET name = excluded.name, token = excluded.token, connected_at = excluded.connected_at')
        .run(accountId, saved, name, token, new Date().toISOString());
    });
    return saved;
  }

  /** The connected Rumble account overlay links call this, or null. */
  async rumbleAccount(channel: string): Promise<StoredRumbleAccount | null> {
    const row = this.db.prepare('SELECT account_id, channel, name, token FROM rumble_connections WHERE channel = ?').get(channel);
    return row ? { accountId: String(row.account_id), channel: String(row.channel), name: String(row.name), token: String(row.token) } : null;
  }

  async saveXAccount({ userId, username }: StoredXAccount): Promise<void> {
    const db = this.db;
    transaction(db, () => {
      /* A username another account had before is this one's now. */
      db.prepare('DELETE FROM x_connections WHERE user_id <> ? AND username = ?').run(userId, username);
      db.prepare('INSERT INTO x_connections (user_id, username, connected_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, connected_at = excluded.connected_at')
        .run(userId, username, new Date().toISOString());
    });
  }

  /** The connected X account with this username, or null. */
  async xAccount(username: string): Promise<StoredXAccount | null> {
    const row = this.db.prepare('SELECT user_id, username FROM x_connections WHERE username = ?').get(username);
    return row ? { userId: String(row.user_id), username: String(row.username) } : null;
  }

  /** Every saved paint choice (Twitch id -> choice). */
  async paintChoices(): Promise<Map<string, StoredPaintChoice>> {
    const out = new Map<string, StoredPaintChoice>();
    for (const row of this.db.prepare('SELECT twitch_id, source FROM paint_choices ORDER BY twitch_id').all()) {
      const choice = parseStoredPaintChoice(String(row.source));
      if (choice) out.set(String(row.twitch_id), choice);
    }
    return out;
  }

  /** The badge each Twitch id picked (Twitch id -> badge id). */
  async selections(): Promise<Map<string, string>> {
    return new Map(this.db.prepare('SELECT twitch_id, badge_id FROM selected').all()
      .map((row) => [String(row.twitch_id), String(row.badge_id)] as const));
  }

  /** Twitch ids whose badge is currently taken off. */
  async hiddenIds(): Promise<string[]> {
    return this.db.prepare('SELECT twitch_id FROM hidden ORDER BY twitch_id').all().map((row) => String(row.twitch_id));
  }

  /**
   * Changes whenever anything is written (grant, refund, wear/take off), so
   * the badge list can be cached until then. Includes the file path, so two
   * stores never share a cached list.
   */
  async revision(): Promise<string> {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'revision'").get();
    return `${this.file}|${row ? String(row.value) : '0'}`;
  }

  /** The owner's "refresh all overlays" stamp (ms), 0 when never sent. */
  async overlayRefreshToken(): Promise<number> {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'overlay_refresh'").get();
    const value = row ? Number(row.value) : 0;
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  /** Store a new refresh stamp; never goes backwards. Returns the stamp in force. */
  async setOverlayRefreshToken(at: number): Promise<number> {
    const db = this.db;
    return transaction(db, () => {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'overlay_refresh'").get();
      const current = row ? Number(row.value) : 0;
      const next = Math.max(Number.isSafeInteger(current) ? current : 0, Math.floor(at));
      db.prepare("INSERT INTO meta (key, value) VALUES ('overlay_refresh', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(String(next));
      return next;
    });
  }

  /** The owner's recent "refresh one channel" requests, newest last. */
  async overlayRefreshTargets(now: number): Promise<OverlayRefreshTarget[]> {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'overlay_refresh_targets'").get();
    return liveRefreshTargets(row ? String(row.value) : '', now);
  }

  /** Record a "refresh one channel"; keeps only recent ones. Returns the list in force. */
  async addOverlayRefreshTarget(
    target: Omit<OverlayRefreshTarget, 'at'>,
    at: number,
  ): Promise<OverlayRefreshTarget[]> {
    const db = this.db;
    return transaction(db, () => {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'overlay_refresh_targets'").get();
      const kept = liveRefreshTargets(row ? String(row.value) : '', at)
        .filter((old) => !(old.platform === target.platform && old.channel === target.channel));
      const next = [...kept, { ...target, at: Math.floor(at) }].slice(-OVERLAY_REFRESH_TARGETS_MAX);
      db.prepare("INSERT INTO meta (key, value) VALUES ('overlay_refresh_targets', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(JSON.stringify(next));
      return next;
    });
  }

  /** Commands sent from Owner tools in the last two minutes, oldest first. */
  async overlayOwnerCommands(now: number): Promise<OverlayOwnerCommand[]> {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'overlay_owner_commands'").get();
    return liveOwnerCommands(row ? String(row.value) : '', now);
  }

  /** Record a command for one channel's overlays. Returns it as stored. */
  async addOverlayOwnerCommand(
    command: Omit<OverlayOwnerCommand, 'id' | 'at'>,
    at: number,
  ): Promise<OverlayOwnerCommand> {
    const db = this.db;
    const added: OverlayOwnerCommand = { id: randomUUID(), ...command, at: Math.floor(at) };
    return transaction(db, () => {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'overlay_owner_commands'").get();
      const next = [...liveOwnerCommands(row ? String(row.value) : '', at), added].slice(-OVERLAY_OWNER_COMMANDS_MAX);
      db.prepare("INSERT INTO meta (key, value) VALUES ('overlay_owner_commands', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(JSON.stringify(next));
      return added;
    });
  }

  /** Twitch ids that own the badge: a completed, not-reversed payment, or
      a badge given from Owner tools. */
  async supporterIds(): Promise<string[]> {
    return this.db.prepare(`SELECT recipient_id AS id FROM orders
        WHERE status = 'completed' AND recipient_id IS NOT NULL
      UNION SELECT twitch_id FROM given
      ORDER BY 1`)
      .all().map((row) => String(row.id));
  }

  /** Badges given from Owner tools, newest first. */
  async givenBadges(): Promise<GivenBadge[]> {
    return this.db.prepare('SELECT twitch_id, login, display, given_at, tier FROM given ORDER BY given_at DESC, twitch_id')
      .all().map((row) => ({
        id: String(row.twitch_id),
        login: String(row.login),
        displayName: String(row.display),
        givenAt: String(row.given_at),
        tier: isSupporterTierId(row.tier) ? row.tier : 'supporter',
      }));
  }

  /** Give a tier to this Twitch account, free. Giving again keeps the first
      date and sets the tier; the name is refreshed in case of a rename. A
      first or higher tier is a new gift for them to open. */
  async giveBadge(
    recipient: SupportRecipient,
    at: Date = new Date(),
    tier: SupporterTierId = 'supporter',
  ): Promise<GivenBadge> {
    const db = this.db;
    return transaction(db, () => {
      const before = db.prepare('SELECT tier, unopened FROM given WHERE twitch_id = ?').get(recipient.id);
      const had = before && isSupporterTierId(before.tier) ? before.tier : null;
      const unopened = tierRank(tier) > tierRank(had) ? 1 : Number(before?.unopened ?? 0);
      db.prepare(`INSERT INTO given (twitch_id, login, display, given_at, tier, unopened) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(twitch_id) DO UPDATE SET login = excluded.login, display = excluded.display, tier = excluded.tier, unopened = excluded.unopened`)
        .run(recipient.id, recipient.login, recipient.displayName, at.toISOString(), tier, unopened);
      bumpRevision(db);
      const row = db.prepare('SELECT given_at FROM given WHERE twitch_id = ?').get(recipient.id);
      return { ...recipient, givenAt: String(row?.given_at ?? at.toISOString()), tier };
    });
  }

  /**
   * Each Twitch account's credit toward a tier (USD cents): every completed,
   * not-refunded payment for it, plus the price of a tier given for free.
   */
  async credits(): Promise<Map<string, number>> {
    const credit = new Map<string, number>();
    for (const row of this.db.prepare(`SELECT recipient_id AS id, SUM(amount_cents) AS paid FROM orders
        WHERE status = 'completed' AND recipient_id IS NOT NULL GROUP BY recipient_id`).all()) {
      credit.set(String(row.id), Number(row.paid) || 0);
    }
    for (const row of this.db.prepare('SELECT twitch_id, tier FROM given').all()) {
      const id = String(row.twitch_id);
      const tier = isSupporterTierId(row.tier) ? row.tier : 'supporter';
      credit.set(id, (credit.get(id) ?? 0) + supporterTier(tier).priceCents);
    }
    return credit;
  }

  /** Paid gifts belong to their recipient. Reversed orders count as competition
      only between completion and reversal. No new grants or payment writes. */
  async wooPayments(): Promise<WooPayment[]> {
    return this.db.prepare(`SELECT recipient_id, amount_cents, completed_at, reversed_at FROM orders
      WHERE recipient_id IS NOT NULL AND (status = 'completed'
        OR (status = 'reversed' AND completed_at IS NOT NULL AND reversed_at IS NOT NULL))`).all()
      .map((row) => ({
        id: String(row.recipient_id),
        cents: Number(row.amount_cents),
        paidAt: String(row.completed_at ?? ''),
        reversedAt: str(row.reversed_at) ?? null,
      }));
  }

  /**
   * What was paid for each Twitch account (USD cents): completed payments
   * that still stand (gifts for them count; free badges don't), when that
   * total was reached (its latest payment), and the name on that payment.
   */
  async paidTotals(): Promise<Map<string, PaidTotal>> {
    const totals = new Map<string, PaidTotal>();
    for (const row of this.db.prepare(`SELECT o.recipient_id AS id, SUM(o.amount_cents) AS paid, MAX(o.completed_at) AS reached,
        (SELECT l.recipient_login FROM orders l WHERE l.recipient_id = o.recipient_id AND l.status = 'completed'
          ORDER BY l.completed_at DESC, l.order_id DESC LIMIT 1) AS login,
        (SELECT l.recipient_display FROM orders l WHERE l.recipient_id = o.recipient_id AND l.status = 'completed'
          ORDER BY l.completed_at DESC, l.order_id DESC LIMIT 1) AS display
      FROM orders o WHERE o.status = 'completed' AND o.recipient_id IS NOT NULL GROUP BY o.recipient_id`).all()) {
      const id = String(row.id);
      totals.set(id, {
        id,
        paidCents: Number(row.paid) || 0,
        reachedAt: String(row.reached ?? ''),
        login: String(row.login ?? ''),
        displayName: String(row.display ?? row.login ?? ''),
      });
    }
    return totals;
  }

  /** Whether a payment for this Twitch id stands (a free badge isn't one). */
  async hasPaidBadge(twitchId: string): Promise<boolean> {
    return this.db.prepare("SELECT 1 FROM orders WHERE recipient_id = ? AND status = 'completed' LIMIT 1").get(twitchId) !== undefined;
  }

  /** Unlock a seasonal badge for an account with a paid one; false without
      one. Whether it is still open is checked by the caller. */
  async unlockSeasonal(twitchId: string, badgeId: string, at: Date = new Date()): Promise<boolean> {
    const db = this.db;
    return transaction(db, () => {
      if (!db.prepare("SELECT 1 FROM orders WHERE recipient_id = ? AND status = 'completed' LIMIT 1").get(twitchId)) return false;
      const added = db.prepare('INSERT OR IGNORE INTO seasonal_unlocks (twitch_id, badge_id, unlocked_at) VALUES (?, ?, ?)')
        .run(twitchId, badgeId, at.toISOString());
      if (Number(added.changes) > 0) bumpRevision(db);
      return true;
    });
  }

  /** Seasonal badges each account unlocked (Twitch id -> badge ids), while a
      payment for it stands; with an id, only that account's. */
  async seasonalUnlocks(twitchId?: string): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const rows = this.db.prepare(`SELECT twitch_id, badge_id FROM seasonal_unlocks
      WHERE (? IS NULL OR twitch_id = ?)
        AND twitch_id IN (SELECT recipient_id FROM orders WHERE status = 'completed' AND recipient_id IS NOT NULL)
      ORDER BY twitch_id, badge_id`).all(twitchId ?? null, twitchId ?? null);
    for (const row of rows) out.set(String(row.twitch_id), [...(out.get(String(row.twitch_id)) ?? []), String(row.badge_id)]);
    return out;
  }

  /** One account's credit (see credits). */
  async creditFor(twitchId: string): Promise<number> {
    const paid = this.db.prepare(`SELECT SUM(amount_cents) AS paid FROM orders
      WHERE status = 'completed' AND recipient_id = ?`).get(twitchId);
    const given = this.db.prepare('SELECT tier FROM given WHERE twitch_id = ?').get(twitchId);
    const tier = given ? (isSupporterTierId(given.tier) ? given.tier : 'supporter') : null;
    return (Number(paid?.paid) || 0) + (tier ? supporterTier(tier).priceCents : 0);
  }

  /**
   * Everyone who holds Founder, in line, each with their number (see
   * lib/founders; the owner's account, if it is in line, is #0). Only payments
   * that still stand count, and a tier given for free never does. Anyone new
   * gets their number here.
   */
  async founders(): Promise<Founder[]> {
    const db = this.db;
    let rows = founderRows(db);
    let numbers = founderNumbers(db);
    const numbered = rows.filter(({ id }) => !isOwner(id));
    if (numbered.length !== numbers.size || numbered.some(({ id }) => !numbers.has(id))) {
      transaction(db, () => {
        numbers = numberFounders(db);
        rows = founderRows(db);
      });
    }
    return rows.map((row) => ({ ...row, number: numbers.get(row.id) ?? OWNER_FOUNDER_NUMBER }));
  }

  /**
   * Give this account the Founder badge, free, with the lowest free number or
   * the one asked for. Someone who is a Founder already keeps their place and
   * only gets that number (a given one's name is refreshed).
   */
  async giveFounder(recipient: SupportRecipient, number?: number, at: Date = new Date()): Promise<FounderResult> {
    const db = this.db;
    return transaction(db, (): FounderResult => {
      const numbers = numberFounders(db);
      db.prepare('UPDATE given_founders SET login = ?, display = ? WHERE twitch_id = ?').run(recipient.login, recipient.displayName, recipient.id);
      if (numbers.has(recipient.id)) return number === undefined ? { status: 'already' } : this.moveFounder(db, numbers, recipient.id, number);
      const by = number === undefined ? undefined : this.numberHolder(db, numbers, number);
      if (by !== undefined) return { status: 'taken', by };
      if (nextFounderNumber(numbers.values()) === null) return { status: 'full' };
      db.prepare('INSERT INTO given_founders (twitch_id, login, display, given_at, unopened) VALUES (?, ?, ?, ?, 1)')
        .run(recipient.id, recipient.login, recipient.displayName, at.toISOString());
      if (number === undefined) numberFounders(db);
      else db.prepare('INSERT INTO founder_numbers (twitch_id, number) VALUES (?, ?)').run(recipient.id, number);
      bumpRevision(db);
      return { status: 'done' };
    });
  }

  /** Give a Founder, paid or given, another number, if nobody has it. */
  async setFounderNumber(twitchId: string, number: number): Promise<FounderResult> {
    const db = this.db;
    return transaction(db, () => this.moveFounder(db, numberFounders(db), twitchId, number));
  }

  private moveFounder(db: Database, numbers: Map<string, number>, twitchId: string, number: number): FounderResult {
    if (!numbers.has(twitchId)) return { status: 'none' };
    if (numbers.get(twitchId) === number) return { status: 'already' };
    const by = this.numberHolder(db, numbers, number);
    if (by !== undefined) return { status: 'taken', by };
    db.prepare('UPDATE founder_numbers SET number = ? WHERE twitch_id = ?').run(number, twitchId);
    bumpRevision(db);
    return { status: 'done' };
  }

  /** The name of whoever has this number. */
  private numberHolder(db: Database, numbers: Map<string, number>, number: number): string | undefined {
    const id = [...numbers].find(([, taken]) => taken === number)?.[0];
    return id === undefined ? undefined : founderRows(db).find((row) => row.id === id)?.displayName || id;
  }

  /** WOO, seasonal and private badges given from Owner tools, newest first. */
  async givenExtras(): Promise<GivenExtra[]> {
    return this.db.prepare('SELECT twitch_id, badge_id, login, display, given_at FROM given_extras ORDER BY given_at DESC, twitch_id')
      .all().flatMap((row) => (isExtraBadgeId(row.badge_id) ? [{
        id: String(row.twitch_id),
        login: String(row.login),
        displayName: String(row.display),
        givenAt: String(row.given_at),
        badge: row.badge_id,
      }] : []));
  }

  /** Those badges by account (Twitch id -> badge ids); with an id, only that account's. */
  async extraBadges(twitchId?: string): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const rows = this.db.prepare(`SELECT twitch_id, badge_id FROM given_extras
      WHERE (? IS NULL OR twitch_id = ?) ORDER BY twitch_id, badge_id`).all(twitchId ?? null, twitchId ?? null);
    for (const row of rows) {
      if (isExtraBadgeId(row.badge_id)) out.set(String(row.twitch_id), [...(out.get(String(row.twitch_id)) ?? []), row.badge_id]);
    }
    return out;
  }

  /** Give one of them. Giving it again keeps the first date and refreshes the name. */
  async giveExtra(recipient: SupportRecipient, badge: string, at: Date = new Date()): Promise<GivenExtra> {
    const db = this.db;
    return transaction(db, () => {
      db.prepare(`INSERT INTO given_extras (twitch_id, badge_id, login, display, given_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(twitch_id, badge_id) DO UPDATE SET login = excluded.login, display = excluded.display`)
        .run(recipient.id, badge, recipient.login, recipient.displayName, at.toISOString());
      bumpRevision(db);
      const row = db.prepare('SELECT given_at FROM given_extras WHERE twitch_id = ? AND badge_id = ?').get(recipient.id, badge);
      return { ...recipient, givenAt: String(row?.given_at ?? at.toISOString()), badge };
    });
  }

  /** Take one back. True if one was removed. */
  async takeBackExtra(twitchId: string, badge: string): Promise<boolean> {
    const db = this.db;
    return transaction(db, () => {
      const removed = Number(db.prepare('DELETE FROM given_extras WHERE twitch_id = ? AND badge_id = ?').run(twitchId, badge).changes) > 0;
      if (removed) bumpRevision(db);
      return removed;
    });
  }

  /** The badges given to this Twitch id that they haven't opened on the site
      yet. One taken back is gone from here too. */
  async unopenedGifts(twitchId: string): Promise<string[]> {
    const db = this.db;
    const tier = db.prepare('SELECT tier FROM given WHERE twitch_id = ? AND unopened = 1').get(twitchId)?.tier;
    const founder = db.prepare('SELECT 1 FROM given_founders WHERE twitch_id = ? AND unopened = 1').get(twitchId);
    const extras = db.prepare('SELECT badge_id FROM given_extras WHERE twitch_id = ? AND unopened = 1 ORDER BY given_at').all(twitchId)
      .map((row) => row.badge_id).filter(isExtraBadgeId);
    return [...extras, ...(founder ? ['founder' as const] : []), ...(isSupporterTierId(tier) ? [tier] : [])];
  }

  /** They opened this gift, so it isn't shown again. True if it was waiting. */
  async openGift(twitchId: string, badge: string): Promise<boolean> {
    const opened = badge === 'founder'
      ? this.db.prepare('UPDATE given_founders SET unopened = 0 WHERE twitch_id = ? AND unopened = 1').run(twitchId)
      : isExtraBadgeId(badge)
      ? this.db.prepare('UPDATE given_extras SET unopened = 0 WHERE twitch_id = ? AND badge_id = ? AND unopened = 1').run(twitchId, badge)
      : this.db.prepare('UPDATE given SET unopened = 0 WHERE twitch_id = ? AND tier = ? AND unopened = 1').run(twitchId, badge);
    return Number(opened.changes) > 0;
  }

  /** Take back a Founder given from Owner tools; its number is free again. True if one was removed. */
  async takeBackGivenFounder(twitchId: string): Promise<boolean> {
    const db = this.db;
    return transaction(db, () => {
      const removed = Number(db.prepare('DELETE FROM given_founders WHERE twitch_id = ?').run(twitchId).changes) > 0;
      if (removed) bumpRevision(db);
      return removed;
    });
  }

  /** Take back a badge given from Owner tools. A paid badge is not touched
      (that goes back only through a PayPal refund). True if one was removed. */
  async takeBackGivenBadge(twitchId: string): Promise<boolean> {
    const db = this.db;
    return transaction(db, () => {
      const result = db.prepare('DELETE FROM given WHERE twitch_id = ?').run(twitchId);
      const removed = Number(result.changes) > 0;
      if (removed) bumpRevision(db);
      return removed;
    });
  }
}

/* "off" in a process that should not make the daily copies, so they aren't
   made twice (the site's server makes them). */
export const SUPPORTER_STORE_BACKUPS_ENV = 'GXUFY_SUPPORTER_STORE_BACKUPS';

export function openSupporterStore(env: NodeJS.ProcessEnv = process.env): SupporterStore | null {
  const file = supporterStorePath(env);
  if (!file) return null;
  if (!loadSqlite()) {
    console.error('Supporter store is off: this Node version has no node:sqlite (needs Node 22.13+).');
    return null;
  }
  if (env[SUPPORTER_STORE_BACKUPS_ENV]?.trim() !== 'off') scheduleBackups(file);
  return new SupporterStore(file);
}

/** Tests only: close every open database so temp folders can be removed. */
export function __closeSupporterStoresForTests(): void {
  for (const timer of shared.backupTimers.values()) clearInterval(timer);
  shared.backupTimers.clear();
  for (const db of shared.connections.values()) db.close();
  shared.connections.clear();
}
