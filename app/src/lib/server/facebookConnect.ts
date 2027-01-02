/* Connect Facebook, and Instagram's "Count viewers", which needs the same sign-in (accountConnect has the steps). */
import { ConnectRefused, createAccountConnectRoutes } from './accountConnect';
import { facebookAuthorizeUrl, facebookPagesFromCode, INSTAGRAM_VIEWERS_SCOPES, linkedInstagrams } from './facebookGraph';
import { recheckFacebookPages } from './facebookHub';
import { facebookSetup, saveFacebookPages } from './facebookPages';
import { saveInstagramViewers } from './instagramViewers';

export const facebookConnect = createAccountConnectRoutes({
  platform: 'facebook',
  setup: facebookSetup,
  authorizeUrl: ({ app }, redirectUri, state) => facebookAuthorizeUrl(app, redirectUri, state),
  async connect({ app }, code, redirectUri) {
    const grants = await facebookPagesFromCode(app, code, redirectUri);
    if (!grants.length) throw new ConnectRefused('no-pages', 'no Pages: none chosen, or none Facebook would name');
    const saved = await saveFacebookPages(grants);
    recheckFacebookPages();
    return saved;
  },
  others: {
    instagram: {
      returnTo: '/instagram/viewers',
      authorizeUrl: ({ app }, redirectUri, state) => facebookAuthorizeUrl(app, redirectUri, state, INSTAGRAM_VIEWERS_SCOPES),
      /* The Pages only lead to their Instagram accounts: they aren't connected for chat by this. */
      async connect({ app }, code, redirectUri) {
        const pages = await facebookPagesFromCode(app, code, redirectUri);
        if (!pages.length) throw new ConnectRefused('no-pages', 'no Pages: none chosen, or none Facebook would name');
        const accounts = await linkedInstagrams(app, pages);
        if (!accounts.length) throw new ConnectRefused('no-instagram', 'no Instagram account linked to the chosen Pages');
        await saveInstagramViewers(accounts);
        return accounts.map(({ username }) => ({ page: username, name: username }));
      },
    },
  },
});
