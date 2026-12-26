<script lang="ts">
	/* /tools/multichat and /tools/counter: retired generator addresses. The forward runs in the browser, so an OAuth
	   connection in the fragment reaches the generator
	   (app/src/lib/retiredRoutes.ts). */
	import '#lib/styles/reset.css';
	import { onMount } from 'svelte';
	import { retiredToolTarget } from '@/lib/retiredRoutes';
	import MessagePage from '#lib/site/MessagePage.svelte';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	onMount(() => {
		/* `replace`, so Back returns to wherever the visitor came from and the
		   fragment-bearing address is not left in history. A full load, so the
		   generator comes from whichever app serves it. */
		location.replace(retiredToolTarget(data.destination, location.hash));
	});
</script>

<SiteIcons />

<svelte:head>
	<title>FlossChat</title>
	<!-- A redirect stub, not content. -->
	<meta name="robots" content="noindex" />
</svelte:head>

<!-- Shown so a visitor whose JavaScript has not run yet still has a way on. -->
<MessagePage title="This page has moved" href={data.destination} action="Continue" />
