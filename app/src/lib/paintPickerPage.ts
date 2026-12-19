/*
 * The paint picker on /badges: which paint the signed-in chatter's name shows
 * in FlossChat overlays (the one they wear on 7TV, the one they wear on JilTV,
 * or none), read from /api/auth/me, and the name drawn the way the overlay
 * will draw it (lib/paintChoice, lib/messageCosmetics). Also where they
 * change what they wear on 7TV and JilTV themselves.
 *
 * Browser-safe.
 */
import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
import { buildJilTVPaintStyle, type JilTVPaintView } from '@/lib/jiltvCosmeticsContract';
import type { SevenTVPaint } from '@/lib/kick';
import { buildPaintStyle } from '@/lib/messageCosmetics';
import { shownPaintSourceFor } from '@/lib/paintChoice';

/** Their pick: `auto` is the default (7TV's, else JilTV's). */
export type PaintDraft = { source: 'auto' | '7tv' | 'jiltv' | 'none' };

export const DEFAULT_PAINT: PaintDraft = { source: 'auto' };

const SEVENTV_ID = /^[0-9A-Za-z]{10,40}$/;

/** JilTV's page where a signed-in account picks the paint and badge it wears. */
export const JILTV_COSMETICS_URL = 'https://jiltv.app/cosmetics';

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
  return source === '7tv' || source === 'jiltv' || source === 'none' ? { source } : DEFAULT_PAINT;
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

/** A JilTV paint on a name (undefined when it draws nothing). */
export function jiltvPaintedName(paint: JilTVPaintView, reducedMotion = false): PaintedName | undefined {
  const style = buildJilTVPaintStyle(paint, true, reducedMotion);
  if (!style.background) return undefined;
  return {
    background: style.background,
    ...(style.size ? { backgroundSize: style.size } : {}),
    ...(style.repeat ? { backgroundRepeat: style.repeat } : {}),
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    textShadow: 'none',
    ...(style.filter ? { filter: style.filter } : {}),
  };
}

/** Their name in the live preview, as FlossChat overlays will draw it with
 *  this pick (undefined: no paint). */
export function previewPaintedName(
  draft: PaintDraft,
  identity: PreviewIdentityResponse | null,
  jiltv: JilTVPaintView | null,
  reducedMotion = false,
): PaintedName | undefined {
  const sevenTV = identity?.providers['7TV']?.resources.paint ?? null;
  const pick = draft.source === 'auto' ? null : { source: draft.source };
  const shown = shownPaintSourceFor(Boolean(sevenTV), Boolean(jiltv), undefined, pick);
  if (shown === '7tv' && sevenTV) return sevenTVPaintedName(sevenTV);
  if (shown === 'jiltv' && jiltv) return jiltvPaintedName(jiltv, reducedMotion);
  return undefined;
}

/** The body /api/badges/paint takes for this pick. */
export function paintRequestBody(draft: PaintDraft): { source: PaintDraft['source'] } {
  return { source: draft.source };
}
