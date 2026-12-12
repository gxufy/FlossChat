<script lang="ts">
	/*
	 * Badge order & visibility (on /badges): the signed-in chatter drags their
	 * badge kinds into the order they want and taps one to hide it. It only
	 * changes FlossChat overlays; it saves on its own (no Save button) and live
	 * overlays follow within about a second. Leaving it alone keeps the
	 * overlay's default: every badge, in the usual order.
	 *
	 * Pointer: the chip follows the pointer while the others slide out of the
	 * way, and the order saves when it is dropped (Escape puts it back). On
	 * touch screens a drag starts on the ⋮⋮ handle, so the page still scrolls.
	 * Keyboard: Space/Enter hides or shows a badge, the arrow keys move it,
	 * Home/End send it to the start or end. Motion is off under
	 * prefers-reduced-motion.
	 */
	import { tick, untrack } from 'svelte';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
	import {
		isDefaultLayout,
		layoutBadges,
		layoutKinds,
		moveKind,
		orderedKinds,
		type BadgeLayoutDraft,
		type LayoutKind
	} from '@/lib/badgeLayoutPage';
	import type { FlossChatBadgeKind } from '@/lib/viewerBadgeLayout';

	type SaveState = 'idle' | 'saving' | 'saved' | 'error';

	let {
		identity,
		wearing,
		draft = $bindable(),
		onSignedOut
	}: {
		identity: PreviewIdentityResponse | null;
		/** The FlossChat badge they wear, if any. */
		wearing: { id: string; title: string; url: string } | null;
		/** Their layout: what they saved, then their changes (the page's live
		 *  preview shows it too). Empty lists: the default. */
		draft: BadgeLayoutDraft;
		onSignedOut: () => void;
	} = $props();

	/* What was saved when the card opened (it is recreated for another account). */
	const saved = untrack(() => ({ order: [...draft.order], hidden: [...draft.hidden] }));
	let save = $state<SaveState>('idle');
	let sweep = $state(0);
	/* The chip being dragged and how far it sits from its place in the grid. */
	let lifted = $state<{ kind: FlossChatBadgeKind; x: number; y: number } | null>(null);
	/* The chip gliding into its place after a drop. */
	let settling = $state<FlossChatBadgeKind | null>(null);
	const dragging = $derived(lifted?.kind ?? null);

	const badges = $derived(layoutBadges(identity, wearing));
	const kinds = $derived(layoutKinds(badges));
	const chips = $derived(orderedKinds(kinds, draft));
	const isDefault = $derived(isDefaultLayout(kinds, draft));
	const hiddenSet = $derived(new Set(draft.hidden));

	const reducedMotion =
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
	const SLIDE_MS = 170;
	const SETTLE_MS = 180;
	/* Read when a chip moves: the dragged chip sits under the pointer, so only
	   the others slide. */
	function slide(kind: FlossChatBadgeKind) {
		return { duration: reducedMotion || kind === lifted?.kind ? 0 : SLIDE_MS, easing: cubicOut };
	}

	/* ── Saving: a short pause after the last change, then one request. ── */
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let lastSent = JSON.stringify(saved);

	function payload(): { body: string; key: string } {
		const body = isDefault
			? { reset: true }
			: { order: chips.map((chip) => chip.kind), hidden: draft.hidden };
		return { body: JSON.stringify(body), key: JSON.stringify(isDefault ? { order: [], hidden: [] } : body) };
	}

	function queueSave() {
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => void send(), 650);
	}

	async function send() {
		const { body, key } = payload();
		if (key === lastSent) return;
		save = 'saving';
		try {
			const response = await fetch('/api/badges/layout', {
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
			if (!response.ok) throw new Error(String(response.status));
			lastSent = key;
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

	function setOrder(order: FlossChatBadgeKind[], andSave = true) {
		draft = { ...draft, order };
		if (andSave) queueSave();
	}

	function toggle(kind: FlossChatBadgeKind) {
		draft = {
			...draft,
			hidden: hiddenSet.has(kind) ? draft.hidden.filter((item) => item !== kind) : [...draft.hidden, kind]
		};
		queueSave();
	}

	function reset() {
		draft = { order: [], hidden: [] };
		queueSave();
	}

	/* ── Keyboard ── */
	function onKey(event: KeyboardEvent, chip: LayoutKind, index: number) {
		const last = chips.length - 1;
		const to =
			event.key === 'ArrowLeft' || event.key === 'ArrowUp'
				? index - 1
				: event.key === 'ArrowRight' || event.key === 'ArrowDown'
					? index + 1
					: event.key === 'Home'
						? 0
						: event.key === 'End'
							? last
							: null;
		if (to === null) return;
		event.preventDefault();
		if (to < 0 || to > last || to === index) return;
		setOrder(moveKind(chips, chip.kind, to));
		announce = `${chip.label} moved to place ${to + 1} of ${chips.length}.`;
		/* Moving the chip in the page takes the focus off it; give it back. */
		void tick().then(() => list?.querySelector<HTMLElement>(`[data-kind="${chip.kind}"] button`)?.focus());
	}

	let announce = $state('');

	/* ── Pointer: a tap hides or shows, a drag reorders. ── */
	let list = $state<HTMLOListElement | null>(null);
	type Slot = { left: number; top: number; width: number; height: number };
	let press: {
		kind: FlossChatBadgeKind;
		id: number;
		x: number;
		y: number;
		/* Where in the chip it was grabbed. */
		grabX: number;
		grabY: number;
		/* Mouse: anywhere on the chip. Touch: only the handle (else it scrolls). */
		canDrag: boolean;
		startOrder: FlossChatBadgeKind[];
	} | null = null;
	/* The grid's places, measured when a drag starts. Every place is the same
	   size, so they stay put while the chips change places. */
	let slots: Slot[] = [];
	let pointer = { x: 0, y: 0 };
	let frame = 0;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;

	/* Window listeners while a press lasts: the chip's element moves in the
	   page as the order changes, which would end a pointer capture. */
	function onPointerDown(event: PointerEvent, chip: LayoutKind) {
		if (event.button !== 0 || press || !list) return;
		const item = (event.currentTarget as HTMLElement).closest('li');
		if (!item) return;
		const box = list.getBoundingClientRect();
		const target = event.target as Element | null;
		press = {
			kind: chip.kind,
			id: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			grabX: event.clientX - box.left - item.offsetLeft,
			grabY: event.clientY - box.top - item.offsetTop,
			canDrag: event.pointerType !== 'touch' || Boolean(target?.closest('.fc-layout-grip')),
			startOrder: chips.map((item) => item.kind)
		};
		window.addEventListener('pointermove', onPointerMove);
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerCancel);
		window.addEventListener('keydown', onDragKey);
	}

	function endPress() {
		press = null;
		lifted = null;
		if (frame) cancelAnimationFrame(frame);
		frame = 0;
		window.removeEventListener('pointermove', onPointerMove);
		window.removeEventListener('pointerup', onPointerUp);
		window.removeEventListener('pointercancel', onPointerCancel);
		window.removeEventListener('keydown', onDragKey);
	}

	$effect(() => () => {
		endPress();
		if (settleTimer) clearTimeout(settleTimer);
	});

	function onPointerMove(event: PointerEvent) {
		if (!press || event.pointerId !== press.id || !list) return;
		pointer = { x: event.clientX, y: event.clientY };
		if (!lifted) {
			if (!press.canDrag || Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4) return;
			slots = [...list.children].map((node) => {
				const item = node as HTMLElement;
				return { left: item.offsetLeft, top: item.offsetTop, width: item.offsetWidth, height: item.offsetHeight };
			});
			if (settleTimer) clearTimeout(settleTimer);
			settling = null;
			lifted = { kind: press.kind, x: 0, y: 0 };
			follow();
			return;
		}
		event.preventDefault();
		if (!frame) frame = requestAnimationFrame(follow);
	}

	/* Once a frame: the place under the dragged chip's middle takes it, and
	   the chip is drawn right under the pointer. */
	function follow() {
		frame = 0;
		if (!press || !lifted || !list || !slots.length) return;
		const box = list.getBoundingClientRect();
		const left = pointer.x - box.left - press.grabX;
		const top = pointer.y - box.top - press.grabY;
		const from = chips.findIndex((chip) => chip.kind === lifted!.kind);
		if (from < 0) return;
		const middleX = left + slots[from]!.width / 2;
		const middleY = top + slots[from]!.height / 2;
		let to = slots.findIndex(
			(slot) =>
				middleX >= slot.left && middleX < slot.left + slot.width && middleY >= slot.top && middleY < slot.top + slot.height
		);
		if (to < 0) {
			let nearest = Infinity;
			slots.forEach((slot, index) => {
				const dx = middleX - (slot.left + slot.width / 2);
				const dy = middleY - (slot.top + slot.height / 2);
				const distance = dx * dx + dy * dy * 2;
				if (distance < nearest) {
					nearest = distance;
					to = index;
				}
			});
		}
		if (to !== from) setOrder(moveKind(chips, lifted.kind, to), false);
		const place = slots[to] ?? slots[from]!;
		lifted = { kind: lifted.kind, x: left - place.left, y: top - place.top };
	}

	function drop() {
		/* A move still waiting for its frame counts. */
		if (frame) follow();
		const kind = lifted?.kind ?? null;
		const moved = press !== null && chips.some((chip, index) => chip.kind !== press!.startOrder[index]);
		endPress();
		if (!kind) return;
		settling = reducedMotion ? null : kind;
		if (settling) settleTimer = setTimeout(() => (settling = null), SETTLE_MS + 40);
		if (moved) queueSave();
	}

	function onPointerUp(event: PointerEvent) {
		if (!press || event.pointerId !== press.id) return;
		if (lifted) {
			/* Where it was let go counts, even between two frames. */
			pointer = { x: event.clientX, y: event.clientY };
			follow();
			drop();
			return;
		}
		const kind = press.kind;
		endPress();
		toggle(kind);
	}

	function onPointerCancel(event: PointerEvent) {
		if (!press || event.pointerId !== press.id) return;
		if (lifted) drop();
		else endPress();
	}

	/* Escape while dragging puts the order back as it was. */
	function onDragKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !press || !lifted) return;
		event.preventDefault();
		setOrder(press.startOrder, false);
		drop();
	}
</script>

<section class="fc-card fc-layout" aria-labelledby="fc-layout-title">
	{#key sweep}<span class="fc-sheen{sweep ? ' is-run' : ''}" aria-hidden="true"></span>{/key}
	<div class="fc-layout-head">
		<div>
			<span class="fc-kicker"><span class="fc-kicker-dot" aria-hidden="true"></span>Only on FlossChat</span>
			<h2 id="fc-layout-title">Badge order &amp; visibility</h2>
			<p class="fc-sub">
				Drag your badges into the order you want. Tap one to hide it or show it again. The live preview shows the result.
			</p>
		</div>
		<div class="fc-layout-actions">
			<span class="fc-save is-{save}" role="status" aria-live="polite">
				{save === 'saving' ? 'Saving…' : save === 'saved' ? '✓ Saved' : save === 'error' ? 'Could not save' : ''}
			</span>
			<button type="button" class="fc-ghost" onclick={reset} disabled={isDefault}>Reset to default</button>
		</div>
	</div>


	<ol class="fc-layout-list{dragging ? ' is-sorting' : ''}" bind:this={list} aria-label="Your badges, in order">
		{#each chips as chip, index (chip.kind)}
			{@const hidden = hiddenSet.has(chip.kind)}
			<li
				animate:flip={slide(chip.kind)}
				data-kind={chip.kind}
				class:is-lifted={lifted?.kind === chip.kind}
				class:is-settling={settling === chip.kind}
				style:transform={lifted?.kind === chip.kind ? `translate3d(${lifted.x}px, ${lifted.y}px, 0)` : undefined}
			>
				<button
					type="button"
					class="fc-layout-chip{hidden ? ' is-hidden' : ''}{dragging === chip.kind ? ' is-dragging' : ''}"
					aria-pressed={!hidden}
					aria-label="{chip.label}: {hidden ? 'hidden' : 'shown'}, place {index + 1} of {chips.length}. Space hides or shows it, arrow keys move it."
					onpointerdown={(event) => onPointerDown(event, chip)}
					onkeydown={(event) => onKey(event, chip, index)}
					onclick={(event) => {
						/* Pointer taps are handled on pointerup; this is Enter/Space. */
						if (event.detail === 0) toggle(chip.kind);
					}}
				>
					<span class="fc-layout-grip" aria-hidden="true">⋮⋮</span>
					<img src={chip.url} alt="" draggable="false" />
					<span class="fc-layout-text">
						<span class="fc-layout-label">{chip.label}</span>
						<span class="fc-layout-state">
							{hidden ? 'Hidden' : chip.perChannel ? 'Where you have it' : 'Shown'}
						</span>
					</span>
					<svg class="fc-layout-eye" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
						{#if hidden}
							<path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.4 5.2A9.9 9.9 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.3 2.4-2.6 3.7M6.2 6.3C4.3 7.6 2.8 9.6 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.4 4.4-1.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
						{:else}
							<path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12Z" fill="none" stroke="currentColor" stroke-width="2" />
							<circle cx="12" cy="12" r="3" fill="currentColor" />
						{/if}
					</svg>
				</button>
			</li>
		{/each}
	</ol>
	<p class="fc-sr" aria-live="polite">{announce}</p>

	<p class="fc-layout-note">
		<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2" /><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
		This only changes how your badges show in FlossChat overlays. Twitch, 7TV, Chatterino and every other app keep
		showing your badges as they do now. Leave it alone and FlossChat shows all of them, as usual.
	</p>
</section>
