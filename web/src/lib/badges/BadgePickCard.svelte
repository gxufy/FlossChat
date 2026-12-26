<script lang="ts">
	/*
	 * Badge (on /badges): which badge shows beside the signed-in chatter's name
	 * in FlossChat overlays when they wear both a 7TV and a JilTV badge: 7TV's,
	 * JilTV's, or neither. A source they don't wear falls back to the other one,
	 * as with paints. It saves on its own; live overlays follow within about a
	 * second. It changes nothing on 7TV, JilTV or anywhere else.
	 */
	import { untrack } from 'svelte';
	import type { JilTVBadgeView } from '@/lib/jiltvCosmeticsContract';
	import type { SevenTVBadge } from '@/lib/kick';
	import { JILTV_COSMETICS_URL, sevenTVCosmeticsUrl, type BadgePickDraft } from '@/lib/paintPickerPage';

	type SaveState = 'idle' | 'saving' | 'saved' | 'error';
	type Source = BadgePickDraft['source'];

	let {
		draft = $bindable(),
		wornSevenTV,
		sevenTVId,
		jiltv,
		onSignedOut,
		mockUp = false
	}: {
		/** Their pick: what was saved, then their changes (the page's live
		 *  preview shows it too). */
		draft: BadgePickDraft;
		/** The 7TV badge they wear on 7TV right now (null: none). */
		wornSevenTV: SevenTVBadge | null;
		/** Their 7TV account, for the link to its cosmetics page (null: unknown). */
		sevenTVId: string | null;
		/** The JilTV badge they wear (null: none, or JilTV cosmetics are off). */
		jiltv: JilTVBadgeView | null;
		onSignedOut: () => void;
		/** A local mock-up: the pick changes the page only, nothing is saved. */
		mockUp?: boolean;
	} = $props();

	const SOURCES: readonly { id: Source; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: '7tv', label: '7TV' },
		{ id: 'jiltv', label: 'JilTV' },
		{ id: 'none', label: 'None' }
	];

	let save = $state<SaveState>('idle');
	let problem = $state('');
	let sweep = $state(0);
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let lastSent = untrack(() => draft.source);

	function pick(source: Source) {
		draft = { source };
		problem = '';
		if (saveTimer) clearTimeout(saveTimer);
		if (mockUp) return;
		saveTimer = setTimeout(() => void send(), 350);
	}

	async function send() {
		const source = draft.source;
		if (source === lastSent) return;
		save = 'saving';
		try {
			const response = await fetch('/api/badges/layout', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ badge: source }),
				cache: 'no-store'
			});
			if (response.status === 401) {
				save = 'idle';
				onSignedOut();
				return;
			}
			if (!response.ok) {
				const answer = (await response.json().catch(() => null)) as { error?: unknown } | null;
				problem = typeof answer?.error === 'string' ? answer.error : '';
				throw new Error(String(response.status));
			}
			lastSent = source;
			save = 'saved';
			sweep += 1;
		} catch {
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

	$effect(() => () => {
		if (saveTimer) clearTimeout(saveTimer);
	});
</script>

{#snippet current(url: string, name: string)}
	<div class="fc-paint-current fc-pick-current">
		<img src={url} alt="" width="28" height="28" referrerpolicy="no-referrer" />
		<span class="fc-paint-label">{name}</span>
	</div>
{/snippet}

<section class="fc-card fc-paint" aria-labelledby="fc-pick-title">
	{#key sweep}<span class="fc-sheen{sweep ? ' is-run' : ''}" aria-hidden="true"></span>{/key}
	<div class="fc-layout-head">
		<div>
			<span class="fc-kicker"><span class="fc-kicker-dot" aria-hidden="true"></span>Only on FlossChat</span>
			<h2 id="fc-pick-title">Badge</h2>
			<p class="fc-sub">From 7TV or JilTV.</p>
		</div>
		<span class="fc-save is-{save}" role="status" aria-live="polite">
			{save === 'saving' ? 'Saving…' : save === 'saved' ? '✓ Saved' : save === 'error' ? problem || 'Could not save' : ''}
		</span>
	</div>

	<div class="fc-paint-sources" role="group" aria-label="Which badge">
		{#each SOURCES as source (source.id)}
			<button
				type="button"
				class="fc-paint-source"
				aria-pressed={draft.source === source.id}
				onclick={() => pick(source.id)}
			>
				{source.label}
			</button>
		{/each}
	</div>

	{#if draft.source === 'auto'}
		<p class="fc-paint-hint">7TV first, then JilTV.</p>
	{:else if draft.source === 'none'}
		<p class="fc-paint-hint">Your other badges still show.</p>
	{:else if draft.source === 'jiltv'}
		{#if jiltv}
			{@render current(jiltv.url, jiltv.name)}
		{:else}
			<p class="fc-paint-hint">You’re not wearing one, so your 7TV badge shows.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={JILTV_COSMETICS_URL} target="_blank" rel="noopener noreferrer">Change it on JilTV ↗</a>
	{:else}
		{#if wornSevenTV}
			{@render current(wornSevenTV.image, wornSevenTV.name ?? 'Your 7TV badge')}
		{:else}
			<p class="fc-paint-hint">You’re not wearing one, so your JilTV badge shows.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={sevenTVCosmeticsUrl(sevenTVId)} target="_blank" rel="noopener noreferrer"
			>Change it on 7TV ↗</a
		>
	{/if}
</section>
