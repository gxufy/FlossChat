<script lang="ts">
	/*
	 * The gxufy.com homepage. It needs no JavaScript in the browser.
	 */
	import '#lib/styles/reset.css';
	import '#lib/styles/kit.css';
	import '#lib/site/home.css';
	import GoogleFonts from '#lib/site/GoogleFonts.svelte';
	import MotionBase from '#lib/site/MotionBase.svelte';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
	import SiteSeo from '#lib/site/SiteSeo.svelte';
	import { UI_FONT_SPECS } from '@/lib/overlayFonts';
	import { CANONICAL_COUNTER_ROUTE, CANONICAL_MULTICHAT_ROUTE } from '@/lib/multichatRouting';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const FOLLOW_HREF = 'https://guns.lol/gxufy';
	const FOLLOW_LABEL = 'Follow @gxufy';

	/* Each tag with its icon (24 px strokes) and colour. */
	const TAGS = [
		{ label: 'multi-platform chat', color: '#4a84fa', icon: 'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-4 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z' },
		{ label: 'viewer counters', color: '#14b8a6', icon: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z' },
		{ label: 'OBS overlays', color: '#8b5cf6', icon: 'M12 3 2 8l10 5 10-5-10-5zM2 13l10 5 10-5' },
		{ label: '7TV · BTTV · FFZ', color: '#f59e0b', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 14a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01' },
		{ label: 'no OAuth', color: '#22c55e', icon: 'M12 3 4 6v6c0 4.4 3.4 8 8 9 4.6-1 8-4.6 8-9V6l-8-3zM9 12l2 2 4-4' },
		{ label: 'real-time', color: '#ec4899', icon: 'M13 2 4 14h7l-1 8 9-12h-7l1-8z' }
	];
	const ARROW = 'M5 12h14M13 6l6 6-6 6';

	/* Support is reached from FlossChat (its Support popup), not from here. */
	const SITE_LINKS = [['/multichat', 'FlossChat']] as const;

	const description =
		'Gxufy builds multi-platform stream tools for OBS, including FlossChat and FlossCounter, a live viewer counter for Kick, Twitch, YouTube, and TikTok.';
</script>

<!-- gxufy.com keeps the Gxufy avatar in the browser tab. -->
<SiteIcons gxufy />
<GoogleFonts specs={[UI_FONT_SPECS.montserrat]} />
<MotionBase />

<SiteSeo home title="Gxufy 🕊️" {description} path="/" />

{#snippet arrow()}
	<span class="gx-btn-arrow" aria-hidden="true">
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d={ARROW} /></svg>
	</span>
{/snippet}

<header class="topbar">
	<div class="topbar-inner gx-glass">
		<span class="topbar-brand">Gxufy</span>
		<nav class="site-nav" aria-label="Gxufy pages">
			{#each SITE_LINKS as [href, label] (href)}
				<a {href}>{label}</a>
			{/each}
		</nav>
	</div>
</header>

<div class="wrap">
	<div class="hero gx-edge">
		<img class="hero-avatar" src="/gxufy-avatar.gif" alt="Gxufy" />
		<div class="hero-text">
			<p class="hero-kicker gx-label">overlays &amp; stream tools</p>
			<h1>wtw, I&rsquo;m <span>Gxufy</span> 🕊️</h1>
			<p>
				I build tools that make streams smoother — multi-platform chat overlays and widgets that
				just work. No logins, no OAuth, no setup pain.
			</p>
		</div>
	</div>

	<div class="tags">
		{#each TAGS as tag (tag.label)}
			<span class="tag gx-chip gx-sheen" style:--chip={tag.color}>
				<span class="gx-chip-icon" aria-hidden="true">
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d={tag.icon} /></svg>
				</span>{tag.label}
			</span>
		{/each}
	</div>

	<div class="cards">
		<a class="card gx-edge gx-sheen" href={CANONICAL_MULTICHAT_ROUTE}>
			<p class="card-kicker">Free tool</p>
			<div class="card-badges">
				<span class="cb cb-kick">Kick</span>
				<span class="cb cb-tw">Twitch</span>
				<span class="cb cb-yt">YouTube</span>
				<span class="cb cb-tt">TikTok</span>
			</div>
			<h2>FlossChat — one overlay for every chat</h2>
			<p>
				Combine Kick, Twitch, YouTube &amp; TikTok chat into a single OBS browser source. 7TV / BTTV
				/ FFZ emotes, name paints, real platform badges, gifts &amp; Super Chats, plus FlossCounter
				for real-time viewer counts. Works with just a channel name.
			</p>
			<span class="card-cta gx-btn is-quiet">Open the generator{@render arrow()}</span>
		</a>

		<a class="card gx-edge gx-sheen" href={CANONICAL_COUNTER_ROUTE}>
			<p class="card-kicker">Free tool</p>
			<div class="card-badges">
				<span class="cb cb-kick">Kick</span>
				<span class="cb cb-tw">Twitch</span>
				<span class="cb cb-yt">YouTube</span>
				<span class="cb cb-tt">TikTok</span>
			</div>
			<h2>FlossCounter — real-time viewer counts</h2>
			<p>
				Create an OBS viewer-count overlay for Kick, Twitch, YouTube &amp; TikTok. Real-time counts
				with offline platforms sliding out, plus Google Fonts, shadows, outlines, icons, and
				transparent output.
			</p>
			<span class="card-cta gx-btn is-quiet">Open the generator{@render arrow()}</span>
		</a>
	</div>

	<a class="follow-cta gx-btn gx-sheen gx-breathe" href={FOLLOW_HREF} target="_blank" rel="noreferrer">
		<span class="follow-label">{FOLLOW_LABEL}</span>{@render arrow()}
	</a>

	<footer>
		<p>
			© {data.year} Gxufy 🕊️ — FlossChat lives at
			<a href={CANONICAL_MULTICHAT_ROUTE}>{CANONICAL_MULTICHAT_ROUTE}</a>
		</p>
		<p>
			For abuse prevention, IP addresses may be logged when repeated server rate limits indicate
			possible abuse.
		</p>
	</footer>
</div>
