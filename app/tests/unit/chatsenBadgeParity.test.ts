import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';

import chatsenHandler, {
  CHATSEN_APP_BADGES_URL,
  CHATSEN_BADGES_URL,
  parseChatsenAppBadges,
  parseChatsenCatalog,
  resetChatsenBadgesForTests,
  withChatsenAppBadges,
  type ChatsenBadge,
} from '@/api/twitch/chatsen-badges';

import {
  resetFixedProviderResourcesForTests,
} from '@/lib/server/fixedProviderProxy';

function jsonResponse(
  body: unknown,
): Response {
  return new Response(
    JSON.stringify(body),
    {
      headers: {
        'Content-Type':
          'application/json',
      },
    },
  );
}

function invoke(
  method = 'GET',
): Promise<{
  statusCode: number;
  body: unknown;
}> {
  let statusCode = 200;
  let body: unknown;

  const req = {
    method,
    query: {},
    headers: {},
    socket: {
      remoteAddress:
        '203.0.113.10',
    },
  } as unknown as ApiRequest;

  const res = {
    setHeader() {},
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as unknown as ApiResponse;

  return Promise.resolve(
    chatsenHandler(req, res),
  ).then(() => ({
    statusCode,
    body,
  }));
}

const fixture = {
  badges: [
    {
      name: 'developer',
      title: 'Chatsen Developer',
      image:
        'https://raw.githubusercontent.com/chatsen/resources/master/assets/nagato.gif',
    },
    {
      name: 'early_bird',
      title: 'Chatsen Early Bird',
      image:
        'https://raw.githubusercontent.com/chatsen/resources/master/assets/old_advice.png',
    },
    {
      name:
        'performance_artist',
      title: 'Chatsen Artist',
      image:
        'https://raw.githubusercontent.com/chatsen/resources/master/assets/CrayonTime.gif',
    },
  ],

  users: [
    {
      id: '693065895',
      name: 'chatsen',
      badges: [
        {
          badgeName:
            'developer',
        },
        {
          badgeName:
            'early_bird',
        },
      ],
    },

    {
      id: '136778668',
      name:
        'feelsdankman_trumpet',
      badges: [
        {
          badgeName:
            'early_bird',
        },
        {
          badgeName:
            'performance_artist',
        },
      ],
    },
  ],
};

afterEach(() => {
  resetFixedProviderResourcesForTests();
  resetChatsenBadgesForTests();
  vi.unstubAllGlobals();
});

describe(
  'Chatsen provider parity',
  () => {
    it(
      'reproduces Chatsen ids and immutable Twitch ownership',
      () => {
        expect(
          parseChatsenCatalog(
            fixture,
          ),
        ).toEqual([
          {
            id:
              'chatsen_5e8edd851d2fdfbd7415232c67367cc3',
            title:
              'Chatsen Developer',
            url:
              'https://raw.githubusercontent.com/chatsen/resources/master/assets/nagato.gif',
            users: [
              '693065895',
            ],
            usernames: [
              'chatsen',
            ],
          },
          {
            id:
              'chatsen_ba0ee6c93838feda513230066533e1de',
            title:
              'Chatsen Early Bird',
            url:
              'https://raw.githubusercontent.com/chatsen/resources/master/assets/old_advice.png',
            users: [
              '693065895',
              '136778668',
            ],
            usernames: [
              'chatsen',
              'feelsdankman_trumpet',
            ],
          },
          {
            id:
              'chatsen_e0ebc63d083045c9a5d602857b2d2e96',
            title:
              'Chatsen Artist',
            url:
              'https://raw.githubusercontent.com/chatsen/resources/master/assets/CrayonTime.gif',
            users: [
              '136778668',
            ],
            usernames: [
              'feelsdankman_trumpet',
            ],
          },
        ]);
      },
    );

    it(
      'fetches only the two official Chatsen lists',
      async () => {
        const fetchMock =
          vi.fn(
            async (
              input:
                RequestInfo
                | URL,
              init?:
                RequestInit,
            ) => {
              expect([CHATSEN_BADGES_URL, CHATSEN_APP_BADGES_URL]).toContain(String(input));

              expect(
                init?.redirect,
              ).toBe(
                'error',
              );

              return jsonResponse(
                String(input) === CHATSEN_APP_BADGES_URL ? [] : fixture,
              );
            },
          );

        vi.stubGlobal(
          'fetch',
          fetchMock,
        );

        const result =
          await invoke();

        expect(
          result.statusCode,
        ).toBe(200);

        expect(
          result.body,
        ).toEqual(
          parseChatsenCatalog(
            fixture,
          ),
        );

        expect(
          fetchMock,
        ).toHaveBeenCalledTimes(
          2,
        );
      },
    );

    const RESOURCES = 'https://raw.githubusercontent.com/chatsen/resources/master/assets';
    const tier = (users: string[]): ChatsenBadge => ({
      id: 'chatsen_tier1', title: 'Chatsen Patreon Tier 1', url: `${RESOURCES}/tier1.png`, users, usernames: [],
    });
    const appEntry = (id: string, name: string, users: unknown[], mipmap: unknown[] = [`${RESOURCES}/tier1.png`]) =>
      ({ id, name, mipmap, users });

    it("adds the people only the app's list names to the same badge", () => {
      const app = parseChatsenAppBadges([appEntry('7313273', 'Chatsen Patreon: Tier 1', ['2', '3', '3', 4, 'nobody'])])!;
      expect(withChatsenAppBadges([tier(['1', '2'])], app)).toEqual([tier(['1', '2', '3', '4'])]);
    });

    it('leaves everyone the resources list names with the badge it gives them', () => {
      const badges = [tier(['1']), { ...tier(['2']), id: 'chatsen_tier2', title: 'Chatsen Patreon Tier 2' }];
      const app = parseChatsenAppBadges([appEntry('7347648', 'Chatsen Patreon: Tier 2', ['1'])])!;
      expect(withChatsenAppBadges(badges, app)).toEqual(badges);
    });

    it("adds a badge only the app's list has, with art from Chatsen's own hosts", () => {
      const art = 'https://api.chatsen.app/account/badge-images/new-1.png';
      const app = parseChatsenAppBadges([
        appEntry('new', 'Chatsen New', ['5'], [art]),
        appEntry('elsewhere', 'Elsewhere', ['6'], ['https://attacker.com/a.png']),
        appEntry('empty', 'Nobody', []),
        null,
      ])!;
      expect(withChatsenAppBadges([tier(['1'])], app)).toEqual([
        tier(['1']),
        { id: expect.stringMatching(/^chatsen_[a-f0-9]{32}$/), title: 'Chatsen New', url: art, users: ['5'], usernames: [] },
      ]);
      expect(parseChatsenAppBadges({ badges: [] })).toBeNull();
    });

    it("answers with the resources list alone while the app's list is down", async () => {
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => (
        String(input) === CHATSEN_APP_BADGES_URL ? new Response('', { status: 503 }) : jsonResponse(fixture))));
      expect(await invoke()).toEqual({ statusCode: 200, body: parseChatsenCatalog(fixture) });
    });

    it(
      'rejects non-GET methods without upstream work',
      async () => {
        const fetchMock =
          vi.fn();

        vi.stubGlobal(
          'fetch',
          fetchMock,
        );

        const result =
          await invoke(
            'POST',
          );

        expect(
          result.statusCode,
        ).toBe(405);

        expect(
          fetchMock,
        ).not.toHaveBeenCalled();
      },
    );
  },
);
