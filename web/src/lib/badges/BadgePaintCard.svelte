<script lang="ts">
	/*
	 * Paint (on /badges): which paint the signed-in chatter's name shows in
	 * FlossChat overlays: the one they wear on 7TV, the one they wear on
	 * JilTV, or none. It saves on its own; live overlays follow
	 * within about a second. It changes nothing on 7TV, JilTV or anywhere else.
	 */
	import { untrack } from 'svelte';
	import { cssText } from '#lib/site/cssText.ts';
	import type { JilTVPaintView } from '@/lib/jiltvCosmeticsContract';
	import type { SevenTVPaint } from '@/lib/kick';
	import {
		JILTV_COSMETICS_URL,
		jiltvPaintedName,
		paintRequestBody,
		sevenTVCosmeticsUrl,
		sevenTVPaintedName,
		type PaintDraft
	} from '@/lib/paintPickerPage';

	type SaveState = 'idle' | 'saving' | 'saved' | 'error';
	type Source = PaintDraft['source'];

	let {
		draft = $bindable(),
		displayName,
		wornSevenTV,
		sevenTVId,
		jiltv,
		onSignedOut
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
		onSignedOut: () => void;
	} = $props();

	const reducedMotion =
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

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
	let lastSent = untrack(() => JSON.stringify(paintRequestBody(draft)));

	function pick(next: PaintDraft) {
		draft = next;
		problem = '';
		if (saveTimer) clearTimeout(saveTimer);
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
</script>

<section class="fc-card fc-paint" aria-labelledby="fc-paint-title">
	{#key sweep}<span class="fc-sheen{sweep ? ' is-run' : ''}" aria-hidden="true"></span>{/key}
	<div class="fc-layout-head">
		<div>
			<span class="fc-kicker"><span class="fc-kicker-dot" aria-hidden="true"></span>Only on FlossChat</span>
			<h2 id="fc-paint-title">Paint</h2>
			<p class="fc-sub">The paint your name shows in FlossChat overlays.</p>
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
		<p class="fc-paint-hint">Your 7TV paint, or your JilTV paint if you don’t wear one on 7TV.</p>
	{:else if draft.source === 'none'}
		<p class="fc-paint-hint">No paint: your name shows in its Twitch colour.</p>
	{:else if draft.source === 'jiltv'}
		{#if jiltv}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={cssText(jiltvPaintedName(jiltv, reducedMotion))}>{displayName}</span>
				<span class="fc-paint-label">{jiltv.name}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a JilTV paint, so your 7TV paint shows instead.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={JILTV_COSMETICS_URL} target="_blank" rel="noopener noreferrer">Change it on JilTV ↗</a>
	{:else}
		{#if wornSevenTV}
			<div class="fc-paint-current">
				<span class="fc-paint-name" style={painted(wornSevenTV)}>{displayName}</span>
				<span class="fc-paint-label">{wornSevenTV.name ?? 'Your 7TV paint'}</span>
			</div>
		{:else}
			<p class="fc-paint-hint">You’re not wearing a 7TV paint, so your JilTV paint shows instead.</p>
		{/if}
		<a class="fc-ghost fc-paint-link" href={sevenTVCosmeticsUrl(sevenTVId)} target="_blank" rel="noopener noreferrer"
			>Change it on 7TV ↗</a
		>
	{/if}

	<p class="fc-layout-note">
		<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" /><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
		<span>
			This only changes FlossChat overlays. 7TV, JilTV, Chatterino and Twitch keep showing the paint you wear there. A
			<code>!flosschat paint</code> command typed in a channel still wins in that channel.
		</span>
	</p>
</section>
