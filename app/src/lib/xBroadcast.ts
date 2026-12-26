/*
 * What an overlay link shows of X: an account its owner connected, by username
 * (server/xAccounts), or one live stream. Every stream has its own link,
 * x.com/i/broadcasts/<id>.
 */
/* A digit, then letters and digits. A post's id is digits only. */
const ID_RE = /^\d(?=\d*[A-Za-z])[A-Za-z0-9]{9,19}$/;
const LINK_RE = /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/i\/broadcasts\/([A-Za-z0-9]+)(?:[/?#]|$)/i;
const HANDLE_RE = /^(?:(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/)?@?(\w{1,15})(?:[/?#].*)?$/i;

/** The stream's id, from its link or the id itself; '' when it is neither. */
export function xBroadcastId(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  const id = LINK_RE.exec(text)?.[1] ?? text;
  return ID_RE.test(id) ? id : '';
}

/** The username, typed or from a link; '' when it is none. One that reads as a stream's id keeps an @. */
export function xAccountName(value: unknown): string {
  if (typeof value !== 'string' || xBroadcastId(value)) return '';
  const handle = HANDLE_RE.exec(value.trim())?.[1]?.toLowerCase() ?? '';
  /* x.com/i/... is X's own. */
  if (!handle || handle === 'i') return '';
  return ID_RE.test(handle) ? `@${handle}` : handle;
}

/** What the overlay link carries: a stream's id or an account's username; '' for neither. */
export function xTarget(value: unknown): string {
  return xBroadcastId(value) || xAccountName(value);
}
