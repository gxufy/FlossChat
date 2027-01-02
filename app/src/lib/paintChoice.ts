/*
 * Which paint a chatter's name shows when they wear more than one: 7TV's, then
 * JilTV's, then Solrino's, then BTTV's, then Chatterino+'s, unless they asked for
 * another in this channel with `!flosschat paint jiltv` (or `7tv`, `solrino`, `bttv`, `chatterino+`).
 * `!flosschat paint auto` goes back to that order. A chatter wearing only one shows that one.
 *
 * Choices are remembered for the channel in this browser source. A chatter
 * can also pick a paint for every FlossChat overlay on /badges
 * (FlossChatPaintPick); a command typed in the channel wins there.
 */
export type PaintSource = '7tv' | 'jiltv' | 'solrino' | 'bttv' | 'chatterinoplus';
/** Where the badge comes from that a chatter can pick between (of these, one
 *  shows; every other badge shows beside it). */
export type BadgeSource = '7tv' | 'jiltv';

/** The paints a chatter wears right now. */
export type WornPaints = Readonly<Partial<Record<PaintSource, boolean>>>;

/** The paint a chatter picked on /badges for every FlossChat overlay: the
 *  one they wear on 7TV, JilTV, Solrino, BTTV or Chatterino+, or none. */
export type FlossChatPaintPick = { source: PaintSource | 'none' };
/** The badge a chatter picked on /badges for when they wear both a 7TV and a
 *  JilTV badge: one of them, or neither. */
export type FlossChatBadgePick = { source: BadgeSource | 'none' };
export type PaintChoice = PaintSource | 'auto';

/** Chatters whose choice is remembered per channel, newest kept. */
export const PAINT_CHOICES_MAX = 500;
const STORAGE_PREFIX = 'flosschat:paint-choices:';

/** Which paint shows when nobody asked for another, first one worn. */
const PAINT_ORDER: readonly PaintSource[] = ['7tv', 'jiltv', 'solrino', 'bttv', 'chatterinoplus'];

export function isPaintSource(value: unknown): value is PaintSource {
  return PAINT_ORDER.includes(value as PaintSource);
}

export function shownPaintSource(worn: WornPaints, chosen: PaintSource | undefined): PaintSource | null {
  if (chosen && worn[chosen]) return chosen;
  return PAINT_ORDER.find((source) => worn[source]) ?? null;
}

/**
 * Which paint shows with every choice together: a command typed in this
 * channel first, then the pick on /badges (none: no paint), then the default.
 * A source they don't wear falls back to the default.
 */
export function shownPaintSourceFor(
  worn: WornPaints,
  command: PaintSource | undefined,
  pick: FlossChatPaintPick | null | undefined,
): PaintSource | null {
  if (command) return shownPaintSource(worn, command);
  if (pick?.source === 'none') return null;
  return shownPaintSource(worn, pick?.source);
}

/** Which badge shows, by the same rule as paints (no command for badges):
 *  their pick, a source they don't wear falling back to the other one. */
export function shownBadgeSourceFor(
  hasSevenTV: boolean,
  hasJilTV: boolean,
  pick: FlossChatBadgePick | null | undefined,
): BadgeSource | null {
  if (pick?.source === 'none') return null;
  if (hasSevenTV && hasJilTV) return pick?.source ?? '7tv';
  if (hasSevenTV) return '7tv';
  return hasJilTV ? 'jiltv' : null;
}

/** `7tv` / `jiltv` / `solrino` / `bttv` / `chatterino+` / `auto` (or `default`) from a command argument, else null. */
export function parsePaintChoice(value: string | undefined): PaintChoice | null {
  const word = (value ?? '').trim().toLowerCase();
  if (word === '7tv' || word === 'seventv') return '7tv';
  if (word === 'jiltv' || word === 'jil') return 'jiltv';
  if (word === 'solrino') return 'solrino';
  if (word === 'bttv' || word === 'betterttv') return 'bttv';
  if (word === 'chatterino+' || word === 'chatterinoplus' || word === 'c+') return 'chatterinoplus';
  if (word === 'auto' || word === 'default' || word === 'reset') return 'auto';
  return null;
}

export type PaintChoices = {
  /** What each chatter (`${platform}:${senderId}`) asked for. */
  readonly sources: ReadonlyMap<string, PaintSource>;
  /** The chatter's own choice. True when it changed what they asked for. */
  choose(key: string, choice: PaintChoice): boolean;
};

function readStored(storage: Storage | null, storageKey: string): Map<string, PaintSource> {
  const stored = new Map<string, PaintSource>();
  if (!storage) return stored;
  try {
    const raw: unknown = JSON.parse(storage.getItem(storageKey) ?? 'null');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return stored;
    for (const [key, value] of Object.entries(raw).slice(-PAINT_CHOICES_MAX)) {
      if (/^[a-z]+:[\w-]{1,64}$/.test(key) && isPaintSource(value)) stored.set(key, value);
    }
  } catch { /* unreadable storage: start empty */ }
  return stored;
}

/**
 * `channel` names the channel the choices belong to (empty: not remembered
 * past this session). `storage` defaults to the browser's localStorage.
 */
export function createPaintChoices(channel: string, storage?: Storage | null): PaintChoices {
  const storageKey = `${STORAGE_PREFIX}${channel}`;
  const store = channel
    ? storage === undefined
      ? (() => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } })()
      : storage
    : null;
  const chosen = readStored(store, storageKey);

  const save = () => {
    if (!store) return;
    try { store.setItem(storageKey, JSON.stringify(Object.fromEntries(chosen))); }
    catch { /* full or blocked storage: the choice still holds for this session */ }
  };

  return {
    sources: chosen,
    choose(key, choice) {
      const before = chosen.get(key);
      chosen.delete(key);
      if (choice !== 'auto') {
        chosen.set(key, choice);
        while (chosen.size > PAINT_CHOICES_MAX) {
          const oldest = chosen.keys().next();
          if (oldest.done) break;
          chosen.delete(oldest.value);
        }
      }
      save();
      return before !== chosen.get(key);
    },
  };
}
