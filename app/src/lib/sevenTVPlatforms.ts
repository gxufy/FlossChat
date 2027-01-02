/** The chats 7TV knows accounts on: channels' emote sets, and chatters' paints, badges and personal emotes. */
export const SEVENTV_PLATFORMS = ['kick', 'twitch', 'youtube', 'x'] as const;
export type SevenTVPlatform = (typeof SEVENTV_PLATFORMS)[number];

export function isSevenTVPlatform(platform: string): platform is SevenTVPlatform {
  return (SEVENTV_PLATFORMS as readonly string[]).includes(platform);
}
