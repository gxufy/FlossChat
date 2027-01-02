<script lang="ts">
	/*
	 * Supporter terms, privacy and contact. The wording is the published
	 * terms; change it only together with them.
	 */
	import '#lib/styles/reset.css';
	import '#lib/styles/scrollbar.css';
	import GoogleFonts from '#lib/site/GoogleFonts.svelte';
	import SiteIcons from '#lib/site/SiteIcons.svelte';
	import { SUPPORT_CONTACT_EMAIL } from '#lib/support/supportInfo.ts';
	import { FOUNDER_EXTENSION, FOUNDER_MAX } from '@/lib/founders';
	import { UI_FONT_SPECS } from '@/lib/overlayFonts';
	import { releasedSeasonalBadges } from '@/lib/seasonalBadges';
	import { formatSupportAmount } from '@/lib/supportPage';
	import { FOUNDER_LIMIT, SUPPORTER_TIERS } from '@/lib/supporterTiers';

	const prices = SUPPORTER_TIERS.map((tier) => `${tier.name} ${formatSupportAmount(tier.priceCents)}`).join(', ');
</script>

<SiteIcons />

<GoogleFonts specs={[UI_FONT_SPECS.outfit]} />

<svelte:head>
	<title>Supporter terms | FlossChat</title>
	<meta name="robots" content="noindex,nofollow,noarchive" />
	<meta name="description" content="Terms, refunds and privacy for FlossChat supporter badges." />
</svelte:head>

<main class="terms">
	<nav aria-label="On this page">
		<a href="/support"><span aria-hidden="true">←</span> Support</a>
		<a href="#refunds">Refunds</a>
		<a href="#privacy">Privacy</a>
		<a href="#contact">Contact</a>
	</nav>
	<h1>Supporter terms</h1>
	<p class="updated">Last updated January 2, 2027</p>

	<section aria-labelledby="terms-title">
		<h2 id="terms-title">Terms</h2>
		<p>Supporter badges are optional one-time purchases that help pay for FlossChat. FlossChat stays free for everyone.</p>
		<ul>
			<li><strong>What you get:</strong> a cosmetic badge next to one Twitch name in FlossChat. It’s linked to that account, so it stays if the name changes.</li>
			<li><strong>Prices:</strong> {prices}, or a custom amount from $5 to $500, which gets the best badge it reaches. One time, in US dollars, shown before you pay. No subscription.</li>
			<li><strong>Payments add up:</strong> if the account already has a badge, you pay only the difference to the next one, and it keeps the badges below it. A custom amount counts toward the next badge too. One badge shows at a time; pick it on the badges page.</li>
			<li><strong>Founder:</strong> it goes to the first {FOUNDER_LIMIT} accounts with a paid badge, and to every account with a badge paid for before the {FOUNDER_EXTENSION.title} badge ends ({FOUNDER_EXTENSION.until}), up to {FOUNDER_MAX} in all. Gxufy may also give some as gifts. Free tier badges don’t count. Each has its own number, which stays with the account unless Gxufy changes it. If a Founder badge is taken back or refunded, its number can go to someone else.</li>
			<li><strong>WOO:</strong> Earn WOO by becoming FlossChat’s #1 supporter. Your donations accumulate over time, with a minimum of $20 required to qualify. Gifts to your account count, and in a tie whoever got there first stays #1. Once earned, WOO is yours to keep forever. If someone surpasses your total, they become the new top donor and unlock their own WOO badge. You’ll still be able to wear yours in chat. Your previous donations always count toward reclaiming the #1 spot.</li>
			{#if releasedSeasonalBadges().length}
				<li><strong>Seasonal badges:</strong> free to claim on the badges or support page for any account with a paid badge, until the date shown there. Once claimed, it stays. Free badges don’t count.</li>
			{/if}
			<li><strong>Paying:</strong> handled by PayPal, or by Stripe for cards, Apple Pay, Google Pay and Cash App Pay. Stripe purchases are “Sold through Link”: Link sends your receipt and handles payment questions. We never see your card or bank details.</li>
			<li><strong>Delivery:</strong> the badge unlocks as soon as the payment goes through.</li>
			<li><strong>Gifts:</strong> a badge bought for someone else stays on their account. Gxufy may also give badges for free.</li>
			<li id="refunds"><strong>Refunds:</strong> sales are final once the badge unlocks. If you were charged twice or the badge never showed up, email us within 30 days and we’ll refund you. For purchases sold through Link, Link may also refund a payment within 60 days in some cases. A refund or chargeback takes back what that payment unlocked.</li>
			<li><strong>Misuse:</strong> we can remove badges from accounts used for fraud or abuse.</li>
			<li><strong>Availability:</strong> FlossChat relies on Twitch, Kick, YouTube, TikTok and Rumble, and on badge and emote services we don’t run. Any of them can change or go down, so we can’t promise FlossChat or a badge will always show.</li>
			<li><strong>Liability:</strong> FlossChat and badges are provided as they are. As far as the law allows, the most we owe you for anything to do with a badge is what you paid for it.</li>
			<li><strong>Changes:</strong> badges and prices may change for future purchases. Badges you already have stay. If these terms change, we update this page and its date before the change applies.</li>
			<li><strong>If FlossChat shuts down:</strong> we’ll post a notice on flosschat.app at least 30 days before. Badges stop showing after that.</li>
		</ul>
	</section>

	<section id="privacy" aria-labelledby="privacy-title">
		<h2 id="privacy-title">Privacy</h2>
		<p>We keep only what’s needed to give and show your badge: your Twitch ID and name, what you bought and when, and the PayPal or Stripe receipt number. Badge holders’ Twitch IDs are in FlossChat’s public badge list so overlays can show them. The Support page names the current and past #1 supporters. Email us to have your data deleted (this removes the badge).</p>
		<p>If you connect a Rumble or X channel, we also keep its ID and name, only to show its live chat and viewer count. For Rumble, that includes your private link’s key, encrypted. Email us to have them deleted.</p>
	</section>

	<section id="contact" aria-labelledby="contact-title">
		<h2 id="contact-title">Contact</h2>
		<p><a href="mailto:{SUPPORT_CONTACT_EMAIL}"><strong>{SUPPORT_CONTACT_EMAIL}</strong></a>. FlossChat is run by Gxufy and isn’t affiliated with Twitch, Kick, YouTube, TikTok, Rumble, PayPal, Stripe or Link.</p>
	</section>
</main>

<style>
	:global(html),
	:global(body) {
		min-height: 100%;
		margin: 0;
		background: #0b0b0d;
	}

	/* A blue glow at the top, a violet one lower down. */
	:global(body) {
		background:
			radial-gradient(ellipse 900px 420px at 50% -120px, rgba(74, 132, 250, 0.14), transparent),
			radial-gradient(ellipse 760px 520px at 100% 760px, rgba(186, 104, 255, 0.06), transparent),
			#0b0b0d;
	}

	.terms {
		box-sizing: border-box;
		max-width: 760px;
		min-height: 100vh;
		margin: 0 auto;
		padding: 40px 24px 72px;
		color: #d9dbe3;
		font-family: 'Outfit', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
		font-size: 14.5px;
		line-height: 1.6;
	}

	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	nav a {
		padding: 6px 14px;
		border: 1px solid rgba(255, 255, 255, 0.1);
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.04);
		color: #c9cedb;
		font-size: 13px;
		font-weight: 600;
		line-height: 1.4;
		text-decoration: none;
	}

	nav a:first-child {
		margin-right: auto;
	}

	nav a:hover,
	nav a:focus-visible {
		border-color: rgba(74, 132, 250, 0.5);
		background: rgba(74, 132, 250, 0.14);
		color: #fff;
	}

	h1 {
		margin: 28px 0 4px;
		color: #f6f7fb;
		font-size: 34px;
		font-weight: 800;
		letter-spacing: -0.035em;
		line-height: 1.15;
	}

	.updated {
		margin: 0 0 24px;
		color: #82869a;
		font-size: 13px;
	}

	/* Each part is a card with a lit edge: blue at the top left, violet at the
	   bottom right. */
	section {
		margin-top: 16px;
		padding: 22px 24px 16px;
		border: 1px solid transparent;
		border-radius: 22px;
		background:
			linear-gradient(#141416, #141416) padding-box,
			linear-gradient(135deg, rgba(74, 132, 250, 0.6), rgba(255, 255, 255, 0.06) 32%, rgba(255, 255, 255, 0.035) 68%, rgba(186, 104, 255, 0.34)) border-box;
		box-shadow: 0 14px 40px rgba(0, 0, 0, 0.38);
	}

	h2 {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 0 0 8px;
		color: #fff;
		font-size: 18px;
		font-weight: 800;
		letter-spacing: -0.02em;
	}

	h2::before {
		content: '';
		flex: none;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #4a84fa;
		box-shadow: 0 0 10px rgba(74, 132, 250, 0.9);
	}

	p {
		margin: 0 0 12px;
	}

	/* Each term is a row: its name on the left, the term beside it. */
	ul {
		margin: 14px 0 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: grid;
		grid-template-columns: 150px minmax(0, 1fr);
		gap: 2px 20px;
		padding: 12px 0;
		border-top: 1px solid rgba(255, 255, 255, 0.06);
	}

	li:target {
		background: linear-gradient(90deg, rgba(74, 132, 250, 0.16), transparent);
	}

	section,
	li {
		scroll-margin-top: 20px;
	}

	@media (max-width: 560px) {
		.terms {
			padding: 24px 16px 48px;
		}

		section {
			padding: 18px 18px 12px;
		}

		li {
			grid-template-columns: 1fr;
		}
	}

	strong {
		color: #fff;
	}

	a {
		color: #8fb2ff;
	}
</style>
