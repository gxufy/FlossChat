/*
 * The generator's lit look, the same as the homepage's (lib/styles/kit.css):
 * the section bar as a floating glass pill with a glowing blue pill for the
 * section in view, cards with a lit edge (blue at the top left, violet at the
 * bottom right), section titles led by a pulsing dot, glowing pill buttons,
 * and a band of light that sweeps across buttons on hover. Layout, markup,
 * colours and the compact settings rows stay as they are; this sheet comes
 * after the shape sheet (generatorTheme.ts) and only changes looks.
 *
 * Generator page only; the OBS overlay and the overlay previews never load
 * it. Every animation is inside prefers-reduced-motion: no-preference.
 */

const MAIN = '#generator-main';
/* The clip player opens in a layer of its own, outside the main column. */
const CLIP = '.used-by-carousel';
const GLIDE = `:is([data-glide=placed], [data-glide=ready])`;
const BLUE = 'linear-gradient(180deg, #5b91ff, #3d74ee)';
const BLUE_HOVER = 'linear-gradient(180deg, #6a9bff, #4a80f5)';
const GLOW = '0 8px 22px rgba(74,132,250,.32), inset 0 1px 0 rgba(255,255,255,.24)';
const EDGE =
  'linear-gradient(135deg, rgba(74,132,250,.6), rgba(255,255,255,.06) 32%, rgba(255,255,255,.035) 68%, rgba(186,104,255,.34))';
const SHEEN_BAND =
  'linear-gradient(100deg, transparent 38%, rgba(255,255,255,.1) 46%, rgba(190,212,255,.26) 50%, rgba(255,255,255,.1) 54%, transparent 62%)';

/* Buttons the sweep crosses. */
const SWEPT = [
  '.page .home-link',
  '.page .section-nav .section-nav-support',
  '.page .section-nav .section-nav-badges',
  `${MAIN} .url-copy`,
  `${MAIN} .url-open`,
  `${MAIN} .obs-copy`,
  `${MAIN} .pogly-widget-button`,
  '.site-footer .site-footer-btn',
  `${CLIP} .used-by-twitch`,
  `${CLIP} .used-by-carousel-name`
];
const swept = (suffix = '') => SWEPT.map((selector) => `${selector}${suffix}`).join(', ');

export const GENERATOR_GLOW_CSS = `
/* A soft violet glow lower down, under the blue one at the top. */
body {
  background-image:
    radial-gradient(ellipse 900px 420px at 50% -80px, rgba(74,132,250,.11), transparent),
    radial-gradient(ellipse 760px 520px at 100% 760px, rgba(186,104,255,.06), transparent);
}

/* Header: Home as a glass pill, the tagline as a label with a pulsing dot. */
.page .home-link {
  background: rgba(26,26,32,.74); border-color: rgba(255,255,255,.08);
  -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
  box-shadow: 0 8px 22px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.05);
}
.page > header.header-strip .header-sub {
  display: inline-flex; align-items: center; gap: 8px; width: max-content; max-width: 100%;
  padding: 4px 12px; border-radius: 999px;
  background: rgba(74,132,250,.12); border: 1px solid rgba(74,132,250,.3);
  color: #9bbcff; font-size: .74rem; font-weight: 700; letter-spacing: .02em;
}
.page > header.header-strip .header-sub::before {
  content: ''; flex: 0 0 auto; width: 6px; height: 6px; border-radius: 50%;
  background: currentColor; box-shadow: 0 0 8px currentColor;
}
.page .platform-logo { box-shadow: inset 0 0 0 1px rgba(255,255,255,.08), 0 4px 12px rgba(0,0,0,.3); }

/* The section bar: a floating glass pill, centred, with a glowing blue pill
   under the section in view. */
.page .section-nav {
  top: 10px; width: fit-content; max-width: 100%; margin: 0 auto 18px; padding: 6px;
  border: 1px solid rgba(255,255,255,.07); border-radius: 999px;
  background: rgba(26,26,32,.74);
  -webkit-backdrop-filter: blur(14px) saturate(140%); backdrop-filter: blur(14px) saturate(140%);
  box-shadow: 0 12px 32px rgba(0,0,0,.42), inset 0 1px 0 rgba(255,255,255,.05);
}
.page .section-nav .section-nav-indicator { background: ${BLUE}; border-color: transparent; box-shadow: ${GLOW}; }
.page .section-nav a.is-active { color: #fff; }
.page .section-nav:not([data-indicator=on]) a.is-active { background: ${BLUE}; border-color: transparent; }
.page .section-nav .section-nav-badges { background: rgba(255,255,255,.04); }
.page .section-nav .section-nav-support { box-shadow: 0 6px 18px rgba(255,255,255,.14); }

/* Cards: a lit edge in place of the plain line (and the blue top rule). */
${MAIN} .card {
  border: 1px solid transparent;
  background: linear-gradient(var(--card), var(--card)) padding-box, ${EDGE} border-box;
}
${MAIN} .card.hero { border-top: 1px solid transparent; }

/* Section titles: a pulsing dot in place of the bar. */
${MAIN} .section-title::before, ${MAIN} .preview-content-title::before {
  width: 8px; height: 8px; border-radius: 50%;
  background: var(--accent); box-shadow: 0 0 10px rgba(74,132,250,.9);
}

/* Small tags ("Preview Data"): tinted pills. */
${MAIN} .preview-badge { background: rgba(74,132,250,.1); border-color: rgba(74,132,250,.3); color: #9bbcff; }

/* Buttons: glowing blue pills; the quiet ones glass with a blue ring. */
${MAIN} .url-copy, ${MAIN} .obs-copy { background: ${BLUE}; box-shadow: ${GLOW}; }
${MAIN} .url-copy:hover, ${MAIN} .obs-copy:hover { background: ${BLUE_HOVER}; }
${MAIN} .url-copy.ok, ${MAIN} .obs-copy.ok { background: var(--ok); box-shadow: none; }
${MAIN} .url-open { background: rgba(74,132,250,.08); }
${MAIN} .pogly-widget-button { background: rgba(255,255,255,.035); border-color: rgba(255,255,255,.1); }
${MAIN} .pogly-widget-button:hover { border-color: rgba(74,132,250,.55); background: rgba(74,132,250,.1); }

/* The footer's Follow: the same glowing blue pill. */
.site-footer .site-footer-btn.is-primary { background: ${BLUE}; border-color: transparent; color: #fff; box-shadow: ${GLOW}; }
.site-footer .site-footer-btn.is-primary:hover { background: ${BLUE_HOVER}; color: #fff; }

/* The featured streamers' clip player: round glass controls with play in
   glowing blue, a thin seek line with a glowing fill, a small bold time, and
   glass arrows and names around the carousel. The controls stay under the
   clip. */
${CLIP} .used-by-control {
  min-width: 38px; height: 38px; padding: 0 11px;
  background: rgba(255,255,255,.1); border-color: rgba(255,255,255,.38);
  -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
  box-shadow: 0 4px 18px rgba(0,0,0,.4), inset 0 1px 0 rgba(255,255,255,.32);
}
${CLIP} .used-by-control:not([data-forced=true]) { width: 38px; padding: 0; }
${CLIP} .used-by-control:hover { background: rgba(255,255,255,.2); border-color: rgba(255,255,255,.6); }
${CLIP} .used-by-control:disabled, ${CLIP} .used-by-control:disabled:hover { background: rgba(255,255,255,.06); border-color: rgba(255,255,255,.2); }
${CLIP} .used-by-player-row > .used-by-control:first-child,
${CLIP} .used-by-control[data-forced=true] { background: ${BLUE}; border-color: rgba(255,255,255,.35); box-shadow: ${GLOW}; }
${CLIP} .used-by-player-row > .used-by-control:first-child:hover,
${CLIP} .used-by-control[data-forced=true]:hover { background: ${BLUE_HOVER}; }
${CLIP} .used-by-time { color: rgba(255,255,255,.78); font-size: .72rem; letter-spacing: .02em; }
${CLIP} .used-by-range::-webkit-slider-runnable-track {
  height: 3px; background: linear-gradient(to right, #5b91ff, #8b6bff var(--fill), rgba(255,255,255,.2) var(--fill));
}
${CLIP} .used-by-range::-moz-range-track {
  height: 3px; background: linear-gradient(to right, #5b91ff, #8b6bff var(--fill), rgba(255,255,255,.2) var(--fill));
}
${CLIP} .used-by-range::-webkit-slider-thumb { width: 13px; height: 13px; margin-top: -5px; box-shadow: 0 0 0 3px rgba(74,132,250,.35), 0 0 12px rgba(91,145,255,.8); }
${CLIP} .used-by-range::-moz-range-thumb { width: 13px; height: 13px; box-shadow: 0 0 0 3px rgba(74,132,250,.35), 0 0 12px rgba(91,145,255,.8); }
${CLIP} .used-by-slide-paused {
  background: rgba(255,255,255,.12); box-shadow: 0 0 0 1px rgba(255,255,255,.5), 0 8px 30px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.35);
  -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
}
${CLIP} .used-by-slide[data-centre=true] { box-shadow: 0 0 0 1px rgba(74,132,250,.55), 0 0 44px rgba(74,132,250,.22), 0 18px 40px rgba(0,0,0,.6); }
${CLIP} .used-by-carousel-arrow {
  background: rgba(255,255,255,.1); border-color: rgba(255,255,255,.38);
  -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
  box-shadow: 0 4px 18px rgba(0,0,0,.4), inset 0 1px 0 rgba(255,255,255,.32);
}
${CLIP} .used-by-carousel-arrow:hover { background: ${BLUE}; border-color: rgba(255,255,255,.35); box-shadow: ${GLOW}; }
${CLIP} .used-by-carousel-name { background: rgba(26,26,32,.74); }
${CLIP} .used-by-carousel-name[aria-current=true] { background: ${BLUE}; border-color: transparent; box-shadow: ${GLOW}; }
${CLIP} .used-by-twitch { box-shadow: 0 8px 22px rgba(145,70,255,.38), inset 0 1px 0 rgba(255,255,255,.22); }

/* The chosen option's sliding pill (and the preview tabs) glow too. */
${MAIN} ${GLIDE}:not([role=listbox])::before { background: ${BLUE}; box-shadow: ${GLOW}; }
${MAIN} ${GLIDE}:not([role=listbox]):has(.classic-seg-label.on:hover)::before { background: ${BLUE_HOVER}; }
${MAIN} .preview-mode-tab.active { background: ${BLUE}; box-shadow: ${GLOW}; }

/* The sweep. */
${swept()} { position: relative; overflow: hidden; isolation: isolate; }
${swept('::after')} {
  content: ''; position: absolute; inset: -40% -25%; z-index: 1; pointer-events: none; opacity: 0;
  background: ${SHEEN_BAND};
}

@media (prefers-reduced-motion: no-preference) {
  .page > header.header-strip .header-sub::before,
  ${MAIN} .section-title::before, ${MAIN} .preview-content-title::before { animation: gx-dot-pulse 2s ease-in-out infinite; }
}
@media (prefers-reduced-motion: no-preference) and (hover: hover) {
  ${swept(':hover::after')}, ${swept(':focus-visible::after')} {
    animation: gx-sheen-sweep 1.3s var(--ease-standard) both;
  }
}

/* In a narrower window the clip's player row gets tight with "Tap for sound"
   showing, so the streamer's name keeps the room: "on Twitch" goes first,
   then the volume slider and, until sound is on, the time (as on phones). */
@media (max-width: 1180px) {
  ${CLIP} .used-by-twitch-on { display: none; }
}
@media (max-width: 1000px) {
  ${CLIP} .used-by-volume-range,
  ${CLIP} .used-by-player-row[data-forced=true] .used-by-time { display: none; }
}
@media (max-width: 720px) {
  .page .section-nav { width: auto; margin: 0 -6px 12px; }
}
`;
