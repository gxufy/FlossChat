/* Connect X (accountConnect has the steps). */
import { createHash, createHmac } from 'node:crypto';
import { xAccountName } from '../xBroadcast';
import { createAccountConnectRoutes } from './accountConnect';
import { sessionSecret } from './session';
import { recheckXAccounts } from './xAccountHub';
import { saveXAccount, xSetup } from './xAccounts';
import { connectXAccount, xAuthorizeUrl } from './xApi';

/* The sign-in's one-time secret (PKCE). Made from its state, so the callback can
   make it again and the browser never has it. */
const verifierOf = (state: string): string => createHmac('sha256', sessionSecret() ?? '').update(`x code verifier ${state}`).digest('base64url');

export const xConnect = createAccountConnectRoutes({
  platform: 'x',
  setup: xSetup,
  authorizeUrl: (app, redirectUri, state) =>
    xAuthorizeUrl(app, redirectUri, state, createHash('sha256').update(verifierOf(state)).digest('base64url')),
  async connect(app, code, redirectUri, state) {
    const account = await connectXAccount(app, code, redirectUri, verifierOf(state));
    await saveXAccount(account);
    recheckXAccounts();
    return [{ page: xAccountName(`@${account.username}`), name: `@${account.username}` }];
  },
});
