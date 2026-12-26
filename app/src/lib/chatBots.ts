/*
 * Who in a chat is a bot. Bots are hidden unless the overlay's "Show these
 * bots" setting names them (multichatMessageModel's message filter).
 */
import type { UnifiedMessage } from './types';

/* Bots that chat in many channels, by the name they have on any platform.
   Most are caught by the signs below as well; this covers the ones without a
   moderator badge, or whose name does not say what they are. */
const KNOWN_BOTS: ReadonlySet<string> = new Set([
  'streamelements', 'streamlabs', 'nightbot', 'moobot',
  'titlechange_bot', 'supibot', 'pajbot', 'huwobot',
  'oshbt', 'spanixbot', 'potatbotat', 'streamqbot', 'twirapp',
  'fossabot', 'wizebot', 'wzbot', 'botisimo', 'sery_bot', 'soundalerts',
  'botrix', 'botrixoficial', 'kickbot', 'kicklet',
  'pokemoncommunitygame', 'kofistreambot', 'streamstickers', 'own3d', 'blerp',
  'playwithviewersbot', 'tangiabot', 'songlistbot', 'creatisbot',
  'dixperbro', 'stay_hydrated_bot', 'mixitupapp', 'overlayexpert',
  'streamlootsbot', 'pretzelrocks', 'restreambot', 'lolrankbot', 'trackerggbot',
  'phantombot', 'deepbot', 'coebot', 'buttsbot', 'vivbot', 'xanbot',
  'snusbot', 'gempbot', 'okayegbot', 'turtegbot', 'susgeebot', 'notedbot',
  'pollmapebot', 'ftk789_bot', 'poggspin', 'chatvote', '7overlay',
  'irlserver', 'irlhosting',
]);

/* The badge Twitch ("Chat Bot") and Kick give a bot's own messages. */
const BOT_BADGES: ReadonlySet<string> = new Set(['bot-badge', 'bot']);
const MODERATOR_BADGES: ReadonlySet<string> = new Set(['moderator', 'lead_moderator']);

/* A name that ends in "bot", but not one of the words and surnames that do. */
const BOT_NAME = /bot$/;
const NOT_A_BOT_NAME = /(?:robot|abbot|talbot|cabot|turbot)$/;

/* YouTube names arrive as "@Handle"; the same account on Twitch is "handle".
   Comparing without the "@" lets one bot list cover both. */
export function chatNameKey(name: string): string {
  return name.trim().replace(/^@/, '').toLowerCase();
}

/** `names`: every name the sender goes by, as `chatNameKey`s. */
export function isChatBot(message: Pick<UnifiedMessage, 'badges' | 'channelBot'>, names: readonly string[]): boolean {
  if (message.channelBot || names.some((name) => KNOWN_BOTS.has(name))) return true;
  if (message.badges.some((badge) => BOT_BADGES.has(badge.type))) return true;
  /* A channel's own bot under its own name is nearly always a moderator. */
  return names.some((name) => BOT_NAME.test(name) && !NOT_A_BOT_NAME.test(name))
    && message.badges.some((badge) => MODERATOR_BADGES.has(badge.type));
}
