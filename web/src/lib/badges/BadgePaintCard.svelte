<script lang="ts">
	/*
	 * Paint (on /badges): which paint the signed-in chatter's name shows in
	 * FlossChat overlays: the one they wear on 7TV, JilTV, Solrino, BTTV or Chatterino+, or
	 * none. It saves on its own; live overlays follow within about a second. It
	 * changes nothing on those sites or anywhere else.
	 */
	import { untrack } from 'svelte';
	import { cssText } from '#lib/site/cssText.ts';
	import type { JilTVPaintView } from '@/lib/jiltvCosmeticsContract';
	import type { SevenTVPaint } from '@/lib/kick';
	import { bttvPaintName } from '@/lib/bttvPaints';
	import { shownPaintSource } from '@/lib/paintChoice';
	import type { ChatterinoPlusPaintView } from '@/lib/chatterinoPlusPaints';
	import type { SolrinoPaintView } from '@/lib/solrinoPaintsContract';
	import {
		BTTV_PAINTS_URL,
		JILTV_COSMETICS_URL,
		SOLRINO_PAINTS_URL,
		bttvPaintedName,
		CHATTERINO_PLUS_PAINTS_URL,
		chatterinoPlusPaintedName,
		jiltvPaintedName,
		paintRequestBody,
		sevenTVCosmeticsUrl,
		sevenTVPaintedName,
		solrinoPaintedName,
		type PaintDraft,
		type WornBttvPaint
	} from '@/lib/paintPickerPage';

	type SaveState = 'idle' | 'saving' | 'saved' | 'error';
	type Source = PaintDraft['source'];

	let {
		draft = $bindable(),
		displayName,
		wornSevenTV,
		sevenTVId,
		jiltv,
		solrino,
		chatterinoPlus,
		bttv,
		onSignedOut,
		mockUp = false
	}: {
		/** Their pick: what was saved, then their changes (the page's live
		 *  preview shows it too). */
		draft: PaintDraft;
		displayName: string;
		/** The 7TV paint they wear on 7TV right now (null: none). */
		wornSevenTV: SevenTVPaint | null;
		/** Their 7TV account, for the link to its cosmetics page (null: unknown). */
		sevenTVId: string | null;
		/** The JilTV paint they wear (null: none, or JilTV paints are off). */
		jiltv: JilTVPaintView | null;
		/** The Solrino paint they wear (null: none). */
		solrino: SolrinoPaintView | null;
		/** The BTTV Pro name effect they wear (null: none). */
		bttv: WornBttvPaint | null;
		/** The Chatterino+ paint they wear (null: none). */
		chatterinoPlus: ChatterinoPlusPaintView | null;
		onSignedOut: () => void;
		/** A local mock-up: the pick changes the page only, nothing is saved. */
		mockUp?: boolean;
	} = $props();

	const reducedMotion =
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

	const SOURCES: readonly { id: Source; label: string }[] = [
		{ id: 'auto', label: 'Auto' },
		{ id: '7tv', label: '7TV' },
		{ id: 'jiltv', label: 'JilTV' },
		{ id: 'bttv', label: 'BTTV' },
		{ id: 'solrino', label: 'Solrino' },
		{ id: 'chatterinoplus', label: 'Chatterino+' },
		{ id: 'none', label: 'None' }
	];

	let save = $state<SaveState>('idle');
	let problem = $state('');
	let sweep = $state(0);
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let lastSent = untrack(() => JSON.stringify(paintRequestBody(draft)));

	function pick(next: PaintDraft) {
		draft = next;
		problem = '';
		if (saveTimer) clearTimeout(saveTimer);
		if (mockUp) return;
		saveTimer = setTimeout(() => void send(), 350);
	}

	async function send() {
		const body = JSON.stringify(paintRequestBody(draft));
		if (body === lastSent) return;
		save = 'saving';
		try {
			const response = await fetch('/api/badges/paint', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body,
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
			lastSent = body;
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

	const painted = (paint: SevenTVPaint) => cssText(sevenTVPaintedName(paint));

	/* When they picked a paint they don't wear: what shows in its place. */
	const NAMES = { '7tv': '7TV', jiltv: 'JilTV', solrino: 'Solrino', bttv: 'BTTV', chatterinoplus: 'Chatterino+' } as const;
	const instead = $derived.by(() => {
		const shown = shownPaintSource(
			{ '7tv': wornSevenTV !== null, jiltv: jiltv !== null, solrino: solrino !== null, bttv: bttv !== null, chatterinoplus: chatterinoPlus !== null },
			undefined
		);
		return shown ? `, so your ${NAMES[shown]} paint shows instead` : '';
	});
</script>

<section class="fc-card fc-paint" aria-labelledby="fc-paint-title">
	{#key sweep}<span class="fc-sheen{sweep ? ' is-run' : ''}" aria-hidden="true"></span>{/key}
	<div class="fc-layout-head">
		<div>
			<span class="fc-kicker"><span class="fc-kicker-dot" aria-hidden="true"></span>Only on FlossChat</span>
			<h2 id="fc-paint-title">Paint</h2>
		</div>
		<span class="fc-save is-{save}" role="status" aria-live="polite">
			{save === 'saving' ? 'Saving…' : save === 'saved' ? '✓ Saved' : save === 'error' ? problem || 'Could not save' : ''}
		</span>
	</div>

	<div class="fc-paint-sources" role="group" aria-label="Which paint">
		{#each SOURCES as source (source.id)}
			<button
				type="button"
				class="fc-paint-source"
				aria-pressed={draft.source === source.id}
				onclick={() => pick({ source: source.id })}
			>
				{source.label}
			</button>
		{/each}
	</div>

	{#if draft.source === 'auto'}
		<p class="fc-paint-hint">The first you wear: 7TV, JilTV, Solrino, BTTV, Chatterino+.</p>
	{:else if draft.source === 'none'}
		<p class="fc-paint-hint">Your name in its Twitch colour.</p>
	{:else if draft.source === 'jiltv'}
		{#if jiltv}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={cssText(jiltvPaintedName(jiltv, reducedMotion))}>{displayName}</span>
				<span class="fc-paint-label">{jiltv.name}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a JilTV paint{instead}.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={JILTV_COSMETICS_URL} target="_blank" rel="noopener noreferrer">Change it on JilTV ↗</a>
	{:else if draft.source === 'solrino'}
		{#if solrino}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={cssText(solrinoPaintedName(solrino, reducedMotion))}>{displayName}</span>
				<span class="fc-paint-label">{solrino.name}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a Solrino paint{instead}.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={SOLRINO_PAINTS_URL} target="_blank" rel="noopener noreferrer">Change it on Solrino ↗</a>
	{:else if draft.source === 'chatterinoplus'}
		{#if chatterinoPlus}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={cssText(chatterinoPlusPaintedName(chatterinoPlus, '', reducedMotion))}>{displayName}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a Chatterino+ paint{instead}. They come with its PLUS.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={CHATTERINO_PLUS_PAINTS_URL} target="_blank" rel="noopener noreferrer">Change it on Chatterino+ ↗</a>
	{:else if draft.source === 'bttv'}
		{#if bttv}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={cssText(bttvPaintedName(bttv, reducedMotion))}>{displayName}</span>
				<span class="fc-paint-label">{bttvPaintName(bttv.id)}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a BTTV paint{instead}. They come with BetterTTV Pro.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={BTTV_PAINTS_URL} target="_blank" rel="noopener noreferrer">Change it on BTTV ↗</a>
	{:else}
		{#if wornSevenTV}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={painted(wornSevenTV)}>{displayName}</span>
				<span class="fc-paint-label">{wornSevenTV.name ?? 'Your 7TV paint'}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a 7TV paint{instead}.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={sevenTVCosmeticsUrl(sevenTVId)} target="_blank" rel="noopener noreferrer"
			>Change it on 7TV ↗</a
		>
	{/if}

	<p class="fc-layout-note">
		<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" /><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
		<span><code>!flosschat paint</code> typed in a channel wins there.</span>
	</p>
</section>
