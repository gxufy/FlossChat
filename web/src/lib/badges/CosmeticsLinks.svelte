<script lang="ts">
	/*
	 * Under the badge cards on /badges: the paint and badge someone wears on
	 * 7TV or JilTV are changed on those sites, so these only link there (their
	 * own 7TV cosmetics page when FlossChat knows their 7TV account).
	 */
	import { JILTV_COSMETICS_URL, sevenTVCosmeticsUrl } from '@/lib/paintPickerPage';

	let {
		sevenTVId
	}: {
		/** Their 7TV account, from /api/badges/paints (null: unknown or none). */
		sevenTVId: string | null;
	} = $props();
</script>

<section class="fc-card fc-cosmetics-links" aria-label="Change what you wear on 7TV or JilTV">
	<p class="fc-paint-hint">Change what you wear on 7TV or JilTV on their own sites.</p>
	<div class="fc-cosmetics-buttons">
		<a class="fc-connect fc-connect-link" href={sevenTVCosmeticsUrl(sevenTVId)} target="_blank" rel="noopener noreferrer"
			>7TV ↗</a
		>
		<a class="fc-connect fc-connect-link" href={JILTV_COSMETICS_URL} target="_blank" rel="noopener noreferrer">JilTV ↗</a>
	</div>
</section>
