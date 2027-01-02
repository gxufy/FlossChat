<script lang="ts">
	/*
	 * Rumble's field under More platforms: a channel's name, typed like the
	 * others. Rumble tells FlossChat about a channel's streams only through its
	 * owner's private link, so for one nobody has connected yet the note asks for
	 * that link, once. It is pasted in this same field, which sends it off without
	 * ever showing it. A single stream's chat link works too, with no connecting.
	 */
	import { onMount } from 'svelte';
	import { isRumblePrivateLink, rumbleChannel, rumbleStream } from '@/lib/rumbleStream';
	import { NEW_LINK_EVERY_STREAM, oneLinkForAll, oneStreamOnly } from './accountConnect.ts';
	import MoreField, { type FieldNote } from './MoreField.svelte';

	const LOOKUP_DELAY_MS = 400;
	/** Where Rumble shows a streamer their private link. */
	const PRIVATE_LINK_PAGE = 'https://rumble.com/account/livestream-api';

	let {
		value,
		placeholder = 'Channel name',
		onValueChange
	}: {
		/** What is typed: a channel's name or a stream's link. Never a private link. */
		value: string;
		placeholder?: string;
		onValueChange: (value: string) => void;
	} = $props();

	let ready = $state<boolean | null>(null);
	/* Each channel looked up so far, by its name in lower case: its title, or null when it isn't connected. */
	let titles = $state.raw<Record<string, string | null>>({});
	let connecting = $state(false);
	let problem = $state('');
	/* The last stream number read from a stream page's link that turned out to have no live chat. */
	let missed = $state('');

	const stream = $derived(rumbleStream(value));
	/* A stream page's link has a number of its own, so its chat's is a guess. */
	const guess = $derived(stream && !stream.sure ? stream.id : '');
	const channel = $derived(stream ? '' : rumbleChannel(value));
	const title = $derived(channel ? titles[channel.toLowerCase()] : undefined);

	const note = $derived.by((): FieldNote | null => {
		if (connecting) return { text: 'Connecting to Rumble…' };
		if (problem) return { text: problem, wrong: true, connect: true };
		if (guess && missed === guess)
			return { text: 'No live chat found from that link. In your Rumble chat’s menu, press Pop-out Chat and paste that window’s link.', wrong: true };
		if (stream) return ready ? oneStreamOnly('channel name') : NEW_LINK_EVERY_STREAM;
		if (channel && ready === false)
			return { text: 'Names can’t be used here yet. In your Rumble chat’s menu, press Pop-out Chat and paste that window’s link.', wrong: true };
		if (title) return { text: `${title} is connected.` };
		if (title === null)
			return { text: 'Not connected yet. Paste your private link here, once. It’s kept encrypted.', connect: true };
		/* One letter is no name yet, nor a mistake. */
		if (value.trim().length > 1 && !channel) return { text: 'That’s not a Rumble channel name or a live chat’s link.', wrong: true };
		if (ready === null) return null;
		return ready
			? { ...oneLinkForAll('Paste your private link here, once.'), connect: true }
			: NEW_LINK_EVERY_STREAM;
	});

	onMount(() => {
		let cancelled = false;
		void fetch('/api/rumble/channel', { cache: 'no-store', credentials: 'omit' })
			.then(async (response) => {
				const answer = response.ok && ((await response.json()) as { ready?: unknown }).ready === true;
				if (!cancelled) ready = answer;
			})
			.catch(() => {
				if (!cancelled) ready = false;
			});
		return () => {
			cancelled = true;
		};
	});

	/* Once the typing pauses, ask whether that channel is connected. */
	$effect(() => {
		const wanted = channel;
		if (!ready || !wanted || wanted.toLowerCase() in titles) return;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`/api/rumble/channel?name=${encodeURIComponent(wanted)}`, { cache: 'no-store', credentials: 'omit' });
				if (!response.ok) return;
				const { name } = (await response.json()) as { name?: unknown };
				titles = { ...titles, [wanted.toLowerCase()]: typeof name === 'string' && name ? name : null };
			} catch {
				/* No answer: no note. */
			}
		}, LOOKUP_DELAY_MS);
		return () => clearTimeout(timer);
	});

	/* And whether the guess is live. */
	$effect(() => {
		const id = guess;
		if (!id) return;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`/api/audience?rumble=${id}`, { cache: 'no-store', credentials: 'omit' });
				const live = response.ok ? ((await response.json()) as { rumble?: { live?: unknown } }).rumble?.live : undefined;
				if (typeof live === 'boolean') missed = live ? '' : id;
			} catch {
				/* No answer: no note. */
			}
		}, LOOKUP_DELAY_MS);
		return () => clearTimeout(timer);
	});

	async function connectWith(link: string) {
		if (connecting) return;
		connecting = true;
		problem = '';
		try {
			const response = await fetch('/api/rumble/connect', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ link }),
				cache: 'no-store'
			});
			const answer = (await response.json().catch(() => null)) as { channel?: unknown; name?: unknown; error?: unknown } | null;
			if (response.ok && typeof answer?.channel === 'string') {
				titles = { ...titles, [answer.channel.toLowerCase()]: String(answer.name || answer.channel) };
				onValueChange(answer.channel);
			} else {
				problem = typeof answer?.error === 'string' && response.status !== 404 ? answer.error : 'Could not connect. Try again.';
			}
		} catch {
			problem = 'Could not connect. Try again.';
		} finally {
			connecting = false;
		}
	}

	function onpaste(event: ClipboardEvent) {
		const pasted = event.clipboardData?.getData('text') ?? '';
		if (!isRumblePrivateLink(pasted)) return;
		event.preventDefault();
		void connectWith(pasted);
	}

	function oninput(event: Event & { currentTarget: HTMLInputElement }) {
		const typed = event.currentTarget.value;
		/* Dropped or typed in: off the screen again right away. */
		if (isRumblePrivateLink(typed)) {
			event.currentTarget.value = value;
			void connectWith(typed);
			return;
		}
		problem = '';
		onValueChange(typed);
	}

	/** Opens Rumble's page with the streamer's private link. */
	function connect() {
		window.open(PRIVATE_LINK_PAGE, '_blank', 'noopener');
	}
</script>

<MoreField
	platform="rumble"
	label="Rumble"
	{placeholder}
	{value}
	invalid={Boolean(note?.wrong)}
	{note}
	connectLabel="Get my private link"
	onConnect={connect}
	{onpaste}
	{oninput}
/>
