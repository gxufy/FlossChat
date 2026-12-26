/*
 * The name paint a Twitch chatter wears on Solrino, for the overlay, the
 * generator's preview and /badges. Who wears which paint is in Solrino's badge
 * list (communityBadges); what a paint looks like comes from our server, asked
 * for once when someone wearing it turns up.
 */
import { solrinoPaintIdFor } from './communityBadges';
import { SOLRINO_PAINT_ID_RE, parseSolrinoPaintView, type SolrinoPaintView } from './solrinoPaintsContract';

const FRESH_MS = 30 * 60_000;
const RETRY_MS = 60_000;
/* The server's first answer waits for Solrino's whole paint file. */
const TIMEOUT_MS = 15_000;
const MAX_PAINTS = 300;

type Kept = { view: Promise<SolrinoPaintView | null>; until: number };
const kept = new Map<string, Kept>();

async function requestPaint(id: string): Promise<SolrinoPaintView | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`/api/twitch/solrino-paint?id=${id}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json() as { paint?: unknown } | null;
    return parseSolrinoPaintView(body?.paint);
  } finally {
    clearTimeout(timer);
  }
}

function paintView(id: string): Promise<SolrinoPaintView | null> {
  const before = kept.get(id);
  if (before && Date.now() < before.until) return before.view;
  const entry: Kept = { until: Number.POSITIVE_INFINITY, view: Promise.resolve(null) };
  entry.view = requestPaint(id).then((view) => {
    entry.until = Date.now() + FRESH_MS;
    return view;
  }, () => {
    entry.until = Date.now() + RETRY_MS;
    return before?.view ?? null;
  });
  kept.set(id, entry);
  while (kept.size > MAX_PAINTS) {
    const oldest = kept.keys().next();
    if (oldest.done) break;
    kept.delete(oldest.value);
  }
  return entry.view;
}

/** The Solrino paint this Twitch user wears, or null (none, or it can't be had
 *  right now). Never rejects. */
export async function lookupSolrinoPaint(userId: string): Promise<SolrinoPaintView | null> {
  const id = await solrinoPaintIdFor(userId);
  return id && SOLRINO_PAINT_ID_RE.test(id) ? paintView(id) : null;
}

export function __resetSolrinoPaintsForTests(): void {
  kept.clear();
}
