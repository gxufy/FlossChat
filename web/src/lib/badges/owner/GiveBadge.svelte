<script lang="ts">
	import { onMount } from 'svelte';
	import {
		parseGivenBadges,
		parseFounders,
		parseGivenExtras,
		type GivenBadgeRow,
		type FounderRow,
		type GivenExtraRow
	} from '@/lib/badgesPage';
	import { EXTRA_BADGES, extraBadgeTitle } from '@/lib/extraBadges';
	import { isPrivateBadgeId } from '@/lib/privateBadges';
	import { FOUNDER_MAX, nextFounderNumber } from '@/lib/founders';
	import { SUPPORTER_TIERS, supporterTier } from '@/lib/supporterTiers';
	import FounderNumbers from './FounderNumbers.svelte';
	import { ownerPost, type Phase } from './ownerRequest.ts';

	let login = $state('');
	let choice = $state('supporter');
	/* Founder: the number to give (empty: the next free one). */
	let number = $state('');
	let given = $state<GivenBadgeRow[]>([]);
	let founders = $state<FounderRow[]>([]);
	let extras = $state<GivenExtraRow[]>([]);
	let phase = $state<Phase>('idle');
	let message = $state('');

	/* Every given badge in one list, newest first. */
	const rows = $derived(
		[
			...extras.map((row) => ({ ...row, label: extraBadgeTitle(row.badge) })),
			...founders.filter((row) => row.given).map((row) => ({ ...row, givenAt: row.since, badge: 'founder' as const, label: `Founder #${row.number}` })),
			...given.map((row) => ({ ...row, badge: 'tier' as const, label: supporterTier(row.tier ?? 'supporter').name }))
		].sort((a, b) => b.givenAt.localeCompare(a.givenAt))
	);

	const nextNumber = $derived(nextFounderNumber(founders.map((row) => row.number)));

	function load() {
		return fetch('/api/badges/give', { cache: 'no-store' })
			.then((response) => (response.ok ? response.json() : null))
			.then((body) => {
				given = parseGivenBadges(body);
				founders = parseFounders(body);
				extras = parseGivenExtras(body);
			})
			.catch(() => {});
	}

	onMount(() => {
		void load();
	});

	async function send(payload: Record<string, string | number>) {
		phase = 'sending';
		const result = await ownerPost('/api/badges/give', payload);
		if (!result.ok) {
			phase = 'error';
			message = result.error;
			return null;
		}
		return result.body;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		const name = login.trim().replace(/^@/, '');
		if (!name) {
			phase = 'error';
			message = 'Enter a Twitch username first.';
			return;
		}
		const body = await send({ login: name, tier: choice, ...(choice === 'founder' && number ? { number: Number(number) } : {}) });
		if (!body) return;
		if (choice === 'founder') {
			founders = parseFounders(body);
			const row = founders.find((item) => item.login.toLowerCase() === name.toLowerCase());
			login = '';
			number = '';
			phase = 'sent';
			message = `Given. ${row ? `${row.displayName} is Founder #${row.number}` : `${name} is a Founder`} now; overlays show it within about 15 seconds.`;
			return;
		}
		if (body.extra) {
			const row = parseGivenExtras({ extras: [body.extra] })[0];
			if (!row) return;
			extras = [row, ...extras.filter((item) => item.id !== row.id || item.badge !== row.badge)];
			login = '';
			phase = 'sent';
			message = `Given. ${row.displayName} has ${extraBadgeTitle(row.badge)} now; overlays show it within about 15 seconds.`;
			return;
		}
		const row = parseGivenBadges({ given: [body.given] })[0];
		if (!row) return;
		given = [row, ...given.filter((item) => item.id !== row.id)];
		login = '';
		phase = 'sent';
		message = `Given. ${row.displayName} has ${supporterTier(row.tier ?? 'supporter').name} now; overlays show it within about 15 seconds.`;
	}

	async function takeBack(row: { id: string; displayName: string; badge: string; label: string }) {
		const body = await send(row.badge === 'tier' ? { takeBack: row.id } : { takeBack: row.id, badge: row.badge });
		if (!body) return;
		if (row.badge === 'founder') {
			/* They may have a paid one too, or the number goes to the next in line, so ask again. */
			await load();
		} else if (row.badge !== 'tier') {
			extras = extras.filter((item) => item.id !== row.id || item.badge !== row.badge);
		} else {
			given = given.filter((item) => item.id !== row.id);
		}
		phase = 'sent';
		message = `Taken back from ${row.displayName} (${row.label}).`;
	}
</script>

<form class="fc-owner-tool" onsubmit={(event) => void submit(event)}>
	<h3>Give a badge</h3>
	<p class="fc-fine">Free, for tests and giveaways. It goes on that Twitch account right away. A free tier doesn’t count toward Founder. A badge someone paid for can only be taken back with a refund.</p>
	<div class="fc-owner-row">
		<input
			aria-label="Give to (Twitch username)"
			placeholder="Twitch username"
			value={login}
			maxlength={40}
			autocomplete="off"
			spellcheck={false}
			oninput={(event) => {
				login = event.currentTarget.value;
				if (phase === 'error') phase = 'idle';
			}}
		/>
		<select aria-label="Badge to give" bind:value={choice}>
			{#each SUPPORTER_TIERS as option (option.id)}
				<option value={option.id}>{option.name}</option>
			{/each}
			<option value="founder">Founder</option>
			{#each EXTRA_BADGES as option (option.id)}
				<option value={option.id}>{option.title}{isPrivateBadgeId(option.id) ? ' (private)' : ''}</option>
			{/each}
		</select>
		{#if choice === 'founder'}
			<input
				type="number"
				class="fc-owner-number"
				aria-label="Founder number (empty: the next free one)"
				min="1"
				max={FOUNDER_MAX}
				step="1"
				placeholder={nextNumber === null ? '#' : `#${nextNumber}`}
				value={number}
				oninput={(event) => {
					number = event.currentTarget.value;
					if (phase === 'error') phase = 'idle';
				}}
			/>
		{/if}
		<button type="submit" class="fc-owner-button" disabled={phase === 'sending'}>
			{phase === 'sending' ? 'Sending…' : 'Give badge'}
		</button>
	</div>
	{#if message && phase !== 'idle'}<p class="fc-fine" role="status">{message}</p>{/if}
	{#if rows.length > 0}
		<ul class="fc-owner-given" aria-label="Badges given">
			{#each rows as row (`${row.badge}:${row.id}`)}
				<li>
					<span>
						<strong>{row.displayName}</strong> <span class="fc-fine">@{row.login} · {row.label} · {new Date(row.givenAt).toLocaleDateString()}</span>
					</span>
					<button
						type="button"
						class="fc-owner-button"
						aria-label={`Take back ${row.label} from ${row.login}`}
						disabled={phase === 'sending'}
						onclick={() => void takeBack(row)}
					>
						Take back
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</form>

<FounderNumbers {founders} onChange={(body) => (founders = parseFounders(body))} />
