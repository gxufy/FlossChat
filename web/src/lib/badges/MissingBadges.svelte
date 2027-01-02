<script lang="ts">
	/*
	 * Inside Badge order & visibility, under the viewer's own badges: the badge
	 * services they have no badge from yet, locked (lib/missingBadges).
	 * Each one shows its site, which it opens, and its newest badges while the
	 * viewer points at it or tabs to it (only that one's pictures load): a
	 * fanned stack like the support page's, the badge on show in front, with
	 * its name and a link to the site. The stack turns on its own unless motion
	 * is reduced; the mouse wheel over the chip or the stack, the arrow keys
	 * and a click on a badge behind step through it.
	 */
	import type { Attachment } from 'svelte/attachments';
	import type { PreviewIdentityResponse } from '@/features/multichat/previewIdentity';
	import { missingBadgeServices, parseNewestBadges, serviceBadgePreview, type NewestBadges } from '@/lib/missingBadges';

	let {
		identity,
		unchecked
	}: {
		/** Their badges, once looked up (null: not yet). */
		identity: PreviewIdentityResponse | null;
		/** Badge services that haven't said what they wear: left out. */
		unchecked?: ReadonlySet<string>;
	} = $props();

	const services = $derived(identity ? missingBadgeServices(identity, unchecked) : []);

	/* Each service's newest badges, once the server has them (its own picks
	   until then, or if it can't answer). */
	let newest = $state<NewestBadges>({});
	const wantsNewest = $derived(services.length > 0);
	$effect(() => {
		if (!wantsNewest) return;
		const controller = new AbortController();
		fetch('/api/badges/newest', { signal: controller.signal })
			.then((response) => (response.ok ? response.json() : null))
			.then((body) => {
				if (body) newest = parseNewestBadges(body);
			})
			.catch(() => undefined);
		return () => controller.abort();
	});

	/* The service pointed at or focused, and which of its badges shows. */
	let shown = $state<string | null>(null);
	let slide = $state(0);
	const show = (url: string) => {
		if (shown !== url) slide = 0;
		shown = url;
	};
	const hide = (url: string) => {
		if (shown === url) shown = null;
	};
	/* A picture that won't load is left out of the preview; when none of the
	   newest load, the page's own picks show instead. */
	let broken = $state<ReadonlySet<string>>(new Set());
	const previewOf = (service: (typeof services)[number]) => {
		const working = (list: ReturnType<typeof serviceBadgePreview>) => list.filter((badge) => !broken.has(badge.url));
		const fresh = working(serviceBadgePreview(service, newest));
		return fresh.length ? fresh : working(serviceBadgePreview(service));
	};
	const shownCount = $derived.by(() => {
		const service = services.find((item) => item.url === shown);
		return service ? previewOf(service).length : 0;
	});

	const STEP_MS = 1800;
	const reduceMotion = () =>
		typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
	let stepped = $state(0);
	const step = (by: number) => {
		if (shownCount > 1) slide = (slide + by + shownCount) % shownCount;
		stepped += 1;
	};
	/* On its own, the next badge every STEP_MS; a step by hand starts the wait again. */
	$effect(() => {
		void stepped;
		if (shownCount < 2 || reduceMotion()) return;
		const timer = setInterval(() => (slide = (slide + 1) % shownCount), STEP_MS);
		return () => clearInterval(timer);
	});
	const pick = (index: number) => {
		slide = index;
		stepped += 1;
	};
	/* Where a badge sits in the stack: the one on show in front, the next on
	   the right, the one before on the left, the rest peeking over the top. */
	const fanPlace = (index: number, at: number, count: number) => {
		const offset = (index - at + count) % count;
		return offset === 0 ? 'front' : offset === 1 ? 'right' : offset === count - 1 ? 'left' : 'back';
	};
	/* The wheel over the chip or its preview steps through it (one step per notch). */
	const wheelSteps: Attachment<HTMLElement> = (node) => {
		let last = 0;
		const onWheel = (event: WheelEvent) => {
			const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
			if (!delta || shownCount < 2) return;
			event.preventDefault();
			if (event.timeStamp - last < 180) return;
			last = event.timeStamp;
			step(delta > 0 ? 1 : -1);
		};
		node.addEventListener('wheel', onWheel, { passive: false });
		return () => node.removeEventListener('wheel', onWheel);
	};
	const onKey = (event: KeyboardEvent, url: string) => {
		if (shown !== url || shownCount < 2 || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return;
		event.preventDefault();
		step(event.key === 'ArrowRight' ? 1 : -1);
	};
</script>

{#snippet lock(size: number)}
	<svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
		><rect x="5" y="11" width="14" height="9" rx="2.5"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path></svg
	>
{/snippet}

{#if services.length}
	<div class="fc-missing" role="group" aria-labelledby="fc-missing-title">
		<h3 id="fc-missing-title" class="fc-missing-head">
			{@render lock(14)}Badges you don’t have yet<span class="fc-missing-count">{services.length}</span>
		</h3>
		<p class="fc-missing-sub">Point at one to see its newest badges.</p>
		<ul class="fc-layout-list fc-missing-list">
			{#each services as service (service.url)}
				{@const preview = previewOf(service)}
				{@const previewId = `fc-missing-preview-${service.kinds[0]}`}
				<li
					{@attach wheelSteps}
					onpointerenter={() => show(service.url)}
					onpointerleave={() => hide(service.url)}
					onfocusin={() => show(service.url)}
					onfocusout={() => hide(service.url)}
				>
					<a
						class="fc-layout-chip is-locked"
						href={service.url}
						target="_blank"
						rel="noopener noreferrer"
						aria-describedby={shown === service.url && preview.length ? previewId : undefined}
						onkeydown={(event) => onKey(event, service.url)}
					>
						<span class="fc-missing-lock">{@render lock(15)}</span>
						<span class="fc-layout-text">
							<span class="fc-layout-label">{service.name}</span>
							<span class="fc-layout-state">{service.site}</span>
						</span>
						<span class="fc-missing-arrow" aria-hidden="true">↗</span>
						<span class="fc-sr">(opens in a new tab)</span>
					</a>
					{#if shown === service.url && preview.length}
						{@const at = slide % preview.length}
						<div class="fc-missing-preview">
							<span class="fc-sr" id={previewId} role="tooltip">{preview.map((badge) => badge.title).join(', ')}</span>
							<!-- The chip's arrow keys do the same for the keyboard. -->
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<div class="fc-missing-fan" aria-hidden="true">
								{#each preview as badge, index (badge.url)}
									{@const place = fanPlace(index, at, preview.length)}
									<div class="fc-missing-card is-{place}" data-title={badge.title} onclick={() => place !== 'front' && pick(index)}>
										<img
											src={badge.url}
											alt=""
											width="48"
											height="48"
											decoding="async"
											referrerpolicy="no-referrer"
											onerror={() => (broken = new Set([...broken, badge.url]))}
										/>
									</div>
								{/each}
							</div>
							<p class="fc-missing-name" aria-hidden="true">{preview[at]!.title}</p>
							{#if preview.length > 1}
								<div class="fc-missing-dots" aria-hidden="true">
									{#each preview as badge, index (badge.url)}<span class={index === at ? 'is-on' : ''}></span>{/each}
								</div>
							{/if}
							<!-- The chip itself opens the same page for the keyboard. -->
							<a class="fc-missing-more" href={service.url} target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true">
								More on {service.site} <span aria-hidden="true">↗</span>
							</a>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}
