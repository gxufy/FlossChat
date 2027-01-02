/* The startup card FlossCounter shows until its first count is on screen:
 * its CSS and words (web/src/lib/overlay/counter/CounterStartupLoader.svelte).
 * The same card as the chat overlay's (logo, dark glass, blue spinner), laid
 * out in two lines so it fits the counter's 400×80 browser source.
 *
 * The card sits where the counter will appear: at the top of the source,
 * behind the counter's own 8px inset, on the counter's left, center or right
 * alignment, and sized with the counter's text size (medium is the designed
 * size). The rest of the source stays transparent, so a full-canvas source
 * shows the card in the counter's corner, not in the middle of the scene.
 * Sizes are also capped by the source's height, so a shorter source gets a
 * smaller card instead of a clipped one. */
import { STARTUP_LOADER_FADE_MS } from './startupLoader';
import {
  COUNTER_FONT_SIZE_PX,
  COUNTER_FONT_SIZE_PX_BY_PRESET,
  normalizeCounterStyle,
  type ViewerCounterStyle,
} from './viewerCounterConfig';
import { counterJustify } from './viewerCounterView';

/** A length of the medium-size card, scaled by the counter's text size. */
const at = (pixels: number) => `${pixels}px * var(--fc-counter-loader-scale, 1)`;

export const COUNTER_STARTUP_LOADER_CSS = `
  .fc-counter-loader {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    padding: min(8px, 10vh);
    box-sizing: border-box;
    pointer-events: none;
    opacity: 1;
    transition: opacity ${STARTUP_LOADER_FADE_MS}ms ease;
  }
  .fc-counter-loader[data-phase='fading'] { opacity: 0; }
  .fc-counter-loader-card {
    display: flex;
    align-items: center;
    gap: min(${at(12)}, 15vh);
    max-width: 100%;
    max-height: 100%;
    box-sizing: border-box;
    padding: min(${at(9)}, 11vh) min(${at(16)}, 20vh);
    border: 1px solid rgba(255,255,255,.14);
    border-radius: min(${at(14)}, 18vh);
    background: rgba(20,20,24,.78);
    background-image: radial-gradient(ellipse 220px 90px at 30% -20px, rgba(74,132,250,.22), transparent);
    color: #fff;
    box-shadow: 0 8px 24px rgba(0,0,0,.34);
    backdrop-filter: blur(8px);
  }
  .fc-counter-loader-logo { height: min(${at(44)}, 55vh); width: auto; flex: 0 0 auto; filter: drop-shadow(0 3px 8px rgba(0,0,0,.45)); }
  .fc-counter-loader-copy { min-width: 0; font-family: 'Open Sans', Arial, system-ui, sans-serif; white-space: nowrap; }
  .fc-counter-loader-title {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: min(${at(20)}, 25vh);
    line-height: 1.1;
    font-weight: 800;
    letter-spacing: -.025em;
  }
  .fc-counter-loader-byline { margin-left: .35em; color: #6d9dff; font-size: .6em; font-weight: 700; letter-spacing: 0; }
  .fc-counter-loader-status {
    display: flex;
    align-items: center;
    gap: min(${at(8)}, 10vh);
    margin: min(${at(5)}, 6vh) 0 0;
    color: rgba(255,255,255,.82);
    font-size: min(${at(13)}, 16vh);
    font-weight: 700;
  }
  .fc-counter-loader-spinner {
    width: min(${at(13)}, 16vh);
    height: min(${at(13)}, 16vh);
    flex: 0 0 auto;
    box-sizing: border-box;
    border: 2px solid rgba(255,255,255,.25);
    border-top-color: #6d9dff;
    border-radius: 50%;
    animation: fcCounterLoaderSpin .8s linear infinite;
  }
  @keyframes fcCounterLoaderSpin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .fc-counter-loader { transition: none; }
    .fc-counter-loader-spinner { animation: none; }
  }
`;

/**
 * The card's placement for one counter style: the counter's alignment and
 * its text size as a scale of the medium card. Inline on the card's root, so
 * the server's first HTML already has the card in the right place.
 */
export function counterStartupLoaderStyle(style: Partial<ViewerCounterStyle>): Record<string, string> {
  const safe = normalizeCounterStyle(style);
  const scale = COUNTER_FONT_SIZE_PX_BY_PRESET[safe.textSize] / COUNTER_FONT_SIZE_PX;
  return {
    justifyContent: counterJustify(safe.align),
    '--fc-counter-loader-scale': String(Math.round(scale * 1000) / 1000),
  };
}

export const COUNTER_STARTUP_LOADER_TEXT = {
  logo: '/flosschat-logo.png',
  logoWidth: 127,
  logoHeight: 192,
  title: 'FlossCounter',
  byline: 'by @Gxufy',
  status: 'Loading viewers…',
} as const;
