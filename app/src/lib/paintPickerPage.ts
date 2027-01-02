/*
 * The paint picker on /badges: which paint the signed-in chatter's name shows
 * in FlossChat overlays (the one they wear on 7TV, JilTV, Solrino, BTTV or Chatterino+, or
 * none), read from /api/auth/me, and the name drawn the way the overlay
 * will draw it (lib/paintChoice, lib/messageCosmetics). Also where they
 * change what they wear on those sites themselves.
 *
 * Browser-safe.
 */
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import { buildBttvPaintStyle } from '@/lib/bttvPaints';
import { buildChatterinoPlusPaintStyle, type ChatterinoPlusPaintView } from '@/lib/chatterinoPlusPaints';
import { buildJilTVPaintStyle, type JilTVPaintView } from '@/lib/jiltvCosmeticsContract';
import type { SevenTVPaint } from '@/lib/kick';
import { buildPaintStyle } from '@/lib/messageCosmetics';
import { isPaintSource, shownPaintSourceFor, type PaintSource } from '@/lib/paintChoice';
import { SOLRINO_ASSET_ORIGIN, buildSolrinoPaintStyle, type SolrinoPaintView } from '@/lib/solrinoPaintsContract';

/** Their pick: `auto` is the default (7TV's, else JilTV's, else Solrino's, else BTTV's, else Chatterino+'s). */
export type PaintDraft = { source: 'auto' | PaintSource | 'none' };

export const DEFAULT_PAINT: PaintDraft = { source: 'auto' };

/** Their badge pick, for when they wear both a 7TV and a JilTV badge: the
 *  same choices between those two, and the same default. */
export type BadgePickDraft = { source: 'auto' | '7tv' | 'jiltv' | 'none' };

export const DEFAULT_BADGE_PICK: BadgePickDraft = { source: 'auto' };

const SEVENTV_ID = /^[0-9A-Za-z]{10,40}$/;

/** JilTV's page where a signed-in account picks the paint and badge it wears. */
export const JILTV_COSMETICS_URL = 'https://jiltv.app/cosmetics';

/** Solrino's page where a signed-in account picks the paint it wears. */
export const SOLRINO_PAINTS_URL = `${SOLRINO_ASSET_ORIGIN}/badges`;

/** BTTV's page where a Pro account picks its name effect. */
export const BTTV_PAINTS_URL = 'https://betterttv.com/dashboard/account/appearance';

/** Chatterino+'s page where a PLUS account makes and picks its paint. */
export const CHATTERINO_PLUS_PAINTS_URL = 'https://chat.eblo.id';

/** The BTTV effect someone wears, and the name colour it is drawn over. */
export type WornBttvPaint = { id: string; color: string };

/** Their own cosmetics page on 7tv.app (7TV's home page when the account is unknown). */
export function sevenTVCosmeticsUrl(sevenTVId: string | null | undefined): string {
  return sevenTVId && SEVENTV_ID.test(sevenTVId)
    ? `https://7tv.app/users/${sevenTVId}/cosmetics`
    : 'https://7tv.app';
}

/** A name drawn in a paint, as an inline style object (see web cssText). */
export type PaintedName = Record<string, string>;

/** The saved pick from /api/auth/me (anything else: the default). */
export function paintDraftFrom(raw: unknown): PaintDraft {
  if (!raw || typeof raw !== 'object') return DEFAULT_PAINT;
  const { source } = raw as { source?: unknown };
  return isPaintSource(source) || source === 'none' ? { source } : DEFAULT_PAINT;
}

/** The saved badge pick from /api/auth/me (anything else: the default). */
export function badgePickFrom(raw: unknown): BadgePickDraft {
  const { source } = paintDraftFrom(raw);
  return source === 'solrino' || source === 'bttv' || source === 'chatterinoplus' ? DEFAULT_BADGE_PICK : { source };
}

/** Their 7TV account from /api/badges/seventv-account (null: none or unknown). */
export function sevenTVAccountFrom(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { sevenTVId } = body as { sevenTVId?: unknown };
  return typeof sevenTVId === 'string' && SEVENTV_ID.test(sevenTVId) ? sevenTVId : null;
}

/** A 7TV paint on a name (undefined when it draws nothing). */
export function sevenTVPaintedName(paint: SevenTVPaint): PaintedName | undefined {
  const { background, filter } = buildPaintStyle(paint, true);
  if (!background) return undefined;
  return {
    background,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    textShadow: 'none',
    ...(filter ? { filter } : {}),
  };
}

function sizedPaintedName(
  style: { background: string; filter: string; size?: string; repeat?: string; position?: string; animation?: string },
): PaintedName | undefined {
  if (!style.background) return undefined;
  return {
    background: style.background,
    ...(style.size ? { backgroundSize: style.size } : {}),
    ...(style.repeat ? { backgroundRepeat: style.repeat } : {}),
    ...(style.position ? { backgroundPosition: style.position } : {}),
    ...(style.animation ? { animation: style.animation } : {}),
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    textShadow: 'none',
    ...(style.filter ? { filter: style.filter } : {}),
  };
}

/** A JilTV paint on a name (undefined when it draws nothing). */
export function jiltvPaintedName(paint: JilTVPaintView, reducedMotion = false): PaintedName | undefined {
  return sizedPaintedName(buildJilTVPaintStyle(paint, true, reducedMotion));
}

/** A Solrino paint on a name (undefined when it draws nothing). */
export function solrinoPaintedName(paint: SolrinoPaintView, reducedMotion = false): PaintedName | undefined {
  return sizedPaintedName(buildSolrinoPaintStyle(paint, true, reducedMotion));
}

/** A BTTV name effect on a name (its motion needs BTTV_PAINT_CSS on the page). */
export function bttvPaintedName(paint: WornBttvPaint, reducedMotion = false): PaintedName | undefined {
  return sizedPaintedName(buildBttvPaintStyle(paint.id, paint.color, true, reducedMotion));
}

/** A Chatterino+ paint on a name (its motion needs CHATTERINO_PLUS_PAINT_CSS on the page). */
export function chatterinoPlusPaintedName(paint: ChatterinoPlusPaintView, color = '', reducedMotion = false): PaintedName | undefined {
  return sizedPaintedName(buildChatterinoPlusPaintStyle(paint, color, true, reducedMotion));
}

/** Their name in the live preview, as FlossChat overlays will draw it with
 *  this pick (undefined: no paint). */
export function previewPaintedName(
  draft: PaintDraft,
  identity: PreviewIdentityResponse | null,
  jiltv: JilTVPaintView | null,
  reducedMotion = false,
  solrino: SolrinoPaintView | null = null,
  bttv: WornBttvPaint | null = null,
  chatterinoPlus: ChatterinoPlusPaintView | null = null,
): PaintedName | undefined {
  const sevenTV = identity?.providers['7TV']?.resources.paint ?? null;
  const pick = draft.source === 'auto' ? null : { source: draft.source };
  const shown = shownPaintSourceFor(
    { '7tv': Boolean(sevenTV), jiltv: Boolean(jiltv), solrino: Boolean(solrino), bttv: Boolean(bttv), chatterinoplus: Boolean(chatterinoPlus) },
    undefined,
    pick,
  );
  if (shown === '7tv' && sevenTV) return sevenTVPaintedName(sevenTV);
  if (shown === 'jiltv' && jiltv) return jiltvPaintedName(jiltv, reducedMotion);
  if (shown === 'solrino' && solrino) return solrinoPaintedName(solrino, reducedMotion);
  if (shown === 'bttv' && bttv) return bttvPaintedName(bttv, reducedMotion);
  if (shown === 'chatterinoplus' && chatterinoPlus) {
    return chatterinoPlusPaintedName(chatterinoPlus, identity?.identity.chatColor ?? '', reducedMotion);
  }
  return undefined;
}

/** The body /api/badges/paint takes for this pick. */
export function paintRequestBody(draft: PaintDraft): { source: PaintDraft['source'] } {
  return { source: draft.source };
}
