<script lang="ts" generics="T extends string">
	/*
	 * Settings in tabs: one group shows at a time, each with a one-line hint.
	 * Arrow keys, Home and End move between tabs, as in any tab list. A dot marks
	 * a tab whose settings differ from the defaults, so a change is easy to find.
	 * Every panel stays in the page (hidden when not chosen), so each control
	 * keeps its id and state.
	 */
	import type { Snippet } from 'svelte';
	import { glide } from './glide.ts';

	type Tab = { id: T; label: string; hint: string; changed: boolean };

	let {
		idPrefix,
		label,
		tabs,
		panel,
		selected = $bindable(null)
	}: {
		/** Namespace for the tab and panel ids. */
		idPrefix: string;
		/** The tab list's accessible name. */
		label: string;
		tabs: readonly Tab[];
		panel: Snippet<[T]>;
		/** The chosen tab; null is the first. Bindable, so a search can open one. */
		selected?: T | null;
	} = $props();

	const current = $derived(selected ?? tabs[0]?.id);
	const buttons: HTMLButtonElement[] = [];
	let strip: HTMLDivElement | undefined = $state();

	/* On a narrow screen the strip scrolls sideways; keep the chosen tab in it,
	   also when a search chose it. Only the strip moves, never the page. */
	$effect(() => {
		const button = buttons[tabs.findIndex((tab) => tab.id === current)];
		if (!strip || !button || strip.scrollWidth <= strip.clientWidth) return;
		const box = button.getBoundingClientRect();
		const left = box.left - strip.getBoundingClientRect().left + strip.scrollLeft;
		const right = left + box.width;
		if (left < strip.scrollLeft) strip.scrollLeft = left;
		else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
	});

	function onKeydown(event: KeyboardEvent, index: number) {
		const last = tabs.length - 1;
		const next =
			event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
			: event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
			: event.key === 'Home' ? 0
			: event.key === 'End' ? last
			: -1;
		if (next < 0) return;
		event.preventDefault();
		selected = tabs[next].id;
		buttons[next]?.focus();
	}
</script>

<div
	class="preview-mode-tabs settings-tabs"
	role="tablist"
	aria-label={label}
	use:glide={'.preview-mode-tab.active'}
	bind:this={strip}
>
	{#each tabs as tab, index (tab.id)}
		{@const on = tab.id === current}
		<button
			type="button"
			role="tab"
			id="{idPrefix}-tab-{tab.id}"
			aria-controls="{idPrefix}-panel-{tab.id}"
			aria-selected={on}
			aria-label={tab.changed ? `${tab.label}, changed` : undefined}
			tabindex={on ? 0 : -1}
			class="preview-mode-tab{on ? ' active' : ''}"
			bind:this={buttons[index]}
			onclick={() => (selected = tab.id)}
			onkeydown={(event) => onKeydown(event, index)}
		>
			{tab.label}{#if tab.changed}<span class="settings-tab-dot" aria-hidden="true"></span>{/if}
		</button>
	{/each}
</div>

{#each tabs as tab (tab.id)}
	<div
		id="{idPrefix}-panel-{tab.id}"
		class="settings-tab-panel"
		role="tabpanel"
		aria-labelledby="{idPrefix}-tab-{tab.id}"
		hidden={tab.id !== current}
	>
		<p class="settings-tab-hint">{tab.hint}</p>
		{@render panel(tab.id)}
	</div>
{/each}
