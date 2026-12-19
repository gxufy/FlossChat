/*
 * The generator's shapes and type: Outfit (the site's font, loaded with
 * the other UI fonts in overlayFonts.ts), large rounded panels, rows with
 * the label on the left and the control on the right, and pill-shaped
 * fields, choices and buttons. The colours stay the classic generator's own (classicStyles.ts: the charcoal
 * cards, the blue accent), as do the layout, markup and behaviour; this sheet
 * changes shape, spacing and type only. Everything is scoped to the header,
 * the section bar and #generator-main, so the popups and the overlay previews
 * keep their own styles.
 */

const MAIN = '#generator-main';

const DISPLAY = `'Outfit', 'Noto Sans JP', system-ui, sans-serif`;

export const GENERATOR_THEME_CSS = `
${MAIN}, .page .section-nav, .page > header.header-strip, .page.page-footer {
  font-family: 'Outfit', 'Noto Sans JP', system-ui, sans-serif;
}

/* Header and section bar */
.page > header.header-strip .header-title { font-family: ${DISPLAY}; font-weight: 700; letter-spacing: -.035em; }
.page .home-link { font-weight: 600; }
.page .section-nav a { font-weight: 600; }

/* Panels */
${MAIN} .card { border-radius: 28px; padding: 22px 24px; margin-bottom: 18px; }
${MAIN} .card.hero { padding: 22px 24px 18px; }
${MAIN} .section-title, ${MAIN} .preview-content-title {
  font-family: ${DISPLAY}; font-size: 1.2rem; font-weight: 600;
  letter-spacing: -.015em; text-transform: none; gap: 10px; margin-bottom: 4px;
}
${MAIN} .section-title::before, ${MAIN} .preview-content-title::before { height: 18px; }
${MAIN} .settings-panel-head { margin-bottom: 14px; }
${MAIN} .section-sub { font-size: .86rem; }
${MAIN} .classic-help { font-size: .76rem; }

/* Settings: each group a rounded block of rows, label left, control right */
${MAIN} .tool-grid .form_table { border-radius: 22px; padding: 6px 16px 10px; gap: 6px 18px; }
${MAIN} .col-heading { text-transform: none; letter-spacing: 0; }
${MAIN} .tool-grid .settings-group-toggle {
  min-height: 42px; padding: 8px 2px;
  font-family: ${DISPLAY}; font-size: .98rem; font-weight: 600; letter-spacing: -.005em;
}
${MAIN} .settings-group-chevron { font-size: 1.15rem; }
${MAIN} .tool-grid .settings-group-body > * { padding: 9px 0; }
${MAIN} .tool-grid .classic-field .form_row.left > label,
${MAIN} .tool-grid .classic-field .toggle-wrap > label:first-child,
${MAIN} .tool-grid .classic-field.stacked > label,
${MAIN} .tool-grid .classic-field .classic-seg > legend,
${MAIN} .tool-grid .classic-field .classic-chips > legend,
${MAIN} .tool-grid .font-picker-field > label, ${MAIN} .tool-grid .font-picker-custom-field > label,
${MAIN} .tool-grid .typography-style-field .form_row.left > label { font-weight: 500; font-size: .86rem; }
${MAIN} .typography-panel { border-radius: 18px; padding: 10px 12px; gap: 9px; }

/* Fields */
${MAIN} input[type=text], ${MAIN} input[type=number], ${MAIN} select, ${MAIN} textarea {
  border-radius: 999px; padding: 8px 15px; font-size: .86rem;
}
${MAIN} textarea { border-radius: 18px; }
${MAIN} .channel-autocomplete > input[type=text] { padding-left: 40px; }
${MAIN} .font-picker-options, ${MAIN} .channel-suggestions { border-radius: 18px; }
${MAIN} .font-picker-option, ${MAIN} .channel-suggestion { border-radius: 10px; }

/* Segmented choices */
${MAIN} .classic-seg-row, ${MAIN} .tool-grid .classic-field > .classic-seg > .classic-seg-row {
  border-radius: 18px; padding: 3px; gap: 2px;
}
${MAIN} .classic-seg-label, ${MAIN} .tool-grid .classic-field > .classic-seg .classic-seg-label {
  border-radius: 999px; font-weight: 600; font-size: .76rem; padding: 5px 12px;
}

/* Buttons and chips */
${MAIN} .classic-conn-btn, ${MAIN} .classic-clear, ${MAIN} .preview-label button, ${MAIN} .obs-copy {
  border-radius: 999px; text-transform: none; letter-spacing: 0; font-weight: 600; font-size: .76rem; padding: 6px 14px;
}
${MAIN} .classic-color input[type=color] { border-radius: 10px; }
${MAIN} .classic-chip-label { border-radius: 999px; text-transform: none; letter-spacing: 0; font-weight: 600; font-size: .74rem; }
${MAIN} .pogly-widget-button { border-radius: 999px; }
${MAIN} .badge-layout-tile { border-radius: 14px; }

/* Preview controls */
${MAIN} .preview-mode-tabs {
  display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px;
  background: #16161b; border: 1px solid var(--line);
}
${MAIN} .preview-mode-tab { border: 0; border-radius: 999px; font-weight: 600; font-size: .78rem; padding: 6px 14px; }
${MAIN} .preview-mode-tab.active { border: 0; }
${MAIN} .preview-mode-label, ${MAIN} .preview-label { text-transform: none; letter-spacing: 0; }
${MAIN} .preview-badge { border-radius: 999px; padding: 3px 10px; letter-spacing: 0; }
${MAIN} .preview-surface { border-radius: 20px; }
${MAIN} .preview-compose, ${MAIN} .preview-feed, ${MAIN} .preview-identity { border-radius: 18px; }
${MAIN} .preview-identity-title { text-transform: none; letter-spacing: 0; }

/* Chat settings tabs: the preview tabs' pills, across the panel. On a narrow
   screen the row scrolls sideways rather than wrapping inside its pill. */
${MAIN} .settings-tabs {
  display: flex; flex-wrap: nowrap; width: 100%; margin-bottom: 12px;
  overflow-x: auto; scrollbar-width: none;
}
${MAIN} .settings-tabs::-webkit-scrollbar { display: none; }
${MAIN} .settings-tabs .preview-mode-tab {
  flex: 1 0 auto; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  white-space: nowrap;
}
${MAIN} .settings-tab-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--accent); }
${MAIN} .settings-tabs .preview-mode-tab.active .settings-tab-dot { background: #fff; }
${MAIN} .settings-tab-panel[hidden] { display: none; }
${MAIN} .settings-tab-hint { margin: 0 6px 10px; color: var(--muted); font-size: .86rem; }
${MAIN} .settings-tab-table { margin-bottom: 0; }
/* A group heading inside a tab, such as Typography; it starts a group of rows
   rather than being one, so it carries no divider of its own. */
${MAIN} .tool-grid .settings-group-body > .settings-subheading {
  margin: 0; padding: 14px 0 4px; border-top: 0;
  color: var(--dim); font-family: ${DISPLAY}; font-size: .9rem; font-weight: 600;
}
${MAIN} .tool-grid .settings-group-body > .settings-subheading:first-child { padding-top: 6px; }
/* The counter's Typography panel is a framed block inside its group: it keeps
   its own side padding rather than taking the group's flush row spacing. */
${MAIN} .tool-grid .settings-group-body > .typography-panel { padding: 10px 12px; }

/* Settings search: a pill field at the top of a settings card, its results
   drawn over the settings below, like the font list. */
${MAIN} .settings-search { position: relative; margin: 0 0 12px; }
${MAIN} .settings-search-icon {
  position: absolute; left: 15px; top: 50%; width: 15px; height: 15px; transform: translateY(-50%);
  fill: none; stroke: var(--muted); stroke-width: 1.6; stroke-linecap: round; pointer-events: none;
}
${MAIN} .settings-search > input[type=search] {
  width: 100%; height: 38px; padding: 8px 15px 8px 38px; border: 1px solid var(--line); border-radius: 999px;
  background: #16161b; color: var(--text); font: inherit; font-size: .86rem; outline: none;
  transition: border-color .15s, box-shadow .15s;
}
${MAIN} .settings-search > input[type=search]::placeholder { color: var(--dim); }
${MAIN} .settings-search > input[type=search]:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(74,132,250,.15); }
${MAIN} .settings-search-results {
  position: absolute; z-index: 55; top: calc(100% + 5px); left: 0; right: 0;
  margin: 0; padding: 5px; list-style: none;
  border-radius: 18px; background: rgba(24,24,30,.96);
  -webkit-backdrop-filter: blur(14px) saturate(160%); backdrop-filter: blur(14px) saturate(160%);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.07), inset 0 0 0 1px rgba(255,255,255,.08),
    0 16px 40px rgba(0,0,0,.55), 0 2px 8px rgba(0,0,0,.4);
}
${MAIN} .settings-search-results[hidden] { display: none; }
${MAIN} .settings-search-result {
  display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
  width: 100%; min-height: 36px; padding: 8px 11px; border: 0; border-radius: 10px;
  background: transparent; font: inherit; font-size: .84rem; text-align: left; cursor: pointer;
}
${MAIN} .settings-search-result.active { background: rgba(74,132,250,.2); }
${MAIN} .settings-search-label { color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${MAIN} .settings-search-place { flex: none; color: var(--dim); font-size: .76rem; }
${MAIN} .settings-search-empty { padding: 11px 16px; color: var(--dim); font-size: .82rem; }
/* The setting a search result led to, marked for a moment. */
${MAIN} [data-setting-found] {
  border-radius: 10px; background: rgba(74,132,250,.14); box-shadow: 0 0 0 2px rgba(74,132,250,.55);
  transition: background .3s ease, box-shadow .3s ease;
}
/* A link inside a hint that opens something on this page. */
${MAIN} .settings-inline-link {
  padding: 0; border: 0; background: none; color: var(--accent); font: inherit; cursor: pointer;
}
${MAIN} .settings-inline-link:hover { color: var(--accent-2); text-decoration: underline; }

/* A grid of settings: providers or platforms down the side, choices across. */
${MAIN} .setting-matrix { width: 100%; border-collapse: collapse; font-size: .86rem; }
${MAIN} .setting-matrix th, ${MAIN} .setting-matrix td { padding: 6px 4px; text-align: center; font-weight: 500; }
${MAIN} .setting-matrix thead th { color: var(--dim); font-size: .78rem; }
${MAIN} .setting-matrix tbody th { text-align: left; color: var(--text); }
${MAIN} .setting-matrix tbody tr > * { border-top: 1px solid rgba(255,255,255,.045); }
${MAIN} .setting-matrix .toggle { vertical-align: middle; }
${MAIN} .setting-matrix-radio {
  width: 18px; height: 18px; margin: 0; vertical-align: middle; cursor: pointer;
  accent-color: var(--accent); color-scheme: dark;
}
${MAIN} .setting-matrix-field .classic-help { margin: 4px 0 0; }

/* The generated URL */
${MAIN} .url-code { border-radius: 16px; padding: 9px 13px; }
${MAIN} .url-copy, ${MAIN} .url-open { border-radius: 999px; padding: 8px 18px; }

/* Commands and OBS setup */
${MAIN} .cmds-section { border-radius: 20px; }
${MAIN} .obs-card { border-radius: 20px; }
${MAIN} .obs-card-title { font-family: ${DISPLAY}; font-weight: 600; }

@media (max-width: 720px) {
  ${MAIN} .card { border-radius: 22px; padding: 16px 15px; }
  ${MAIN} .tool-grid .form_table { border-radius: 18px; padding: 4px 12px 8px; }
  ${MAIN} .classic-seg-label, ${MAIN} .tool-grid .classic-field > .classic-seg .classic-seg-label { padding: 9px 12px; }
}
`;
