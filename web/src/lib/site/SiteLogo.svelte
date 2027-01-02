<script lang="ts">
	/* The FlossChat hand with light moving over it; a still one for reduced motion. */
	let { class: className = '' }: { class?: string } = $props();
</script>

<picture class="site-logo">
	<source srcset="/flosschat-logo.png" media="(prefers-reduced-motion: reduce)" />
	<img src="/flosschat-logo.webp" alt="" class={className} width="160" height="160" />
</picture>

<style>
	.site-logo {
		display: flex;
	}
</style>
