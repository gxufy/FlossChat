/*
 * The two routes behind a Connect button (Facebook, Instagram, X):
 *   GET /api/<platform>/connect[?popup=1] -> 302 to the platform's sign-in. The
 *     generator opens it in a small window (popup=1), which closes itself when
 *     it comes back; without it, it comes back to the generator. Sets a
 *     short-lived signed state cookie (CSRF protection for the callback).
 *   GET /api/<platform>/callback?code=…&state=… checks that cookie, has the
 *     platform's own code connect the accounts, then shows
 *     /<platform>/connected, which hands their names to the generator. Any
 *     failure says so there, and one line in the server log says which step
 *     failed (never the code or a token).
 * One sign-in can also serve something else (`others`): the cookie remembers what.
 */
import { CANONICAL_ORIGIN } from '@/lib/domains.mjs';
import type { ApiRequest, ApiResponse } from './apiTypes';
import { resolveNodeClientKey } from './clientIdentity';
import { createClientWindowLimit } from './clientWindowLimit';
import { takeOAuthState, writeOAuthState } from './session';
import { supportReturnOrigin } from './supportCheckout';

/** An account as the generator gets it: what names it in a link, and its title. */
export type ConnectedAccount = { page: string; name: string };

/** Nothing was connected, for a reason the streamer can do something about. */
export class ConnectRefused extends Error {
  constructor(readonly reason: 'no-pages' | 'no-comments' | 'no-instagram', detail: string) {
    super(detail);
    this.name = 'ConnectRefused';
  }
}

interface ConnectFlow<Setup> {
  authorizeUrl(setup: Setup, redirectUri: string, state: string): string;
  /** Swap the code for the accounts and keep them. */
  connect(setup: Setup, code: string, redirectUri: string, state: string): Promise<ConnectedAccount[]>;
}

export interface AccountConnectOptions<Setup> extends ConnectFlow<Setup> {
  platform: 'facebook' | 'instagram' | 'x';
  /** The platform's keys, or null while it isn't set up. */
  setup(): Setup | null;
  /** The same sign-in for something else (`?for=<name>`), and the page that hands its result over. */
  others?: Readonly<Record<string, ConnectFlow<Setup> & { returnTo: string }>>;
}

const LIMIT = { windowMs: 10 * 60_000, max: 20 };

export function createAccountConnectRoutes<Setup>({ platform, setup, others = {}, ...main }: AccountConnectOptions<Setup>) {
  const connectLimit = createClientWindowLimit(LIMIT);
  const callbackLimit = createClientWindowLimit(LIMIT);
  const mainFlow = { ...main, returnTo: `/${platform}/connected` };
  const popupPath = (returnTo: string) => `${returnTo}?popup=1`;
  const redirectUri = (req: ApiRequest) => `${supportReturnOrigin(req)}/api/${platform}/callback`;

  /** The keys, once the request may go on; it has been answered when this is null. */
  function admit(req: ApiRequest, res: ApiResponse, limit: typeof connectLimit): Setup | null {
    res.setHeader('Cache-Control', 'private, no-store');
    const ready = setup();
    if (!ready) {
      res.status(404).json({ error: 'Not found.' });
      return null;
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      res.status(405).json({ error: 'Method not allowed.' });
      return null;
    }
    if (!limit.admit(resolveNodeClientKey(req))) {
      res.setHeader('Retry-After', '600');
      res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
      return null;
    }
    return ready;
  }

  function connectHandler(req: ApiRequest, res: ApiResponse) {
    const ready = admit(req, res, connectLimit);
    if (!ready) return;
    const popup = req.query.popup === '1';
    const other = Object.keys(others).find((name) => name === req.query.for);
    const flow = other ? others[other]! : mainFlow;
    /* The sign-in always returns to the canonical origin, and cookies are per host. */
    if (process.env.NODE_ENV !== 'development' && req.headers.host !== new URL(CANONICAL_ORIGIN).host) {
      const query = [...(popup ? ['popup=1'] : []), ...(other ? [`for=${other}`] : [])].join('&');
      return res.redirect(302, `${CANONICAL_ORIGIN}/api/${platform}/connect${query ? `?${query}` : ''}`);
    }
    const state = writeOAuthState(res, popup ? popupPath(flow.returnTo) : flow.returnTo);
    if (!state) return res.status(404).json({ error: 'Not found.' });
    res.redirect(302, flow.authorizeUrl(ready, redirectUri(req), state));
  }

  async function callbackHandler(req: ApiRequest, res: ApiResponse): Promise<void> {
    const ready = admit(req, res, callbackLimit);
    if (!ready) return;
    const log = (outcome: string) => console.warn(`[${platform} connect] ${outcome}`);
    const checked = takeOAuthState(req, res, req.query.state);
    /* What it was for, and back to the window it started in: the Connect window, or the generator's tab. */
    const next = checked?.next ?? '';
    const flow = Object.values(others).find(({ returnTo }) => next === returnTo || next === popupPath(returnTo)) ?? mainFlow;
    const done = (fragment: string) =>
      res.redirect(302, `${next === popupPath(flow.returnTo) ? next : flow.returnTo}#${fragment}`);
    if (!checked) {
      log('failed: the state did not match (link expired or used twice, another browser, or the server restarted)');
      done('error=failed');
      return;
    }
    if (typeof req.query.error === 'string') {
      log(`cancelled (${req.query.error.replace(/[^a-z_]/gi, '').slice(0, 40) || 'no reason given'})`);
      done('error=cancelled');
      return;
    }
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    try {
      if (!code || code.length > 2048) throw new Error('no code');
      done(`pages=${encodeURIComponent(JSON.stringify(await flow.connect(ready, code, redirectUri(req), String(req.query.state))))}`);
    } catch (error) {
      log(`failed: ${error instanceof Error ? error.message : 'no answer'}`);
      done(`error=${error instanceof ConnectRefused ? error.reason : 'failed'}`);
    }
  }

  return {
    connect: connectHandler,
    callback: callbackHandler,
    resetLimitsForTests() {
      connectLimit.reset();
      callbackLimit.reset();
    },
  };
}
