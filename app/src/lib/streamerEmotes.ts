/*
 * Which emotes each chat besides Twitch's shows: the streamer's own, from every
 * service switched on, whatever the platform.
 *
 * FFZ, BTTV and JilTV know a streamer by their Twitch account (BTTV by their
 * YouTube channel too), so their other chats show that account's emotes: the
 * one 7TV says is linked to the channel, else the overlay's own Twitch
 * channel. With no Twitch account known, the services' global emotes show.
 *
 * 7TV has emote sets of its own for Kick, YouTube and X. A chat 7TV doesn't
 * know (TikTok, Rumble, a stream's link on X, an account not linked there)
 * shows the set of the overlay's other channels.
 *
 * On a shared name the order is Twitch's (lib/twitchEmotes): FFZ, BTTV, JilTV,
 * 7TV, a later one winning. Twitch's own list is loaded there, not here.
 */
import { applyBttvEmoteChange, type BttvChanges, type BttvEmoteChange } from './bttvLive';
import { anyEmoteService, type EmoteServices } from './emoteServices';
import { getSevenTVGlobalEmotes, type SevenTVChannelAnswer, type SevenTVEmote } from './kick';
import { resolveSevenTVEmoteSet } from './sevenTVEmoteSetCache';
import { isSevenTVPlatform, type SevenTVPlatform } from './sevenTVPlatforms';
import { loadSharedEmotes, type EmoteAccount } from './twitchEmotes';
import type { Platform } from './types';

/** Whose 7TV set stands in for a chat without one, first one found. */
const STAND_IN_ORDER: readonly SevenTVPlatform[] = ['twitch', 'kick', 'youtube', 'x'];
/** The same for X, where the streamer's own X account goes first. */
const X_ORDER: readonly SevenTVPlatform[] = ['x', 'twitch', 'kick', 'youtube'];

/** `twitch:<id>`, `youtube:<channel id>`, or `global` for no account. */
type AccountKey = string;
const GLOBAL: AccountKey = 'global';

function accountOf(key: AccountKey): EmoteAccount {
  const id = key.slice(key.indexOf(':') + 1);
  if (key.startsWith('twitch:')) return { twitchId: id };
  return key.startsWith('youtube:') ? { youtubeId: id } : {};
}

function sameEmotes(a: readonly SevenTVEmote[], b: readonly SevenTVEmote[]): boolean {
  return a === b || (a.length === b.length && a.every((emote, index) => (
    emote.name === b[index].name && emote.image === b[index].image
  )));
}

export interface StreamerEmotes {
  /** 7TV's answer for one of the overlay's channels. */
  learn(platform: SevenTVPlatform, answer: SevenTVChannelAnswer): void;
  /** The overlay's own channel, once its id is known. */
  channel(platform: 'twitch' | 'youtube', id: string): void;
  /** This chat shows a list kept from last time: nothing until the new one is whole. */
  hold(platform: Platform): void;
  /** Asks for 7TV's global emotes, or takes ones just loaded. */
  loadGlobal(emotes?: SevenTVEmote[]): Promise<void>;
  /** An emote added, renamed or removed on BTTV. */
  bttvChange(account: AccountKey, change: BttvEmoteChange): void;
  /** Asks FFZ, BTTV and JilTV again. */
  reload(): Promise<void>;
  stop(): void;
}

export function createStreamerEmotes({ platforms, services, changes, onEmotes, onAccount }: {
  /** The chats shown, Twitch's aside. */
  platforms: readonly Platform[];
  services: EmoteServices;
  changes: BttvChanges;
  /** A chat's new list; `whole` once every service has answered for it. */
  onEmotes(platform: Platform, emotes: SevenTVEmote[], whole: boolean): void;
  /** An account whose emotes are shown (to follow its changes). */
  onAccount?(account: AccountKey): void;
}): StreamerEmotes {
  const answers = new Map<SevenTVPlatform, SevenTVChannelAnswer>();
  const own: { twitch?: string; youtube?: string } = {};
  const shared = new Map<AccountKey, SevenTVEmote[]>();
  const asked = new Set<AccountKey>();
  /** Sets a streamer uses on X other than the one of the channel that named it. */
  const xSets = new Map<string, SevenTVEmote[]>();
  const held = new Set<Platform>();
  const given = new Map<Platform, { emotes: SevenTVEmote[]; whole: boolean }>();
  let global: SevenTVEmote[] | null = null;
  let stopped = false;
  const active = platforms.length > 0 && anyEmoteService(services);
  const usesShared = services.bttv || services.ffz || services.jiltv;

  function accountsFor(platform: Platform): AccountKey[] {
    if (!usesShared) return [];
    const linked = isSevenTVPlatform(platform) ? answers.get(platform)?.twitchId : undefined;
    const twitchId = linked ?? own.twitch
      ?? STAND_IN_ORDER.map((other) => answers.get(other)?.twitchId).find(Boolean);
    return [
      twitchId ? `twitch:${twitchId}` : GLOBAL,
      ...(platform === 'youtube' && own.youtube && services.bttv ? [`youtube:${own.youtube}`] : []),
    ];
  }

  function sevenTVSet(platform: Platform): SevenTVEmote[] {
    if (platform === 'x') {
      const known = X_ORDER.flatMap((other) => answers.get(other) ?? []);
      const linked = known.find((answer) => answer.xSetId);
      const onX = linked?.xSetId && linked.xSetId !== linked.setId ? xSets.get(linked.xSetId) : undefined;
      if (onX?.length) return onX;
      return (linked?.emotes.length ? linked : known.find((answer) => answer.emotes.length))?.emotes ?? [];
    }
    const answer = isSevenTVPlatform(platform) ? answers.get(platform) : undefined;
    if (answer && (answer.setId || answer.emotes.length)) return answer.emotes;
    return STAND_IN_ORDER.map((other) => answers.get(other)?.emotes ?? []).find((emotes) => emotes.length) ?? [];
  }

  function isWhole(platform: Platform): boolean {
    return (!services.sevenTV || (global !== null && (!isSevenTVPlatform(platform) || answers.has(platform))))
      && accountsFor(platform).every((key) => shared.has(key));
  }

  function publish(): void {
    if (stopped) return;
    for (const platform of platforms) {
      const whole = isWhole(platform);
      if (held.has(platform)) {
        if (!whole) continue;
        held.delete(platform);
      }
      const byName = new Map<string, SevenTVEmote>();
      const add = (emotes: readonly SevenTVEmote[]) => { for (const emote of emotes) byName.set(emote.name, emote); };
      for (const key of accountsFor(platform)) add(shared.get(key) ?? []);
      if (services.sevenTV) {
        add(global ?? []);
        add(sevenTVSet(platform));
      }
      const emotes = [...byName.values()];
      const before = given.get(platform);
      if (before ? before.whole === whole && sameEmotes(before.emotes, emotes) : !emotes.length && !whole) continue;
      given.set(platform, { emotes, whole });
      onEmotes(platform, emotes, whole);
    }
  }

  async function load(key: AccountKey, fresh = false): Promise<void> {
    const emotes = await loadSharedEmotes(accountOf(key), services, fresh);
    if (!stopped) shared.set(key, changes.apply(key, emotes));
  }

  function update(): void {
    if (stopped || !active) return;
    for (const key of new Set(platforms.flatMap(accountsFor))) {
      if (asked.has(key)) continue;
      asked.add(key);
      if (key !== GLOBAL) onAccount?.(key);
      void load(key).then(publish);
    }
    publish();
  }

  return {
    learn(platform, answer) {
      answers.set(platform, answer);
      const xSetId = answer.xSetId;
      if (services.sevenTV && xSetId && xSetId !== answer.setId && platforms.includes('x')) {
        void resolveSevenTVEmoteSet(xSetId).then((emotes) => {
          xSets.set(xSetId, emotes);
          publish();
        });
      }
      update();
    },
    channel(platform, id) {
      own[platform] = id;
      update();
    },
    hold(platform) { held.add(platform); },
    async loadGlobal(emotes) {
      if (!active) return;
      if (services.sevenTV) global = emotes ?? await getSevenTVGlobalEmotes();
      update();
    },
    bttvChange(account, change) {
      const emotes = shared.get(account);
      const next = emotes && applyBttvEmoteChange(emotes, change);
      if (!next) return;
      shared.set(account, next);
      publish();
    },
    async reload() {
      if (!active) return;
      await Promise.all([...new Set(platforms.flatMap(accountsFor))].map((key) => load(key, true)));
      publish();
    },
    stop() { stopped = true; },
  };
}
