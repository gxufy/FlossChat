/*
 * The chat row's outer box: how a row fades out, collapses after a moderator
 * delete, and is inset (web/src/lib/overlay/chat/MessageRow.svelte).
 */
import type { ParsedMessage } from './kick';
import { MESSAGE_FADE_TRANSITION_MS, MOD_DELETE_COLLAPSE_MS } from './messageFadeScheduler';

/** The chat container's padding on every side. Under Slide, new rows rise from
 * the inner edge of its bottom padding (see `[data-slide-clip]` in
 * chatOverlayView.ts). */
export const CHAT_CONTAINER_PADDING_PX = 10;

/** How far every row sits in from that padding. */
const ROW_INSET_PX = 2;

/** How far a row's clip reaches past its own sides: to the chat's edge. */
export const ROW_SIDE_BLEED_PX = CHAT_CONTAINER_PADDING_PX + ROW_INSET_PX;

/** A quoted reply's text, against the message under it. */
export const REPLY_TEXT_EM = 0.6;

const EXIT_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';
/* A row fades where it stands, and its space closes only once nothing of it is
   left to see: text moved by a closing row lands between pixels and shakes. */
const ROW_CLOSE_MS = 250;
const ROW_FADE_MS = MESSAGE_FADE_TRANSITION_MS - ROW_CLOSE_MS;
const EXIT_TRANSITION = [
  `opacity ${ROW_FADE_MS}ms ${EXIT_EASING}`,
  `grid-template-rows ${ROW_CLOSE_MS}ms ${EXIT_EASING} ${ROW_FADE_MS}ms`,
].join(', ');

/** The `.gx-message-row` style (React-style object, in its attribute order). */
export function messageRowStyle(msg: Pick<ParsedMessage, 'kind' | 'deleted'>, fading: boolean, messageShadowFilter: string) {
  /* Deleted by a moderator: the content is hidden at once (see the inner style)
     and only the empty space closes, quickly, so the rows above glide down. */
  const deleted = Boolean(msg.deleted);
  const collapsed = fading || deleted;
  const rowTransition = deleted && !fading
    ? `grid-template-rows ${MOD_DELETE_COLLAPSE_MS}ms ${EXIT_EASING}`
    : EXIT_TRANSITION;
  return {
    /* Every row starts in the same column. The full-width container gives
       ordinary rows an effective 4px right inset; an event's wash ends sooner. */
    margin: `0 ${msg.kind === 'system' ? 30 : -6}px 0 ${ROW_INSET_PX}px`,
    display: 'grid',
    gridTemplateRows: collapsed ? '0fr' : '1fr',
    opacity: fading ? 0 : 1,
    transition: rowTransition,
    ...(messageShadowFilter ? { filter: messageShadowFilter } : {}),
  };
}

/**
 * The `.gx-message-row-inner` style: a deleted row shows nothing from the
 * moment it is deleted. The Hype Train row lets its level-up confetti fly out
 * over the chat (it never fades or collapses).
 */
export function messageRowInnerStyle(deleted: boolean, hypeTrain = false) {
  return { minHeight: 0, overflow: hypeTrain ? 'visible' : 'hidden', ...(deleted ? { visibility: 'hidden' as const } : {}) };
}
