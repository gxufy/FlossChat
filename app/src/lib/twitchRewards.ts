/*
 * A Twitch channel's reward redemptions, from Twitch's own feed (twitchFeed).
 * Twitch chat only carries rewards that ask the viewer to type something, and
 * without the reward's name; this feed has every custom reward, named:
 *
 *   {"type":"reward-redeemed","data":{"redemption":{…}}}
 *
 * Anything unexpected is ignored: without the feed, chat shows the rewards it
 * carries itself.
 */
import { isRecord, parseTwitchFeedMessage, startTwitchFeed } from './twitchFeed';

const MAX_TITLE_CHARS = 100;
const ROOM_ID_RE = /^\d{1,20}$/;
const LOGIN_RE = /^\w{1,25}$/;
/* Control characters and the ones that turn text around. */
const UNSAFE_TEXT_RE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export type TwitchReward = {
  /** The redemption's own id. */
  id: string;
  rewardId: string;
  title: string;
  cost: number;
  /** Paid with Bits instead of channel points. */
  bits: boolean;
  /** The viewer typed something, so Twitch chat carries it as a message too. */
  typed: boolean;
  user: { id: string; login: string; displayName: string };
  at: number;
};

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? Array.from(value.replace(UNSAFE_TEXT_RE, '').trim()).slice(0, max).join('') : '';
}

function wholeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** One message on the channel's topic, as a redemption in this channel, or null. */
export function parseTwitchReward(payload: unknown, roomId: string): TwitchReward | null {
  const message = parseTwitchFeedMessage(payload);
  if (message?.type !== 'reward-redeemed' || !isRecord(message.data)) return null;
  const redemption = message.data.redemption;
  if (!isRecord(redemption) || !isRecord(redemption.reward) || !isRecord(redemption.user)) return null;
  const { reward, user } = redemption;
  const id = cleanText(redemption.id, 64);
  const rewardId = cleanText(reward.id, 64);
  const title = cleanText(reward.title, MAX_TITLE_CHARS);
  const login = typeof user.login === 'string' ? user.login : '';
  if (redemption.channel_id !== roomId || !id || !rewardId || !title) return null;
  if (typeof user.id !== 'string' || !ROOM_ID_RE.test(user.id) || !LOGIN_RE.test(login)) return null;
  const bits = reward.pricing_type === 'BITS';
  return {
    id,
    rewardId,
    title,
    cost: wholeNumber(bits ? reward.bits_cost : reward.cost),
    bits,
    typed: reward.is_user_input_required === true,
    user: { id: user.id, login, displayName: cleanText(user.display_name, 50) || login },
    at: Date.parse(String(redemption.redeemed_at)) || Date.now(),
  };
}

/** Listens for redemptions in this channel; returns stop. */
export function startTwitchRewards(roomId: string, onReward: (reward: TwitchReward) => void): () => void {
  return startTwitchFeed('community-points-channel-v1', roomId, (payload) => {
    const reward = parseTwitchReward(payload, roomId);
    if (reward) onReward(reward);
  });
}
