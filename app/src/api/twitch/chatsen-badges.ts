import { createHash } from 'crypto';
import type { ApiRequest, ApiResponse } from '@/lib/server/apiTypes';

import { createBadgeListCopy } from '../../lib/server/badgeListCopy';
import {
  FixedProviderAdmissionError,
  discardFixedProviderBody,
  fixedProviderClientKey,
  readBoundedFixedProviderJson,
  runFixedProviderWork,
  withFixedProviderTimeout,
} from '../../lib/server/fixedProviderProxy';

import {
  validateCommunityBadgeAssetUrl,
} from '../../lib/server/communityBadgeAsset';

export const CHATSEN_BADGES_URL =
  'https://raw.githubusercontent.com/chatsen/resources/master/assets/data.json';

/* The list the Chatsen app reads. It names supporters the resources list
   doesn't, and the resources list names many more people than it does. */
export const CHATSEN_APP_BADGES_URL = 'https://api.chatsen.app/account/badges';

export const CHATSEN_BADGES_MAX_BYTES =
  1024 * 1024;

const REQUEST_TIMEOUT_MS = 5_000;
const APP_LIST_TIMEOUT_MS = 3_000;

const GENERIC_ERROR = {
  error: 'Unable to load Chatsen badges.',
};

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
  + 'AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36';

export type ChatsenBadge = {
  id: string;
  title: string;
  url: string;
  users: string[];
  usernames: string[];
};

type ChatsenDefinition = {
  name: string;
  title: string;
  url: string;
};

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
  );
}

function text(
  value: unknown,
  max = 160,
): string {
  if (typeof value !== 'string') return '';

  const result = value.trim();

  return result.length <= max
    ? result
    : '';
}

function twitchId(value: unknown): string {
  const result =
    typeof value === 'number'
    && Number.isFinite(value)
      ? String(value)
      : text(value, 25);

  return /^\d{1,25}$/.test(result)
    ? result
    : '';
}

function twitchLogin(value: unknown): string {
  const result =
    text(value, 25).toLowerCase();

  return /^[a-z0-9_]{1,25}$/.test(result)
    ? result
    : '';
}

function chatsenId(name: string): string {
  return `chatsen_${createHash('md5')
    .update(name)
    .digest('hex')}`;
}

export function parseChatsenCatalog(
  value: unknown,
): ChatsenBadge[] | null {
  if (
    !isRecord(value)
    || !Array.isArray(value.badges)
    || !Array.isArray(value.users)
  ) {
    return null;
  }

  const definitions: ChatsenDefinition[] = [];
  const definitionsByName =
    new Map<string, ChatsenDefinition>();

  for (const raw of value.badges) {
    if (!isRecord(raw)) continue;

    const name =
      text(raw.name, 100).toLowerCase();

    if (
      !name
      || !/^[a-z0-9_]+$/.test(name)
      || definitionsByName.has(name)
    ) {
      continue;
    }

    const url =
      validateCommunityBadgeAssetUrl(
        raw.image,
        'chatsen',
      );

    if (!url) continue;

    const definition: ChatsenDefinition = {
      name,
      title:
        text(raw.title)
        || name,
      url,
    };

    definitions.push(definition);
    definitionsByName.set(
      name,
      definition,
    );
  }

  const owners = new Map<
    string,
    {
      users: string[];
      usernames: string[];
    }
  >();

  for (const definition of definitions) {
    owners.set(definition.name, {
      users: [],
      usernames: [],
    });
  }

  /*
   * The timestamps in Chatsen's static resources are metadata.
   * Ownership is the user.badges[].badgeName relationship itself.
   */
  for (const rawUser of value.users) {
    if (
      !isRecord(rawUser)
      || !Array.isArray(rawUser.badges)
    ) {
      continue;
    }

    const id = twitchId(rawUser.id);
    if (!id) continue;

    const login =
      twitchLogin(rawUser.name);

    for (const rawOwned of rawUser.badges) {
      if (!isRecord(rawOwned)) continue;

      const badgeName =
        text(
          rawOwned.badgeName,
          100,
        ).toLowerCase();

      const badgeOwners =
        owners.get(badgeName);

      if (!badgeOwners) continue;

      if (!badgeOwners.users.includes(id)) {
        badgeOwners.users.push(id);
      }

      if (
        login
        && !badgeOwners.usernames.includes(login)
      ) {
        badgeOwners.usernames.push(login);
      }
    }
  }

  return definitions.flatMap(
    (definition) => {
      const badgeOwners =
        owners.get(definition.name);

      if (
        !badgeOwners
        || badgeOwners.users.length === 0
      ) {
        return [];
      }

      return [{
        id: chatsenId(definition.name),
        title: definition.title,
        url: definition.url,
        users: badgeOwners.users,
        usernames:
          badgeOwners.usernames,
      }];
    },
  );
}

/** The badges in the app's list, or null when this is no badge list. */
export function parseChatsenAppBadges(value: unknown): ChatsenBadge[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((raw: unknown): ChatsenBadge[] => {
    if (!isRecord(raw)) return [];
    const id = text(raw.id, 100);
    const images: unknown[] = Array.isArray(raw.mipmap) ? raw.mipmap : [];
    const url = images
      .map((image) => validateCommunityBadgeAssetUrl(image, 'chatsen'))
      .filter(Boolean)
      .at(-1);
    const users = [...new Set((Array.isArray(raw.users) ? raw.users : []).map(twitchId).filter(Boolean))];
    return id && url && users.length
      ? [{ id: chatsenId(id), title: text(raw.name) || 'Chatsen', url, users, usernames: [] }]
      : [];
  });
}

/* "Chatsen Patreon: Tier 1" in the app's list is "Chatsen Patreon Tier 1" here. */
const titleKey = (title: string) => title.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The resources list, plus the people only the app's list names. Anyone the
 * resources list already gives a badge keeps exactly what it says.
 */
export function withChatsenAppBadges(badges: ChatsenBadge[], appBadges: ChatsenBadge[]): ChatsenBadge[] {
  const known = new Set(badges.flatMap((badge) => badge.users));
  const merged = badges.map((badge) => ({ ...badge, users: [...badge.users] }));
  const byTitle = new Map(merged.map((badge) => [titleKey(badge.title), badge]));
  for (const appBadge of appBadges) {
    const users = appBadge.users.filter((user) => !known.has(user));
    if (!users.length) continue;
    const same = byTitle.get(titleKey(appBadge.title));
    if (same) {
      same.users.push(...users.filter((user) => !same.users.includes(user)));
    } else {
      const added = { ...appBadge, users };
      merged.push(added);
      byTitle.set(titleKey(added.title), added);
    }
  }
  return merged;
}

const appList = createBadgeListCopy('chatsen-app-badges', () =>
  withFixedProviderTimeout(APP_LIST_TIMEOUT_MS, async (signal) => {
    const response = await fetch(CHATSEN_APP_BADGES_URL, {
      signal,
      redirect: 'error',
      headers: { Accept: 'application/json', 'User-Agent': 'FlossChat (+https://flosschat.app)' },
    });
    if (!response.ok) {
      await discardFixedProviderBody(response);
      throw new Error('Chatsen app badge lookup failed');
    }
    const badges = parseChatsenAppBadges(await readBoundedFixedProviderJson(response, CHATSEN_BADGES_MAX_BYTES));
    if (!badges) throw new Error('Chatsen app badge list unreadable');
    return badges;
  }));

export const resetChatsenBadgesForTests = () => appList.resetForTests();

export default async function handler(
  req: ApiRequest,
  res: ApiResponse,
) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');

    return res.status(405).json({
      error: 'Method not allowed.',
    });
  }

  try {
    const clientKey = fixedProviderClientKey(req);
    /* Without the app's list the resources list still stands on its own. */
    const appBadges = appList.get(clientKey).catch((): ChatsenBadge[] => []);
    const raw =
      await runFixedProviderWork({
        key: 'chatsen-official-resources',
        clientKey,

        run: () =>
          withFixedProviderTimeout(
            REQUEST_TIMEOUT_MS,
            async (signal) => {
              const response =
                await fetch(
                  CHATSEN_BADGES_URL,
                  {
                    signal,
                    redirect: 'error',
                    headers: {
                      Accept:
                        'application/json',
                      'User-Agent':
                        USER_AGENT,
                    },
                  },
                );

              if (!response.ok) {
                await discardFixedProviderBody(
                  response,
                );

                throw new Error(
                  'Chatsen resource lookup failed',
                );
              }

              return readBoundedFixedProviderJson(
                response,
                CHATSEN_BADGES_MAX_BYTES,
              );
            },
          ),
      });

    const badges =
      parseChatsenCatalog(raw);

    if (badges === null) {
      return res
        .status(502)
        .json(GENERIC_ERROR);
    }

    res.setHeader(
      'Cache-Control',
      'public, s-maxage=1800, stale-while-revalidate=3600',
    );

    return res
      .status(200)
      .json(withChatsenAppBadges(badges, await appBadges));
  } catch (error) {
    if (
      error
      instanceof FixedProviderAdmissionError
    ) {
      res.setHeader(
        'Retry-After',
        String(
          error.retryAfterSeconds,
        ),
      );

      return res
        .status(error.statusCode)
        .json(GENERIC_ERROR);
    }

    return res
      .status(502)
      .json(GENERIC_ERROR);
  }
}
