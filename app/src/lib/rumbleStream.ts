/*
 * What an overlay link shows of Rumble: a channel its owner connected, by name
 * (rumbleAccounts), or one live stream. Every stream has its own chat, by the
 * video's number.
 *
 *   rumble.com/chat/popup/<number>   the chat in its own window
 *   rumble.com/embed/v<number>/      the player's embed link (in base 36)
 *   rumble.com/v<other>-<title>.html the stream's page, which has a number of
 *     its own. For most streams the two are a fixed distance apart, so the
 *     video's is a guess: `sure` is false.
 */
const HOST = String.raw`^(?:https?:\/\/)?(?:www\.)?rumble\.com\/`;
const END = String.raw`(?:[/?#]|$)`;
const ID_RE = /^[1-9]\d{0,14}$/;
/* A name of digits only would read as a stream's number. */
const NAME_RE = /^(?=.*[A-Za-z_-])[A-Za-z0-9_-]{2,50}$/;
const CHANNEL_RE = new RegExp(String.raw`${HOST}(?:c|user)\/([^/?#]+)(?:\/[a-z]*)?${END}`, 'i');
const CHAT_RE = new RegExp(String.raw`${HOST}chat\/popup\/(\d+)${END}`, 'i');
const EMBED_RE = new RegExp(String.raw`${HOST}embed\/(?:[a-z0-9]+\.)?v([a-z0-9]{3,9})${END}`, 'i');
const PAGE_RE = new RegExp(String.raw`${HOST}v([a-z0-9]{3,9})[-.][^/?#]*${END}`, 'i');
/** How far a page's number is ahead of its video's. */
const PAGE_AHEAD = 3_655_926;

/** The stream a link (or the number itself) names, or null when it names none. */
export function rumbleStream(value: unknown): { id: string; sure: boolean } | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const embed = EMBED_RE.exec(text)?.[1];
  const page = PAGE_RE.exec(text)?.[1];
  const id = embed ? String(parseInt(embed, 36))
    : page ? String(parseInt(page, 36) - PAGE_AHEAD)
      : CHAT_RE.exec(text)?.[1] ?? text;
  return ID_RE.test(id) ? { id, sure: !page } : null;
}

/** The channel's name, typed or from its page's link; '' when it is neither. */
export function rumbleChannel(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  const name = (CHANNEL_RE.exec(text)?.[1] ?? text).replace(/^@/, '');
  return NAME_RE.test(name) ? name : '';
}

/** What the overlay link carries: a stream's number or a channel's name; '' for neither. */
export function rumbleTarget(value: unknown): string {
  return rumbleStream(value)?.id ?? rumbleChannel(value);
}

/** Looks like a private Live Stream API link, which works like a password: never show or keep it. */
export function isRumblePrivateLink(value: string): boolean {
  return /rumble\.com\/-livestream-api\//i.test(value);
}
