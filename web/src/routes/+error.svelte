<script lang="ts">
	/* An address that isn't there, or a page that failed. Over a stream (an
	   overlay in OBS) it stays see-through and plain. */
	import { page } from '$app/state';
	import MessagePage from '#lib/site/MessagePage.svelte';
	import { isOverlayAddress } from '#lib/site/overlayAddress.ts';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
</script>

{#if isOverlayAddress(page.url)}
	<h1>{page.status}</h1>
	<p>{page.error?.message}</p>
{:else}
	<SiteIcons />
	{#if page.status === 404}
		<MessagePage title="Page not found" tabTitle="Page not found | FlossChat" />
	{:else}
		<MessagePage title="Something went wrong" text="Try again in a moment." tabTitle="Something went wrong | FlossChat" />
	{/if}
{/if}
