/* GET /api/support/status -> { checkoutReady, signInReady, paypal?, stripe?, founderSlotsLeft, founderNext, founderUntil?, woo }
 *
 * Lets the (static) MultiChat page know whether to show its Support button,
 * and its Badges button (Twitch sign-in set up). 404 while the support page
 * is switched off, so both stay hidden.
 *
 * paypal: { clientId, env } when checkout is ready, for the PayPal buttons on
 * the support page. The client ID is public by design (it goes in the PayPal
 * script URL); the secret never leaves the server.
 * stripe: true when Stripe Checkout (card, Apple Pay, Google Pay, Cash App) is set up.
 * founderSlotsLeft: how many of the first FOUNDER_LIMIT Founder badges are
 * still open (null when the supporter store can't be read). founderNext: the
 * number the next Founder gets (null: none to get). founderUntil: the last day
 * to get one, while Founder stays open after the first FOUNDER_LIMIT.
 * woo: the current top donor, checkout target for first place, and the names
 * of past leaders (`previous`, newest first; left out when there are none).
 * Null if the store is unavailable.
 */
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';
import { checkoutDeps, stripeDeps } from '@/lib/server/supportCheckout';
import { signInReady } from '@/lib/server/twitchOAuth';
import { openSupporterStore } from '@/lib/server/supporterStore';
import { supportPageEnabled } from '@/lib/supportPage';
import { pastWooHolders, wooHolder } from '@/lib/server/gxufyBadges';
import { founderStatus, type FounderStatus } from '@/lib/founders';
import { wooTargetCents, type PastWooHolder, type WooHolder } from '@/lib/supporterTiers';

async function readFounderStatus(): Promise<FounderStatus | null> {
  try {
    const store = openSupporterStore();
    return store ? founderStatus(await store.founders()) : null;
  } catch {
    return null;
  }
}

async function wooStatus(): Promise<{ holder: WooHolder | null; targetCents: number; previous?: PastWooHolder[] } | null> {
  try {
    const store = openSupporterStore();
    if (!store) return null;
    const holder = await wooHolder(store);
    const previous = await pastWooHolders(store);
    return {
      holder,
      targetCents: wooTargetCents(holder?.totalCents ?? null),
      ...(previous.length ? { previous } : {}),
    };
  } catch {
    return null;
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!supportPageEnabled()) return res.status(404).json({ error: 'Not found.' });
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const deps = checkoutDeps();
  const founder = await readFounderStatus();
  return res.status(200).json({
    checkoutReady: deps !== null,
    signInReady: signInReady(),
    ...(deps ? { paypal: { clientId: deps.paypal.clientId, env: deps.paypal.env } } : {}),
    ...(stripeDeps() ? { stripe: true } : {}),
    founderSlotsLeft: founder?.left ?? null,
    founderNext: founder?.next ?? null,
    ...(founder?.until ? { founderUntil: founder.until } : {}),
    woo: await wooStatus(),
  });
}
