<script lang="ts">
	import '#lib/styles/reset.css';
	import '#lib/styles/scrollbar.css';
	import GoogleFonts from '#lib/site/GoogleFonts.svelte';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
	import SupportCheckout from '#lib/support/SupportCheckout.svelte';
	import { UI_FONT_SPECS } from '@/lib/overlayFonts';
</script>

<SiteIcons />

<GoogleFonts specs={[UI_FONT_SPECS.outfit]} />

<svelte:head>
	<title>Support FlossChat</title>
	<meta name="robots" content="noindex,nofollow,noarchive" />
	<meta name="description" content="Private preview of the Gxufy supporter flow." />
</svelte:head>

<main>
	<SupportCheckout />
</main>

<style>
	:global(html),
	:global(body) {
		min-height: 100%;
		margin: 0;
		background: #0b0b0d;
	}
</style>
