<script lang="ts">
	/*
	 * Facebook's, Instagram's and X's fields under More platforms: a Page's name
	 * or an account's username, typed like the other channels. Meta and X let an
	 * app read comments only once their owner allows it, so for one nobody has
	 * connected yet the note offers a Connect button: the platform's sign-in in a
	 * small window, once per account (accountConnect.ts). While the server isn't
	 * set up for that, the field says Coming soon, or on X takes only a live
	 * stream's link. A connected Instagram account's note offers its viewer count
	 * too, which takes a sign-in of its own.
	 */
	import { onMount } from 'svelte';
	import PlatformMark from '#lib/site/PlatformMark.svelte';
	import MoreField, { type FieldNote } from './MoreField.svelte';
	import {
		ACCOUNT_CONNECT,
		connectErrorText,
		connectPath,
		connectResultKey,
		INSTAGRAM_VIEWERS,
		NEW_LINK_EVERY_STREAM,
		noteConnectStarted,
		oneStreamOnly,
		rememberAccounts,
		rememberedAccounts,
		takeConnectResult,
		type ConnectedAccount,
		type ConnectPlatform
	} from './accountConnect.ts';

	const LOOKUP_DELAY_MS = 400;

	let {
		platform,
		value,
		placeholder,
		onValueChange,
		onReturn
	}: {
		platform: ConnectPlatform;
		/** What is typed: its name or link. */
		value: string;
		placeholder?: string;
		onValueChange: (value: string) => void;
		/** Back from a sign-in that took this tab: its result is in the note. */
		onReturn: () => void;
	} = $props();

	const info = $derived(ACCOUNT_CONNECT[platform]);
	let ready = $state<boolean | null>(null);
	/* Each account looked up so far: its title, or null when it isn't connected. */
	let titles = $state.raw<Record<string, string | null>>({});
	/* Whether each one's viewers are counted; null while the server can't offer it. */
	let counted = $state.raw<Record<string, boolean | null>>({});
	let problem = $state('');
	/* The same for "Count viewers". */
	let countProblem = $state('');
	/* Several connected at once, and none of them was the one typed. */
	let choices = $state('');
	/* The accounts connected from this browser. */
	let mine: ConnectedAccount[] = [];
	/* This tab opened the sign-in window: another open generator leaves its result alone. */
	let waiting = false;
	let returned = $state(false);

	const stream = $derived(info.stream?.read(value) ?? '');
	const account = $derived(info.read(value));
	/* One letter is no name yet, nor a mistake. */
	const invalid = $derived(value.trim().length > 1 && !stream && (!account || (ready === false && info.stream !== undefined)));
	/* A Page without a username goes by a number: its title says more. */
	const shown = $derived((/^\d+$/.test(account) && titles[account]) || value);

	const same = (text: string) => info.key(text.replace(/\s/g, ''));

	const note = $derived.by((): FieldNote | null => {
		if (ready === false && info.stream) return invalid ? { text: info.stream.only, wrong: true } : NEW_LINK_EVERY_STREAM;
		if (!ready) return null;
		if (stream) return oneStreamOnly('username');
		if (problem) return { text: problem, wrong: true, connect: true };
		if (invalid) return { ...info.invalid, wrong: true };
		if (account && titles[account]) {
			if (choices) return { text: choices };
			if (countProblem) return { text: countProblem, wrong: true, connect: true };
			const connected = `${titles[account]} is connected.`;
			const count = counted[account];
			if (count) return { text: `${connected} ${INSTAGRAM_VIEWERS.connected}` };
			return count === false ? { text: `${connected} ${INSTAGRAM_VIEWERS.offer}`, connect: true } : { text: connected };
		}
		if (account && titles[account] === null) return { text: info.unconnected, connect: true };
		return { ...info.hint, connect: true };
	});
	/* What the note's button is for: the chat first, then the viewer count. */
	const countNext = $derived(!problem && Boolean(account && titles[account]));

	function storage(): Storage | null {
		try {
			return window.localStorage;
		} catch {
			return null;
		}
	}

	/** Takes over a finished sign-in's result, if there is one. */
	function take(): boolean {
		const result = takeConnectResult(platform, storage());
		if (!result) return false;
		waiting = false;
		if ('error' in result) {
			problem = connectErrorText(platform, result.error);
			return true;
		}
		const { pages } = result;
		mine = rememberAccounts(platform, storage(), pages);
		const typed = pages.find((one) => same(one.page) === same(account || value) || same(one.name) === same(value));
		problem = '';
		choices =
			typed || pages.length === 1
				? ''
				: `Connected: ${pages.map((one) => one.name).join(', ')}. Type the one to show.`;
		titles = { ...titles, ...Object.fromEntries(pages.map((one) => [one.page, one.name])) };
		onValueChange((typed ?? pages[0]!).page);
		return true;
	}

	/** The same for "Count viewers". */
	function takeCount(): boolean {
		const result = platform === 'instagram' ? takeConnectResult('instagram-viewers', storage()) : null;
		if (!result) return false;
		waiting = false;
		if ('error' in result) {
			countProblem = connectErrorText('instagram-viewers', result.error);
			return true;
		}
		const names = result.pages.map((one) => one.page);
		/* A sign-in that took this tab comes back to an empty field. */
		if (!account) onValueChange(names[0]!);
		countProblem = account && !names.includes(account) ? INSTAGRAM_VIEWERS.other(names.map((name) => `@${name}`).join(', ')) : '';
		counted = { ...counted, ...Object.fromEntries(names.map((name) => [name, true])) };
		return true;
	}

	/* The field is there once the server has answered. */
	$effect(() => {
		if (!returned || ready === null) return;
		returned = false;
		onReturn();
	});

	onMount(() => {
		let cancelled = false;
		void fetch(info.lookupPath, { cache: 'no-store', credentials: 'omit' })
			.then(async (response) => {
				const answer = response.ok && ((await response.json()) as { ready?: unknown }).ready === true;
				if (!cancelled) ready = answer;
			})
			.catch(() => {
				if (!cancelled) ready = false;
			});
		mine = rememberedAccounts(platform, storage());
		const tookCount = takeCount();
		returned = take() || tookCount;
		const onStorage = (event: StorageEvent) => {
			if (!waiting || !event.newValue) return;
			if (event.key === connectResultKey(platform)) take();
			else if (event.key === connectResultKey('instagram-viewers')) takeCount();
		};
		window.addEventListener('storage', onStorage);
		return () => {
			cancelled = true;
			window.removeEventListener('storage', onStorage);
		};
	});

	/* Once the typing pauses, ask whether that account is connected. */
	$effect(() => {
		const wanted = account;
		if (!ready || !wanted || (wanted in titles && (platform !== 'instagram' || wanted in counted))) return;
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`${info.lookupPath}?name=${encodeURIComponent(wanted)}`, { cache: 'no-store', credentials: 'omit' });
				if (!response.ok) return;
				const { name: title, viewers } = (await response.json()) as { name?: unknown; viewers?: unknown };
				titles = { ...titles, [wanted]: typeof title === 'string' && title ? title : null };
				if (platform === 'instagram') counted = { ...counted, [wanted]: typeof viewers === 'boolean' ? viewers : null };
			} catch {
				/* No answer: no note. */
			}
		}, LOOKUP_DELAY_MS);
		return () => clearTimeout(timer);
	});

	/** Opens the sign-in. Call it from a click, or the browser blocks the window. */
	function connect() {
		const what = countNext ? 'instagram-viewers' : platform;
		problem = '';
		countProblem = '';
		noteConnectStarted(what, storage());
		const popup = window.open(connectPath(what, true), `flosschat-${what}`, 'popup,width=600,height=720');
		/* No popups allowed: go in this tab and come back to the generator. */
		if (!popup) window.location.assign(connectPath(what, false));
		else waiting = true;
	}
</script>

{#if !ready && !value && !info.stream}
	<p class="account-soon"><PlatformMark {platform} /><span class="sr-only">{info.name}: </span>Coming soon</p>
{:else}
	<MoreField
		{platform}
		label={ready === false && info.stream ? info.stream.field : info.field}
		placeholder={ready === false && info.stream ? info.stream.placeholder : placeholder}
		value={shown}
		{invalid}
		{note}
		connectLabel={countNext ? INSTAGRAM_VIEWERS.button : `Connect ${info.name}`}
		onConnect={connect}
		oninput={(event) => {
			problem = '';
			choices = '';
			countProblem = '';
			const typed = event.currentTarget.value;
			onValueChange(mine.find((one) => same(one.name) === same(typed))?.page ?? typed);
		}}
	/>
{/if}

<style>
	.account-soon {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		margin: 3px 0;
		padding: 4px 12px 4px 11px;
		border: 1px solid var(--line);
		border-radius: 999px;
		color: var(--dim);
		font-size: 0.78rem;
		line-height: 1.5;
	}
	.account-soon > :global(.platform-mark) {
		flex: none;
		font-size: 14px;
	}
</style>
