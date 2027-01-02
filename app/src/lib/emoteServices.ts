/*
 * The services whose emotes an overlay can show, each with its own switch.
 * They show in every chat (lib/streamerEmotes); an emote's picture says which
 * service it is from.
 */
export type EmoteServices = { sevenTV: boolean; bttv: boolean; ffz: boolean; jiltv: boolean };

export type EmoteSwitches = {
  sevenTVEmotesEnabled: boolean;
  bttvEmotesEnabled?: boolean;
  ffzEmotesEnabled?: boolean;
  jiltvEmotesEnabled?: boolean;
};

/** The services switched on. BTTV and FFZ follow 7TV's switch where they have
 *  none of their own, as in links from before they did. */
export function emoteServices(config: EmoteSwitches): EmoteServices {
  return {
    sevenTV: config.sevenTVEmotesEnabled,
    bttv: config.bttvEmotesEnabled ?? config.sevenTVEmotesEnabled,
    ffz: config.ffzEmotesEnabled ?? config.sevenTVEmotesEnabled,
    jiltv: config.jiltvEmotesEnabled === true,
  };
}

export function anyEmoteService(services: EmoteServices): boolean {
  return services.sevenTV || services.bttv || services.ffz || services.jiltv;
}

export function emoteServiceOf(image: string): keyof EmoteServices {
  if (image.startsWith('https://cdn.jiltv.app/')) return 'jiltv';
  if (image.startsWith('https://cdn.betterttv.net/emote/')) return 'bttv';
  if (/^https:\/\/cdn\.(?:frankerfacez\.com|betterttv\.net\/frankerfacez)/.test(image)) return 'ffz';
  return 'sevenTV';
}

/** The emotes of the services switched on (the same list when that is all of them). */
export function emotesOfServices<T extends { image: string }>(emotes: T[], services: EmoteServices): T[] {
  return emotes.every((emote) => services[emoteServiceOf(emote.image)])
    ? emotes
    : emotes.filter((emote) => services[emoteServiceOf(emote.image)]);
}
