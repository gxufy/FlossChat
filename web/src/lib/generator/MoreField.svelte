<script lang="ts" module>
	/** What opens under a field: `connect` adds its button, and a `lead` in front makes it glow. */
	export type FieldNote = { text: string; lead?: string; wrong?: boolean; connect?: boolean };
</script>

<script lang="ts">
	/*
	 * One small channel field under More platforms, and its note. The note opens
	 * under the row of fields while you are in this one, with the motion of the
	 * page's menus (generatorMotion.ts, menuMotion.ts), and pushes what is below
	 * down. Once you leave, it closes.
	 */
	import type { HTMLInputAttributes } from 'svelte/elements';
	import PlatformMark from '#lib/site/PlatformMark.svelte';
	import type { ConnectPlatform } from './accountConnect.ts';
	import { menuClose } from './menuMotion.ts';
	import XMark from './XMark.svelte';

	let {
		platform,
		label,
		value,
		placeholder,
		invalid,
		note,
		connectLabel,
		onConnect,
		oninput,
		onpaste
	}: Pick<HTMLInputAttributes, 'placeholder' | 'oninput' | 'onpaste'> & {
		platform: ConnectPlatform | 'rumble';
		label: string;
		value: string;
		invalid: boolean;
		note: FieldNote | null;
		connectLabel: string;
		onConnect: () => void;
	} = $props();

	let inside = $state(false);
	let noteHeight = $state(0);
	let field: HTMLInputElement;

	/* While a press lasts nothing moves: what is being pressed further down
	   would slide away from under the pointer. */
	let pressed = false;
	let next = false;
	function show(now: boolean) {
		next = now;
		if (!pressed) inside = now;
	}
	function release() {
		pressed = false;
		inside = next;
	}

	function leave(event: FocusEvent & { currentTarget: HTMLElement }) {
		/* Another window came to the front: the field is still the one in use. */
		if (document.activeElement === event.target) return;
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) show(false);
	}
</script>

<svelte:window onpointerdowncapture={() => (pressed = true)} onpointerupcapture={release} onpointercancelcapture={release} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="more-field"
	data-platform={platform}
	onfocusin={() => show(true)}
	onfocusout={leave}
	oninput={() => show(true)}
	onkeydown={(event) => {
		if (event.key === 'Escape') show(false);
	}}
>
	<div class="more-field-box">
		<span class="channel-field-mark">{#if platform === 'x'}<XMark />{:else}<PlatformMark {platform} />{/if}</span>
		<label for="channel-{platform}" class="sr-only">{label}</label>
		<input
			bind:this={field}
			id="channel-{platform}"
			type="text"
			name={platform}
			{placeholder}
			{value}
			autocomplete="off"
			autocapitalize="none"
			spellcheck="false"
			aria-invalid={invalid ? 'true' : undefined}
			aria-describedby={inside && note ? `${platform}-note` : undefined}
			{oninput}
			{onpaste}
		/>
	</div>
	<!-- A press in the note leaves the cursor in the field, or the note would go. -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="field-note-slot"
		class:open={inside && note}
		role="status"
		style:height="{inside && note ? noteHeight : 0}px"
		onmousedown={(event) => event.preventDefault()}
	>
		{#if inside && note}
			<div class="field-note" class:wrong={note.wrong} class:glow={note.lead} bind:offsetHeight={noteHeight} out:menuClose>
				{#key note.text}
					<p id="{platform}-note">{#if note.lead}<strong>{note.lead}</strong>{' '}{/if}{note.text}</p>
				{/key}
				{#if note.connect}
					<button
						type="button"
						onclick={() => {
							field.focus();
							onConnect();
						}}>{connectLabel}</button
					>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	/* The box and the note are items of the section's own grid: boxes first, then
	   the open note across all of them. */
	.more-field {
		--brand: 133, 199, 66;
		display: contents;
	}
	.more-field[data-platform='facebook'] {
		--brand: 8, 102, 255;
	}
	.more-field[data-platform='instagram'] {
		--brand: 255, 0, 105;
	}
	.more-field[data-platform='x'] {
		--brand: 231, 233, 234;
	}
	.more-field-box {
		position: relative;
		min-width: 0;
		padding: 3px 0;
	}
	.more-field-box > .channel-field-mark {
		left: 10px;
		font-size: 14px;
	}
	.more-field[data-platform='x'] .channel-field-mark {
		font-size: 13px;
	}
	/* The ids outrank the page's own text field rules. */
	.more-field-box > input:is(#channel-rumble, #channel-facebook, #channel-instagram, #channel-x) {
		display: block;
		width: 100%;
		max-width: none;
		padding: 4px 10px 4px 31px;
		border-radius: 999px;
		font-size: 0.78rem;
		line-height: 1.5;
	}
	.more-field-box > input:is(#channel-rumble, #channel-facebook, #channel-instagram, #channel-x):hover:not(:focus) {
		border-color: rgba(var(--brand), 0.55);
	}
	.more-field-box > input:is(#channel-rumble, #channel-facebook, #channel-instagram, #channel-x)[aria-invalid='true'] {
		border-color: rgba(248, 113, 113, 0.7);
	}

	.field-note-slot {
		grid-column: 1 / -1;
		order: 1;
		overflow: hidden;
	}
	.field-note {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px 12px;
		padding: 4px 12px 7px;
		color: #cfdcff;
		font-size: 0.8rem;
		line-height: 1.45;
		text-align: center;
	}
	.field-note.wrong {
		color: #fca5a5;
	}
	.field-note > p {
		margin: 0;
		text-wrap: balance;
	}
	.field-note strong {
		color: #fff;
		font-weight: 700;
	}
	.field-note > button {
		flex: none;
		padding: 3px 13px;
		border: 1px solid rgba(var(--brand), 0.65);
		border-radius: 999px;
		background: rgba(var(--brand), 0.2);
		color: var(--text);
		font: inherit;
		font-size: 0.78rem;
		cursor: pointer;
		transition:
			border-color 0.15s,
			box-shadow 0.15s,
			background-color 0.15s;
	}
	.field-note > button:hover {
		background: rgba(var(--brand), 0.36);
	}
	.field-note > button:focus-visible {
		outline: none;
		border-color: var(--accent);
		box-shadow: 0 0 0 3px rgba(74, 132, 250, 0.15);
	}

	/* No room for the button beside the text. */
	@media (max-width: 480px) {
		.field-note {
			flex-wrap: wrap;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.field-note-slot {
			transition: height 0.32s var(--ease-standard);
		}
		/* Opening springs. From one field to the next, both notes move alike. */
		:global(:has(> .more-field > .field-note-slot.open)) > .more-field > .field-note-slot {
			transition: height 0.45s var(--ease-spring-soft);
		}
	}
</style>
