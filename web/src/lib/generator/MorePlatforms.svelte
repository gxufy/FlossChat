<script lang="ts">
	/*
	 * Platforms beyond the main four. A small button beside the card's
	 * heading, right on top of the channel fields, opens them. Once one is in
	 * the overlay link, a dot on its logo says so while the section is closed.
	 * They are new, so the button says Beta.
	 */
	import { tick, type Snippet } from 'svelte';
	import PlatformMark from '#lib/site/PlatformMark.svelte';
	import { rumbleTarget } from '@/lib/rumbleStream';
	import { xTarget } from '@/lib/xBroadcast';
	import { disclosureMotion } from './disclosureMotion.ts';
	import { ACCOUNT_CONNECT, type ConnectPlatform } from './accountConnect.ts';
	import AccountField from './AccountField.svelte';
	import RumbleField from './RumbleField.svelte';
	import XMark from './XMark.svelte';

	let {
		accounts,
		rumble,
		rumblePlaceholder,
		onRumbleChange,
		facebook,
		facebookPlaceholder,
		onFacebookChange,
		instagram,
		instagramPlaceholder,
		onInstagramChange,
		x,
		xPlaceholder,
		onXChange,
		children
	}: {
		/** Which of the platforms whose accounts are connected to show. */
		accounts: readonly ConnectPlatform[];
		/** What is typed in Rumble's field: a channel's name or a live stream's chat link, or ''. */
		rumble: string;
		rumblePlaceholder?: string;
		onRumbleChange: (value: string) => void;
		/** What is typed in Facebook's field: a Page's name or link, or ''. */
		facebook: string;
		facebookPlaceholder?: string;
		onFacebookChange: (value: string) => void;
		/** What is typed in Instagram's field: a username or link, or ''. */
		instagram: string;
		instagramPlaceholder?: string;
		onInstagramChange: (value: string) => void;
		/** What is typed in X's field: a username or a live stream's link, or ''. */
		x: string;
		xPlaceholder?: string;
		onXChange: (value: string) => void;
		/** The card's heading, which shares the button's line. */
		children: Snippet;
	} = $props();

	let open = $state(false);
	const on = $derived([
		...(rumbleTarget(rumble) ? ['Rumble'] : []),
		...(ACCOUNT_CONNECT.facebook.read(facebook) ? ['Facebook'] : []),
		...(ACCOUNT_CONNECT.instagram.read(instagram) ? ['Instagram'] : []),
		...(xTarget(x) ? ['X'] : [])
	]);
	const onNames = $derived(new Intl.ListFormat('en').format(on));

	/** Opens the section at one field, with its note. */
	async function openAt(platform: ConnectPlatform) {
		open = true;
		await tick();
		document.getElementById(`channel-${platform}`)?.focus();
	}
</script>

<div class="more-head">
	{@render children()}
	<button
		type="button"
		class="more-toggle"
		aria-expanded={open}
		aria-controls="more-platforms"
		title="More platforms"
		onclick={() => (open = !open)}
	>
		<span class="more-toggle-marks"
			><PlatformMark platform="rumble" />{#each accounts as platform (platform)}{#if platform === 'x'}<XMark />{:else}<PlatformMark {platform} />{/if}{/each}{#if on.length && !open}<span
					class="more-toggle-dot"
				></span>{/if}</span
		>
		<span class="sr-only">More platforms{on.length && !open ? ` (${onNames} ${on.length > 1 ? 'are' : 'is'} on)` : ''}</span>
		<span class="more-toggle-beta">Beta</span>
		<svg class="more-toggle-plus" aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"
			><path d="M12 5v14M5 12h14"></path></svg
		>
	</button>
</div>
<div
	id="more-platforms"
	class="more-platforms"
	role="region"
	aria-label="More platforms"
	data-open={open ? '' : undefined}
	hidden={!open}
	use:disclosureMotion={open}
>
	<div class="more-platforms-body">
		<div class="more-platforms-fields">
			<RumbleField value={rumble} placeholder={rumblePlaceholder} onValueChange={onRumbleChange} />
			{#if accounts.includes('facebook')}
				<AccountField platform="facebook" value={facebook} placeholder={facebookPlaceholder} onValueChange={onFacebookChange} onReturn={() => openAt('facebook')} />
			{/if}
			{#if accounts.includes('instagram')}
				<AccountField platform="instagram" value={instagram} placeholder={instagramPlaceholder} onValueChange={onInstagramChange} onReturn={() => openAt('instagram')} />
			{/if}
			{#if accounts.includes('x')}
				<AccountField platform="x" value={x} placeholder={xPlaceholder} onValueChange={onXChange} onReturn={() => openAt('x')} />
			{/if}
		</div>
	</div>
</div>

<style>
	.more-head {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
	}
	.more-toggle {
		position: relative;
		display: flex;
		align-items: center;
		gap: 7px;
		width: fit-content;
		height: 26px;
		margin: 0 0 9px;
		padding: 0 9px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
		transition:
			border-color 0.15s,
			box-shadow 0.15s,
			color 0.15s,
			background-color 0.15s;
	}
	/* Small to look at, still easy to tap. */
	.more-toggle::after {
		content: '';
		position: absolute;
		inset: -6px;
	}
	.more-toggle:hover,
	.more-toggle[aria-expanded='true'] {
		border-color: rgba(74, 132, 250, 0.55);
		color: var(--text);
	}
	.more-toggle[aria-expanded='true'] {
		background: rgba(74, 132, 250, 0.12);
	}
	.more-toggle:focus-visible {
		outline: none;
		border-color: var(--accent);
		box-shadow: 0 0 0 3px rgba(74, 132, 250, 0.15);
	}
	.more-toggle-marks {
		position: relative;
		display: flex;
		align-items: center;
		gap: 5px;
		font-size: 13px;
	}
	/* On the corner of Rumble's logo. */
	.more-toggle-dot {
		position: absolute;
		top: -4px;
		left: 7px;
		width: 10px;
		height: 10px;
		border: 2px solid #1d1d22;
		border-radius: 999px;
		background: var(--accent);
	}
	.more-toggle-beta {
		padding: 0 6px;
		border-radius: 999px;
		background: rgba(74, 132, 250, 0.18);
		color: #a9c5ff;
		font-size: 0.66rem;
		font-weight: 600;
		line-height: 16px;
	}
	.more-toggle[aria-expanded='true'] > .more-toggle-plus {
		rotate: 45deg;
	}

	.more-platforms {
		padding-bottom: 10px;
	}
	.more-platforms-body {
		position: relative;
		width: fit-content;
		max-width: 100%;
		margin: 0 auto;
		padding: 2px 5px;
		border: 1px solid var(--line);
		border-radius: 20px;
		background: rgba(255, 255, 255, 0.025);
		transition:
			border-color 0.3s,
			background-color 0.3s;
	}
	/* A note that must not be missed lights the whole box (MoreField.svelte). */
	.more-platforms-body:has(:global(.field-note.glow)) {
		border-color: rgba(74, 132, 250, 0.75);
		background: rgba(74, 132, 250, 0.1);
	}
	.more-platforms-body::after {
		content: '';
		position: absolute;
		inset: -1px;
		border-radius: inherit;
		box-shadow: 0 0 22px rgba(74, 132, 250, 0.65);
		opacity: 0;
		transition: opacity 0.3s;
		pointer-events: none;
	}
	.more-platforms-body:has(:global(.field-note.glow))::after {
		opacity: 1;
	}
	.more-platforms-fields {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 250px));
		column-gap: 6px;
	}
	/* No room beside the heading for a centered button. */
	@media (max-width: 480px) {
		.more-head {
			grid-template-columns: 1fr auto;
		}
	}
	@media (max-width: 374px) {
		.more-platforms-fields {
			grid-template-columns: minmax(0, 250px);
		}
	}

	/* It grows out of the button while its height springs open. Only while
	   opening: closing shrinks the height alone. */
	@media (prefers-reduced-motion: no-preference) {
		.more-toggle {
			transition:
				border-color 0.15s,
				box-shadow 0.15s,
				color 0.15s,
				background-color 0.15s,
				scale 0.45s var(--ease-spring);
		}
		.more-toggle:active {
			scale: 0.95;
		}
		.more-toggle-plus {
			transition: rotate 0.5s var(--ease-spring);
		}
		.more-platforms[data-open] > .more-platforms-body {
			transform-origin: center top;
			animation: more-platforms-grow 0.5s var(--ease-spring-soft) backwards;
		}
		.more-platforms-body:has(:global(.field-note.glow))::after {
			animation: more-platforms-breathe 1.8s ease-in-out 0.3s infinite alternate;
		}
	}
	@keyframes more-platforms-breathe {
		from {
			opacity: 1;
		}
		to {
			opacity: 0.5;
		}
	}
	@keyframes more-platforms-grow {
		0% {
			opacity: 0;
			scale: 0.94;
			filter: blur(6px);
		}
		45% {
			opacity: 1;
			filter: blur(0);
		}
		100% {
			opacity: 1;
			scale: 1;
			filter: none;
		}
	}
</style>
