/* Owner tools: give FlossChat badges for free, for tests and giveaways.
 *
 * GET  /api/badges/give                                  -> { given, founders, extras }
 * POST /api/badges/give { login, tier? }                 -> { given }    give a tier (Sanctioned when left out) to a Twitch name
 * POST /api/badges/give { login, tier: 'founder', number? } -> { founders }   give Founder, with that number or the next free one
 * POST /api/badges/give { founder: twitchId, number }    -> { founders }   give a Founder, paid or given, another number
 * POST /api/badges/give { login, tier: 'woo' }           -> { extra }    give WOO, a seasonal or a private badge (lib/extraBadges)
 * POST /api/badges/give { takeBack: twitchId, badge? }   -> { takenBack }  take a given tier (or, with badge, a given Founder or one of those) back
 *
 * `founders` is everyone with the Founder badge and their number (lib/founders).
 * A number someone has is refused; it is free again once that Founder is taken
 * back or refunded. A given tier never counts toward Founder.
 *
 * Owner only; changes only from our own pages. The Twitch name is resolved
 * here to the account's immutable ID, exactly as a paid gift is, so the badge
 * lands on the account that really owns the name. Badges bought through
 * PayPal are never touched here: those go back only through a refund.
 * Overlays and /api/v1/badges pick the change up as they do a purchase.
 */
import { isExtraBadgeId } from '@/lib/extraBadges';
import { FOUNDER_MAX, isFounderNumber } from '@/lib/founders';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { resolveNodeClientKey } from '@/lib/server/clientIdentity';
import { createClientWindowLimit } from '@/lib/server/clientWindowLimit';
import { FixedProviderAdmissionError, fixedProviderClientKey } from '@/lib/server/fixedProviderProxy';
import { isOwner } from '@/lib/server/owner';
import { isSameOriginRequest, readSession } from '@/lib/server/session';
import { openSupporterStore } from '@/lib/server/supporterStore';
import { signInReady } from '@/lib/server/twitchOAuth';
import { normalizeSupportTwitchLogin } from '@/lib/supportPage';
import { isSupporterTierId } from '@/lib/supporterTiers';
import type { FounderResult, SupporterStore } from '@/lib/server/supporterStore';
import { resolveSupportTwitchUser } from '@/api/twitch/support-user';

const giveLimit = createClientWindowLimit({ windowMs: 10 * 60_000, max: 30 });

export function __resetGiveBadgeLimitForTests(): void {
  giveLimit.reset();
}

async function answerFounder(res: ApiResponse, store: SupporterStore, result: FounderResult, number: number | undefined) {
  if (result.status === 'taken') return res.status(409).json({ error: `#${number} belongs to ${result.by}. Give them another number first.` });
  if (result.status === 'already') return res.status(409).json({ error: number === undefined ? 'That account is already a Founder.' : `That account already has #${number}.` });
  if (result.status === 'full') return res.status(409).json({ error: `All ${FOUNDER_MAX} Founder numbers are taken.` });
  if (result.status === 'none') return res.status(404).json({ error: 'That account isn’t a Founder.' });
  return res.status(200).json({ founders: await store.founders() });
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  const store = openSupporterStore();
  if (!signInReady() || !store) return res.status(404).json({ error: 'Not found.' });
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const user = readSession(req);
  if (!user || !isOwner(user.id)) return res.status(403).json({ error: 'Forbidden.' });

  if (req.method === 'GET') {
    try {
      return res.status(200).json({
        given: await store.givenBadges(),
        founders: await store.founders(),
        extras: await store.givenExtras(),
      });
    } catch {
      return res.status(503).json({ error: 'Not available right now.' });
    }
  }

  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'Forbidden.' });
  if (!giveLimit.admit(resolveNodeClientKey(req))) {
    res.setHeader('Retry-After', '600');
    return res.status(429).json({ error: 'Too many changes. Try again in a few minutes.' });
  }
  const body = typeof req.body === 'object' && req.body !== null ? req.body as Record<string, unknown> : {};

  if ('takeBack' in body) {
    const id = typeof body.takeBack === 'string' ? body.takeBack.trim() : '';
    if (!/^\d{1,20}$/.test(id)) return res.status(400).json({ error: 'Unknown account.' });
    if (body.badge !== undefined && body.badge !== 'founder' && !isExtraBadgeId(body.badge)) return res.status(400).json({ error: 'Unknown badge.' });
    try {
      const takenBack = body.badge === 'founder'
        ? await store.takeBackGivenFounder(id)
        : isExtraBadgeId(body.badge)
        ? await store.takeBackExtra(id, body.badge)
        : await store.takeBackGivenBadge(id);
      return res.status(200).json({ takenBack });
    } catch {
      return res.status(503).json({ error: 'Could not save. Try again.' });
    }
  }

  if (body.number !== undefined && !isFounderNumber(body.number)) return res.status(400).json({ error: `Pick a number from 1 to ${FOUNDER_MAX}.` });
  const number = body.number;
  if ('founder' in body) {
    const id = typeof body.founder === 'string' ? body.founder.trim() : '';
    if (!/^\d{1,20}$/.test(id) || number === undefined) return res.status(400).json({ error: 'Unknown account.' });
    try {
      return await answerFounder(res, store, await store.setFounderNumber(id, number), number);
    } catch {
      return res.status(503).json({ error: 'Could not save. Try again.' });
    }
  }

  const login = normalizeSupportTwitchLogin(typeof body.login === 'string' ? body.login : '');
  if (!login) return res.status(400).json({ error: 'That is not a valid Twitch username.' });
  const founder = body.tier === 'founder';
  const extra = isExtraBadgeId(body.tier) ? body.tier : null;
  if (body.tier !== undefined && !founder && !extra && !isSupporterTierId(body.tier)) return res.status(400).json({ error: 'Unknown tier.' });
  const tier = isSupporterTierId(body.tier) ? body.tier : 'supporter';
  try {
    const account = await resolveSupportTwitchUser(login, fixedProviderClientKey(req));
    if (!account) return res.status(404).json({ error: 'No Twitch account found.' });
    const recipient = { id: account.id, login: account.login, displayName: account.displayName };
    if ((founder || extra) && isOwner(account.id)) return res.status(409).json({ error: 'That account already has every badge.' });
    if (extra) return res.status(200).json({ extra: await store.giveExtra(recipient, extra) });
    if (founder) return await answerFounder(res, store, await store.giveFounder(recipient, number), number);
    const given = await store.giveBadge(recipient, new Date(), tier);
    return res.status(200).json({ given });
  } catch (error) {
    if (error instanceof FixedProviderAdmissionError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
      return res.status(error.statusCode).json({ error: 'Twitch lookup is busy. Try again shortly.' });
    }
    return res.status(503).json({ error: 'Could not reach Twitch. Try again.' });
  }
}
