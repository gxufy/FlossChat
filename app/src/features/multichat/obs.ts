/* MultiChat sizes, in one place.
 *
 * 880 × 280 is the recommended OBS size for MultiChat. The generator's preview
 * box is taller for its width, so a few more messages show on the page.
 */

/** The tool descriptor's size. */
export const MULTICHAT_OBS_SIZE = { width: 880, height: 280 } as const;

/** The recommended MultiChat browser-source size for OBS and marketplaces. */
export const MULTICHAT_OBS_RECOMMENDED = MULTICHAT_OBS_SIZE;

/** The shape of the generator's chat preview box, which fills the card's width. */
export const MULTICHAT_PREVIEW_SIZE = { width: 680, height: 280 } as const;

/** How large the chat is drawn inside that box: 0.56 of its real size. */
export const MULTICHAT_PREVIEW_SCALE = 56;
