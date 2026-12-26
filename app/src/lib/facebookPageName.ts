/*
 * A Facebook Page as the overlay link names it: its username, the last part of
 * its address (facebook.com/<username>), or its id when it has none.
 */
const NAME_RE = /^(?=.*[a-z0-9])[a-z0-9.]{2,50}$/;
const LINK_RE = /^(?:https?:\/\/)?(?:[a-z-]+\.)?(?:facebook|fb)\.com(?:\/(.*))?$/;
/* Addresses that end in the Page's name and then its id: .../<name>-<id>, .../<name>/<id>. */
const TRAILING_ID_RE = /(?:^|[-/])(\d{5,30})$/;
/* First parts of Facebook's own addresses. */
const NOT_PAGES = new Set(['events', 'gaming', 'groups', 'help', 'login', 'marketplace', 'pages', 'photo', 'photo.php', 'reel', 'share', 'story.php', 'video.php', 'watch']);

/** The Page's username or id, from its link or typed as is; '' when it is neither. */
export function facebookPageName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim().toLowerCase();
  const link = LINK_RE.exec(text);
  let name = text.replace(/^@/, '');
  if (link) {
    const [address = '', query = ''] = (link[1] ?? '').split(/[?#]/);
    const parts = address.split('/').filter(Boolean);
    const first = parts[0] ?? '';
    if (first === 'profile.php') name = new URLSearchParams(query).get('id') ?? '';
    else if (first === 'p' || first === 'people') name = TRAILING_ID_RE.exec(parts.join('/'))?.[1] ?? '';
    else if (NOT_PAGES.has(first)) name = '';
    else name = first.includes('-') ? (TRAILING_ID_RE.exec(first)?.[1] ?? '') : first;
  }
  return NAME_RE.test(name) ? name : '';
}

/** One Page however its name is written: Facebook ignores the dots in it. */
export function facebookPageKey(name: string): string {
  return name.toLowerCase().replace(/\./g, '');
}
