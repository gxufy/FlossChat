/* Which emotes each chat besides Twitch's shows (lib/streamerEmotes). The
 * services are stand-ins that name each emote after the account asked about. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBttvChanges } from '@/lib/bttvLive';
import type { EmoteServices } from '@/lib/emoteServices';
import type { SevenTVChannelAnswer, SevenTVEmote } from '@/lib/kick';
import { createStreamerEmotes } from '@/lib/streamerEmotes';
import { loadSharedEmotes, type EmoteAccount } from '@/lib/twitchEmotes';
import type { Platform } from '@/lib/types';

const YOUTUBE_ID = 'UCrPseYLGpNygVi34QpGNqpA';
const ALL: EmoteServices = { sevenTV: true, bttv: true, ffz: true, jiltv: true };

const emote = (name: string, image = `https://cdn.7tv.app/emote/${name}/4x.webp`): SevenTVEmote => ({
  name, image, height: 28, width: 28, zeroWidth: false, upscale: false,
});

vi.mock('@/lib/twitchEmotes', () => ({ loadSharedEmotes: vi.fn(), BTTV_ZERO_WIDTH: new Set() }));
vi.mock('@/lib/sevenTVEmoteSetCache', () => ({ resolveSevenTVEmoteSet: vi.fn(async (id: string) => [emote(`from-${id}`)]) }));

const answer = (names: string[], more: Partial<SevenTVChannelAnswer> = {}): SevenTVChannelAnswer => ({
  emotes: names.map((name) => emote(name)), setId: names.length ? 'set' : null, stvUserId: '01STREAMER', ...more,
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(platforms: Platform[], services: EmoteServices = ALL) {
  const shown: Partial<Record<Platform, string[]>> = {};
  const whole: Partial<Record<Platform, boolean>> = {};
  const updates: Platform[] = [];
  const accounts: string[] = [];
  const emotes = createStreamerEmotes({
    platforms,
    services,
    changes: createBttvChanges(),
    onEmotes(platform, list, isWhole) {
      shown[platform] = list.map((entry) => entry.name).sort();
      whole[platform] = isWhole;
      updates.push(platform);
    },
    onAccount: (account) => { accounts.push(account); },
  });
  return { emotes, shown, whole, updates, accounts };
}

beforeEach(() => {
  vi.mocked(loadSharedEmotes).mockReset().mockImplementation(async (account: EmoteAccount) => [
    emote(account.twitchId ? `tw-${account.twitchId}` : account.youtubeId ? 'yt' : 'shared'),
  ]);
});

describe("the streamer's emotes outside Twitch", () => {
  it('come from the Twitch account linked to the channel at 7TV, with its own 7TV set', async () => {
    const { emotes, shown, whole, accounts } = setup(['kick']);
    await emotes.loadGlobal([emote('EZ')]);
    emotes.learn('kick', answer(['onKick'], { twitchId: '71092938' }));
    await settle();
    expect(shown.kick).toEqual(['EZ', 'onKick', 'tw-71092938']);
    expect(whole.kick).toBe(true);
    expect(accounts).toEqual(['twitch:71092938']);
  });

  it("are the overlay's Twitch channel's in chats 7TV doesn't know", async () => {
    const { emotes, shown } = setup(['tiktok', 'rumble']);
    await emotes.loadGlobal([emote('EZ')]);
    emotes.channel('twitch', '1234');
    emotes.learn('twitch', answer(['onTwitch']));
    await settle();
    expect(shown.tiktok).toEqual(['EZ', 'onTwitch', 'tw-1234']);
    expect(shown.rumble).toEqual(shown.tiktok);
  });

  it("are every service's global ones with no account known", async () => {
    const { emotes, shown, accounts } = setup(['rumble']);
    await emotes.loadGlobal([emote('EZ')]);
    await settle();
    expect(shown.rumble).toEqual(['EZ', 'shared']);
    expect(accounts).toEqual([]);
  });

  it("add BTTV's for the YouTube channel in YouTube chat only", async () => {
    const { emotes, shown, accounts } = setup(['youtube', 'tiktok']);
    await emotes.loadGlobal([]);
    emotes.channel('youtube', YOUTUBE_ID);
    emotes.learn('youtube', answer(['onYouTube'], { twitchId: '5' }));
    await settle();
    expect(shown.youtube).toEqual(['onYouTube', 'tw-5', 'yt']);
    expect(shown.tiktok).toEqual(['onYouTube', 'tw-5']);
    expect(accounts.sort()).toEqual(['twitch:5', `youtube:${YOUTUBE_ID}`]);
  });

  it("show the set the streamer uses on X there", async () => {
    const { emotes, shown } = setup(['x', 'kick']);
    await emotes.loadGlobal([]);
    emotes.learn('kick', answer(['onKick'], { twitchId: '5', xSetId: 'setOnX' }));
    await settle();
    expect(shown.x).toEqual(['from-setOnX', 'tw-5']);
    expect(shown.kick).toEqual(['onKick', 'tw-5']);
  });

  it('leave out the services switched off, and ask them nothing', async () => {
    const onlySevenTV = setup(['kick'], { sevenTV: true, bttv: false, ffz: false, jiltv: false });
    await onlySevenTV.emotes.loadGlobal([emote('EZ')]);
    onlySevenTV.emotes.learn('kick', answer(['onKick'], { twitchId: '5' }));
    await settle();
    expect(onlySevenTV.shown.kick).toEqual(['EZ', 'onKick']);
    expect(loadSharedEmotes).not.toHaveBeenCalled();

    const without = setup(['kick'], { ...ALL, sevenTV: false });
    await without.emotes.loadGlobal();
    without.emotes.learn('kick', answer(['onKick'], { twitchId: '5' }));
    await settle();
    expect(without.shown.kick).toEqual(['tw-5']);

    const none = setup(['kick'], { sevenTV: false, bttv: false, ffz: false, jiltv: false });
    await none.emotes.loadGlobal();
    none.emotes.learn('kick', answer(['onKick']));
    await settle();
    expect(none.updates).toEqual([]);
  });

  it('prefer 7TV on a shared name, and the channel over the global list', async () => {
    vi.mocked(loadSharedEmotes).mockResolvedValue([emote('same', 'https://cdn.betterttv.net/emote/1/3x'), emote('EZ', 'https://cdn.betterttv.net/emote/2/3x')]);
    let list: SevenTVEmote[] = [];
    const emotes = createStreamerEmotes({
      platforms: ['kick'], services: ALL, changes: createBttvChanges(), onEmotes: (_, next) => { list = next; },
    });
    await emotes.loadGlobal([emote('EZ', 'global')]);
    emotes.learn('kick', answer(['same']));
    await settle();
    expect(Object.fromEntries(list.map((entry) => [entry.name, entry.image]))).toEqual({
      same: 'https://cdn.7tv.app/emote/same/4x.webp', EZ: 'global',
    });
  });

  it('keep a stored list until the new one is whole', async () => {
    const { emotes, shown, whole } = setup(['kick']);
    emotes.hold('kick');
    await emotes.loadGlobal([emote('EZ')]);
    await settle();
    expect(shown.kick).toBeUndefined();
    emotes.learn('kick', answer(['onKick'], { twitchId: '5' }));
    await settle();
    expect(shown.kick).toEqual(['EZ', 'onKick', 'tw-5']);
    expect(whole.kick).toBe(true);
  });

  it("follow a BTTV change in the account shown, without another chat's update", async () => {
    const { emotes, shown, updates } = setup(['kick', 'tiktok']);
    await emotes.loadGlobal([]);
    emotes.learn('kick', answer(['onKick'], { twitchId: '5' }));
    await settle();
    updates.length = 0;
    const id = '6939a5c1339f29d61d23b7d4';
    emotes.bttvChange('twitch:999', { kind: 'add', id, code: 'other' });
    expect(updates).toEqual([]);
    emotes.bttvChange('twitch:5', { kind: 'add', id, code: 'catJAM' });
    expect(shown.kick).toEqual(['catJAM', 'onKick', 'tw-5']);
    emotes.bttvChange('twitch:5', { kind: 'remove', id });
    expect(shown.kick).toEqual(['onKick', 'tw-5']);
  });

  it('ask again on a refresh, and stop when told', async () => {
    const { emotes, shown, updates } = setup(['rumble']);
    await emotes.loadGlobal([]);
    await settle();
    vi.mocked(loadSharedEmotes).mockResolvedValue([emote('fresh')]);
    await emotes.reload();
    expect(shown.rumble).toEqual(['fresh']);
    expect(vi.mocked(loadSharedEmotes).mock.lastCall?.[2]).toBe(true);
    emotes.stop();
    updates.length = 0;
    emotes.channel('twitch', '1');
    await settle();
    expect(updates).toEqual([]);
  });
});
