<script lang="ts">
	/* Everyone with the Founder badge and their number, with a box to change it. */
	import type { FounderRow } from '@/lib/badgesPage';
	import { FOUNDER_MAX } from '@/lib/founders';
	import { ownerPost, type Phase } from './ownerRequest.ts';

	let { founders, onChange }: { founders: readonly FounderRow[]; onChange: (body: unknown) => void } = $props();

	let typed = $state<Record<string, string>>({});
	let phase = $state<Phase>('idle');
	let message = $state('');

	const rows = $derived([...founders].sort((a, b) => a.number - b.number));

	async function change(event: SubmitEvent, row: FounderRow) {
		event.preventDefault();
		const number = Number(typed[row.id]);
		phase = 'sending';
		const result = await ownerPost('/api/badges/give', { founder: row.id, number });
		phase = result.ok ? 'sent' : 'error';
		message = result.ok ? `${row.displayName} is Founder #${number} now.` : result.error;
		if (!result.ok) return;
		delete typed[row.id];
		onChange(result.body);
	}
</script>

{#if rows.length}
	<section class="fc-owner-tool" aria-labelledby="fc-founders-title">
		<h3 id="fc-founders-title">Founder numbers</h3>
		{#if message && phase !== 'idle'}<p class="fc-fine" role="status">{message}</p>{/if}
		<ul class="fc-owner-given fc-owner-founders" aria-labelledby="fc-founders-title">
			{#each rows as row (row.id)}
				<li>
					<img src="/badges/gxufy/founder-{row.number}/4x.png" alt="#{row.number}" width="36" height="36" loading="lazy" />
					<span><strong>{row.displayName}</strong> <span class="fc-fine">@{row.login}</span></span>
					{#if row.number > 0}
						<form onsubmit={(event) => void change(event, row)}>
							<input
								type="number"
								min="1"
								max={FOUNDER_MAX}
								step="1"
								required
								aria-label="New number for {row.login}"
								placeholder={String(row.number)}
								value={typed[row.id] ?? ''}
								oninput={(event) => (typed[row.id] = event.currentTarget.value)}
							/>
							{#if typed[row.id]}
								<button type="submit" class="fc-owner-button" disabled={phase === 'sending'}>Save</button>
							{/if}
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/if}
