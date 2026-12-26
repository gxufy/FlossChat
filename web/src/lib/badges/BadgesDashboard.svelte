<script lang="ts">
	/*
	 * /badges: sign in with Twitch, see your FlossChat badge, wear it or take it
	 * off. Saves on click (no Save button) and the preview updates at once; live
	 * overlays follow within about a second.
	 *
	 * Motion follows the site's shared motion system (components/site/motion.ts)
	 * and is off under prefers-reduced-motion.
	 */
	import { onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import MotionBase from '#lib/site/MotionBase.svelte';
	import { cssText } from '#lib/site/cssText.ts';
	import OwnerTools from './owner/OwnerTools.svelte';
	import BadgeLayoutCard from './BadgeLayoutCard.svelte';
	import BadgePaintCard from './BadgePaintCard.svelte';
	import BadgePickCard from './BadgePickCard.svelte';
	import './badges.css';
	import './badgesGlow.css';
	import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
	import { forgetOwnBadges, loadOwnBadges } from '@/lib/ownBadges';
	import { JILTV_LOOK_UNANSWERED, isJilTVCommunityBadge, jiltvCommunityBadge, lookupJilTVLook } from '@/lib/jiltvCosmetics';
	import type { JilTVBadgeView, JilTVPaintView } from '@/lib/jiltvCosmeticsContract';
	import { loadBttvProLooks } from '@/features/multichat/previewBttvPro';
	import { BTTV_PAINT_CSS } from '@/lib/bttvPaints';
	import { lookupSolrinoPaint } from '@/lib/solrinoPaints';
	import type { SolrinoPaintView } from '@/lib/solrinoPaintsContract';
	import {
		DEFAULT_BADGE_PICK,
		DEFAULT_PAINT,
		previewPaintedName,
		sevenTVAccountFrom,
		type BadgePickDraft,
		type PaintDraft
	} from '@/lib/paintPickerPage';
	import {
		parseMe,
		signInHref,
		signInNote,
		type MeState
	} from '@/lib/badgesPage';
	import { SUPPORT_AMOUNT_LABEL } from '@/lib/supportPage';
	import { isSupporterTierId } from '@/lib/supporterTiers';
	import { layoutBadges, previewBadges as layoutPreview, type BadgeLayoutDraft } from '@/lib/badgeLayoutPage';

	type SaveState = 'idle' | 'saving' | 'saved' | 'error';

	let {
		variant = 'page',
		signInNext = '/badges',
		onGetBadge
	}: {
		/** 'modal' inside the generator's Badges popup; 'page' on /badges. */
		variant?: 'page' | 'modal';
		/** Path to come back to after Twitch sign-in. */
		signInNext?: string;
		/** Popup only: open the Support popup instead of going to /support. */
		onGetBadge?: () => void;
	} = $props();

	const isModal = $derived(variant === 'modal');
	const reducedMotion =
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
	let me = $state<MeState>({ kind: 'loading' });
	let save = $state<SaveState>('idle');
	let note = $state('');
	let identity = $state<PreviewIdentityResponse | null>(null);
	/* The badge services that haven't said what they wear (lib/ownBadges). */
	let unchecked = $state.raw<ReadonlySet<string>>(new Set());
	let jiltvAnswered = $state(false);
	/* Their badge order and visibility on FlossChat (the card below edits it). */
	let layout = $state<BadgeLayoutDraft>({ order: [], hidden: [] });
	/* The paint their name shows on FlossChat (the paint card edits it), the
	   JilTV paint and badge, the Solrino paint and the BTTV effect they wear,
	   and their 7TV account (for links to 7tv.app). */
	let paint = $state<PaintDraft>(DEFAULT_PAINT);
	/* Their 7TV or JilTV badge on FlossChat (the badge card edits it). */
	let badgePick = $state<BadgePickDraft>(DEFAULT_BADGE_PICK);
	let jiltvPaint = $state.raw<JilTVPaintView | null>(null);
	let jiltvBadge = $state.raw<JilTVBadgeView | null>(null);
	let solrinoPaint = $state.raw<SolrinoPaintView | null>(null);
	let bttvEffect = $state<string | null>(null);
	let sevenTVId = $state<string | null>(null);

	/* Local review only (never on the site): ?mock=no-badges shows the page as
	   someone with no badge from any badge service. Their own Twitch badges
	   stay; nothing is saved. */
	const mock = import.meta.env.DEV && typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('mock') : null;
	const mockUp = mock === 'no-badges';

	onMount(() => {
		if (mockUp) {
			note = 'Mock-up: someone with no badge from any badge service. Nothing here is saved.';
		}
		const params = new URLSearchParams(window.location.search);
		const flag = params.get('signin');
		if (flag) {
			note = signInNote(flag);
			params.delete('signin');
			const rest = params.toString();
			window.history.replaceState(
				history.state,
				'',
				`${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`
			);
		}
		let cancelled = false;
		fetch('/api/auth/me', { cache: 'no-store' })
			.then(async (response) => {
				const body = response.ok ? await response.json().catch(() => null) : null;
				if (cancelled) return;
				me = response.ok ? parseMe(body) : { kind: 'unavailable' };
				if (me.kind === 'signed-in') {
					layout = { order: [...me.layout.order], hidden: [...me.layout.hidden] };
					paint = { ...me.paint };
					badgePick = { ...me.badgePick };
				}
			})
			.catch(() => {
				if (!cancelled) me = { kind: 'unavailable' };
			});
		return () => {
			cancelled = true;
		};
	});

	const login = $derived(me.kind === 'signed-in' ? me.user.login : null);
	const userId = $derived(me.kind === 'signed-in' ? me.user.id : null);
	const displayName = $derived(me.kind === 'signed-in' ? me.user.displayName : null);

	/* The real chat look: their Twitch/FFZ/BTTV/7TV and community badges and
	   the 7TV paint. What this browser saw last shows at once; each lookup
	   updates it as it answers (lib/ownBadges). */
	$effect(() => {
		const account = login && userId && displayName ? { id: userId, login, displayName } : null;
		if (!account) return;
		return loadOwnBadges(account, (response, unanswered) => {
			identity = response;
			unchecked = unanswered;
		});
	});

	/* Their 7TV account (their own only), so links go to their own cosmetics
	   page on 7tv.app; without it they go to 7tv.app. */
	$effect(() => {
		const id = userId;
		if (!id) return;
		let cancelled = false;
		fetch('/api/badges/seventv-account', { cache: 'no-store' })
			.then(async (response) => {
				const found = response.ok ? sevenTVAccountFrom(await response.json().catch(() => null)) : null;
				if (!cancelled) sevenTVId = found;
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	});

	/* The JilTV paint and badge they wear (their look in their own channel). */
	$effect(() => {
		const name = login;
		if (!name) return;
		let cancelled = false;
		void lookupJilTVLook(name, name)
			.then((found) => {
				if (cancelled) return;
				jiltvPaint = found.paint;
				jiltvBadge = found.badge;
				jiltvAnswered = found !== JILTV_LOOK_UNANSWERED;
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	});

	/* The paint they wear on Solrino. */
	$effect(() => {
		const id = userId;
		if (!id) return;
		let cancelled = false;
		void lookupSolrinoPaint(id).then((found) => {
			if (!cancelled) solrinoPaint = found;
		});
		return () => {
			cancelled = true;
		};
	});

	/* The name effect they wear on BTTV (Pro accounts only). */
	$effect(() => {
		const id = userId;
		if (!id) return;
		let cancelled = false;
		void loadBttvProLooks([{ userId: id }]).then((looks) => {
			if (!cancelled) bttvEffect = looks.get(id)?.paint ?? null;
		});
		return () => {
			cancelled = true;
		};
	});
	const bttvPaint = $derived(bttvEffect ? { id: bttvEffect, color: identity?.identity.chatColor ?? '#ffffff' } : null);

	/* The FlossChat badges this account holds: WOO, Founder, its tier.
	   One shows in chat at a time. */
	const held = $derived(me.kind === 'signed-in' ? me.badges.filter((badge) => badge.owned) : []);
	const tierBadge = $derived(held.find((badge) => isSupporterTierId(badge.id)) ?? null);
	const wearing = $derived(held.find((badge) => badge.worn) ?? null);
	/* Their badges as the cards show them, their JilTV badge among them (it
	   comes with their JilTV look); in the mock-up, only Twitch's. */
	const shownIdentity = $derived(
		mockUp && identity
			? { ...identity, providers: identity.providers.Twitch ? { Twitch: identity.providers.Twitch } : {}, communityBadges: [] }
			: identity && jiltvBadge
				? {
						...identity,
						communityBadges: [
							...(identity.communityBadges ?? []).filter((badge) => !isJilTVCommunityBadge(badge)),
							jiltvCommunityBadge(jiltvBadge)
						]
					}
				: identity
	);
	const uncheckedServices = $derived<ReadonlySet<string>>(
		new Set(mockUp ? [] : jiltvAnswered ? unchecked : [...unchecked, 'jiltv'])
	);
	/* As FlossChat shows them: their layout applied (hidden kinds out, in
	   their order), and one of their 7TV and JilTV badges. */
	const previewBadges = $derived(
		layoutPreview(
			layoutBadges(shownIdentity, wearing ? { id: wearing.id, title: wearing.title, url: wearing.url } : null),
			layout,
			badgePick
		)
	);
	/* Their name as FlossChat will draw it with their paint pick. */
	const nameStyle = $derived(cssText(previewPaintedName(paint, identity, jiltvPaint, reducedMotion, solrinoPaint, bttvPaint)));

	/* Which badge shows (null: none). */
	function setWearing(badgeId: string | null) {
		if (me.kind !== 'signed-in') return;
		me = { ...me, badges: me.badges.map((badge) => ({ ...badge, worn: badge.id === badgeId })) };
	}

	/* Wear this badge in place of the one shown; click the one shown to take it off. */
	async function toggle(badgeId: string) {
		const badge = held.find((item) => item.id === badgeId);
		if (me.kind !== 'signed-in' || !badge || save === 'saving') return;
		const before = wearing?.id ?? null;
		const next = !badge.worn;
		setWearing(next ? badge.id : null);
		if (mockUp) return;
		save = 'saving';
		try {
			const response = await fetch('/api/badges/wear', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ badgeId: badge.id, worn: next }),
				cache: 'no-store'
			});
			if (response.status === 401) {
				me = { kind: 'signed-out' };
				note = 'Your sign-in expired. Please sign in again.';
				save = 'idle';
				return;
			}
			if (!response.ok) throw new Error(String(response.status));
			save = 'saved';
		} catch {
			setWearing(before);
			save = 'error';
		}
	}

	$effect(() => {
		if (save !== 'saved') return;
		const timer = window.setTimeout(() => {
			save = 'idle';
		}, 2200);
		return () => window.clearTimeout(timer);
	});

	async function signOut() {
		if (userId) forgetOwnBadges(userId);
		await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' }).catch(() => undefined);
		identity = null;
		me = { kind: 'signed-out' };
	}
</script>

<svelte:head>{@html `<style>${BTTV_PAINT_CSS}</style>`}</svelte:head>

<MotionBase />

{#snippet userChip(inline: boolean)}
	{#if me.kind === 'signed-in'}
		<div class="fc-user{inline ? ' is-inline' : ''}">
			{#if me.user.avatarUrl}<img src={me.user.avatarUrl} alt="" class="fc-avatar" />{/if}
			<span class="fc-handle">@{me.user.login}</span>
			<button type="button" class="fc-ghost" onclick={signOut}>Sign out</button>
		</div>
	{/if}
{/snippet}

{#snippet tileBody(badge: { url: string; title: string }, state: string)}
	<img src={badge.url} alt="" />
	<span class="fc-tile-name">{badge.title}</span>
	<span class="fc-tile-state">{state}</span>
{/snippet}

<div class="fc-badges{isModal ? ' is-modal' : ''}">
	{#if !isModal}
		<header class="fc-bar">
			<a class="fc-brand" href="/multichat" aria-label="FlossChat">
				<img src="/flosschat-logo.png" alt="" width="127" height="192" />
				<span>FlossChat</span>
			</a>
			<nav class="fc-nav" aria-label="Pages">
				<a href="/multichat">Overlay</a>
				<a href="/support">Support</a>
				<a href="/badges" aria-current="page">Badges</a>
			</nav>
			{#if me.kind === 'signed-in'}
				{@render userChip(false)}
			{:else}
				<span></span>
			{/if}
		</header>
	{/if}

	<main class="fc-main">
		<div class="fc-heading">
			<div>
				{#if isModal}
					<h2 class="fc-title">Your badges</h2>
				{:else}
					<h1 class="fc-title">Your badges</h1>
				{/if}
				{#if isModal}{@render userChip(true)}{/if}
			</div>
			<span class="fc-save is-{save}" role="status" aria-live="polite">
				{save === 'saving' ? 'Saving…' : save === 'saved' ? '✓ Saved' : save === 'error' ? 'Could not save' : ''}
			</span>
		</div>

		{#if note}<p class="fc-note" role="status">{note}</p>{/if}

		{#if me.kind === 'loading'}
			<section class="fc-card fc-skeleton" aria-busy="true"><div></div><div></div></section>
		{:else if me.kind === 'unavailable'}
			<section class="fc-card fc-empty">
				<h2>Sign-in is not available right now</h2>
				<p>Please try again in a little while.</p>
			</section>
		{:else if me.kind === 'signed-out'}
			<section class="fc-card fc-signin">
				<img class="fc-signin-badge" src="/badges/gxufy/supporter-hand.webp" alt="" />
				<h2>Sign in to manage your badges</h2>
				<a class="fc-twitch" href={signInHref(signInNext)}>
					<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
						<path d="M4.3 3 3 6.3v13.2h4.5V22h2.5l2.5-2.5h3.7l5-5V3H4.3Zm15.2 10.6-2.9 2.9H12l-2.5 2.5v-2.5H5.8V4.7h13.7v8.9ZM16.3 7.6v5h-1.8v-5h1.8Zm-4.5 0v5H10v-5h1.8Z" />
					</svg>
					Sign in with Twitch
				</a>
				<p class="fc-fine">Only reads your Twitch name.</p>
			</section>
		{:else}
			<section class="fc-card fc-preview" aria-labelledby="fc-preview-title">
				<h2 id="fc-preview-title">Live preview</h2>
				<div class="fc-chat" aria-label="How your name looks in chat">
					<div class="fc-chat-row">
						{#each previewBadges as badge (badge.key)}
							<img
								class="fc-chat-badge{badge.key.startsWith('gxufy:') ? ' is-flosschat' : ''}"
								src={badge.url}
								alt={badge.title}
								title={badge.title}
								animate:flip={{ duration: reducedMotion ? 0 : 180, easing: cubicOut }}
							/>
						{/each}
						<strong class="fc-chat-name" style={nameStyle}>{me.user.displayName}</strong>
						<span class="fc-chat-text">: hey chat</span>
					</div>
				</div>
			</section>
			<div class="fc-grid">
				<section class="fc-card" aria-labelledby="fc-badges-title">
					<h2 id="fc-badges-title">FlossChat badges</h2>
					<p class="fc-sub">
						{held.length > 1
							? 'One shows at a time. Click to wear or take off.'
							: held.length
								? 'Click to wear or take off.'
								: `None yet. Sanctioned is a one-time ${SUPPORT_AMOUNT_LABEL}.`}
					</p>
					<div class="fc-tiles">
						{#each held as badge (badge.id)}
							<button
								type="button"
								class="fc-tile{badge.worn ? ' is-worn' : ''}"
								aria-pressed={badge.worn}
								onclick={() => toggle(badge.id)}
								disabled={save === 'saving'}
							>
								{@render tileBody(badge, badge.worn ? 'Wearing' : 'Not shown')}
							</button>
						{/each}
						{#if !tierBadge}
							{@const sanctioned = { url: '/badges/gxufy/supporter-hand.webp', title: 'Sanctioned' }}
							{#if onGetBadge}
								<button type="button" class="fc-tile is-locked" onclick={onGetBadge}>
									{@render tileBody(sanctioned, `Get it from ${SUPPORT_AMOUNT_LABEL}`)}
								</button>
							{:else}
								<a class="fc-tile is-locked" href="/support">
									{@render tileBody(sanctioned, `Get it from ${SUPPORT_AMOUNT_LABEL}`)}
								</a>
							{/if}
						{/if}
					</div>
				</section>
				{#key me.user.id}
					<BadgePaintCard
						bind:draft={paint}
						{mockUp}
						displayName={me.user.displayName}
						wornSevenTV={identity?.providers['7TV']?.resources.paint ?? null}
						{sevenTVId}
						jiltv={jiltvPaint}
						solrino={solrinoPaint}
						bttv={bttvPaint}
						onSignedOut={() => {
							me = { kind: 'signed-out' };
							note = 'Your sign-in expired. Please sign in again.';
						}}
					/>
					<BadgePickCard
						bind:draft={badgePick}
						{mockUp}
						wornSevenTV={identity?.providers['7TV']?.resources.badge ?? null}
						{sevenTVId}
						jiltv={jiltvBadge}
						onSignedOut={() => {
							me = { kind: 'signed-out' };
							note = 'Your sign-in expired. Please sign in again.';
						}}
					/>
					<BadgeLayoutCard
						identity={shownIdentity}
						unchecked={uncheckedServices}
						wearing={wearing ? { id: wearing.id, title: wearing.title, url: wearing.url } : null}
						bind:draft={layout}
						onSignedOut={() => {
							me = { kind: 'signed-out' };
							note = 'Your sign-in expired. Please sign in again.';
						}}
						{mockUp}
					/>
				{/key}
				{#if me.owner}<OwnerTools />{/if}
			</div>
		{/if}
	</main>
</div>
