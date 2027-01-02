<script lang="ts">
	/*
	 * A page that says one thing: an address that isn't there, a sign-in
	 * coming back, a page that has moved.
	 *
	 * The browser loads the error page's code with every page, overlays in OBS
	 * included. So this has no stylesheet: its styles are written out only
	 * while it is on screen.
	 */
	import type { Snippet } from 'svelte';
	import { UI_FONT_SPECS } from '@/lib/overlayFonts';
	import GoogleFonts from './GoogleFonts.svelte';

	let {
		title,
		text = '',
		href = '/multichat',
		action = 'Open FlossChat',
		mark,
		tabTitle
	}: {
		title: string;
		text?: string;
		href?: string;
		action?: string;
		/** Drawn above the title in place of the FlossChat logo. */
		mark?: Snippet;
		/** The browser tab's title, when the page has none of its own. */
		tabTitle?: string;
	} = $props();

	const css = `
html, body { margin: 0; background: #101013; }
.message-page {
  box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 100vh; padding: 24px;
  background: radial-gradient(ellipse 900px 460px at 50% -100px, rgba(74,132,250,.16), transparent), radial-gradient(ellipse 760px 520px at 100% 100%, rgba(186,104,255,.07), transparent);
  color: #9a9aa5; font: 16px/1.5 'Outfit', system-ui, sans-serif; text-align: center;
}
.message-page-mark { display: grid; place-items: center; height: 72px; font-size: 56px; filter: drop-shadow(0 0 26px rgba(74,132,250,.45)); }
.message-page-mark img { max-height: 100%; }
.message-page h1 { max-width: 22ch; margin: 22px 0 0; color: #fff; font-size: 1.75rem; font-weight: 700; letter-spacing: -.03em; line-height: 1.2; text-wrap: balance; }
.message-page p { margin: 6px 0 0; }
.message-page a {
  margin-top: 26px; padding: 11px 24px; border-radius: 999px; background: linear-gradient(180deg, #5b91ff, #3d74ee); color: #fff;
  font-size: .92rem; font-weight: 700; text-decoration: none; box-shadow: 0 10px 28px rgba(74,132,250,.34), inset 0 1px 0 rgba(255,255,255,.26);
}
.message-page a:hover { background: linear-gradient(180deg, #6a9bff, #4a80f5); }
.message-page a:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }`;
</script>

<GoogleFonts specs={[UI_FONT_SPECS.outfit]} />
<svelte:head>
	{#if tabTitle}<title>{tabTitle}</title>{/if}
	{@html `<style>${css}</style>`}
</svelte:head>

<main class="message-page">
	<span class="message-page-mark">
		{#if mark}{@render mark()}{:else}<img src="/badges/gxufy/supporter-hand.webp" alt="" width="72" height="72" />{/if}
	</span>
	<div role="status">
		<h1>{title}</h1>
		{#if text}<p>{text}</p>{/if}
	</div>
	<a {href}>{action}</a>
</main>
