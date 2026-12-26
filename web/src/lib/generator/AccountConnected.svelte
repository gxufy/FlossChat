<script lang="ts">
	/*
	 * Where a sign-in comes back to (by way of /api/<platform>/callback),
	 * in the window the Connect button opened (?popup=1). It hands the result to
	 * the generator (accountConnect.ts) and closes that window; in the
	 * generator's own tab instead, it goes back there.
	 */
	import '#lib/styles/reset.css';
	import { onMount } from 'svelte';
	import MessagePage from '#lib/site/MessagePage.svelte';
	import PlatformMark from '#lib/site/PlatformMark.svelte';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
	import { CANONICAL_MULTICHAT_ROUTE } from '@/lib/multichatRouting';
	import {
		ACCOUNT_CONNECT,
		connectErrorText,
		readConnectHash,
		storeConnectResult,
		takeConnectStarted,
		type ConnectFor
	} from './accountConnect.ts';

	let { what }: { what: ConnectFor } = $props();

	const name = $derived(what === 'instagram-viewers' ? 'Instagram’s viewer count' : ACCOUNT_CONNECT[what].name);
	const platform = $derived(what === 'instagram-viewers' ? 'instagram' : what);
	let outcome = $state('');
	let connected = $state(false);

	onMount(() => {
		const result = readConnectHash(what, window.location.hash);
		const popup = new URLSearchParams(window.location.search).get('popup') === '1';
		window.history.replaceState(null, '', window.location.pathname);
		let storage: Storage | null = null;
		try {
			storage = window.localStorage;
		} catch {
			/* blocked */
		}
		/* Anyone can make a link to this page, so the generator hears only of a sign-in it opened.
		   One from a link someone sent the streamer is saved on the server all the same. */
		if (takeConnectStarted(what, storage)) storeConnectResult(what, storage, result);
		connected = !('error' in result);
		outcome = 'error' in result ? connectErrorText(what, result.error) : `${name} is connected`;
		if (popup) window.close();
		/* Not the Connect window, or it couldn't close: back to the generator. */
		const back = setTimeout(() => window.location.replace(CANONICAL_MULTICHAT_ROUTE), 'error' in result ? 4000 : 600);
		return () => clearTimeout(back);
	});
</script>

<svelte:head>
	<title>Connect {name} | FlossChat</title>
	<meta name="robots" content="noindex,nofollow,noarchive" />
</svelte:head>

<SiteIcons />
<MessagePage title={outcome || `Connecting ${name}…`} text={connected ? 'You can close this window.' : ''} action="Back to FlossChat">
	{#snippet mark()}<PlatformMark {platform} />{/snippet}
</MessagePage>
