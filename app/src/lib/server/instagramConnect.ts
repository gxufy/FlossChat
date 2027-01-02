/* Connect Instagram (accountConnect has the steps). */
import { createAccountConnectRoutes } from './accountConnect';
import { instagramSetup, saveInstagramAccount } from './instagramAccounts';
import { instagramAccountFromCode, instagramAuthorizeUrl } from './instagramApi';
import { recheckInstagramAccounts } from './instagramHub';

export const instagramConnect = createAccountConnectRoutes({
  platform: 'instagram',
  setup: instagramSetup,
  authorizeUrl: instagramAuthorizeUrl,
  async connect(app, code, redirectUri) {
    const grant = await instagramAccountFromCode(app, code, redirectUri);
    await saveInstagramAccount(grant);
    recheckInstagramAccounts();
    return [{ page: grant.username, name: grant.username }];
  },
});
