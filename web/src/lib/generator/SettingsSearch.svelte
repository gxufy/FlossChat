<script lang="ts">
	/*
	 * Search a settings card: type part of a setting's name (or a word for it)
	 * and pick a result to go straight to it. Arrow keys move through the
	 * results, Enter opens the highlighted one and Escape clears the box.
	 */
	import { searchSettings, type SettingSearchItem } from './settingsSearch.ts';

	let {
		idPrefix,
		label,
		items,
		onPick
	}: {
		/** Namespace for the box's ids, e.g. 'chat-search'. */
		idPrefix: string;
		/** The box's accessible name, e.g. 'Search chat settings'. */
		label: string;
		items: readonly SettingSearchItem[];
		/** Show the chosen setting. */
		onPick: (item: SettingSearchItem) => void;
	} = $props();

	let query = $state('');
	let open = $state(false);
	let active = $state(0);

	const typed = $derived(query.trim());
	const results = $derived(typed ? searchSettings(items, typed) : []);
	const expanded = $derived(open && typed !== '');
	const listShown = $derived(expanded && results.length > 0);
	const listId = $derived(`${idPrefix}-results`);
	const optionId = (item: SettingSearchItem) => `${idPrefix}-result-${item.key}`;
	const status = $derived(
		!typed
			? ''
			: results.length === 0
				? 'No settings match.'
				: `${results.length} ${results.length === 1 ? 'setting' : 'settings'} found.`
	);

	function pick(item: SettingSearchItem) {
		query = '';
		open = false;
		onPick(item);
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			if (!query) return;
			event.preventDefault();
			query = '';
			return;
		}
		if (!results.length) return;
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			open = true;
			const step = event.key === 'ArrowDown' ? 1 : -1;
			active = (active + step + results.length) % results.length;
		} else if (event.key === 'Enter') {
			event.preventDefault();
			pick(results[Math.min(active, results.length - 1)]);
		}
	}
</script>

<div class="settings-search">
	<svg class="settings-search-icon" viewBox="0 0 16 16" aria-hidden="true">
		<circle cx="7" cy="7" r="4.5" />
		<path d="m10.4 10.4 3.1 3.1" />
	</svg>
	<input
		id="{idPrefix}-input"
		type="search"
		role="combobox"
		aria-label={label}
		aria-autocomplete="list"
		aria-expanded={listShown}
		aria-controls={listId}
		aria-activedescendant={listShown && results[active] ? optionId(results[active]) : undefined}
		placeholder="Search settings"
		autocomplete="off"
		spellcheck="false"
		bind:value={query}
		oninput={() => {
			open = true;
			active = 0;
		}}
		onfocus={() => (open = true)}
		onblur={() => (open = false)}
		onkeydown={onKeydown}
	/>
	<div
		id={listId}
		class="settings-search-results"
		role="listbox"
		aria-label="Matching settings"
		hidden={!listShown}
	>
		{#each results as item, index (item.key)}
			<button
				id={optionId(item)}
				type="button"
				role="option"
				tabindex={-1}
				aria-selected={index === active}
				class="settings-search-result{index === active ? ' active' : ''}"
				onmousedown={(event) => event.preventDefault()}
				onmouseenter={() => (active = index)}
				onclick={() => pick(item)}
			>
				<span class="settings-search-label">{item.label}</span>
				<span class="settings-search-place">{item.place}</span>
			</button>
		{/each}
	</div>
	{#if expanded && results.length === 0}
		<p class="settings-search-results settings-search-empty">No setting matches “{typed}”.</p>
	{/if}
	<p class="sr-only" role="status" aria-live="polite">{status}</p>
</div>
