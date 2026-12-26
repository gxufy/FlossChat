/*
 * The site's chat Preview Data: the preview catalog's identities, refreshed
 * with the cosmetics each one wears now, and the sample chat feed that cycles
 * through them. The generator's chat preview and the Pogly chat preview page
 * both draw it, so they show the same thing. Call during component setup.
 */
import { buildPreviewIdentityCosmetics } from '@/features/multichat/previewIdentity';
import {
	PREVIEW_CATALOG_FEED_TEMPLATES,
	PREVIEW_CATALOG_RESPONSES,
	PREVIEW_CATALOG_TEMPLATES
} from '@/features/multichat/previewCatalog';
import {
	PREVIEW_FIXED_SEVENTV_EMOTES,
	PREVIEW_ROSTER,
	rosterFeedTemplates,
	rosterTemplates,
	withNewYearLines
} from '@/features/multichat/previewRoster';
import { NO_COSMETICS, type MessageCosmetics } from '@/lib/messageCosmetics';
import { lookupPronouns } from '@/lib/pronouns';
import type { UnifiedMessage } from '@/lib/types';
import {
	createChatPreviewFeed,
	createPreviewLiveCosmetics,
	type PreviewLiveCosmeticsStatus
} from './previewFeeds.svelte.ts';

export function createSampleChatPreview(options: {
	suspended: () => boolean;
	/** Whether the overlay shows pronouns; until it does, nobody's are looked up. */
	pronouns?: () => boolean;
	/** Whether the page is in its New Year look: a couple of lines go with it. */
	newYear?: () => boolean;
}) {
	/* The bundled catalog first, then each identity's equipped 7TV paint and
	   badge, community badges and JilTV paint from the live sources. */
	const liveCosmetics = createPreviewLiveCosmetics(PREVIEW_CATALOG_RESPONSES);
	const responses = $derived(liveCosmetics.responses);
	const newYear = $derived(options.newYear?.() ?? false);
	const inSeason = (templates: ReturnType<typeof rosterTemplates>) =>
		newYear ? withNewYearLines(templates) : templates;
	const identityTemplates = $derived(
		inSeason(
			responses === PREVIEW_CATALOG_RESPONSES
				? PREVIEW_CATALOG_TEMPLATES
				: rosterTemplates(responses, 0)
		)
	);
	const feedTemplates = $derived(
		inSeason(
			responses === PREVIEW_CATALOG_RESPONSES
				? PREVIEW_CATALOG_FEED_TEMPLATES
				: rosterFeedTemplates(responses, 0)
		)
	);

	const feed = createChatPreviewFeed({
		speed: 'fast',
		suspended: options.suspended,
		identityTemplates: () => feedTemplates
	});

	const cosmetics = $derived.by((): MessageCosmetics => {
		const identityCosmetics = PREVIEW_ROSTER.reduce((current, entry) => {
			const response = responses.get(entry.login);
			return response ? buildPreviewIdentityCosmetics(response, current) : current;
		}, NO_COSMETICS);
		const twitchEmotes = new Map(
			(identityCosmetics.emotes.twitch ?? []).map((emote) => [emote.name.toLowerCase(), emote] as const)
		);
		for (const emote of PREVIEW_FIXED_SEVENTV_EMOTES) twitchEmotes.set(emote.name.toLowerCase(), emote);
		/* Every chat shows the streamer's emotes. */
		const emotes = [...twitchEmotes.values()];
		return {
			...identityCosmetics,
			emotes: { twitch: emotes, kick: emotes, youtube: emotes, tiktok: emotes, rumble: emotes, x: emotes }
		};
	});

	let pronouns = $state.raw<ReadonlyMap<string, string>>(new Map());
	const wantsPronouns = $derived(options.pronouns?.() ?? false);
	$effect(() => {
		if (!wantsPronouns) return;
		let stopped = false;
		let shown = false;
		for (const { login } of PREVIEW_ROSTER) {
			void lookupPronouns(login).then((text) => {
				if (!text || stopped) return;
				pronouns = new Map(pronouns).set(login, text);
				/* Switched on, one shows right away. */
				if (!shown) feed.showNext(login);
				shown = true;
			});
		}
		return () => {
			stopped = true;
		};
	});
	function withPronouns(message: UnifiedMessage): UnifiedMessage {
		const text = pronouns.get((message.senderUsername ?? message.username).trim().toLowerCase());
		return text ? { ...message, pronouns: text } : message;
	}

	/* One message from each identity first, then the feed. */
	const messages = $derived.by((): readonly UnifiedMessage[] => {
		const showcase = identityTemplates.map((template, index) => ({
			...template,
			id: `identity-showcase-${index + 1}`,
			timestamp: index + 1
		}));
		const all = feed.messages.length ? [...showcase, ...feed.messages] : showcase;
		return pronouns.size ? all.map(withPronouns) : all;
	});

	return {
		get messages() {
			return messages;
		},
		get cosmetics() {
			return cosmetics;
		},
		/** How far the live cosmetics got (the generator shows it under the preview). */
		get liveStatus(): PreviewLiveCosmeticsStatus {
			return liveCosmetics.status;
		},
		get running() {
			return feed.running;
		},
		get paused() {
			return feed.paused;
		}
	};
}
