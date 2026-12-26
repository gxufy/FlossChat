<script lang="ts">
	/*
	 * A count that eases from the previous value to the next over
	 * COUNTER_ROLL_DURATION_MS.
	 * Only `value` restarts it, so restyling never does. A change while rolling
	 * starts again from the value the last finished roll reached. With `edge`,
	 * the count carries its own text for the outline drawn behind it.
	 */
	import { untrack } from 'svelte';
	import {
		COUNTER_EDGE_CLASS,
		COUNTER_EDGE_TEXT_ATTR,
		COUNTER_ROLL_DURATION_MS,
		rollingCountAt
	} from '@/lib/viewerCounterView';

	let {
		value,
		style,
		edge = false
	}: { value: number; style: string | undefined; edge?: boolean } = $props();

	let shown = $state(untrack(() => value));
	const text = $derived(shown.toLocaleString());
	let from = untrack(() => value);

	$effect(() => {
		const to = value;
		const start = from;
		if (start === to) return;
		const began = performance.now();
		let frame = 0;
		const tick = (now: number) => {
			const t = Math.min((now - began) / COUNTER_ROLL_DURATION_MS, 1);
			shown = rollingCountAt(start, to, t);
			if (t < 1) frame = requestAnimationFrame(tick);
			else from = to;
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	});
</script>

{#if edge}<span {style} class={COUNTER_EDGE_CLASS} {...{ [COUNTER_EDGE_TEXT_ATTR]: text }}
		><span>{text}</span></span
	>{:else}<span {style}>{text}</span>{/if}
