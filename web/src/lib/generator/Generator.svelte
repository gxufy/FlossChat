<script lang="ts">
	/*
	 * The FlossChat generator.
	 *
	 * Generated URLs come from the tools' own serializers (multichatTool,
	 * counterTool, buildOverlayUrl), so a URL from here is byte-identical for
	 * the same settings. The previews draw
	 * with the production renderers through the preview bridge (see
	 * BridgeFrame.svelte); Live Overlay embeds the exact generated URL.
	 */
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { CLASSIC_GENERATOR_CSS } from '@/components/classic/classicStyles';
	import { GENERATOR_MOTION_CSS } from '@/components/site/motion';
	import { GENERATOR_THEME_CSS } from './generatorTheme.ts';
	import { GENERATOR_SPRING_MOTION_CSS } from './generatorMotion.ts';
	import { GENERATOR_GLOW_CSS } from './generatorGlow.ts';
	import { glide } from './glide.ts';
	import {
		browserLocalStorage,
		defaultCollapsedSections,
		readCollapsedSections,
		writeCollapsedSections,
		type ClassicCollapsibleSectionId
	} from '@/components/classic/collapsedSections';
	import type { SettingRange } from '@/components/classic/settingRow';
	import type { MultichatFontSelection } from '@/components/classic/multichatFontCatalog';
	import {
		LOCAL_OVERLAY_FONT_CSS,
		OVERLAY_FONT_FAMILIES,
		OVERLAY_FONT_SPECS,
		UI_FONT_SPECS,
		googleFontsImportCss
	} from '@/lib/overlayFonts';
	import {
		MULTICHAT_OBS_RECOMMENDED,
		MULTICHAT_OBS_SIZE,
		MULTICHAT_PREVIEW_SCALE,
		MULTICHAT_PREVIEW_SIZE
	} from '@/features/multichat/obs';
	import { multichatTool } from '@/features/multichat/config';
	import { counterTool } from '@/features/counter/config';
	import { SAMPLE_COUNTER_COUNTS, sampleCounterStatuses } from '@/features/counter/samples';
	import type { MultichatPlatform, MultichatWorkspaceStyle } from '@/lib/multichatConfig';
	import {
		COUNTER_FONT_FAMILY,
		DEFAULT_STYLE as COUNTER_DEFAULT_STYLE,
		type ViewerCounterStyle,
		type ViewerPlatform
	} from '@/lib/viewerCounterConfig';
	import type { ToolChannels } from '@/features/registry';
	import {
		colorSetting,
		selectSetting,
		textSetting,
		toggleSetting,
		type Setting as CatalogSetting,
		type SettingCatalog,
		type SettingValue
	} from '@/lib/tools/settingTypes';
	import { buildOverlayUrl } from '@/lib/tools/toolContext';
	import {
		CANONICAL_MULTICHAT_ROUTE,
		COUNTER_SECTION_ID,
		wantsCounterSection
	} from '@/lib/multichatRouting';
	import { CANONICAL_ORIGIN, HOME_ORIGIN } from '@/lib/domains.mjs';
	import { parsedQuery } from '#lib/site/query.ts';
	import PlatformMark from '#lib/site/PlatformMark.svelte';
	import SiteFooter from '#lib/site/SiteFooter.svelte';
	import SiteLogo from '#lib/site/SiteLogo.svelte';
	import { activeSeason, yearWelcomed, type Season } from '#lib/site/season.ts';
	import Snowfall from '#lib/site/christmas/Snowfall.svelte';
	import WinterForest from '#lib/site/christmas/WinterForest.svelte';
	import CitySkyline from '#lib/site/newyear/CitySkyline.svelte';
	import Confetti from '#lib/site/newyear/Confetti.svelte';
	import BadgesDashboard from '#lib/badges/BadgesDashboard.svelte';
	import GiftWatch from '#lib/badges/gift/GiftWatch.svelte';
	import SupportCheckout from '#lib/support/SupportCheckout.svelte';
	import ChannelAutocomplete from './ChannelAutocomplete.svelte';
	import ChatPreview from './ChatPreview.svelte';
	import ChoiceMatrix from './ChoiceMatrix.svelte';
	import CollapsibleSection from './CollapsibleSection.svelte';
	import CommandsHelp from './CommandsHelp.svelte';
	import FontPicker from './FontPicker.svelte';
	import LiveOverlayFrame from './LiveOverlayFrame.svelte';
	import ObsSetup from './ObsSetup.svelte';
	import PopupShell from './PopupShell.svelte';
	import MorePlatforms from './MorePlatforms.svelte';
	import { OFFERED_ACCOUNTS, type ConnectPlatform } from './accountConnect.ts';
	import SectionNav from './SectionNav.svelte';
	import Setting from './Setting.svelte';
	import SettingsSearch from './SettingsSearch.svelte';
	import SettingsTabs from './SettingsTabs.svelte';
	import { SETTING_SEARCH_TERMS, type SettingSearchItem } from './settingsSearch.ts';
	import ToggleChips from './ToggleChips.svelte';
	import ViewersPreview from './ViewersPreview.svelte';
	import UsedBy from './usedBy/UsedBy.svelte';
	import { createCounterPreviewFeed } from './previewFeeds.svelte.ts';
	import { createSampleChatPreview } from './sampleChatPreview.svelte.ts';

	/* Every face this page needs: its own UI typography plus all overlay
	   families, because the font picker renders each option in its own face. */
	const GENERATOR_FONT_CSS = googleFontsImportCss([
		UI_FONT_SPECS.outfit,
		UI_FONT_SPECS.robotomono,
		...Object.values(OVERLAY_FONT_SPECS)
	]);

	const FONT_FAMILIES = OVERLAY_FONT_FAMILIES;
	const COUNTER_FONT_FAMILIES: Readonly<Record<string, string>> = {
		...FONT_FAMILIES,
		dejavu: COUNTER_FONT_FAMILY
	};

	const COPIED_MS = 2000;
	const RESET_STATUS_MS = 3000;

	const MC = multichatTool.catalog;
	const VC = counterTool.catalog;

	const MC_FONT = selectSetting(MC, 'font');
	const MC_TEXT_SIZE = selectSetting(MC, 'textSize');
	const MC_FONT_WEIGHT = selectSetting(MC, 'fontWeight');
	const MC_TEXT_TRANSFORM = selectSetting(MC, 'textTransform');
	const MC_FONT_ITALIC = toggleSetting(MC, 'fontItalic');
	const MC_STROKE = selectSetting(MC, 'stroke');
	const MC_TEXT_SHADOW = selectSetting(MC, 'textShadow');
	const MC_ANIMATION = selectSetting(MC, 'animation');
	const MC_ENTRY_ANIMATION = selectSetting(MC, 'entryAnimation');
	const MC_EMOTE_SCALE = textSetting(MC, 'emoteScale');
	const MC_GIF_SIZE = selectSetting(MC, 'gifSize');
	const MC_SOURCE_TAG = selectSetting(MC, 'sourceTag');
	const MC_SEVENTV_EMOTES = toggleSetting(MC, 'sevenTVEmotesEnabled');
	const MC_SEVENTV_COSMETICS = toggleSetting(MC, 'sevenTVCosmeticsEnabled');
	const MC_BTTV_EMOTES = toggleSetting(MC, 'bttvEmotesEnabled');
	const MC_FFZ_EMOTES = toggleSetting(MC, 'ffzEmotesEnabled');
	const MC_JILTV_EMOTES = toggleSetting(MC, 'jiltvEmotesEnabled');
	const MC_JILTV_COSMETICS = toggleSetting(MC, 'jiltvCosmeticsEnabled');
	const MC_JILTV_PAINT_SHADOWS = toggleSetting(MC, 'jiltvPaintShadows');
	const MC_SOLRINO_PAINTS = toggleSetting(MC, 'solrinoPaintsEnabled');
	const MC_SOLRINO_PAINT_SHADOWS = toggleSetting(MC, 'solrinoPaintShadows');
	const MC_BTTV_PAINTS = toggleSetting(MC, 'bttvPaintsEnabled');
	const MC_BTTV_PAINT_SHADOWS = toggleSetting(MC, 'bttvPaintShadows');
	const MC_CHATTERINO_PLUS_PAINTS = toggleSetting(MC, 'chatterinoPlusPaintsEnabled');
	const MC_CHATTERINO_PLUS_PAINT_SHADOWS = toggleSetting(MC, 'chatterinoPlusPaintShadows');
	const MC_COMMUNITY_BADGES = toggleSetting(MC, 'showCommunityBadges');
	const MC_PRONOUNS = toggleSetting(MC, 'pronouns');
	const MC_HIDE_BADGES = toggleSetting(MC, 'hideBadges');
	const MC_PLATFORM_BADGES = [
		selectSetting(MC, 'twitchBadges'),
		selectSetting(MC, 'youtubeBadges'),
		selectSetting(MC, 'kickBadges'),
		selectSetting(MC, 'tiktokBadges'),
		selectSetting(MC, 'rumbleBadges'),
		selectSetting(MC, 'xBadges')
	];
	const MC_PAINT_SHADOWS = toggleSetting(MC, 'paintShadows');
	const MC_FADE_ENABLED = toggleSetting(MC, 'fadeEnabled');
	const MC_FADE = textSetting(MC, 'fade');
	const MC_SHARED_CHAT = toggleSetting(MC, 'sharedChatEnabled');
	const MC_REPLY_STYLE = selectSetting(MC, 'replyStyle');
	const MC_RESTORE_ON_RELOAD = toggleSetting(MC, 'restoreOnReload');
	const MC_MAX_MESSAGE_LINES = textSetting(MC, 'maxMessageLines');
	const MC_MAX_MESSAGE_AGE = textSetting(MC, 'maxMessageAge');
	const MC_SHOW_SYSTEM_MSGS = toggleSetting(MC, 'showSystemMsgs');
	const MC_SHOW_FIRST_MESSAGES = toggleSetting(MC, 'showFirstMessages');
	const MC_SHOW_REDEEMS = toggleSetting(MC, 'showRedeems');
	const MC_HIDE_NAMES = toggleSetting(MC, 'hideNames');
	const MC_MOD_ACTION = toggleSetting(MC, 'modAction');
	const MC_MENTION_COLOR = toggleSetting(MC, 'mentionColor');
	const MC_BG_COLOR = colorSetting(MC, 'bgColor');
	const MC_FONT_COLOR = colorSetting(MC, 'fontColor');
	const MC_PERMITTED_BOTS = textSetting(MC, 'permittedBots');
	const MC_USER_BL = textSetting(MC, 'userBL');
	const MC_PREFIX_BL = textSetting(MC, 'prefixBL');

	const VC_COMBINED = toggleSetting(VC, 'combined');
	const VC_ICONS = toggleSetting(VC, 'icons');
	const VC_BG = toggleSetting(VC, 'bg');
	const VC_ALIGN = selectSetting(VC, 'align');
	const VC_FONT = selectSetting(VC, 'font');
	const VC_FONT_WEIGHT = selectSetting(VC, 'fontWeight');
	const VC_TEXT_TRANSFORM = selectSetting(VC, 'textTransform');
	const VC_FONT_ITALIC = toggleSetting(VC, 'fontItalic');
	const VC_TEXT_SIZE = selectSetting(VC, 'textSize');
	const VC_FONT_COLOR = colorSetting(VC, 'fontColor');
	const VC_TEXT_SHADOW = selectSetting(VC, 'textShadow');
	const VC_STROKE = selectSetting(VC, 'stroke');

	const FADE_RANGE: SettingRange = { min: 1, max: 120, step: 1, unit: 's', blankLabel: 'Never' };
	const EMOTE_SCALE_RANGE: SettingRange = { min: 0.5, max: 3, step: 0.1, unit: '×', blankLabel: 'Default' };

	/* Chat settings, one tab at a time. Each tab lists the settings it shows, so
	   its dot can say when one of them differs from the defaults. */
	type ChatSettingsTab = 'text' | 'emotes' | 'messages' | 'events' | 'more';
	const CHAT_TABS: readonly {
		id: ChatSettingsTab;
		label: string;
		keys: readonly (keyof MultichatWorkspaceStyle)[];
	}[] = [
		{
			id: 'text',
			label: 'Text',
			keys: [
				'font', 'googleFont', 'fontWeight', 'textTransform', 'fontItalic', 'fontColor',
				'textSize', 'textSizePx', 'stroke', 'textShadow', 'bgColor'
			]
		},
		{
			id: 'emotes',
			label: 'Emotes & badges',
			keys: [
				'sevenTVEmotesEnabled', 'bttvEmotesEnabled', 'ffzEmotesEnabled', 'jiltvEmotesEnabled',
				'sevenTVCosmeticsEnabled', 'paintShadows',
				'jiltvCosmeticsEnabled', 'jiltvPaintShadows', 'solrinoPaintsEnabled', 'solrinoPaintShadows',
				'bttvPaintsEnabled', 'bttvPaintShadows', 'chatterinoPlusPaintsEnabled', 'chatterinoPlusPaintShadows',
				'showCommunityBadges', 'pronouns', 'emoteScale', 'gifSize'
			]
		},
		{
			id: 'messages',
			label: 'Messages',
			keys: [
				'animation', 'entryAnimation', 'sourceTag', 'fadeEnabled', 'fade', 'replyStyle', 'hideNames',
				'mentionColor'
			]
		},
		{
			id: 'events',
			label: 'Events',
			keys: ['showSystemMsgs', 'showFirstMessages', 'showRedeems', 'modAction', 'sharedChatEnabled']
		},
		{
			id: 'more',
			label: 'More',
			keys: [
				'hideBadges', 'twitchBadges', 'youtubeBadges', 'kickBadges', 'tiktokBadges', 'rumbleBadges', 'xBadges', 'restoreOnReload',
				'maxMessageLines', 'maxMessageAge', 'permittedBots', 'userBL', 'prefixBL'
			]
		}
	];
	const CHAT_DEFAULT_STYLE = multichatTool.normalize({ ...multichatTool.defaults });
	const BADGE_MODE_COLUMNS = [
		{ value: 'all', label: 'All' },
		{ value: 'subs', label: 'Subs only' },
		{ value: 'none', label: 'None' }
	] as const;

	/* Search: every setting each card shows, with the tab or section it is in. */
	function searchItem<C>(catalog: SettingCatalog<C>, key: string, place: string): SettingSearchItem {
		const setting = catalog.find((entry) => entry.key === key);
		return {
			key,
			/* "Show these bots (hidden by default)" reads as "Show these bots" in a result. */
			label: (setting?.label ?? key).replace(/\s*\([^)]*\)$/, ''),
			place,
			terms: [SETTING_SEARCH_TERMS[key], setting?.description].filter(Boolean).join(' ')
		};
	}
	/* The size Medium is drawn at. The Size control sets it, so search shows only that. */
	const CHAT_SEARCH_SKIP = new Set<string>(['textSizePx']);
	const CHAT_SEARCH_ITEMS: readonly SettingSearchItem[] = CHAT_TABS.flatMap((tab) =>
		tab.keys.filter((key) => !CHAT_SEARCH_SKIP.has(key)).map((key) => searchItem(MC, key, tab.label))
	);
	const CHAT_TAB_OF = new Map<string, ChatSettingsTab>(
		CHAT_TABS.flatMap((tab) => tab.keys.map((key) => [key, tab.id] as const))
	);
	const COUNTER_SEARCH_SECTIONS: readonly {
		id: ClassicCollapsibleSectionId;
		title: string;
		keys: readonly (keyof ViewerCounterStyle & string)[];
	}[] = [
		{
			id: 'counter-typography',
			title: 'Typography',
			keys: ['font', 'fontWeight', 'textTransform', 'fontItalic', 'fontColor', 'textSize']
		},
		{ id: 'counter-layout', title: 'Layout', keys: ['align', 'textShadow', 'stroke'] },
		{ id: 'counter-display', title: 'Display', keys: ['combined', 'icons', 'bg'] }
	];
	const COUNTER_SEARCH_ITEMS: readonly SettingSearchItem[] = COUNTER_SEARCH_SECTIONS.flatMap((section) =>
		section.keys.map((key) => searchItem(VC, key, section.title))
	);
	const COUNTER_SECTION_OF = new Map<string, ClassicCollapsibleSectionId>(
		COUNTER_SEARCH_SECTIONS.flatMap((section) => section.keys.map((key) => [key, section.id] as const))
	);
	/* A setting that shows only while another is on is found through that one. */
	const SEARCH_SHOWN_BY: Readonly<Record<string, string>> = {
		fade: 'fadeEnabled',
		maxMessageLines: 'restoreOnReload',
		maxMessageAge: 'restoreOnReload',
		twitchBadges: 'hideBadges',
		youtubeBadges: 'hideBadges',
		kickBadges: 'hideBadges',
		tiktokBadges: 'hideBadges',
		rumbleBadges: 'hideBadges',
		xBadges: 'hideBadges'
	};
	/* How long a found setting's row stays marked. */
	const FOUND_MS = 1600;

	/* Under the logo: the platforms' logos, as the overlay draws them. */
	const HEADER_PLATFORMS: readonly { key: MultichatPlatform; label: string }[] = [
		{ key: 'kick', label: 'Kick' },
		{ key: 'twitch', label: 'Twitch' },
		{ key: 'youtube', label: 'YouTube' },
		{ key: 'tiktok', label: 'TikTok' }
	];
	/* Shown together, with one Beta tag for just these. */
	const HEADER_BETA_PLATFORMS: typeof HEADER_PLATFORMS = [
		{ key: 'rumble', label: 'Rumble' },
		{ key: 'x', label: 'X' }
	];

	/* The main four channel fields; Rumble's, Facebook's, Instagram's and X's sit under More platforms. */
	const TYPED_PLATFORMS = multichatTool.platforms.flatMap(({ key, ...platform }) =>
		key === 'rumble' || key === 'facebook' || key === 'instagram' || key === 'x' ? [] : [{ key, ...platform }]
	);
	const RUMBLE_PLATFORM = multichatTool.platforms.find((platform) => platform.key === 'rumble');
	const FACEBOOK_PLATFORM = multichatTool.platforms.find((platform) => platform.key === 'facebook');
	const INSTAGRAM_PLATFORM = multichatTool.platforms.find((platform) => platform.key === 'instagram');
	const X_PLATFORM = multichatTool.platforms.find((platform) => platform.key === 'x');

	/* ---------------------------------------------------------------- */
	/* State                                                            */
	/* ---------------------------------------------------------------- */

	let chatStyle = $state.raw<MultichatWorkspaceStyle>(multichatTool.defaults);
	let counterStyle = $state.raw<ViewerCounterStyle>(counterTool.defaults);
	let { accounts = OFFERED_ACCOUNTS }: { accounts?: readonly ConnectPlatform[] } = $props();
	let channels = $state.raw<ToolChannels<string>>({});
	let baseUrl = $state(CANONICAL_ORIGIN);
	let support = $state.raw<{ checkoutReady: boolean; signInReady: boolean } | null>(null);
	let supportOpen = $state(false);
	let badgesOpen = $state(false);
	let copiedChat = $state(false);
	let copiedCounter = $state(false);
	let chatResetStatus = $state('');
	let counterResetStatus = $state('');
	let collapsedSections = $state.raw<Set<ClassicCollapsibleSectionId>>(defaultCollapsedSections());
	let collapsePreferencesReady = $state(false);
	let chatResetTimer: ReturnType<typeof setTimeout> | null = null;
	let counterResetTimer: ReturnType<typeof setTimeout> | null = null;
	let chatPreviewMode = $state<'data' | 'live'>('data');
	let counterPreviewMode = $state<'data' | 'live'>('data');
	let chatTab = $state<ChatSettingsTab | null>(null);
	let foundTimer: ReturnType<typeof setTimeout> | null = null;
	let chatPreviewHovered = $state(false);
	const chatTabs = $derived(
		CHAT_TABS.map(({ keys, ...tab }) => ({
			...tab,
			changed: keys.some(
				(key) => JSON.stringify(chatStyle[key]) !== JSON.stringify(CHAT_DEFAULT_STYLE[key])
			)
		}))
	);

	/* Preview Data: the catalog's identities with their live cosmetics and the
	   sample feed (the Pogly chat preview page shows the same). The feed holds
	   while the pointer is over the preview. */
	const samplePreview = createSampleChatPreview({
		suspended: () => chatPreviewMode === 'data' && chatPreviewHovered,
		pronouns: () => chatStyle.pronouns,
		newYear: () => season === 'newyear'
	});

	const counterPlatforms = $derived(
		counterTool.configuredPlatforms(channels as ToolChannels<ViewerPlatform>)
	);
	const counterConfigured = $derived(counterPlatforms.length > 0);
	/* Platforms whose chat shows but whose viewers the counter has no number for yet. */
	const UNCOUNTED = multichatTool.platforms.filter(
		({ key }) => !counterTool.platforms.some((counted) => counted.key === key)
	);

	/* The counter's Preview Data: a rotation of sample states; the fixed sample
	   counts until its first tick. */
	const counterSim = createCounterPreviewFeed();
	const manualStatuses = sampleCounterStatuses({ ...SAMPLE_COUNTER_COUNTS });
	const counterStatuses = $derived(counterSim.statuses ?? manualStatuses);

	/** The boxes New Year confetti comes to rest on. */
	const CONFETTI_LEDGES =
		'.section-nav, main .card, main .platform-input input, main .preview-surface, main .pogly-widget-button, main .url-code, main .form_table, main .cmds-section, main .obs-card';

	/* The season's look (Christmas: snow and the header's pine groves; New Year:
	   confetti and a skyline with fireworks), from the visitor's own date, so it
	   is chosen in the browser after the page loads. */
	let season = $state<Season | null>(null);
	onMount(() => {
		season = activeSeason(new Date(), window.location.search);
	});
	$effect(() => {
		if (!season) return;
		const root = document.documentElement;
		root.dataset.season = season;
		return () => {
			delete root.dataset.season;
		};
	});

	/* Back from Twitch sign-in started in a popup: open it again and tidy the URL. */
	onMount(() => {
		let cancelled = false;
		void fetch('/api/support/status', { cache: 'no-store' })
			.then(async (response) => {
				if (!response.ok) return null;
				const body = (await response.json().catch(() => null)) as {
					checkoutReady?: unknown;
					signInReady?: unknown;
				} | null;
				return { checkoutReady: body?.checkoutReady === true, signInReady: body?.signInReady === true };
			})
			.catch(() => null)
			.then((value) => {
				if (cancelled || !value) return;
				support = value;
				const params = new URLSearchParams(window.location.search);
				const reopenBadges = params.get('badges') === '1';
				const reopenSupport = params.get('support') === '1';
				if (reopenBadges || reopenSupport) {
					params.delete('badges');
					params.delete('support');
					const rest = params.toString();
					/* Keep SvelteKit's own history entry data (Back/Forward). */
					window.history.replaceState(
						window.history.state,
						'',
						`${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`
					);
					if (reopenBadges && value.signInReady) badgesOpen = true;
					else if (reopenSupport && value.checkoutReady) supportOpen = true;
				}
			});

		baseUrl = window.location.origin;
		collapsedSections = readCollapsedSections(browserLocalStorage());
		collapsePreferencesReady = true;

		/* Old links: ?tab=counter (no fragment to act on) or #viewer-counter. */
		if (wantsCounterSection(parsedQuery(new URLSearchParams(page.url.search)), window.location.hash)) {
			document.getElementById(COUNTER_SECTION_ID)?.scrollIntoView({ block: 'start' });
		}

		return () => {
			cancelled = true;
			if (chatResetTimer) clearTimeout(chatResetTimer);
			if (counterResetTimer) clearTimeout(counterResetTimer);
		};
	});

	$effect(() => {
		if (!collapsePreferencesReady) return;
		writeCollapsedSections(browserLocalStorage(), collapsedSections);
	});

	/* ---------------------------------------------------------------- */
	/* Change handlers                                                  */
	/* ---------------------------------------------------------------- */

	function changeChat(key: string, next: SettingValue) {
		chatStyle = multichatTool.normalize({ ...chatStyle, [key]: next });
	}

	function changeChatFont(selection: MultichatFontSelection) {
		chatStyle = multichatTool.normalize({ ...chatStyle, ...selection });
	}

	function changeCounter(key: string, next: SettingValue) {
		counterStyle = counterTool.normalize({ ...counterStyle, [key]: next });
	}

	function changeCounterFont(selection: MultichatFontSelection) {
		counterStyle = counterTool.normalize({
			...counterStyle,
			font: selection.font as ViewerCounterStyle['font'],
			googleFont: selection.googleFont
		});
	}

	/* GIF size: a size from an older link that is not one of the three named
	   ones stays selectable, under its px, until another is picked. */
	const gifSizeSetting = $derived(
		MC_GIF_SIZE.options.some((option) => option.value === chatStyle.gifSize)
			? MC_GIF_SIZE
			: {
					...MC_GIF_SIZE,
					options: [...MC_GIF_SIZE.options, { value: chatStyle.gifSize, label: `${chatStyle.gifSize}px` }]
				}
	);

	/** Brings a setting's control into view, focuses it and marks its row for a moment. */
	function showSetting(idPrefix: string, key: string) {
		const find = (name: string) =>
			document.getElementById(`${idPrefix}-${name}`) ??
			document.querySelector<HTMLElement>(`input[name="${idPrefix}-${name}"]:checked`) ??
			document.querySelector<HTMLElement>(`[name="${idPrefix}-${name}"]`);
		const shownBy = SEARCH_SHOWN_BY[key];
		const target = find(key) ?? (shownBy ? find(shownBy) : null);
		if (!target) return;
		const control = target.matches('input, select, textarea, button')
			? target
			: target.querySelector<HTMLElement>('input:checked, input, select, textarea, button');
		const row = target.closest<HTMLElement>('tr, .toggle-chip, .classic-field') ?? target;
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
		/* The page scrolls, not the row's section: a section still opening is
		   a clipped box that scrollIntoView would scroll inside. */
		const rect = row.getBoundingClientRect();
		window.scrollTo({
			top: window.scrollY + rect.top - Math.max(0, (window.innerHeight - rect.height) / 2),
			behavior: reduce ? 'instant' : 'smooth'
		});
		(control ?? target).focus({ preventScroll: true });
		for (const marked of document.querySelectorAll<HTMLElement>('[data-setting-found]')) {
			delete marked.dataset.settingFound;
		}
		row.dataset.settingFound = '';
		if (foundTimer) clearTimeout(foundTimer);
		foundTimer = setTimeout(() => {
			delete row.dataset.settingFound;
			foundTimer = null;
		}, FOUND_MS);
	}

	async function showChatSetting(item: SettingSearchItem) {
		chatTab = CHAT_TAB_OF.get(item.key) ?? null;
		await tick();
		showSetting('mc', item.key);
	}

	async function showCounterSetting(item: SettingSearchItem) {
		const section = COUNTER_SECTION_OF.get(item.key);
		if (section && collapsedSections.has(section)) {
			toggleSettingsSection(section);
			await tick();
			/* The opening motion starts just after Svelte's update and ends any
			   closing one, which keeps the body inert (unfocusable) while it runs. */
			await new Promise((resolve) => setTimeout(resolve));
		}
		showSetting('vc', item.key);
	}

	function toggleSettingsSection(sectionId: ClassicCollapsibleSectionId) {
		const next = new Set(collapsedSections);
		if (next.has(sectionId)) next.delete(sectionId);
		else next.add(sectionId);
		collapsedSections = next;
	}

	function resetChatSettings() {
		chatStyle = multichatTool.normalize({ ...multichatTool.defaults });
		chatResetStatus = 'Chat settings restored to defaults.';
		if (chatResetTimer) clearTimeout(chatResetTimer);
		chatResetTimer = setTimeout(() => {
			chatResetTimer = null;
			chatResetStatus = '';
		}, RESET_STATUS_MS);
	}

	function resetCounterSettings() {
		counterStyle = counterTool.normalize({ ...counterTool.defaults });
		counterResetStatus = 'Viewer settings restored to defaults.';
		if (counterResetTimer) clearTimeout(counterResetTimer);
		counterResetTimer = setTimeout(() => {
			counterResetTimer = null;
			counterResetStatus = '';
		}, RESET_STATUS_MS);
	}

	function changeChannel(platform: string, raw: string) {
		channels = { ...channels, [platform]: raw };
	}

	/* ---------------------------------------------------------------- */
	/* Derived URLs: the tools' own serializers                         */
	/* ---------------------------------------------------------------- */

	const chatQuery = $derived(
		multichatTool.serialize(channels as ToolChannels<MultichatPlatform>, chatStyle)
	);
	const chatUrl = $derived(
		buildOverlayUrl({ baseUrl, route: multichatTool.overlayRoute, query: chatQuery })
	);
	const counterQuery = $derived(
		counterTool.serialize(channels as ToolChannels<ViewerPlatform>, counterStyle)
	);
	const counterUrl = $derived(
		buildOverlayUrl({ baseUrl, route: counterTool.overlayRoute, query: counterQuery })
	);
	const chatConfigured = $derived(
		multichatTool.configuredPlatforms(channels as ToolChannels<MultichatPlatform>).length > 0
	);
	/* With no channels the URL has a single placeholder, but the sample feed
	   demonstrates every platform. Keep the real URL's defaults otherwise. */
	const sampleQuery = $derived(
		!chatConfigured && chatStyle.sourceTag === 'icon' ? `${chatQuery}&sourceTag=icon` : chatQuery
	);

	/* Channels appear → Live Overlay; the last one cleared → Preview Data. */
	let previousChatConfigured = false;
	$effect(() => {
		const configured = chatConfigured;
		const was = previousChatConfigured;
		previousChatConfigured = configured;
		if (!was && configured) chatPreviewMode = 'live';
		if (was && !configured) chatPreviewMode = 'data';
	});

	/* The same for the counter. */
	let previousCounterConfigured = false;
	$effect(() => {
		const configured = counterConfigured;
		const was = previousCounterConfigured;
		previousCounterConfigured = configured;
		if (!was && configured) counterPreviewMode = 'live';
		if (was && !configured) counterPreviewMode = 'data';
	});

	const chatHasFragment = $derived(chatUrl.includes('#'));

	function copyChat() {
		void navigator.clipboard?.writeText(chatUrl);
		copiedChat = true;
		setTimeout(() => (copiedChat = false), COPIED_MS);
	}

	function copyCounter() {
		void navigator.clipboard?.writeText(counterUrl);
		copiedCounter = true;
		setTimeout(() => (copiedCounter = false), COPIED_MS);
	}

</script>

<svelte:head>
	<title>FlossChat | Kick · Twitch · YouTube · TikTok Chat Overlay</title>
	<meta
		name="description"
		content="Free multi-platform chat overlay for OBS by gxufy — Kick, Twitch, YouTube & TikTok in one browser source. 7TV/BTTV/FFZ emotes, real badges, name-paints, pins, and a live viewer counter. No login required."
	/>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
	{@html `<style>${GENERATOR_FONT_CSS}\n${LOCAL_OVERLAY_FONT_CSS}</style>`}
	{@html '<style>@font-face{font-family:Alsina;src:url(/fonts/Alsina_Ultrajada.ttf);}</style>'}
</svelte:head>

{@html `<style>${CLASSIC_GENERATOR_CSS}</style>`}
{@html `<style>${GENERATOR_MOTION_CSS}</style>`}
{@html `<style>${GENERATOR_THEME_CSS}</style>`}
{@html `<style>${GENERATOR_SPRING_MOTION_CSS}</style>`}
{@html `<style>${GENERATOR_GLOW_CSS}</style>`}

<a href="#generator-main" class="skip-link">Skip to the generator</a>

{#snippet chatSetting(setting: CatalogSetting<MultichatWorkspaceStyle>, extra?: { segmented?: boolean; range?: SettingRange })}
	<Setting
		{setting}
		value={chatStyle[setting.key] as SettingValue}
		onChange={changeChat}
		idPrefix="mc"
		segmented={extra?.segmented}
		range={extra?.range}
	/>
{/snippet}

{#snippet counterSetting(setting: CatalogSetting<ViewerCounterStyle>, extra?: { segmented?: boolean })}
	<Setting
		{setting}
		value={counterStyle[setting.key] as SettingValue}
		onChange={changeCounter}
		idPrefix="vc"
		segmented={extra?.segmented}
	/>
{/snippet}

{#if season === 'christmas'}
	<Snowfall />
{:else if season === 'newyear'}
	<Confetti landOn={CONFETTI_LEDGES} />
{/if}
<div class="page">
	<header class="header-strip">
		{#if season === 'christmas'}
			<WinterForest />
		{:else if season === 'newyear'}
			<CitySkyline year={yearWelcomed(new Date())} />
		{/if}
		<a href={HOME_ORIGIN} class="home-link" title="Back to homepage"
			><svg
				aria-hidden="true"
				viewBox="0 0 24 24"
				width="15"
				height="15"
				fill="none"
				stroke="currentColor"
				stroke-width="2.2"
				stroke-linecap="round"
				stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"></path><path d="M5 9.5V20h14V9.5"></path></svg
			>Home</a
		>
		<a href={CANONICAL_MULTICHAT_ROUTE} aria-label="FlossChat home" class="header-logo-link"
			><SiteLogo class="header-logo" /></a
		>
		<div class="header-copy">
			<p class="header-title">FlossChat</p>
			<p class="header-sub">Every chat. One overlay. No login.</p>
			<ul class="platform-row">
				{#each HEADER_PLATFORMS as platform (platform.key)}
					<li class="platform-logo" title={platform.label}>
						<PlatformMark platform={platform.key} /><span class="sr-only">{platform.label}</span>
					</li>
				{/each}
				<li class="beta-platforms">
					{#each HEADER_BETA_PLATFORMS as platform (platform.key)}
						<span class="platform-logo" title="{platform.label} (beta)">
							<PlatformMark platform={platform.key} /><span class="sr-only">{platform.label} (beta)</span>
						</span>
					{/each}
					<span class="beta-tag" aria-hidden="true">Beta</span>
				</li>
			</ul>
		</div>
	</header>
	<SectionNav
		onSupport={support ? () => (supportOpen = true) : undefined}
		onBadges={support?.signInReady ? () => (badgesOpen = true) : undefined}
	/>
	{#if support}
		<PopupShell open={supportOpen} onClose={() => (supportOpen = false)} label="Support FlossChat">
			<SupportCheckout variant="modal" />
		</PopupShell>
	{/if}
	{#if support?.signInReady}
		<PopupShell open={badgesOpen} onClose={() => (badgesOpen = false)} label="Your FlossChat badges" width="1180px">
			<BadgesDashboard
				variant="modal"
				signInNext="/multichat?badges=1"
				onGetBadge={() => {
					badgesOpen = false;
					supportOpen = true;
				}}
			/>
		</PopupShell>
		<GiftWatch wait={supportOpen} />
	{/if}

	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<main id="generator-main" tabindex={-1}>
		<h1 class="sr-only">FlossChat and FlossCounter — chat overlay and viewer counter generator for OBS</h1>

		<section class="card hero" id="channels" aria-labelledby="channels-heading">
			<MorePlatforms
				{accounts}
				rumble={channels.rumble ?? ''}
				rumblePlaceholder={RUMBLE_PLATFORM?.placeholder}
				onRumbleChange={(value) => changeChannel('rumble', value)}
				facebook={channels.facebook ?? ''}
				facebookPlaceholder={FACEBOOK_PLATFORM?.placeholder}
				onFacebookChange={(value) => changeChannel('facebook', value)}
				instagram={channels.instagram ?? ''}
				instagramPlaceholder={INSTAGRAM_PLATFORM?.placeholder}
				onInstagramChange={(value) => changeChannel('instagram', value)}
				x={channels.x ?? ''}
				xPlaceholder={X_PLATFORM?.placeholder}
				onXChange={(value) => changeChannel('x', value)}
			>
				<h2 id="channels-heading" class="section-title">Your channels</h2>
			</MorePlatforms>
			<div class="platform-inputs">
				{#each TYPED_PLATFORMS as platform (platform.key)}
					{@const inputId = `channel-${platform.key}`}
					<div class="platform-input">
						<label for={inputId} class="sr-only">{platform.label}</label>
						<ChannelAutocomplete
							id={inputId}
							name={platform.key}
							placeholder={platform.placeholder}
							value={channels[platform.key] ?? ''}
							onValueChange={(value) => changeChannel(platform.key, value)}
							platform={platform.key}
						/>
					</div>
				{/each}
			</div>

			<UsedBy />
		</section>

		<div class="tool-grid">
			<section class="card panel-chat-output" id="chat" aria-labelledby="chat-output-heading">
				<div class="preview-content-head">
					<h2 id="chat-output-heading" class="preview-content-title">Chat Preview</h2>
					<div class="preview-mode-tabs" role="tablist" aria-label="Chat preview mode" use:glide={'.preview-mode-tab.active'}>
						<button
							type="button"
							role="tab"
							id="chat-preview-mode-data"
							aria-controls="chat-preview-mode-panel"
							aria-selected={chatPreviewMode === 'data'}
							class="preview-mode-tab{chatPreviewMode === 'data' ? ' active' : ''}"
							onclick={() => (chatPreviewMode = 'data')}>Preview Data</button
						>
						<button
							type="button"
							role="tab"
							id="chat-preview-mode-live"
							aria-controls="chat-preview-mode-panel"
							aria-selected={chatPreviewMode === 'live'}
							class="preview-mode-tab{chatPreviewMode === 'live' ? ' active' : ''}"
							onclick={() => (chatPreviewMode = 'live')}
							disabled={!chatConfigured}>Live Overlay</button
						>
					</div>
				</div>
				{#key chatPreviewMode}
					<div
						id="chat-preview-mode-panel"
						class="preview-mode-panel"
						role="tabpanel"
						aria-labelledby={`chat-preview-mode-${chatPreviewMode}`}
					>
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							class="preview-surface checkered"
							data-testid="chat-preview-surface"
							data-preview-background="transparent"
							data-preview-feed-running={samplePreview.running ? 'true' : 'false'}
							data-preview-feed-paused={samplePreview.paused ? 'true' : 'false'}
							onmouseenter={() => {
								if (chatPreviewMode === 'data') chatPreviewHovered = true;
							}}
							onmouseleave={() => (chatPreviewHovered = false)}
							style:background="transparent"
						>
							{#if chatPreviewMode === 'live'}
								<LiveOverlayFrame
									url={chatUrl}
									configured={chatConfigured}
									title="Live chat overlay preview"
									height={MULTICHAT_OBS_SIZE.height}
								/>
							{:else}
								<ChatPreview
									query={sampleQuery}
									messages={samplePreview.messages}
									cosmetics={samplePreview.cosmetics}
									width={MULTICHAT_PREVIEW_SIZE.width}
									height={MULTICHAT_PREVIEW_SIZE.height}
									scale={MULTICHAT_PREVIEW_SCALE}
								/>
							{/if}
						</div>

						<a class="pogly-widget-button" href="https://widget.pogly.gg/4105" target="_blank" rel="noopener noreferrer"
							><img
								src="/images/pogly.png"
								alt="Pogly"
								width="18"
								height="18"
								style:flex="0 0 auto"
								style:object-fit="contain"
								style:margin-right="7px"
							/>Pogly Widget</a
						>
					</div>
				{/key}

				<div class="url-box">
					<div class="url-code" aria-label="Generated FlossChat overlay URL">{chatUrl}</div>
					<div class="url-actions">
						<button type="button" onclick={copyChat} class="url-copy{copiedChat ? ' ok' : ''}"
							>{copiedChat ? '✓ Copied' : 'Copy'}</button
						>
						<a class="url-open" href={chatUrl} target="_blank" rel="noreferrer">Open</a>
					</div>
					<p class="url-warn" role="status">
						{chatHasFragment
							? 'This URL ends in a private connection key for your Twitch pins. Paste it into your own OBS only — do not share it or post it publicly.'
							: ''}
					</p>
				</div>
				<p class="sr-only" role="status">{copiedChat ? 'FlossChat overlay URL copied to the clipboard.' : ''}</p>
			</section>

			<section class="card panel-chat-settings" id="settings" aria-labelledby="chat-settings-heading">
				<div class="settings-panel-head">
					<h2 id="chat-settings-heading" class="section-title">Chat settings</h2>
					<button
						type="button"
						class="classic-conn-btn settings-reset-btn"
						aria-label="Reset Chat Settings to Default"
						onclick={resetChatSettings}>Reset</button
					>
				</div>
				<p class="sr-only" role="status" aria-live="polite">{chatResetStatus}</p>
				<SettingsSearch
					idPrefix="chat-search"
					label="Search chat settings"
					items={CHAT_SEARCH_ITEMS}
					onPick={showChatSetting}
				/>

				<SettingsTabs idPrefix="chat-settings" label="Chat settings" tabs={chatTabs} bind:selected={chatTab}>
					{#snippet panel(tab: ChatSettingsTab)}
						{#if tab === 'text'}
							<div class="form_table settings-tab-table">
								<div class="settings-group-body">
									<h3 class="settings-subheading">Typography</h3>
									<div class="typography-primary-grid">
										<FontPicker
											id="mc-font"
											customInputId="mc-googleFont"
											showCustomInput
											label={MC_FONT.label}
											options={MC_FONT.options}
											presetFont={chatStyle.font}
											customFont={chatStyle.googleFont}
											fontFamilies={FONT_FAMILIES}
											onChange={changeChatFont}
										/>
										<div class="typography-style-field">
											{@render chatSetting(MC_FONT_WEIGHT)}
										</div>
									</div>
									{@render chatSetting(MC_TEXT_SIZE, { segmented: true })}
									{@render chatSetting(MC_TEXT_TRANSFORM, { segmented: true })}
									{@render chatSetting(MC_FONT_ITALIC)}
									<h3 class="settings-subheading">Color &amp; effects</h3>
									{@render chatSetting(MC_FONT_COLOR)}
									{@render chatSetting(MC_STROKE, { segmented: true })}
									{@render chatSetting(MC_TEXT_SHADOW, { segmented: true })}
									{@render chatSetting(MC_BG_COLOR)}
								</div>
							</div>
						{:else if tab === 'emotes'}
							<div class="form_table cols-2 settings-tab-table">
								<div class="settings-group-body settings-group-wide">
									<ToggleChips
										label="Emotes"
										chips={[
											{ label: '7TV', setting: MC_SEVENTV_EMOTES },
											{ label: 'BTTV', setting: MC_BTTV_EMOTES },
											{ label: 'FFZ', setting: MC_FFZ_EMOTES },
											{ label: 'JilTV', setting: MC_JILTV_EMOTES }
										]}
										values={chatStyle}
										onChange={changeChat}
										idPrefix="mc"
									/>
									<ToggleChips
										label="Name paints"
										chips={[
											{ label: '7TV', setting: MC_SEVENTV_COSMETICS },
											{ label: 'JilTV', setting: MC_JILTV_COSMETICS },
											{ label: 'Solrino', setting: MC_SOLRINO_PAINTS },
											{ label: 'BTTV', setting: MC_BTTV_PAINTS },
											{ label: 'Chatterino+', setting: MC_CHATTERINO_PLUS_PAINTS }
										]}
										values={chatStyle}
										onChange={changeChat}
										idPrefix="mc"
									/>
									<ToggleChips
										label="Paint shadows"
										chips={[
											{ label: '7TV', setting: MC_PAINT_SHADOWS },
											{ label: 'JilTV', setting: MC_JILTV_PAINT_SHADOWS },
											{ label: 'Solrino', setting: MC_SOLRINO_PAINT_SHADOWS },
											{ label: 'BTTV', setting: MC_BTTV_PAINT_SHADOWS },
											{ label: 'Chatterino+', setting: MC_CHATTERINO_PLUS_PAINT_SHADOWS }
										]}
										values={chatStyle}
										onChange={changeChat}
										idPrefix="mc"
									/>
									<div>
										{@render chatSetting(MC_COMMUNITY_BADGES)}
										{#if support?.signInReady}<button type="button" class="settings-link" onclick={() => (badgesOpen = true)}
												>Arrange yours</button
											>{:else}<a class="settings-link" href="/badges">Arrange yours</a>{/if}
									</div>
									{@render chatSetting(MC_PRONOUNS)}
									{@render chatSetting(MC_EMOTE_SCALE, { range: EMOTE_SCALE_RANGE })}
									{@render chatSetting(gifSizeSetting, { segmented: true })}
								</div>
							</div>
						{:else if tab === 'messages'}
							<div class="form_table cols-2 settings-tab-table">
								<div class="form_col settings-group-body">
									{@render chatSetting(MC_ANIMATION, { segmented: true })}
									{@render chatSetting(MC_ENTRY_ANIMATION, { segmented: true })}
									{@render chatSetting(MC_SOURCE_TAG, { segmented: true })}
								</div>
								<div class="form_col settings-group-body">
									{@render chatSetting(MC_FADE_ENABLED)}
									{#if chatStyle.fadeEnabled}{@render chatSetting(MC_FADE, { range: FADE_RANGE })}{/if}
									{@render chatSetting(MC_REPLY_STYLE, { segmented: true })}
									{@render chatSetting(MC_HIDE_NAMES)}
									{@render chatSetting(MC_MENTION_COLOR)}
								</div>
							</div>
						{:else if tab === 'events'}
							<div class="form_table cols-2 settings-tab-table">
								<div class="form_col settings-group-body">
									{@render chatSetting(MC_SHOW_SYSTEM_MSGS)}
									{@render chatSetting(MC_SHOW_FIRST_MESSAGES)}
									{@render chatSetting(MC_SHOW_REDEEMS)}
								</div>
								<div class="form_col settings-group-body">
									{@render chatSetting(MC_MOD_ACTION)}
									{@render chatSetting(MC_SHARED_CHAT)}
								</div>
							</div>
						{:else}
							<div class="form_table cols-2 settings-tab-table">
								<div class="form_col settings-group-body">
									<h3 class="settings-subheading">Badges</h3>
									{@render chatSetting(MC_HIDE_BADGES)}
									{#if !chatStyle.hideBadges}
										<div class="setting-matrix-field">
											<ChoiceMatrix
												caption="Badges on each platform's messages"
												columns={BADGE_MODE_COLUMNS}
												rows={MC_PLATFORM_BADGES.map((setting) => ({
													label: setting.label.replace(/ badges$/, ''),
													setting
												}))}
												values={chatStyle}
												onChange={changeChat}
												idPrefix="mc"
											/>
										</div>
									{/if}
									<h3 class="settings-subheading">After a refresh</h3>
									{@render chatSetting(MC_RESTORE_ON_RELOAD)}
									{#if chatStyle.restoreOnReload}{@render chatSetting(MC_MAX_MESSAGE_LINES)}{/if}
									{#if chatStyle.restoreOnReload}{@render chatSetting(MC_MAX_MESSAGE_AGE)}{/if}
								</div>
								<div class="form_col settings-group-body">
									<h3 class="settings-subheading">Filters</h3>
									{@render chatSetting(MC_PERMITTED_BOTS)}
									{@render chatSetting(MC_USER_BL)}
									{@render chatSetting(MC_PREFIX_BL)}
								</div>
							</div>
						{/if}
					{/snippet}
				</SettingsTabs>
			</section>

			<section class="card panel-counter-output" id={COUNTER_SECTION_ID} aria-labelledby="counter-output-heading">
				<div class="preview-content-head">
					<h2 id="counter-output-heading" class="preview-content-title">FlossCounter</h2>
					<div
						class="preview-mode-tabs"
						role="tablist"
						aria-label="FlossCounter preview mode"
						use:glide={'.preview-mode-tab.active'}
					>
						<button
							type="button"
							role="tab"
							id="counter-preview-mode-data"
							aria-controls="counter-preview-mode-panel"
							aria-selected={counterPreviewMode === 'data'}
							class="preview-mode-tab{counterPreviewMode === 'data' ? ' active' : ''}"
							onclick={() => (counterPreviewMode = 'data')}>Preview Data</button
						>
						<button
							type="button"
							role="tab"
							id="counter-preview-mode-live"
							aria-controls="counter-preview-mode-panel"
							aria-selected={counterPreviewMode === 'live'}
							class="preview-mode-tab{counterPreviewMode === 'live' ? ' active' : ''}"
							onclick={() => (counterPreviewMode = 'live')}
							disabled={!counterConfigured}>Live Overlay</button
						>
					</div>
				</div>
				{#key counterPreviewMode}
					<div
						id="counter-preview-mode-panel"
						class="preview-mode-panel"
						role="tabpanel"
						aria-labelledby={`counter-preview-mode-${counterPreviewMode}`}
					>
						<div
							class="preview-surface checkered counter-preview-surface"
							data-testid="counter-preview-surface"
							data-preview-background="transparent"
							style:background="transparent"
						>
							{#if counterPreviewMode === 'live'}
								<LiveOverlayFrame
									url={counterUrl}
									configured={counterConfigured}
									title="Live FlossCounter preview"
									height={counterTool.obs.height}
								/>
							{:else}
								<ViewersPreview
									query={counterQuery}
									statuses={counterStatuses}
									width={counterTool.obs.width}
									height={counterTool.obs.height}
								/>
							{/if}
						</div>
						{#if UNCOUNTED.length}
							<p class="uncounted">
								{#each UNCOUNTED as platform (platform.key)}<PlatformMark platform={platform.key} />{/each}
								{UNCOUNTED.map(({ label }) => label).join(' and ')} viewer counts aren’t supported yet
							</p>
						{/if}

						<a class="pogly-widget-button" href="https://widget.pogly.gg/4106" target="_blank" rel="noopener noreferrer"
							><img
								src="/images/pogly.png"
								alt="Pogly"
								width="18"
								height="18"
								style:flex="0 0 auto"
								style:object-fit="contain"
								style:margin-right="7px"
							/>Pogly Widget</a
						>
					</div>
				{/key}

				<div class="url-box">
					<div class="url-code" aria-label="Generated FlossCounter URL">{counterUrl}</div>
					<div class="url-actions">
						<button type="button" onclick={copyCounter} class="url-copy{copiedCounter ? ' ok' : ''}"
							>{copiedCounter ? '✓ Copied' : 'Copy'}</button
						>
						<a class="url-open" href={counterUrl} target="_blank" rel="noreferrer">Open</a>
					</div>
				</div>
				<p class="sr-only" role="status">{copiedCounter ? 'FlossCounter URL copied to the clipboard.' : ''}</p>
			</section>

			<section class="card panel-counter-settings" aria-labelledby="counter-settings-heading">
				<div class="settings-panel-head">
					<h2 id="counter-settings-heading" class="section-title">Counter settings</h2>
					<button
						type="button"
						class="classic-conn-btn settings-reset-btn"
						aria-label="Reset Viewer Settings to Default"
						onclick={resetCounterSettings}>Reset</button
					>
				</div>
				<p class="sr-only" role="status" aria-live="polite">{counterResetStatus}</p>
				<SettingsSearch
					idPrefix="counter-search"
					label="Search counter settings"
					items={COUNTER_SEARCH_ITEMS}
					onPick={showCounterSetting}
				/>

				<div class="form_table cols-2">
					<CollapsibleSection
						sectionId="counter-typography"
						title="Typography"
						collapsed={collapsedSections.has('counter-typography')}
						onToggle={toggleSettingsSection}
						className="settings-group-wide counter-typography-group"
					>
						<div class="typography-panel counter-typography-panel">
							<div class="typography-primary-grid">
								<FontPicker
									id="vc-font"
									customInputId="vc-googleFont"
									label={VC_FONT.label}
									options={VC_FONT.options}
									presetFont={counterStyle.font ?? COUNTER_DEFAULT_STYLE.font!}
									customFont={counterStyle.googleFont ?? ''}
									fontFamilies={COUNTER_FONT_FAMILIES}
									onChange={changeCounterFont}
								/>
								<div class="typography-style-field">
									{@render counterSetting(VC_FONT_WEIGHT)}
								</div>
							</div>
							<div class="typography-secondary-grid">
								{@render counterSetting(VC_TEXT_TRANSFORM, { segmented: true })}
								<div class="typography-italic-field">
									{@render counterSetting(VC_FONT_ITALIC)}
								</div>
							</div>
							{@render counterSetting(VC_FONT_COLOR)}
							<div class="typography-size-field">
								{@render counterSetting(VC_TEXT_SIZE, { segmented: true })}
							</div>
						</div>
					</CollapsibleSection>
					<CollapsibleSection
						sectionId="counter-layout"
						title="Layout"
						collapsed={collapsedSections.has('counter-layout')}
						onToggle={toggleSettingsSection}
					>
						{@render counterSetting(VC_ALIGN, { segmented: true })}
						{@render counterSetting(VC_TEXT_SHADOW, { segmented: true })}
						{@render counterSetting(VC_STROKE, { segmented: true })}
					</CollapsibleSection>
					<CollapsibleSection
						sectionId="counter-display"
						title="Display"
						collapsed={collapsedSections.has('counter-display')}
						onToggle={toggleSettingsSection}
					>
						{@render counterSetting(VC_COMBINED)}
						{@render counterSetting(VC_ICONS)}
						{@render counterSetting(VC_BG)}
					</CollapsibleSection>
				</div>
			</section>

			<section class="card panel-commands" id="commands" aria-labelledby="commands-heading">
				<CollapsibleSection
					sectionId="chat-commands"
					title="Commands & help"
					collapsed={collapsedSections.has('chat-commands')}
					onToggle={toggleSettingsSection}
					headingLevel="h2"
					headingId="commands-heading"
				>
					<CommandsHelp />
				</CollapsibleSection>
			</section>

			<section class="card panel-obs" id="obs-setup" aria-labelledby="obs-heading">
				<h2 id="obs-heading" class="section-title">OBS setup</h2>

				<ObsSetup
					{chatUrl}
					{counterUrl}
					chatSize={MULTICHAT_OBS_RECOMMENDED}
					counterSize={counterTool.obs}
					{copiedChat}
					{copiedCounter}
					onCopyChat={copyChat}
					onCopyCounter={copyCounter}
				/>
			</section>
		</div>
	</main>
</div>

<div class="page page-footer">
	<SiteFooter />
</div>

<style>
	/* The two share one bubble like the other logos', its tag hanging from the
	   bottom edge. */
	.beta-platforms {
		position: relative;
		display: flex;
		padding: 0 2px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.04);
		box-shadow:
			inset 0 0 0 1px rgba(255, 255, 255, 0.08),
			0 4px 12px rgba(0, 0, 0, 0.3);
	}
	.beta-platforms .platform-logo {
		background: none;
		box-shadow: none;
	}
	.beta-tag {
		position: absolute;
		top: calc(100% - 5px);
		left: 50%;
		padding: 0 6px;
		border-radius: 999px;
		background: #223a70;
		color: #bcd1ff;
		font-size: 0.6rem;
		font-weight: 700;
		line-height: 13px;
		translate: -50% 0;
	}
	.uncounted {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 10px 0 0;
		color: #b4bccb;
		font-size: 0.8rem;
		font-weight: 600;
		line-height: 1.35;
	}
	.uncounted :global(.platform-mark) {
		flex: none;
		font-size: 16px;
	}

	/* While a season is on, the body is a layer of its own, so the season's
	   scene (z-index -1) draws over the page background and under the page. */
	:global(html[data-season] body) {
		isolation: isolate;
	}
</style>
