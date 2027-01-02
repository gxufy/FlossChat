/*
 * An Instagram account as the overlay link names it: its username, the last
 * part of its address (instagram.com/<username>).
 */
const NAME_RE = /^(?=.*[a-z0-9])[a-z0-9._]{1,30}$/;
const LINK_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com(?:\/(.*))?$/;
/* First parts of Instagram's own addresses. */
const NOT_ACCOUNTS = new Set(['accounts', 'direct', 'explore', 'p', 'reel', 'reels', 'share', 'tv']);

/** The account's username, from its link or typed as is; '' when it is neither. */
export function instagramName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim().toLowerCase();
  const link = LINK_RE.exec(text);
  let name = text.replace(/^@/, '');
  if (link) {
    const [first = '', second = ''] = (link[1] ?? '').split(/[?#]/)[0]!.split('/').filter(Boolean);
    name = first === 'stories' ? second : NOT_ACCOUNTS.has(first) ? '' : first;
  } else if (name === 'instagram.com') name = '';
  return NAME_RE.test(name) ? name : '';
}
