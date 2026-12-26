<script lang="ts">
	/*
	 * The gxufy.com homepage. It needs no JavaScript in the browser.
	 */
	import '#lib/styles/reset.css';
	import '#lib/styles/scrollbar.css';
	import '#lib/styles/kit.css';
	import '#lib/site/home.css';
	import GoogleFonts from '#lib/site/GoogleFonts.svelte';
	import MotionBase from '#lib/site/MotionBase.svelte';
	import PlatformMark from '#lib/site/PlatformMark.svelte';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
	import SiteSeo from '#lib/site/SiteSeo.svelte';
	import { UI_FONT_SPECS } from '@/lib/overlayFonts';
	import { CANONICAL_COUNTER_ROUTE, CANONICAL_MULTICHAT_ROUTE } from '@/lib/multichatRouting';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const FOLLOW_HREF = 'https://guns.lol/gxufy';
	const PLATFORMS = ['kick', 'twitch', 'youtube', 'tiktok'] as const;
	/* Chat only: the counter does not count these. */
	const BETA_PLATFORMS = ['rumble', 'x'] as const;
	const TOOLS = [
		{ name: 'FlossChat', picture: '/images/home-flosschat.webp', beta: BETA_PLATFORMS, href: CANONICAL_MULTICHAT_ROUTE },
		{ name: 'FlossCounter', picture: '/images/home-flosscounter.webp', beta: [], href: CANONICAL_COUNTER_ROUTE }
	];

	const description =
		'Gxufy builds multi-platform stream tools for OBS, including FlossChat and FlossCounter, a live viewer counter for Kick, Twitch, YouTube, and TikTok.';
</script>

<!-- gxufy.com keeps the Gxufy avatar in the browser tab. -->
<SiteIcons gxufy />
<GoogleFonts specs={[UI_FONT_SPECS.outfit]} />
<MotionBase />

<SiteSeo home title="Gxufy 🕊️" {description} path="/" />

<div class="home">
	<main>
		<div class="hero">
			<img class="hero-avatar" src="/gxufy-avatar.gif" alt="" width="112" height="112" />
			<h1>wtw, I&rsquo;m <span>Gxufy</span> 🕊️</h1>
		</div>

		<div class="cards">
			{#each TOOLS as tool (tool.name)}
				<a class="card gx-edge gx-sheen" href={tool.href}>
					<img class="card-picture" src={tool.picture} alt="" width="372" height="256" />
					<span class="card-body">
						<span class="card-logos">
							{#each PLATFORMS as platform (platform)}<PlatformMark {platform} />{/each}
							<span class="sr-only">Kick, Twitch, YouTube and TikTok</span>
							{#if tool.beta.length}
								<span class="card-beta">
									{#each tool.beta as platform (platform)}<PlatformMark {platform} />{/each}
									<span class="sr-only">Rumble and X</span>
									<span class="card-beta-tag">Beta</span>
								</span>
							{/if}
						</span>
						<h2>{tool.name}</h2>
						<span class="card-open gx-btn">
							Open
							<span class="gx-btn-arrow" aria-hidden="true">
								<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
							</span>
						</span>
					</span>
				</a>
			{/each}
		</div>

		<a class="follow gx-btn is-quiet gx-sheen" href={FOLLOW_HREF} target="_blank" rel="noreferrer">Follow @gxufy</a>
	</main>

	<footer>
		<p>© {data.year} Gxufy 🕊️</p>
		<p>
			For abuse prevention, IP addresses may be logged when repeated server rate limits indicate
			possible abuse.
		</p>
	</footer>
</div>
