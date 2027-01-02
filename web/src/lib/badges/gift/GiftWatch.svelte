<script lang="ts">
	/*
	 * Shows the signed-in visitor a badge they were given, as a gift to open:
	 * when the page loads, or within seconds while it is open. One they close
	 * without opening waits for their next visit.
	 */
	import { onMount } from 'svelte';
	import { CLOSE_MS } from '@/components/support/popupShell';
	import { parseGifts, postJson, type Gift } from './gifts.ts';
	import type GiftPopupComponent from './GiftPopup.svelte';

	let { wait = false }: { /** Hold gifts back for now (a checkout is open). */ wait?: boolean } = $props();

	const ASK_MS = 10_000;
	const ANSWER_MS = 8_000;

	let GiftPopup = $state.raw<typeof GiftPopupComponent | null>(null);
	let waiting = $state.raw<Gift[]>([]);
	let showing = $state.raw<Gift | null>(null);
	let open = $state(false);
	/* Opened or closed on this page, until the server stops listing them. */
	let seen: string[] = [];
	let mock = $state(false);

	$effect(() => {
		if (wait || showing) return;
		const next = waiting.find((gift) => !seen.includes(gift.id));
		if (!next) return;
		let cancelled = false;
		/* Its code loads only for someone with a gift. */
		import('./GiftPopup.svelte').then(
			(module) => {
				if (cancelled) return;
				GiftPopup = module.default;
				showing = next;
				open = true;
			},
			() => undefined
		);
		return () => {
			cancelled = true;
		};
	});

	function opened(gift: Gift) {
		seen = [...seen, gift.id];
		if (!mock) void postJson('/api/badges/gifts', { open: gift.id });
	}

	function close() {
		if (!showing) return;
		seen = [...seen, showing.id];
		open = false;
		window.setTimeout(() => (showing = null), CLOSE_MS + 50);
	}

	onMount(() => {
		/* Local review only (never on the site): ?mock=gift, or ?mock=gift:top-suvy, ?mock=gift:muddys. */
		const asked = import.meta.env.DEV ? /^gift(?::([a-z-]+))?$/.exec(new URLSearchParams(window.location.search).get('mock') ?? '') : null;
		if (asked) {
			const id = asked[1] ?? 'supporter';
			const title = id === 'supporter' ? 'Sanctioned' : id === 'muddys' ? "Muddy's" : id.replace(/(^|-)./g, (part) => part.replace('-', ' ').toUpperCase());
			mock = true;
			waiting = [{ id, title, url: `/badges/gxufy/${id}-hand.webp`, worn: true }];
			return;
		}

		let asking = false;
		let timer = 0;
		const stop = () => {
			window.clearInterval(timer);
			document.removeEventListener('visibilitychange', ask);
		};
		async function ask() {
			if (asking || document.hidden) return;
			asking = true;
			try {
				const response = await fetch('/api/badges/gifts', { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_MS) });
				if (response.status === 404) stop();
				if (!response.ok) return;
				const answer = parseGifts(await response.json());
				/* Signing in loads the page again. */
				if (!answer.signedIn) stop();
				seen = seen.filter((id) => answer.gifts.some((gift) => gift.id === id));
				waiting = answer.gifts;
			} catch {
				/* Asked again shortly. */
			} finally {
				asking = false;
			}
		}
		timer = window.setInterval(ask, ASK_MS);
		document.addEventListener('visibilitychange', ask);
		void ask();
		return stop;
	});
</script>

{#if showing && GiftPopup}
	{#key showing}
		<GiftPopup gift={showing} {open} {mock} onOpened={opened} onClose={close} />
	{/key}
{/if}
